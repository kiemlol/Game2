import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthStore } from "../auth-store.mjs";
import {
  handleSocial,
  bootstrapSocial,
  disconnectSocial,
  tickSocial,
} from "../social.mjs";
import { progressQuests } from "../quests.mjs";
const data = JSON.parse(
  await readFile(new URL("../data-snapshot.json", import.meta.url)),
);
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "social-game-")),
    file = join(directory, "world.json"),
    store = await AuthStore.open(file),
    messages = new Map();
  const players = new Map();
  for (let i = 0; i < 4; i++) {
    const socket = { readyState: 1 },
      id = "user-" + i,
      character = {
        appearance: { name: "Hero " + i, gender: "male" },
        mapId: "bat_quai_thach_phan",
        x: 432 + i * 4,
        y: 636,
        hp: 100,
        mp: 100,
        sp: 30,
        bp: 50,
        save: structuredClone(data.defaultSave),
      };
    character.save.realm = "luyen_khi_7";
    character.save.stones = 50000;
    character.save.bag.tong_mon_lenh = 1;
    const p = { account: { id }, character };
    players.set(socket, p);
    messages.set(socket, []);
  }
  const world = {
    data,
    store,
    players,
    send: (s, p) => messages.get(s).push(structuredClone(p)),
    sendState(s, p) {
      this.send(s, { op: "state", save: p.character.save });
    },
    progressQuests: (p) => progressQuests(world, p),
  };
  await store.transaction((d) => {
    for (const [, p] of players)
      d.characters[p.account.id] = structuredClone(p.character);
  });
  const all = [...players].map(([socket, player]) => ({
    socket,
    player,
    get packets() {
      return messages.get(socket);
    },
    async send(packet) {
      await handleSocial(world, socket, player, packet);
      return messages.get(socket).at(-1);
    },
    async cmd(cmd, fields = {}) {
      return this.send({ op: "cmd", cmd, rid: 1, ...fields });
    },
  }));
  return {
    world,
    all,
    file,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}
test("guild creation, join approval, role authorization, contribution and restart persist atomically", async () => {
  const f = await fixture(),
    [leader, member, intruder] = f.all;
  try {
    leader.player.character.save.stage = 26;
    const created = await leader.cmd("sect.lap", {
      ten: "Thanh Van",
      slogan: "Cung tu dao",
      phe: "chinh_dao",
      bieuTuong: "thai_cuc",
    });
    assert.equal(created.ok, true);
    const guildId = created.tong.id;
    assert.equal(created.tong.chucCuaToi, "tong_chu");
    assert.equal(created.tong.nangCap.du, false);
    assert.equal(leader.player.character.save.bag.tong_mon_lenh, undefined);
    assert.equal(leader.player.character.save.flags.co_tong_mon, true);
    assert.equal(
      leader.player.character.save.stage,
      26,
      "guild membership does not forge a manual NPC quest turn-in",
    );
    const listed = await member.cmd("sect.danhSach", { tim: "Thanh" });
    assert.equal(listed.ds[0].id, guildId);
    assert.equal(
      (await member.cmd("sect.xinVao", { sectId: guildId })).ok,
      true,
    );
    const application = (await leader.cmd("sect.xem")).tong.don[0];
    assert.ok(application.id);
    assert.equal(
      (await intruder.cmd("sect.duyet", { donId: application.id, nhan: true }))
        .ok,
      false,
    );
    assert.equal(
      (await leader.cmd("sect.duyet", { donId: application.id, nhan: true }))
        .ok,
      true,
    );
    assert.equal(member.player.character.save.flags.co_tong_mon, true);
    assert.equal(
      (await member.cmd("sect.phong", { memberId: leader.player.account.id }))
        .ok,
      false,
    );
    assert.equal(
      (await leader.cmd("sect.phong", { memberId: member.player.account.id }))
        .ok,
      true,
    );
    const before = member.player.character.save.stones;
    assert.equal(
      (await member.cmd("sect.dongGop", { linhThach: -100, requestId: "bad" }))
        .ok,
      false,
    );
    assert.equal(member.player.character.save.stones, before);
    assert.equal(
      (await member.cmd("sect.dongGop", { linhThach: 101 })).ok,
      false,
    );
    const donated = await member.cmd("sect.dongGop", {
      linhThach: 1000,
      requestId: "donation",
    });
    assert.equal(donated.ok, true);
    assert.equal(member.player.character.save.stones, before - 1000);
    assert.equal(donated.tong.quy.linhThach, 1000);
    assert.equal(donated.tong.quy.congHien, 10);
    assert.equal(donated.tong.quy.kinhNghiem, 20);
    const chatted = await member.cmd("sect.chat", {
      text: "Xin chao dong mon",
    });
    assert.equal(chatted.ok, true);
    assert.ok(
      leader.packets.some(
        (p) =>
          p.op === "sect" && p.act === "chat" && p.text === "Xin chao dong mon",
      ),
    );
    assert.ok(
      !intruder.packets.some((p) => p.op === "sect" && p.act === "chat"),
    );
    const reopened = await AuthStore.open(f.file);
    assert.equal(reopened.state.social.guilds[guildId].quy.linhThach, 1000);
    assert.equal(
      reopened.state.social.membership[member.player.account.id],
      guildId,
    );
    assert.equal(
      reopened.state.characters[member.player.account.id].save.stones,
      before - 1000,
    );
    bootstrapSocial(f.world, member.socket, member.player);
    assert.ok(
      member.packets.some(
        (p) => p.op === "sect" && p.act === "state" && p.tong?.id === guildId,
      ),
    );
  } finally {
    await f.cleanup();
  }
});
test("guild invitations belong to recipient; kick bans, leader transfer and dissolution enforce roles", async () => {
  const f = await fixture(),
    [leader, target, attacker] = f.all;
  try {
    const created = await leader.cmd("sect.lap", {
      ten: "Kim Kiem",
      slogan: "",
      phe: "ma_dao",
      bieuTuong: "kiem",
    });
    assert.equal(created.ok, true);
    assert.equal(
      (await leader.cmd("sect.moi", { targetId: target.player.account.id })).ok,
      true,
    );
    const invite = target.packets.find(
      (p) => p.op === "sect" && p.act === "invite",
    );
    assert.ok(invite.moiId);
    assert.equal(
      (
        await attacker.cmd("sect.traLoiMoi", {
          moiId: invite.moiId,
          dong: true,
        })
      ).ok,
      false,
    );
    assert.equal(
      (await target.cmd("sect.traLoiMoi", { moiId: invite.moiId, dong: true }))
        .ok,
      true,
    );
    assert.equal(
      (await target.cmd("sect.giaiTan", { xacNhan: true })).ok,
      false,
    );
    assert.equal(
      (
        await leader.cmd("sect.nhuong", {
          memberId: target.player.account.id,
          xacNhan: true,
        })
      ).ok,
      true,
    );
    assert.equal(
      (await leader.cmd("sect.duoi", { memberId: target.player.account.id }))
        .ok,
      false,
    );
    assert.equal(
      (await target.cmd("sect.duoi", { memberId: leader.player.account.id }))
        .ok,
      true,
    );
    assert.equal(
      (await leader.cmd("sect.xinVao", { sectId: created.tong.id })).ok,
      false,
    );
    assert.equal(
      (await target.cmd("sect.giaiTan", { xacNhan: true })).ok,
      true,
    );
    assert.deepEqual(f.world.store.state.social.guilds, {});
  } finally {
    await f.cleanup();
  }
});
test("party invite recipient, proximity, leader roles, chat isolation and disconnect are real", async () => {
  const f = await fixture(),
    [leader, target, attacker] = f.all;
  try {
    await leader.send({
      op: "party",
      act: "invite",
      targetId: target.player.account.id,
    });
    const invite = target.packets.find(
      (p) => p.op === "party" && p.act === "invite",
    );
    assert.ok(invite.inviteId);
    assert.equal(
      (
        await attacker.send({
          op: "party",
          act: "accept",
          inviteId: invite.inviteId,
        })
      ).act,
      "deny",
    );
    await target.send({
      op: "party",
      act: "accept",
      inviteId: invite.inviteId,
    });
    const roster = target.packets
      .filter((p) => p.op === "party" && p.act === "state")
      .at(-1);
    assert.equal(roster.members.length, 2);
    assert.equal(
      (
        await target.send({
          op: "party",
          act: "kick",
          memberId: leader.player.account.id,
        })
      ).act,
      "deny",
    );
    await target.send({ op: "chat", channel: "party", text: "party only" });
    assert.ok(
      leader.packets.some((p) => p.act === "chat" && p.text === "party only"),
    );
    assert.ok(!attacker.packets.some((p) => p.text === "party only"));
    await leader.send({
      op: "party",
      act: "promote",
      memberId: target.player.account.id,
    });
    assert.equal(
      target.packets.filter((p) => p.act === "state" && p.op === "party").at(-1)
        .leaderId,
      target.player.account.id,
    );
    target.player.disconnected = true;
    disconnectSocial(f.world, target.socket, target.player);
    assert.equal(
      leader.packets.filter((p) => p.op === "party" && p.act === "state").at(-1)
        .members.length,
      1,
    );
    await attacker.send({
      op: "party",
      act: "enter_dungeon",
      dungeonId: "fake",
    });
    assert.equal(attacker.packets.at(-1).act, "deny");
    tickSocial(f.world, Date.now() + 120000);
  } finally {
    await f.cleanup();
  }
});
test("failed durable transaction never spends player currency or grants guild membership", async () => {
  const f = await fixture(),
    [leader] = f.all;
  try {
    const before = structuredClone(leader.player.character);
    f.world.store.transaction = async () => {
      throw Error("disk unavailable");
    };
    assert.equal(
      (
        await leader.cmd("sect.lap", {
          ten: "Disk Guild",
          phe: "chinh_dao",
          bieuTuong: "thai_cuc",
          slogan: "",
        })
      ).ok,
      false,
    );
    assert.deepEqual(leader.player.character, before);
  } finally {
    await f.cleanup();
  }
});
