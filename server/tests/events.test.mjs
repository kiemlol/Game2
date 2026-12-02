import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthStore } from '../auth-store.mjs';
import { GameWorld } from '../world.mjs';
import { handleEvent, bootstrapEvent, tickEvent, damageArenaOpponent, recordEventParticipation, tournamentSchedule, vietnamDay, TAN_NIEN, settleTanNienPrizes } from '../events.mjs';

const data = JSON.parse(await readFile(new URL('../data-snapshot.json', import.meta.url), 'utf8'));
const REGISTRATION = Date.UTC(2026, 11, 2, 2, 1);
async function fixture(t, now = REGISTRATION) {
  const directory = await mkdtemp(join(tmpdir(), 'tutien-events-'));
  const store = await AuthStore.open(join(directory, 'state.json'));
  const world = new GameWorld(structuredClone(data), store);
  let current = now;
  world.now = () => current;
  const messages = [];
  const socket = { readyState: 1, send: text => messages.push(JSON.parse(text)) };
  const account = { id: 'events-player', username: 'events' };
  const character = { appearance: { ...structuredClone(data.defaultCharacter), name: 'Event Hero' }, mapId: 'tan_vien', ...world.spawn('tan_vien'), dir: 0,
    hp: 100, mp: 100, sp: 30, bp: 50, save: structuredClone(data.defaultSave), createdAt: now };
  character.save.realm = 'luyen_khi_7';
  await store.transaction(draft => { draft.accounts[account.id] = account; draft.characters[account.id] = character; });
  const player = { account, character: structuredClone(character), epoch: 0, sequence: 0, lastMove: now, lastAttack: 0, state: 'idle', dirty: false };
  world.players.set(socket, player);
  t.after(async () => { world.closed = true; await store.queue.catch(() => {}); await rm(directory, { recursive: true, force: true }); });
  const command = async (cmd, params = {}, rid = messages.length + 1) => {
    const length = messages.length;
    assert.equal(await handleEvent(world, socket, player, { op: 'cmd', cmd, rid, ...params }), true);
    return messages.slice(length).find(message => message.op === 'ack' && message.rid === rid);
  };
  const arena = async act => { await handleEvent(world, socket, player, { op: 'daihoi', act }); return messages.filter(message => message.op === 'daihoi').at(-1); };
  const vendor = id => {
    const npc = world.data.maps.tan_vien.props.find(prop => prop.id === id);
    player.character.mapId = 'tan_vien'; player.character.x = npc.tx * 32 + 16; player.character.y = (npc.ty + 1) * 32 + 28;
  };
  return { world, store, socket, player, messages, command, arena, vendor, setTime(value) { current = value; }, async persist() { await world.save(player); } };
}

test('Vietnam tournament calendar preserves UTC registration, waiting and skipped Tuesday night', () => {
  assert.equal(tournamentSchedule(Date.UTC(2026, 11, 2, 1, 59)).giaiDoan, 'CHUA_MO');
  assert.equal(tournamentSchedule(Date.UTC(2026, 11, 2, 2)).giaiDoan, 'DANG_KY');
  assert.equal(tournamentSchedule(Date.UTC(2026, 11, 2, 2, 15)).giaiDoan, 'PHONG_CHO');
  assert.equal(tournamentSchedule(Date.UTC(2026, 11, 2, 2, 16)).giaiDoan, 'DANG_DAU');
  const tuesday = tournamentSchedule(Date.UTC(2026, 11, 1, 13));
  assert.equal(tuesday.batDauLuc, Date.UTC(2026, 11, 2, 2, 16));
  assert.equal(vietnamDay(Date.UTC(2026, 11, 2, 16, 59)), vietnamDay(Date.UTC(2026, 11, 2, 0)));
  assert.equal(vietnamDay(Date.UTC(2026, 11, 2, 17)), vietnamDay(Date.UTC(2026, 11, 2, 0)) + 1);
});

test('daily check-in requires realm and real daily participation; UI packets cannot forge flags', async t => {
  const f = await fixture(t);
  let ack = await f.command('phucloi.diemdanh', { flags: { dai_hoi_ngay: vietnamDay(REGISTRATION) } });
  assert.equal(ack.ok, false); assert.match(ack.why, /Đại Hội/); assert.equal(f.player.character.save.stones, 0);
  f.player.character.save.flags.dai_hoi_ngay = vietnamDay(REGISTRATION);
  f.player.character.save.realm = 'luyen_khi_1'; await f.persist();
  ack = await f.command('phucloi.diemdanh'); assert.equal(ack.ok, false); assert.match(ack.why, /tầng 7/);
});

test('concurrent same-character check-ins pay once and survive persisted reload', async t => {
  const f = await fixture(t);
  f.player.character.save.flags.dai_hoi_ngay = vietnamDay(REGISTRATION); await f.persist();
  const secondMessages = [];
  const secondSocket = { readyState: 1, send: text => secondMessages.push(JSON.parse(text)) };
  const second = { ...f.player, character: structuredClone(f.player.character) };
  f.world.players.set(secondSocket, second);
  await Promise.all([
    handleEvent(f.world, f.socket, f.player, { op: 'cmd', cmd: 'phucloi.diemdanh', rid: 100 }),
    handleEvent(f.world, secondSocket, second, { op: 'cmd', cmd: 'phucloi.diemdanh', rid: 101 }),
  ]);
  const acknowledgments = [...f.messages, ...secondMessages].filter(message => message.op === 'ack');
  assert.equal(acknowledgments.filter(message => message.ok).length, 1);
  assert.equal(f.store.state.characters[f.player.account.id].save.stones, 200);
  assert.equal(f.store.state.characters[f.player.account.id].save.flags.phuc_loi_diem_danh.tong, 1);
  const loaded = await AuthStore.open(f.store.file);
  assert.equal(loaded.state.characters[f.player.account.id].save.stones, 200);
});

test('30-day cycle gives bound rewards and bag-full failure leaves claim available', async t => {
  const f = await fixture(t);
  const flags = f.player.character.save.flags;
  flags.dai_hoi_ngay = vietnamDay(REGISTRATION); flags.phuc_loi_diem_danh = { ngay: vietnamDay(REGISTRATION) - 1, tong: 1 };
  f.player.character.save.bag.pha_canh_dan = 9999; await f.persist();
  let ack = await f.command('phucloi.diemdanh'); assert.equal(ack.ok, false);
  assert.equal(f.store.state.characters[f.player.account.id].save.flags.phuc_loi_diem_danh.tong, 1);
  f.player.character.save.bag.pha_canh_dan = 0; await f.persist();
  ack = await f.command('phucloi.diemdanh'); assert.equal(ack.ok, true); assert.equal(ack.ngay, 2);
  assert.equal(f.player.character.save.bag.pha_canh_dan, 1); assert.equal(f.player.character.save.bound.pha_canh_dan, 1);
  f.player.character.save.flags.phuc_loi_diem_danh = { ngay: vietnamDay(REGISTRATION) - 1, tong: 30 }; await f.persist();
  ack = await f.command('phucloi.diemdanh'); assert.equal(ack.ngay, 1); assert.equal(ack.tong, 31);
});

test('tournament point exchange validates NPC proximity, currency and immutable item rewards', async t => {
  const f = await fixture(t);
  f.player.character.save.flags.dai_hoi_diem = 50; await f.persist();
  let ack = await f.command('daihoi.doi', { id: 'pha_canh_dan', n: 1 }); assert.equal(ack.ok, false);
  f.vendor('chap_su_dai_hoi'); await f.persist();
  ack = await f.command('daihoi.doi', { id: 'pha_canh_dan', n: 2 }); assert.equal(ack.ok, true); assert.equal(ack.diem, 30);
  assert.equal(f.player.character.save.bound.pha_canh_dan, 2);
  ack = await f.command('daihoi.doi', { id: 'made_up_reward', n: 1 }); assert.equal(ack.ok, false);
  assert.equal(f.player.character.save.flags.dai_hoi_diem, 30);
});

test('past events expose closed UTC boards without invented historic scores', async t => {
  const f = await fixture(t);
  const ack = await f.command('sukien.xem'); assert.equal(ack.ok, true);
  assert.equal(ack.hacThi.trangThai, 'het'); assert.equal(ack.vanTieu.trangThai, 'het');
  assert.deepEqual(ack.hacThi.ds, []); assert.equal(ack.hacThi.batDau, Date.UTC(2026, 10, 20, 4));
  assert.equal(ack.hacThi.ketThuc, Date.UTC(2026, 10, 22, 17));
});

test('Tan Nien preserves sale/fire windows and buy request replay does not charge twice', async t => {
  const f = await fixture(t);
  f.vendor('ba_hang_com'); f.player.character.save.stones = 100000; await f.persist();
  let ack = await f.command('tanNien.mua', { n: 1 }); assert.equal(ack.ok, false);
  f.setTime(TAN_NIEN.sale); ack = await f.command('tanNien.mua', { n: 1 }, 701); assert.equal(ack.ok, true);
  const stones = f.player.character.save.stones;
  ack = await f.command('tanNien.mua', { n: 1 }, 701); assert.equal(ack.ok, true);
  assert.equal(f.player.character.save.bag.phao_hoa_tan_nien, 1); assert.equal(f.player.character.save.stones, stones);
  ack = await f.command('tanNien.ban', { n: 1 }); assert.equal(ack.ok, false); assert.equal(f.player.character.save.bag.phao_hoa_tan_nien, 1);
  ack = await f.command('tanNien.mua', { n: 2 }); assert.equal(ack.ok, false);
});

test('fireworks consume inventory, credit one actual score and apply validated nearby loot', async t => {
  const f = await fixture(t, TAN_NIEN.start);
  f.vendor('ba_hang_com'); f.player.character.save.bag.phao_hoa_tan_nien = 2; await f.persist();
  const ack = await f.command('tanNien.ban', { n: 1 }, 801); assert.equal(ack.ok, true);
  assert.equal(f.player.character.save.bag.phao_hoa_tan_nien, 1); assert.equal(f.player.character.save.flags.tan_nien_2027_ban.p, 1);
  assert.equal(f.player.character.save.stones, 20); assert.equal(ack.ds.length, 1);
  await f.command('tanNien.ban', { n: 1 }, 801); assert.equal(f.player.character.save.stones, 20); assert.equal(f.player.character.save.bag.phao_hoa_tan_nien, 1);
  let rejected = await f.command('tanNien.ban', { n: 1 }, 802); assert.equal(rejected.ok, false);
  f.setTime(TAN_NIEN.start + 3000); assert.equal((await f.command('tanNien.ban', { n: 1 }, 803)).ok, true);
  f.setTime(TAN_NIEN.end); rejected = await f.command('tanNien.ban', { n: 1 }, 804); assert.equal(rejected.ok, false);
});

test('arena registration/cancellation obeys source windows and combat establishes daily eligibility', async t => {
  const f = await fixture(t);
  assert.equal((await f.arena('ghi_danh')).trangThai, 'GHI_DANH');
  assert.equal(f.player.character.save.flags.dai_hoi_ngay, undefined);
  assert.equal((await f.arena('huy')).daGhiDanh, false);
  await f.arena('ghi_danh');
  f.setTime(Date.UTC(2026, 11, 2, 2, 15)); await tickEvent(f.world, f.world.now()); assert.equal(f.player.character.mapId, 'dai_hoi_cho');
  f.setTime(Date.UTC(2026, 11, 2, 2, 16)); await tickEvent(f.world, f.world.now()); assert.equal(f.player.character.mapId, 'dai_hoi_dau');
  const bot = f.messages.filter(message => message.op === 'join' && message.id?.startsWith('training:')).at(-1); assert.ok(bot);
  assert.equal(f.player.character.save.flags.dai_hoi_ngay, undefined);
  f.setTime(Date.UTC(2026, 11, 2, 2, 16, 4));
  await handleEvent(f.world, f.socket, f.player, { op: 'attack', targetId: bot.id });
  assert.equal(f.player.character.save.flags.dai_hoi_ngay, vietnamDay(f.world.now()));
  const checkin = await f.command('phucloi.diemdanh'); assert.equal(checkin.ok, true);
  await damageArenaOpponent(f.world, f.socket, f.player, 100000, bot.id);
  assert.equal(f.player.character.mapId, 'tan_vien'); assert.equal(f.player.character.save.flags.dai_hoi_diem, 1);
  const earned = f.player.character.save.stones; await bootstrapEvent(f.world, f.socket, f.player); assert.equal(f.player.character.save.stones, earned);
  assert.equal(f.player.character.save.flags._independentEvents.tournament.status, 'VO_DICH');
});

test('restart and expired queues return players from arena maps without replaying rewards', async t => {
  const f = await fixture(t);
  f.player.character.mapId = 'dai_hoi_dau';
  f.player.character.save.flags._independentEvents = { tournament: { slot: tournamentSchedule(f.world.now()).id, status: 'DANG_DAU', returnMap: 'tan_vien', returnPosition: f.world.spawn('tan_vien') } };
  await f.persist(); await bootstrapEvent(f.world, f.socket, f.player);
  assert.equal(f.player.character.mapId, 'tan_vien'); assert.equal(f.player.character.save.flags.dai_hoi_diem, undefined);
  assert.equal(f.player.character.save.flags._independentEvents.tournament.status, 'BI_LOAI');
});

test('boss participation uses the player-owned map and credits a verified death only once', async t => {
  const f = await fixture(t);
  f.player.character.mapId = 'vuon_ca_nhan';
  f.world.data.enemies.boss_test = { boss: true };
  const map = f.world.mapState(f.player.character.mapId, f.player);
  map.mobs.set('boss-event-test', { id: 'boss-event-test', t: 'boss_test', d: true, respawnAt: 123456 });
  assert.equal(await recordEventParticipation(f.world, f.socket, f.player, { kind: 'boss-kill', id: 'boss-event-test' }), true);
  assert.equal(await recordEventParticipation(f.world, f.socket, f.player, { kind: 'boss-kill', id: 'boss-event-test' }), false);
  assert.equal(f.player.character.save.flags.independent_boss_kills, 1);
  map.mobs.get('boss-event-test').d = false;
  assert.equal(await recordEventParticipation(f.world, f.socket, f.player, { kind: 'boss-kill', id: 'boss-event-test' }), false);
});

test('failed persistence cannot consume a daily claim or deliver rewards', async t => {
  const f = await fixture(t);
  f.player.character.save.flags.dai_hoi_ngay = vietnamDay(f.world.now()); await f.persist();
  const original = f.store.transaction;
  f.store.transaction = async () => { throw new Error('disk unavailable'); };
  const ack = await f.command('phucloi.diemdanh');
  assert.equal(ack.ok, false); assert.equal(f.player.character.save.stones, 0);
  assert.equal(f.player.character.save.flags.phuc_loi_diem_danh, undefined);
  f.store.transaction = original;
  assert.equal((await f.command('phucloi.diemdanh')).ok, true);
});

test('boss event persistence preserves current dirty XP and quest progress', async t => {
  const f = await fixture(t);
  const map = f.world.mapState(f.player.character.mapId, f.player);
  f.world.data.enemies.boss_dirty_test = { boss: true };
  map.mobs.set('dirty-boss', { id: 'dirty-boss', t: 'boss_dirty_test', d: true, respawnAt: 456789 });
  f.player.character.save.exp = 321;
  f.player.character.save.kills = 7;
  f.player.character.save.flags.live_quest_kill = 3;
  f.player.dirty = true;
  assert.equal(await recordEventParticipation(f.world, f.socket, f.player, { kind: 'boss-kill', id: 'dirty-boss' }), true);
  const persisted = f.store.state.characters[f.player.account.id].save;
  assert.equal(persisted.exp, 321); assert.equal(persisted.kills, 7); assert.equal(persisted.flags.live_quest_kill, 3);
  assert.equal(persisted.flags.independent_boss_kills, 1);
});

test('firework visuals use the exact original act/phao_hoa wire opcode', async t => {
  const f = await fixture(t, TAN_NIEN.start);
  f.player.character.save.bag.phao_hoa_tan_nien = 1; await f.persist();
  const broadcasts = [];
  const original = f.world.broadcast.bind(f.world);
  f.world.broadcast = (...args) => { broadcasts.push(args); original(...args); };
  assert.equal((await f.command('tanNien.ban', { n: 1 }, 990)).ok, true);
  const visual = broadcasts.find(([, packet]) => packet.op === 'act' && packet.k === 'phao_hoa');
  assert.ok(visual); assert.equal(visual[2], f.socket); assert.equal(visual[3], f.player.account.id);
});

test('published Tan Nien top prizes settle once and survive restart', async t => {
  const f = await fixture(t, TAN_NIEN.end + 1);
  f.player.character.save.flags.tan_nien_2027_ban = { p: 20, t: TAN_NIEN.start }; await f.persist();
  const first = await settleTanNienPrizes(f.world, f.world.now(), true);
  assert.equal(first[0].awarded, true);
  assert.equal(f.player.character.save.bag.bich_viem_tram_dao, 1);
  assert.equal(f.player.character.save.bag.danh_hieu_tan_nien_khach, 1);
  assert.equal((await settleTanNienPrizes(f.world, f.world.now(), true)).length, 0);
  const loaded = await AuthStore.open(f.store.file);
  const reopened = new GameWorld(structuredClone(data), loaded);
  assert.equal((await settleTanNienPrizes(reopened, f.world.now() + 60000, true)).length, 0);
  assert.equal(loaded.state.characters[f.player.account.id].save.bag.bich_viem_tram_dao, 1);
});

test('bag-full Tan Nien prizes stay claimable and deliver atomically after clearing space', async t => {
  const f = await fixture(t, TAN_NIEN.end + 1);
  f.player.character.save.flags.tan_nien_2027_ban = { p: 25, t: TAN_NIEN.start };
  const ids = Object.keys(f.world.data.items).filter(id => !['bich_viem_tram_dao', 'danh_hieu_tan_nien_khach'].includes(id)).slice(0, 90);
  f.player.character.save.bag = Object.fromEntries(ids.map(id => [id, 1])); await f.persist();
  const first = await settleTanNienPrizes(f.world, f.world.now(), true);
  assert.equal(first[0].awarded, false);
  assert.equal(f.player.character.save.bag.bich_viem_tram_dao, undefined);
  assert.ok(f.player.character.save.flags._independentEvents.fireworkPrizePending);
  delete f.player.character.save.bag[ids[0]]; delete f.player.character.save.bag[ids[1]]; await f.persist();
  const second = await settleTanNienPrizes(f.world, f.world.now() + 1, true);
  assert.equal(second[0].awarded, true);
  assert.equal(f.player.character.save.bag.bich_viem_tram_dao, 1);
  assert.equal(f.player.character.save.flags._independentEvents.fireworkPrizePending, undefined);
});

test('dirty concurrent character copies cannot replay a claimed daily reward', async t => {
  const f = await fixture(t);
  f.player.character.save.flags.dai_hoi_ngay = vietnamDay(f.world.now()); await f.persist();
  const messages = [];
  const socket = { readyState: 1, send: text => messages.push(JSON.parse(text)) };
  const second = { ...f.player, character: structuredClone(f.player.character), dirty: true };
  f.world.players.set(socket, second); f.player.dirty = true;
  f.player.character.save.exp = 33; second.character.save.exp = 33;
  await Promise.all([
    handleEvent(f.world, f.socket, f.player, { op: 'cmd', cmd: 'phucloi.diemdanh', rid: 2001 }),
    handleEvent(f.world, socket, second, { op: 'cmd', cmd: 'phucloi.diemdanh', rid: 2002 }),
  ]);
  assert.equal([...f.messages, ...messages].filter(message => message.op === 'ack' && message.ok).length, 1);
  assert.equal(f.store.state.characters[f.player.account.id].save.exp, 33);
  assert.equal(f.store.state.characters[f.player.account.id].save.stones, 200);
});

test('arena bot damage passes through the shared incoming-skill protection hook', async t => {
  const f = await fixture(t);
  await f.arena('ghi_danh');
  f.setTime(Date.UTC(2026, 11, 2, 2, 16)); await tickEvent(f.world, f.world.now());
  let calls = 0;
  f.world.modifyIncomingDamage = (player, amount, now) => {
    assert.equal(player.account.id, f.player.account.id); assert.equal(amount, 4); assert.equal(now, f.world.now()); calls += 1; return 0;
  };
  const hp = f.player.character.hp;
  f.setTime(Date.UTC(2026, 11, 2, 2, 16, 4)); await tickEvent(f.world, f.world.now());
  assert.equal(calls, 1); assert.equal(f.player.character.hp, hp);
  const snapshot = f.messages.filter(message => message.op === 'snap' && message.p?.[0]?.id?.startsWith('training:')).at(-1);
  assert.ok(snapshot); assert.equal(snapshot.t, f.world.now());
});

test('tournament signup enforces the published bracket capacity atomically', async t => {
  const f = await fixture(t);
  const slot = tournamentSchedule(f.world.now()).id;
  await f.store.transaction(draft => {
    for (let index = 0; index < 256; index += 1) {
      const other = structuredClone(f.player.character);
      other.appearance.name = `Registered ${index}`;
      other.save.flags._independentEvents = { tournament: { slot, bracket: 'luyen_khi', status: 'GHI_DANH' } };
      draft.characters[`registered-${index}`] = other;
    }
  });
  const result = await f.arena('ghi_danh');
  assert.match(result.why, /đủ người/); assert.equal(result.daGhiDanh, false);
});
