import { randomUUID } from "node:crypto";
import { getCharacterStats } from "./economy.mjs";

// Guild limits, prices and contribution conversion below are public client rules.
// Parties are ephemeral. Guilds, applications, invitations and funds persist.
const RANK = { truyen_nhan: 1, truong_lao: 2, tong_chu: 3 };
const LEVELS = [
  null,
  { name: "Tiểu Tông Phái", members: 15, elders: 2 },
  { name: "Trung Lưu Tông Môn", members: 30, elders: 4 },
  { name: "Đại Tông Môn", members: 50, elders: 6 },
];
const UPGRADE = {
  2: {
    realm: "truc_co_1",
    members: 10,
    exp: 100000,
    contribution: 50000,
    stones: 1000000,
  },
  3: {
    realm: "truc_co_1",
    members: 20,
    exp: 500000,
    contribution: 250000,
    stones: 5000000,
  },
};
const clone = (value) => structuredClone(value);
const requireRule = (condition, message) => {
  if (!condition) throw Error(message);
};
const idOf = (player) => player.account.id;
const clean = (value, max) =>
  typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, max)
    : "";
const key = (value) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLocaleLowerCase();
function schema(state) {
  return (state.social ||= {
    guilds: {},
    membership: {},
    applications: {},
    invites: {},
    bans: {},
  });
}
function runtime(world) {
  return (world.socialRuntime ||= {
    parties: new Map(),
    membership: new Map(),
    invites: new Map(),
    chatAt: new Map(),
  });
}
function online(world, id) {
  for (const [socket, player] of world.players)
    if (idOf(player) === id && player.character && !player.disconnected)
      return { socket, player };
  return null;
}
function sendId(world, id, packet) {
  const peer = online(world, id);
  if (peer) world.send(peer.socket, packet);
}
function character(world, id) {
  return (
    online(world, id)?.player.character || world.store.state.characters[id]
  );
}
function nearPlayer(world, player, targetId) {
  const target = online(world, targetId)?.player;
  return (
    target &&
    target.character.mapId === player.character.mapId &&
    Math.hypot(
      target.character.x - player.character.x,
      target.character.y - player.character.y,
    ) <= 160
  );
}
function npcNear(world, player) {
  const c = player.character;
  return (world.data.maps[c.mapId]?.props || []).some(
    (p) =>
      p.id === "tong_mon_quan_su" &&
      Math.hypot(c.x - p.tx * 32 - 16, c.y - p.ty * 32 - 28) <= 96,
  );
}
function rankRealm(world, value) {
  return world.data.realms.findIndex((r) => r.id === value);
}
function guildOf(world, id) {
  const social = schema(world.store.state);
  return social.guilds[social.membership[id]] || null;
}
function log(guild, text) {
  guild.lichSu.unshift({ luc: Date.now(), text });
  guild.lichSu.length = Math.min(100, guild.lichSu.length);
}
function memberName(world, id) {
  return character(world, id)?.appearance?.name || "Đạo hữu";
}
function upgradeState(world, guild) {
  const capMoi = guild.cap + 1,
    rule = UPGRADE[capMoi];
  if (!rule) return { capMoi: null, dong: [], du: false, het: true };
  const leader = Object.keys(guild.members).find(
    (id) => guild.members[id].chuc === "tong_chu",
  );
  const realm = character(world, leader)?.save.realm;
  const checks = [
    [
      "canh_gioi",
      "Cảnh giới Tông Chủ",
      rankRealm(world, realm),
      rankRealm(world, rule.realm),
    ],
    [
      "thanh_vien",
      "Số thành viên",
      Object.keys(guild.members).length,
      rule.members,
    ],
    ["kinh_nghiem", "Kinh nghiệm", guild.quy.kinhNghiem, rule.exp],
    ["cong_hien", "Cống hiến", guild.quy.congHien, rule.contribution],
    ["linh_thach", "Linh Thạch", guild.quy.linhThach, rule.stones],
  ];
  const dong = checks.map(([ma, ten, co, can]) => ({
    ma,
    ten,
    co,
    can,
    du: co >= can,
  }));
  return {
    capMoi,
    yeuCau: { linhThach: rule.stones },
    dong,
    du: dong.every((r) => r.du),
    het: false,
  };
}
function guildView(world, guild, userId) {
  const level = LEVELS[guild.cap],
    social = schema(world.store.state);
  const role = guild.members[userId]?.chuc;
  const thanhVien = Object.entries(guild.members).map(([id, m]) => {
    const c = character(world, id);
    return {
      id,
      ...m,
      ten: c?.appearance.name || m.ten,
      canhGioi: c?.save.realm,
      canhGioiTen:
        world.data.realms.find((r) => r.id === c?.save.realm)?.name || "",
      online: !!online(world, id),
    };
  });
  return {
    id: guild.id,
    ten: guild.ten,
    phe: guild.phe,
    pheTen: guild.phe === "ma_dao" ? "Ma Đạo" : "Chính Đạo",
    slogan: guild.slogan,
    bieuTuong: guild.bieuTuong,
    taoLuc: guild.taoLuc,
    cap: guild.cap,
    capTen: level.name,
    tranThanhVien: level.members,
    tranTruongLao: level.elders,
    chucCuaToi: role,
    thanhVien,
    quy: clone(guild.quy),
    moTaBuff: [],
    nangCap: upgradeState(world, guild),
    lichSu: RANK[role] >= 2 ? clone(guild.lichSu) : [],
    don:
      RANK[role] >= 2
        ? Object.values(social.applications)
            .filter((a) => a.sectId === guild.id)
            .map((a) => ({
              ...a,
              ten: memberName(world, a.userId),
              canhGioiTen:
                world.data.realms.find(
                  (r) => r.id === character(world, a.userId)?.save.realm,
                )?.name || "",
            }))
        : [],
  };
}
function publishGuild(world, guildId) {
  for (const [socket, player] of world.players) {
    const guild = guildOf(world, idOf(player));
    if (guild?.id === guildId)
      world.send(socket, {
        op: "sect",
        act: "state",
        tong: guildView(world, guild, idOf(player)),
      });
  }
}
function lapState(world, player) {
  const s = player.character.save;
  const dong = [
    {
      ma: "canh_gioi",
      ten: "Cảnh giới",
      canText: "Luyện Khí tầng7",
      du: rankRealm(world, s.realm) >= rankRealm(world, "luyen_khi_7"),
    },
    {
      ma: "lenh",
      ten: "Tông Môn Lệnh",
      can: 1,
      co: s.bag.tong_mon_lenh || 0,
      du: s.bag.tong_mon_lenh >= 1,
    },
    {
      ma: "chua_co_tong",
      ten: "Chưa thuộc tông môn",
      du: !guildOf(world, idOf(player)),
    },
  ];
  return { dong, du: dong.every((r) => r.du) };
}
function publicState(world, player) {
  const social = schema(world.store.state),
    id = idOf(player),
    guild = guildOf(world, id),
    application = Object.values(social.applications).find(
      (a) => a.userId === id,
    );
  return {
    tong: guild ? guildView(world, guild, id) : null,
    chat: guild ? clone(guild.chat) : [],
    lap: lapState(world, player),
    donCuaToi: application
      ? { ...application, tongTen: social.guilds[application.sectId]?.ten }
      : null,
    camDen: social.bans[id] > Date.now() ? social.bans[id] : null,
  };
}
async function transact(world, change) {
  const affected = new Set();
  const result = await world.store.transaction(async (draft) => {
    const social = schema(draft);
    for (const table of ["applications", "invites"])
      for (const [id, row] of Object.entries(social[table]))
        if (row.expiresAt <= Date.now()) delete social[table][id];
    // Copy current authoritative online state; never accept a client save document.
    for (const [, p] of world.players)
      if (p.character) draft.characters[idOf(p)] = clone(p.character);
    const result = await change(social, draft, affected);
    for (const id of affected) {
      const c = draft.characters[id];
      if (!c) continue;
      if (social.membership[id]) {
        c.save.flags.co_tong_mon = true;
        world.progressQuests?.({ account: { id }, character: c });
      }
    }
    return result;
  });
  for (const id of affected) {
    const peer = online(world, id);
    if (peer) {
      peer.player.character = clone(world.store.state.characters[id]);
      peer.player.dirty = false;
      world.sendState(peer.socket, peer.player, "social");
    }
  }
  return result;
}
function addMember(social, guild, userId, draft, affected) {
  requireRule(!social.membership[userId], "Đạo hữu đã thuộc tông môn.");
  requireRule(
    !(social.bans[userId] > Date.now()),
    "Đang trong thời gian cấm xin tông.",
  );
  requireRule(
    Object.keys(guild.members).length < LEVELS[guild.cap].members,
    "Tông môn đã đủ người.",
  );
  const c = draft.characters[userId];
  requireRule(c, "Chưa có nhân vật.");
  guild.members[userId] = {
    chuc: "truyen_nhan",
    ten: c.appearance.name,
    congHien: 0,
    vaoLuc: Date.now(),
    onlineCuoi: Date.now(),
  };
  social.membership[userId] = guild.id;
  for (const [id, application] of Object.entries(social.applications))
    if (application.userId === userId) delete social.applications[id];
  affected.add(userId);
  log(guild, c.appearance.name + " gia nhập tông môn.");
}
function partyState(world, party) {
  return {
    op: "party",
    act: "state",
    partyId: party.id,
    leaderId: party.leaderId,
    revision: party.revision,
    maxMembers: 6,
    members: party.members.map((id, order) => {
      const c = character(world, id);
      return {
        id,
        name: c?.appearance.name || "Đạo hữu",
        order,
        online: !!online(world, id),
        mapId: c?.mapId,
        hp: c?.hp || 0,
        hpMax: online(world, id)
          ? getCharacterStats(world, online(world, id).player).hpMax
          : 100,
        downed: c?.hp <= 0,
      };
    }),
  };
}
function publishParty(world, party) {
  party.revision++;
  const packet = partyState(world, party);
  for (const id of party.members) sendId(world, id, packet);
}
function leaveParty(world, userId, why = "left") {
  const rt = runtime(world),
    party = rt.parties.get(rt.membership.get(userId));
  if (!party) return;
  party.members = party.members.filter((id) => id !== userId);
  rt.membership.delete(userId);
  sendId(world, userId, { op: "party", act: "clear", why });
  if (!party.members.length) {
    rt.parties.delete(party.id);
    return;
  }
  if (party.leaderId === userId) party.leaderId = party.members[0];
  publishParty(world, party);
}
async function handleParty(world, socket, player, packet) {
  const rt = runtime(world),
    uid = idOf(player);
  let party = rt.parties.get(rt.membership.get(uid));
  try {
    switch (packet.act) {
      case "create":
        requireRule(!party, "Đã có tổ đội.");
        party = {
          id: randomUUID(),
          leaderId: uid,
          members: [uid],
          revision: 0,
        };
        rt.parties.set(party.id, party);
        rt.membership.set(uid, party.id);
        publishParty(world, party);
        break;
      case "invite": {
        const targetId = packet.targetId;
        requireRule(
          targetId !== uid && nearPlayer(world, player, targetId),
          "Đạo hữu phải đứng gần cùng bản đồ.",
        );
        requireRule(!rt.membership.has(targetId), "Đạo hữu đã có tổ đội.");
        if (!party) {
          party = {
            id: randomUUID(),
            leaderId: uid,
            members: [uid],
            revision: 0,
          };
          rt.parties.set(party.id, party);
          rt.membership.set(uid, party.id);
        }
        requireRule(party.leaderId === uid, "Chỉ đội trưởng được mời.");
        requireRule(party.members.length < 6, "Tổ đội đã đủ6 người.");
        requireRule(
          ![...rt.invites.values()].some(
            (i) =>
              i.from === uid &&
              i.target === targetId &&
              i.expiresAt > Date.now(),
          ),
          "Đã gửi lời mời.",
        );
        const invite = {
          id: randomUUID(),
          partyId: party.id,
          from: uid,
          target: targetId,
          expiresAt: Date.now() + 60000,
        };
        rt.invites.set(invite.id, invite);
        sendId(world, targetId, {
          op: "party",
          act: "invite",
          inviteId: invite.id,
          fromId: uid,
          fromName: memberName(world, uid),
          expiresAt: invite.expiresAt,
        });
        world.send(socket, {
          op: "party",
          act: "sent",
          name: memberName(world, targetId),
        });
        publishParty(world, party);
        break;
      }
      case "accept":
      case "decline": {
        const invite = rt.invites.get(packet.inviteId);
        requireRule(
          invite && invite.target === uid && invite.expiresAt > Date.now(),
          "Lời mời không hợp lệ hoặc hết hạn.",
        );
        const invitedParty = rt.parties.get(invite.partyId);
        requireRule(
          invitedParty && invitedParty.leaderId === invite.from,
          "Lời mời không còn hiệu lực.",
        );
        if (packet.act === "accept") {
          requireRule(
            !party && invitedParty.members.length < 6,
            "Đã có tổ đội hoặc đội đã đầy.",
          );
          requireRule(
            nearPlayer(world, player, invite.from),
            "Cần đứng gần người mời.",
          );
          invitedParty.members.push(uid);
          rt.membership.set(uid, invitedParty.id);
          publishParty(world, invitedParty);
        }
        rt.invites.delete(invite.id);
        world.send(socket, {
          op: "party",
          act: "invite_closed",
          inviteId: invite.id,
          why: packet.act === "accept" ? "accepted" : "declined",
        });
        break;
      }
      case "leave":
        requireRule(party, "Chưa có tổ đội.");
        leaveParty(world, uid);
        break;
      case "kick":
      case "promote":
        requireRule(
          party && party.leaderId === uid,
          "Chỉ đội trưởng được thao tác.",
        );
        requireRule(
          packet.memberId !== uid && party.members.includes(packet.memberId),
          "Thành viên không hợp lệ.",
        );
        if (packet.act === "kick") leaveParty(world, packet.memberId, "kicked");
        else {
          party.leaderId = packet.memberId;
          publishParty(world, party);
        }
        break;
      case "state":
        if (party) publishParty(world, party);
        else world.send(socket, { op: "party", act: "clear", why: "solo_end" });
        break;
      default:
        throw Error(
          "Bí cảnh tổ đội và chiêu mộ nâng cao chưa có luật trên máy chủ độc lập.",
        );
    }
  } catch (error) {
    world.send(socket, { op: "party", act: "deny", why: error.message });
  }
  return true;
}
export async function handleSocial(world, socket, player, packet) {
  const isParty = packet.op === "party",
    isChat = packet.op === "chat" && packet.channel === "party";
  if (
    !isParty &&
    !isChat &&
    !(
      packet.op === "cmd" &&
      typeof packet.cmd === "string" &&
      packet.cmd.startsWith("sect.")
    )
  )
    return false;
  if (!player.character) {
    world.send(socket, {
      op: "err",
      code: "no_character",
      msg: "Chưa có nhân vật.",
    });
    return true;
  }
  if (isParty) return handleParty(world, socket, player, packet);
  if (isChat) {
    const rt = runtime(world),
      party = rt.parties.get(rt.membership.get(idOf(player)));
    const text = clean(packet.text, 200),
      now = Date.now();
    if (!party || !text || now - (rt.chatAt.get(idOf(player)) || 0) < 1500) {
      world.send(socket, {
        op: "party",
        act: "deny",
        why: "Chưa có đội, nội dung trống hoặc gửi quá nhanh.",
      });
      return true;
    }
    rt.chatAt.set(idOf(player), now);
    for (const id of party.members)
      sendId(world, id, {
        op: "party",
        act: "chat",
        id: idOf(player),
        name: memberName(world, idOf(player)),
        text,
        t: now,
      });
    return true;
  }
  const uid = idOf(player),
    cmd = packet.cmd;
  try {
    if (cmd === "sect.xem") {
      world.send(socket, {
        op: "ack",
        rid: packet.rid,
        ok: true,
        ...publicState(world, player),
      });
      return true;
    }
    if (cmd === "sect.danhSach") {
      const social = schema(world.store.state),
        search = key(clean(packet.tim, 40));
      const ds = Object.values(social.guilds)
        .filter(
          (g) =>
            (!search || key(g.ten).includes(search)) &&
            (!packet.phe || g.phe === packet.phe) &&
            (!packet.conCho ||
              Object.keys(g.members).length < LEVELS[g.cap].members),
        )
        .slice(0, 100)
        .map((g) => ({
          id: g.id,
          ten: g.ten,
          phe: g.phe,
          pheTen: g.phe === "ma_dao" ? "Ma Đạo" : "Chính Đạo",
          slogan: g.slogan,
          bieuTuong: g.bieuTuong,
          cap: g.cap,
          capTen: LEVELS[g.cap].name,
          so: Object.keys(g.members).length,
          tran: LEVELS[g.cap].members,
          daGuiDon: Object.values(social.applications).some(
            (a) => a.userId === uid && a.sectId === g.id,
          ),
        }));
      world.send(socket, {
        op: "ack",
        rid: packet.rid,
        ok: true,
        ds,
        ...publicState(world, player),
      });
      return true;
    }
    let changedGuildId = null,
      removedIds = [],
      chatPacket = null,
      invitePacket = null;
    const extra = await transact(world, (social, draft, affected) => {
      const c = draft.characters[uid],
        save = c.save;
      let guild = social.guilds[social.membership[uid]],
        role = guild?.members[uid]?.chuc;
      const permission = (level = 1) =>
        requireRule(
          guild && RANK[role] >= level,
          "Không có quyền thao tác tông môn.",
        );
      const noGuild = () => requireRule(!guild, "Đã thuộc tông môn.");
      const targetMember = () => {
        const target = guild.members[packet.memberId];
        requireRule(
          target && packet.memberId !== uid,
          "Thành viên không hợp lệ.",
        );
        return target;
      };
      switch (cmd) {
        case "sect.muaLenh": {
          requireRule(npcNear(world, player), "Cần đứng gần Tông Môn Quản Sự.");
          requireRule(save.stones >= 10000, "Cần10000 Linh Thạch.");
          const count = save.bag.tong_mon_lenh || 0,
            cap =
              90 +
              Math.min(
                210,
                (save.flags.oTuiThem || 0) + (save.flags.oTuiVatPham || 0),
              );
          requireRule(
            count < 9999 &&
              (count ||
                Object.values(save.bag).filter((n) => n > 0).length < cap),
            "Túi đã đầy.",
          );
          save.stones -= 10000;
          save.bag.tong_mon_lenh = count + 1;
          affected.add(uid);
          return { cost: 10000, stones: save.stones };
        }
        case "sect.lap": {
          noGuild();
          requireRule(npcNear(world, player), "Cần đứng gần Tông Môn Quản Sự.");
          requireRule(
            rankRealm(world, save.realm) >= rankRealm(world, "luyen_khi_7"),
            "Cần Luyện Khí tầng7.",
          );
          requireRule(save.bag.tong_mon_lenh >= 1, "Cần Tông Môn Lệnh.");
          requireRule(
            !(social.bans[uid] > Date.now()),
            "Đang trong thời gian cấm xin tông.",
          );
          const name = clean(packet.ten, 21).replace(/\s+/g, " "),
            slogan = clean(packet.slogan, 101);
          requireRule(
            name.length >= 2 &&
              name.length <= 20 &&
              /^[\p{L}\p{N}][\p{L}\p{N} ]*$/u.test(name),
            "Tên tông môn cần2–20 chữ, số hoặc khoảng trắng.",
          );
          requireRule(
            !BANNED.some((word) => key(name).includes(word)) &&
              slogan.length <= 100 &&
              !BANNED.some((word) => key(slogan).includes(word)),
            "Tên hoặc tôn chỉ không hợp lệ.",
          );
          requireRule(
            ["chinh_dao", "ma_dao"].includes(packet.phe),
            "Đường tu không hợp lệ.",
          );
          requireRule(
            !Object.values(social.guilds).some((g) => key(g.ten) === key(name)),
            "Tên tông đã tồn tại.",
          );
          requireRule(
            EMBLEMS.includes(packet.bieuTuong),
            "Biểu tượng không hợp lệ.",
          );
          requireRule(
            !Object.values(social.guilds).some(
              (g) => g.bieuTuong === packet.bieuTuong,
            ),
            "Biểu tượng đã có tông sử dụng.",
          );
          guild = {
            id: randomUUID(),
            ten: name,
            slogan,
            phe: packet.phe,
            bieuTuong: packet.bieuTuong,
            cap: 1,
            taoLuc: Date.now(),
            members: {},
            quy: { linhThach: 0, kinhNghiem: 0, congHien: 0, lenh: 0 },
            chat: [],
            lichSu: [],
          };
          social.guilds[guild.id] = guild;
          addMember(social, guild, uid, draft, affected);
          guild.members[uid].chuc = "tong_chu";
          save.bag.tong_mon_lenh--;
          if (!save.bag.tong_mon_lenh) delete save.bag.tong_mon_lenh;
          save.bound.tong_mon_lenh = Math.min(
            save.bound.tong_mon_lenh || 0,
            save.bag.tong_mon_lenh || 0,
          );
          changedGuildId = guild.id;
          break;
        }
        case "sect.xinVao": {
          noGuild();
          const target = social.guilds[packet.sectId];
          requireRule(target, "Không có tông môn.");
          requireRule(
            !(social.bans[uid] > Date.now()),
            "Đang trong thời gian cấm xin tông.",
          );
          requireRule(
            rankRealm(world, save.realm) >= rankRealm(world, "luyen_khi_7"),
            "Cần Luyện Khí tầng7.",
          );
          requireRule(
            Object.keys(target.members).length < LEVELS[target.cap].members,
            "Tông đã đủ người.",
          );
          requireRule(
            Object.values(social.applications).filter(
              (a) => a.sectId === target.id,
            ).length < 50,
            "Tông có quá nhiều đơn.",
          );
          for (const [id, a] of Object.entries(social.applications))
            if (a.userId === uid) delete social.applications[id];
          const id = randomUUID();
          social.applications[id] = {
            id,
            userId: uid,
            sectId: target.id,
            luc: Date.now(),
            expiresAt: Date.now() + 86400000,
          };
          changedGuildId = target.id;
          break;
        }
        case "sect.huyDon":
          for (const [id, a] of Object.entries(social.applications))
            if (a.userId === uid) {
              changedGuildId = a.sectId;
              delete social.applications[id];
            }
          break;
        case "sect.duyet": {
          permission(2);
          const a = social.applications[packet.donId];
          requireRule(
            a && a.sectId === guild.id && a.expiresAt > Date.now(),
            "Đơn không hợp lệ.",
          );
          requireRule(
            typeof packet.nhan === "boolean",
            "Quyết định không hợp lệ.",
          );
          if (packet.nhan) addMember(social, guild, a.userId, draft, affected);
          delete social.applications[a.id];
          changedGuildId = guild.id;
          break;
        }
        case "sect.duyetHet":
          permission(2);
          for (const [id, a] of Object.entries(social.applications))
            if (a.sectId === guild.id) delete social.applications[id];
          changedGuildId = guild.id;
          break;
        case "sect.moi": {
          permission(2);
          const target = online(world, packet.targetId)?.player;
          requireRule(
            target && nearPlayer(world, player, packet.targetId),
            "Cần đứng gần đạo hữu.",
          );
          requireRule(
            !social.membership[packet.targetId],
            "Đạo hữu đã có tông.",
          );
          requireRule(
            rankRealm(world, target.character.save.realm) >=
              rankRealm(world, "luyen_khi_7"),
            "Đạo hữu chưa đủ cảnh giới.",
          );
          requireRule(
            Object.keys(guild.members).length < LEVELS[guild.cap].members,
            "Tông đã đủ người.",
          );
          requireRule(
            !Object.values(social.invites).some(
              (i) =>
                i.from === uid &&
                i.target === packet.targetId &&
                i.expiresAt > Date.now(),
            ),
            "Đã gửi lời mời.",
          );
          requireRule(
            Object.values(social.invites).filter((i) => i.sectId === guild.id)
              .length < 30,
            "Quá nhiều lời mời.",
          );
          const id = randomUUID(),
            expiresAt = Date.now() + 86400000;
          social.invites[id] = {
            id,
            sectId: guild.id,
            from: uid,
            target: packet.targetId,
            expiresAt,
          };
          invitePacket = {
            target: packet.targetId,
            packet: {
              op: "sect",
              act: "invite",
              moiId: id,
              tuTen: c.appearance.name,
              tongTen: guild.ten,
              phe: guild.phe,
              hetHan: expiresAt,
            },
          };
          break;
        }
        case "sect.traLoiMoi": {
          noGuild();
          const invite = social.invites[packet.moiId];
          requireRule(
            invite && invite.target === uid && invite.expiresAt > Date.now(),
            "Lời mời không hợp lệ.",
          );
          requireRule(
            typeof packet.dong === "boolean",
            "Quyết định không hợp lệ.",
          );
          const target = social.guilds[invite.sectId];
          requireRule(target, "Tông không còn tồn tại.");
          if (packet.dong) {
            requireRule(
              rankRealm(world, save.realm) >= rankRealm(world, "luyen_khi_7"),
              "Chưa đủ cảnh giới.",
            );
            addMember(social, target, uid, draft, affected);
            changedGuildId = target.id;
          }
          delete social.invites[invite.id];
          break;
        }
        case "sect.roi":
          permission();
          requireRule(
            role !== "tong_chu",
            "Hãy nhường chức hoặc giải tán tông.",
          );
          delete guild.members[uid];
          delete social.membership[uid];
          removedIds.push(uid);
          log(guild, c.appearance.name + " rời tông.");
          changedGuildId = guild.id;
          break;
        case "sect.phong":
        case "sect.giang":
        case "sect.nhuong":
        case "sect.duoi": {
          permission(cmd === "sect.duoi" ? 2 : 3);
          const target = targetMember(),
            targetId = packet.memberId;
          if (cmd === "sect.phong") {
            requireRule(target.chuc === "truyen_nhan", "Vai trò không hợp lệ.");
            requireRule(
              Object.values(guild.members).filter(
                (m) => m.chuc === "truong_lao",
              ).length < LEVELS[guild.cap].elders,
              "Đã đủ trưởng lão.",
            );
            target.chuc = "truong_lao";
          } else if (cmd === "sect.giang") {
            requireRule(target.chuc === "truong_lao", "Vai trò không hợp lệ.");
            target.chuc = "truyen_nhan";
          } else if (cmd === "sect.nhuong") {
            requireRule(packet.xacNhan === true, "Cần xác nhận nhường chức.");
            guild.members[uid].chuc = "truyen_nhan";
            target.chuc = "tong_chu";
          } else {
            requireRule(
              target.chuc !== "tong_chu" &&
                (role === "tong_chu" || target.chuc === "truyen_nhan"),
              "Không có quyền trục xuất.",
            );
            delete guild.members[targetId];
            delete social.membership[targetId];
            social.bans[targetId] = Date.now() + 6 * 3600000;
            removedIds.push(targetId);
          }
          changedGuildId = guild.id;
          log(
            guild,
            c.appearance.name +
              " thực hiện " +
              cmd.slice(5) +
              " với " +
              memberName(world, targetId) +
              ".",
          );
          break;
        }
        case "sect.sua":
          permission(3);
          requireRule(
            typeof packet.slogan === "string" && packet.slogan.length <= 100,
            "Tôn chỉ dài quá100 ký tự.",
          );
          requireRule(
            !BANNED.some((word) => key(packet.slogan).includes(word)),
            "Tôn chỉ không hợp lệ.",
          );
          guild.slogan = clean(packet.slogan, 100);
          changedGuildId = guild.id;
          break;
        case "sect.dongGop": {
          permission();
          const amount = packet.linhThach;
          requireRule(
            Number.isSafeInteger(amount) &&
              amount >= 100 &&
              amount <= 1000000 &&
              amount % 100 === 0,
            "Nộp từ100 đến1000000, tròn100 Linh Thạch.",
          );
          requireRule(save.stones >= amount, "Không đủ Linh Thạch.");
          save.stones -= amount;
          guild.quy.linhThach += amount;
          guild.quy.congHien += amount / 100;
          guild.quy.kinhNghiem += amount / 50;
          guild.members[uid].congHien += amount / 100;
          affected.add(uid);
          changedGuildId = guild.id;
          log(
            guild,
            c.appearance.name + " đóng góp " + amount + " Linh Thạch.",
          );
          break;
        }
        case "sect.nangCap":
          permission(3);
          requireRule(
            upgradeState(world, guild).du,
            "Chưa đủ điều kiện nâng cấp.",
          );
          guild.quy.linhThach -= UPGRADE[guild.cap + 1].stones;
          guild.cap++;
          changedGuildId = guild.id;
          log(guild, "Tông môn lên cấp" + guild.cap + ".");
          break;
        case "sect.giaiTan":
          permission(3);
          requireRule(packet.xacNhan === true, "Cần xác nhận giải tán.");
          removedIds = Object.keys(guild.members);
          for (const id of removedIds) delete social.membership[id];
          delete social.guilds[guild.id];
          for (const [id, a] of Object.entries(social.applications))
            if (a.sectId === guild.id) delete social.applications[id];
          for (const [id, i] of Object.entries(social.invites))
            if (i.sectId === guild.id) delete social.invites[id];
          break;
        case "sect.chat": {
          permission();
          const text = clean(packet.text, 200),
            now = Date.now();
          requireRule(text, "Tin nhắn trống.");
          requireRule(
            now - (guild.members[uid].chatAt || 0) >= 1500,
            "Gửi tin nhắn quá nhanh.",
          );
          guild.members[uid].chatAt = now;
          chatPacket = {
            op: "sect",
            act: "chat",
            id: uid,
            ten: c.appearance.name,
            text,
            chuc: role,
            chucTen:
              role === "tong_chu"
                ? "Tông Chủ"
                : role === "truong_lao"
                  ? "Trưởng Lão"
                  : "Truyền Nhân",
            phe: guild.phe,
            luc: now,
          };
          guild.chat.push(chatPacket);
          guild.chat = guild.chat.slice(-60);
          changedGuildId = guild.id;
          break;
        }
        default:
          throw Error(
            "Hoạt động chiến tranh, lãnh thổ và nhiệm vụ tông nâng cao chưa được triển khai.",
          );
      }
      return {};
    });
    if (changedGuildId) publishGuild(world, changedGuildId);
    for (const id of removedIds)
      sendId(world, id, { op: "sect", act: "state", tong: null, why: "left" });
    if (invitePacket) sendId(world, invitePacket.target, invitePacket.packet);
    if (chatPacket) {
      const guild = guildOf(world, uid);
      for (const id of Object.keys(guild?.members || {}))
        sendId(world, id, chatPacket);
    }
    world.send(socket, {
      op: "ack",
      rid: packet.rid,
      ok: true,
      ...publicState(world, player),
      ...extra,
    });
  } catch (error) {
    world.send(socket, {
      op: "ack",
      rid: packet.rid,
      ok: false,
      why: error.message || "Không thể xử lý tông môn.",
    });
  }
  return true;
}
export function bootstrapSocial(world, socket, player) {
  if (!player.character) return;
  const guild = guildOf(world, idOf(player));
  world.send(socket, {
    op: "sect",
    act: "state",
    tong: guild ? guildView(world, guild, idOf(player)) : null,
  });
  for (const invite of Object.values(schema(world.store.state).invites))
    if (invite.target === idOf(player) && invite.expiresAt > Date.now()) {
      const g = schema(world.store.state).guilds[invite.sectId];
      if (g)
        world.send(socket, {
          op: "sect",
          act: "invite",
          moiId: invite.id,
          tuTen: memberName(world, invite.from),
          tongTen: g.ten,
          phe: g.phe,
          hetHan: invite.expiresAt,
        });
    }
  if (guild) publishGuild(world, guild.id);
}
export function disconnectSocial(world, socket, player) {
  if (!player) return;
  leaveParty(world, idOf(player), "offline");
  const rt = runtime(world);
  rt.chatAt.delete(idOf(player));
  for (const [id, invite] of rt.invites)
    if (invite.from === idOf(player) || invite.target === idOf(player))
      rt.invites.delete(id);
  const guild = guildOf(world, idOf(player));
  if (guild) publishGuild(world, guild.id);
}
export function tickSocial(world, now = Date.now()) {
  const rt = runtime(world);
  for (const [id, invite] of rt.invites)
    if (invite.expiresAt <= now) {
      rt.invites.delete(id);
      sendId(world, invite.target, {
        op: "party",
        act: "invite_closed",
        inviteId: id,
        why: "expired",
      });
    }
  if (now - (rt.lastRoster || 0) >= 1000) {
    rt.lastRoster = now;
    for (const party of rt.parties.values()) publishParty(world, party);
  }
}

const EMBLEMS = [
  "thai_cuc",
  "kiem",
  "son",
  "hoa",
  "lien",
  "long",
  "thap",
  "chau",
  "hac",
  "truc",
  "huyet_nhan",
  "am_duong",
  "doc_cot",
  "bang_kiem",
  "kim_phu",
  "yeu_nhan",
  "ma_kiem",
  "thanh_hon",
  "mac_van",
  "tu_tinh",
  "la_ban_tinh_tu",
  "quat_hoa_mai",
  "ho_lo_linh_dan",
  "lenh_xich_diem",
  "phuong_hoang",
  "luu_sa_tu_quang",
  "canh_mai_ngoc",
  "loi_co",
  "chung_ngoc",
  "giac_linh",
  "song_ngu",
  "ky_lan",
  "lo_huong",
  "diep_ngoc",
  "tinh_mon",
  "ngoc_an",
  "kiem_tran",
  "dan_lo",
  "chu_ho_lo",
  "loi_phu_quyen",
  "bat_quai",
  "thanh_lien",
  "ngu_hanh",
  "hoang_chung",
  "ngoc_boi",
  "thuy_ky_lan",
  "kim_lien",
  "linh_bao_thap",
  "thien_nhan",
  "long_ky",
  "phat_thu",
  "ngoc_dinh",
  "bach_ho",
  "chu_tuoc",
  "huyen_vu",
  "thanh_long",
  "hoang_long",
  "cuu_vi_ho",
  "kim_o",
  "ngoc_tho",
  "ty_huu",
  "bach_trach",
  "cung_ky",
  "thao_thiet",
  "con_bang",
  "ba_xa",
  "hon_don",
  "thien_cau",
  "phat_tran",
  "chieu_yeu_kinh",
  "kim_cuong_xu",
  "can_khon_dai",
  "thien_thu",
  "co_cam",
  "than_but",
  "xa_nhat_cung",
  "hoa_kich",
  "van_chu",
  "bac_dau",
  "tran_phap",
  "ngoc_binh",
  "co_quan",
  "van_hoa_tan",
  "linh_chi",
  "nhan_sam",
  "ban_dao",
  "co_tung",
  "loi_kiep",
  "thien_ha",
  "huyet_nguyet",
  "tuyet_hoa",
  "kim_dan",
  "nguyen_anh",
  "son_mon",
  "thien_the",
  "ngu_kiem",
  "thach_su",
  "doc_yet",
  "thien_chu",
  "huyet_buc",
  "nguu_ma",
  "ly_ngu",
  "hon_dang",
  "am_quan",
  "ngoc_gian",
  "tru_vat_gioi",
  "tich_truong",
  "phong_hoa_luan",
  "ngoc_nhu_y",
  "kim_bat",
  "ngoc_tieu",
  "lenh_bai",
  "quy_thuan",
  "hon_thien_lang",
  "thien_lang",
  "kim_thiem",
  "bach_tuong",
  "phe_kim_trung",
  "long_ma",
  "linh_hau",
  "khong_tuoc",
  "phu_dao",
  "thien_dao_bia",
  "bo_de",
  "phi_thang",
  "kiem_mo",
  "hoa_son",
  "kien_moc",
  "van_hon_phien",
  "ma_dien",
  "huyet_liem",
  "ma_trao",
  "cot_truong",
  "cuong_thi",
  "khai_son_phu",
  "yen_nguyet_dao",
  "tam_xoa_kich",
  "bat_lang_chuy",
  "song_kiem",
  "phi_dao",
  "thiet_giap",
  "tu_kim_quan",
  "ba_tieu_phien",
  "kim_giao_tien",
  "ty_ba",
  "thien_co_ky",
  "phap_loa",
  "cong_duc_can",
  "phat_chau",
  "nguyen_bao",
  "bi_ngan_hoa",
  "phong_diep",
  "mau_don",
  "thuong_hai",
  "cuong_phong",
  "luu_tinh",
  "nhat_thuc",
  "hu_khong",
  "ngo_cong",
  "hai_ma",
  "hac_nha",
  "cu_kinh",
  "thanh_xa",
  "cau_hon_tac",
  "ngo_dao_tra",
  "tuy_tien_tuu",
  "phong_linh",
  "ngoc_khanh",
  "lac_bao_tien",
  "truong_menh_toa",
  "bao_hap",
  "son_ha_do",
  "u_lan",
  "tu_dang",
  "dam_hoa",
  "thuy_tien",
  "thuy_lieu",
  "linh_coc",
  "thach_luu",
  "man_da_la",
  "phi_chu",
  "nai_ha_kieu",
  "thai_hong",
  "tu_khi_dong_lai",
  "linh_tuyen",
  "duong_lang",
  "kim_dieu",
  "huyen_mieu",
  "kim_ke",
  "kim_phong",
  "nhiep_hon_linh",
  "te_dan",
  "khon_hon_lung",
  "cot_toa",
  "pha_quan_thuong",
  "nguyet_nha_san",
  "ho_dau_cau",
  "cuu_tiet_tien",
  "luong_thien_xich",
  "than_co_no",
  "phi_thoa",
  "cuu_hoan_dao",
  "kim_tien_kiem",
  "dap_van_ngoa",
  "phuong_tram",
  "da_quang_boi",
  "thien_dang",
  "khong_hau",
  "dao_bao",
  "that_bao_thu",
  "tu_di",
  "kiem_hap",
  "kinh_luan",
  "thiem_dong",
  "dau_lap",
  "kim_khoi",
  "ho_phu",
  "khoi_loi",
  "thuy_mau",
  "xich_giai",
  "bat_trao_ngu",
  "bang_chau",
  "si_van",
  "kiem_ngu",
  "anh_vu_loa",
  "da_kieu",
  "huyen_dieu",
  "ngoc_thien",
  "hoa_tich",
  "tam_bao_thu",
  "giai_trai",
  "dao_ngot",
  "huyen_hung",
  "tat_phuong",
  "thanh_dinh",
  "xuyen_son_giap",
  "kim_cuc",
  "that_diep_hoa",
  "ho_phach",
  "phuong_vu",
  "loi_kich_moc",
  "thach_nhu",
  "bo_thien_thach",
  "linh_can",
  "dong_phu",
  "cot_long",
  "huyet_tri",
  "toa_hon_lien",
  "phong_ma_an",
  "thuc_nhan_hoa",
  "huyet_dang",
  "ma_nha",
  "ma_giac",
];
const BANNED = [
  "admin",
  "quan tri",
  "quantri",
  "gm",
  "he thong",
  "hethong",
  "moderator",
  "support",
  "du ma",
  "duma",
  "dit",
  "lon",
  "cak",
  "vcl",
  "vkl",
  "dcm",
  "dmm",
  "clm",
];
