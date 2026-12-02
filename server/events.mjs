import { getCharacterStats } from './economy.mjs';

const HOUR = 3600000;
const DAY = 24 * HOUR;
const VN = 7 * HOUR;
const STACK = 9999;
const CLOCK_SLOTS = [9, 13, 17, 20];
const REST_DAYS = new Set([2, 4, 6]);
const CLOCK = Object.freeze({ registration: 16 * 60000, waiting: 60000, duration: 30 * 60000, round: 90000, countdown: 3000 });
const COMMANDS = new Set(['phucloi.diemdanh', 'sukien.xem', 'tanNien.xem', 'tanNien.mua', 'tanNien.ban', 'daihoi.doi']);
const contexts = new WeakMap();
const clone = value => structuredClone(value);
const safe = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const stamp = world => typeof world.now === 'function' ? world.now() : Date.now();
export const vietnamDay = value => Math.floor((value + VN) / DAY);
export const EVENT_COMMANDS = [...COMMANDS];
// Firework loot and bot combat are explicit independent-server balance rules.
// Check-in prizes, tournament exchange costs and event dates come from the shipped client.
export const EVENT_RULES = Object.freeze({ fireworkRadius: 320, fireworkStones: 20, fireworkCooldown: 3000,
  botDamage: 4, botAttackMs: 1500, botSpeed: 80, botReach: 68, baseAttackMs: 700 });
export const TAN_NIEN_PRIZES = Object.freeze([{ tu: 1, den: 10, items: [{ id: '$weapon', n: 1 }, { id: 'danh_hieu_tan_nien_khach', n: 1 }] }]);
export const TAN_NIEN = Object.freeze({ start: Date.UTC(2026, 11, 31, 17), end: Date.UTC(2027, 0, 1, 15),
  sale: Date.UTC(2026, 11, 30, 17), item: 'phao_hoa_tan_nien', price: 10000, minimum: 20, top: 10 });
const TOP_EVENTS = Object.freeze({
  hacThi: { start: Date.UTC(2026, 10, 20, 4), end: Date.UTC(2026, 10, 22, 17), top: 30 },
  vanTieu: { start: Date.UTC(2026, 9, 25, 4), end: Date.UTC(2026, 10, 1, 17), top: 20 },
});
const REWARDS = [
  [['linh_thach', 200]], [['pha_canh_dan', 1]], [['manh_yeu_dan_cap_3', 1]], [['linh_thach', 300]], [['nguu_sung', 1]], [['phu_han_bang', 2]], [['manh_yeu_dan_cap_3', 1], ['linh_thach', 500]],
  [['linh_thach', 300]], [['bao_menh_phu', 1]], [['phu_hoa', 2]], [['linh_thach', 400]], [['nanh_ho', 1]], [['phu_loi_dong', 2]], [['manh_yeu_dan_cap_3', 1], ['linh_thach', 700]],
  [['linh_thach', 400]], [['lam_phi_kiem', 1]], [['phu_kim_giap', 2]], [['linh_thach', 500]], [['nguu_sung', 1]], [['phu_kim_o', 1]], [['manh_yeu_dan_cap_3', 1], ['linh_thach', 900]],
  [['linh_thach', 500]], [['dan_ngu_hanh', 1]], [['phu_kim_long', 1]], [['linh_thach', 600]], [['nanh_ho', 1]], [['yeu_dan_cap_1', 1]], [['manh_yeu_dan_cap_3', 1], ['linh_thach', 1000]], [['linh_thach', 800]], [['hop_y_phuc', 1]],
];
const EXCHANGE = Object.freeze({ manh_yeu_dan_cap_3: 20, yeu_dan_cap_1: 25, nguu_sung: 30, nanh_ho: 30, pha_canh_dan: 10, long_tuong_y: 30, luc_phi_kiem: 35 });
const WEAPONS = Object.freeze({ chinh: 'thanh_minh_kiem', ma: 'dan_hon_dang', the: 'hang_ma_xu', hop: 'hong_lang', nho: 'bach_van_phat_tran', huyet: 'huyet_dao', doc: 'phi_thuy_doc_ho', thien: 'o_kim_phat_chau' });

function context(world) {
  if (!contexts.has(world)) contexts.set(world, { matches: new Map(), busy: new Set(), lastTick: 0, lastPrizes: 0 });
  return contexts.get(world);
}
function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function state(character) {
  const save = character.save;
  for (const name of ['flags', 'bag', 'bound', 'equipment']) if (!object(save[name])) save[name] = {};
  if (!object(save.flags._independentEvents)) save.flags._independentEvents = {};
  const events = save.flags._independentEvents;
  events.version = 1;
  for (const name of ['receipts', 'scores', 'boss', 'tournament']) if (!object(events[name])) events[name] = {};
  if (!Array.isArray(events.boss.credited)) events.boss.credited = [];
  return events;
}
function fail(message) { throw new Error(message); }
function count(value, maximum = 99) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) fail('Số lượng không hợp lệ.');
  return value;
}
function realmRank(world, id) { return (world.data.realms || []).findIndex(realm => realm.id === id); }
function eligibleDaily(world, character) {
  const required = realmRank(world, 'luyen_khi_7');
  return required >= 0 && realmRank(world, character.save.realm) >= required;
}
function grant(world, character, lines, bound = false) {
  state(character);
  const save = character.save;
  const bag = { ...save.bag };
  const locked = { ...save.bound };
  let stones = safe(save.stones);
  const capacity = 90 + Math.min(210, safe(save.flags.oTuiThem) + safe(save.flags.oTuiVatPham));
  for (const line of lines) {
    const id = line.id;
    const amount = count(line.n, 1000000000);
    if (id === 'linh_thach') {
      if (!Number.isSafeInteger(stones + amount)) fail('Linh Thạch vượt giới hạn.');
      stones += amount;
      continue;
    }
    if (!world.data.items[id]) fail(`Dữ liệu phần thưởng ${id} chưa có trên máy chủ.`);
    const total = safe(bag[id]) + amount;
    if (total > STACK) fail('Túi đã đầy vật phẩm phần thưởng.');
    if (!bag[id] && Object.values(bag).filter(value => value > 0).length >= capacity) fail('Túi đã đầy.');
    bag[id] = total;
    if (bound || line.khoa) locked[id] = safe(locked[id]) + amount;
  }
  Object.assign(save, { bag, bound: locked, stones });
}
function synchronize(world, account, character) {
  for (const [, online] of world.players || []) if (online.account.id === account) { online.character = clone(character); online.dirty = false; }
}
async function change(world, player, operation) {
  if (!player?.character) fail('Cần tạo nhân vật trước.');
  const account = player.account.id;
  if (typeof world.store?.transaction === 'function') {
    const result = await world.store.transaction(draft => {
      const persisted = draft.characters[account];
      const character = clone(player.dirty ? player.character : persisted || player.character);
      // Event receipts and claim markers remain store-authoritative across sockets,
      // while unsaved quest/experience changes stay in the current world character.
      if (player.dirty && persisted?.save?.flags) {
        character.save.flags ||= {};
        const flags = persisted.save.flags;
        if (object(flags._independentEvents)) character.save.flags._independentEvents = clone(flags._independentEvents);
        if (object(flags.phuc_loi_diem_danh)) character.save.flags.phuc_loi_diem_danh = clone(flags.phuc_loi_diem_danh);
        if (object(flags.tan_nien_2027_ban)) character.save.flags.tan_nien_2027_ban = clone(flags.tan_nien_2027_ban);
      }
      // Movement and current vitals may be newer than the last periodic save.
      for (const key of ['mapId', 'x', 'y', 'dir', 'hp', 'mp', 'sp', 'bp']) character[key] = player.character[key];
      state(character);
      const value = operation(character, draft);
      draft.characters[account] = character;
      return { value, character };
    });
    synchronize(world, account, result.character);
    player.character = clone(result.character);
    return result.value;
  }
  const before = clone(player.character);
  try { state(player.character); const value = operation(player.character, world.store?.state || { characters: {} }); await world.save(player); return value; }
  catch (error) { player.character = before; throw error; }
}
function ack(world, socket, packet, value) { world.send(socket, { op: 'ack', rid: packet.rid, ...value }); }
function phase(now, start, end) { return now < start ? 'chua' : now < end ? 'mo' : 'het'; }
function receiptKey(packet) { return Number.isSafeInteger(packet.rid) && packet.rid >= 0 ? `${packet.cmd}:${packet.rid}` : null; }
function remembered(character, packet, now) {
  const record = state(character).receipts[receiptKey(packet)];
  return record && record.at >= now - DAY ? record.value : null;
}
function remember(character, packet, now, value) {
  const key = receiptKey(packet);
  if (!key) return;
  const receipts = state(character).receipts;
  receipts[key] = { at: now, value };
  const keys = Object.keys(receipts).sort((a, b) => receipts[b].at - receipts[a].at);
  for (const old of keys.slice(128)) delete receipts[old];
}

export function tournamentSchedule(now) {
  const day = vietnamDay(now) * DAY;
  for (let ahead = 0; ahead < 3; ahead += 1) {
    const date = day + ahead * DAY;
    const weekday = new Date(date).getUTCDay();
    for (let index = 0; index < CLOCK_SLOTS.length; index += 1) {
      const hour = CLOCK_SLOTS[index];
      if (hour === 20 && REST_DAYS.has(weekday)) continue;
      const begins = date + hour * HOUR + 16 * 60000 - VN;
      if (now >= begins + CLOCK.duration) continue;
      const registration = begins - CLOCK.registration;
      const waiting = begins - CLOCK.waiting;
      return { id: `dai_hoi:${begins}`, thuTu: index, giaiDoan: now < registration ? 'CHUA_MO' : now < waiting ? 'DANG_KY' : now < begins ? 'PHONG_CHO' : 'DANG_DAU',
        moDangKyLuc: registration, moPhongChoLuc: waiting, batDauLuc: begins, ketThucLuc: begins + CLOCK.duration, bayGio: now };
    }
  }
  throw new Error('Không tìm được lịch Đại Hội.');
}
function tournamentBracket(realm, schedule) {
  const level = /^luyen_khi_(\d+)$/.exec(realm || '');
  if (level && Number(level[1]) >= 7 && Number(level[1]) <= 13) return 'luyen_khi';
  if (/^truc_co_\d+$/.test(realm || '')) {
    const hour = CLOCK_SLOTS[schedule.thuTu];
    const weekend = [0, 6].includes(new Date(vietnamDay(schedule.batDauLuc) * DAY).getUTCDay());
    if ([13, 20].includes(hour) || hour === 17 && weekend) return 'truc_co';
    fail('Bảng Trúc Cơ chưa mở trong kỳ này.');
  }
  fail('Cần Luyện Khí tầng 7–13 hoặc Trúc Cơ để dự Đại Hội.');
}
function tournamentState(world, player, now, why = '') {
  const schedule = tournamentSchedule(now);
  const saved = state(player.character).tournament;
  const current = saved.slot === schedule.id;
  const match = context(world).matches.get(player.account.id);
  const active = current && saved.status !== 'HUY';
  const bracket = saved.bracket || (/^truc_co_/.test(player.character.save.realm) ? 'truc_co' : 'luyen_khi');
  const branch = { soNguoi: active ? 2 : 0, vong: 1, xong: ['VO_DICH', 'BI_LOAI'].includes(saved.status), voDich: saved.status === 'VO_DICH' ? player.character.appearance.name : null };
  return { op: 'daihoi', lich: schedule, toiDa: 256, toiDaBang: { luyen_khi: 256, truc_co: 384 }, tangToiThieu: 7, tangToiDa: 13,
    soNguoi: active ? 2 : 0, soNguoiBang: { [bracket]: active ? 2 : 0 }, daGhiDanh: active, trangThai: current ? saved.status || '' : '', bang: bracket,
    tenBang: bracket === 'truc_co' ? 'Trúc Cơ' : 'Luyện Khí', thangMayVong: current && saved.won ? 1 : 0, vong: active ? 1 : 0,
    dangDau: Boolean(match && now < match.ends), trongDai: ['dai_hoi_cho', 'dai_hoi_dau', 'dai_hoi_doi'].includes(player.character.mapId),
    tranDemNguoc: match?.begins || 0, tranHet: match?.ends || 0, doiThu: match?.name || '', kyXong: current && ['VO_DICH', 'BI_LOAI'].includes(saved.status),
    nhanhDau: { [bracket]: branch }, why };
}
function sendTournament(world, socket, player, now, why) { world.send(socket, tournamentState(world, player, now, why)); }
function ranking(world, name, now) {
  const definition = TOP_EVENTS[name];
  const rows = Object.entries(world.store?.state?.characters || {}).map(([id, character]) => {
    const record = character.save?.flags?._independentEvents?.scores?.[name];
    return { id, ten: character.appearance?.name || 'Đạo hữu', so: safe(record?.score), at: safe(record?.at) };
  }).filter(row => row.so > 0).sort((a, b) => b.so - a.so || a.at - b.at || a.id.localeCompare(b.id));
  return { definition, rows, state: phase(now, definition.start, definition.end) };
}
function legacyBoard(world, player, name, now) {
  const board = ranking(world, name, now);
  const rank = board.rows.findIndex(row => row.id === player.account.id);
  return { trangThai: board.state, batDau: board.definition.start, ketThuc: board.definition.end, daChot: now >= board.definition.end,
    ds: board.rows.slice(0, board.definition.top).map(row => ({ ten: row.ten, so: row.so, la: row.id === player.account.id })),
    hang: rank >= 0 && rank < board.definition.top ? rank + 1 : 0, so: rank >= 0 ? board.rows[rank].so : 0 };
}
function fireworksRows(world) {
  return Object.entries(world.store?.state?.characters || {}).map(([id, character]) => {
    const score = character.save?.flags?.tan_nien_2027_ban;
    return { id, character, so: safe(score?.p), at: safe(score?.t) };
  }).filter(row => row.so > 0).sort((a, b) => b.so - a.so || a.at - b.at || a.id.localeCompare(b.id));
}
function weaponFor(character) { return WEAPONS[character.save.flags?.dao] || WEAPONS[character.save.flags?.chinh_dao] || 'bich_viem_tram_dao'; }
function fireworkState(world, player, now) {
  const rows = fireworksRows(world);
  const qualified = rows.filter(row => row.so >= TAN_NIEN.minimum);
  const rank = qualified.findIndex(row => row.id === player.account.id);
  const score = player.character.save.flags.tan_nien_2027_ban;
  return { ok: true, bd: TAN_NIEN.start, gt: TAN_NIEN.start, kt: TAN_NIEN.end, mb: TAN_NIEN.sale, batDau: TAN_NIEN.start, ketThuc: TAN_NIEN.end,
    trangThai: phase(now, TAN_NIEN.start, TAN_NIEN.end), daChot: now >= TAN_NIEN.end, tong: rows.reduce((sum, row) => sum + row.so, 0),
    so: safe(score?.p), hang: rank >= 0 && rank < TAN_NIEN.top ? rank + 1 : 0, toiThieu: TAN_NIEN.minimum,
    daNhan: Boolean(state(player.character).fireworkPrize), duCanhGioi: eligibleDaily(world, player.character),
    ds: qualified.slice(0, TAN_NIEN.top).map((row, index) => ({ ten: row.character.appearance.name, so: row.so, hang: index + 1, la: row.id === player.account.id })),
    quaTop: [{ tu: 1, den: 10, ids: [weaponFor(player.character), 'danh_hieu_tan_nien_khach'] }] };
}
function fireworksPrizes(character) {
  return TAN_NIEN_PRIZES[0].items.map(line => ({ id: line.id === '$weapon' ? weaponFor(character) : line.id, n: line.n }));
}

// The public client describes weapon/title prizes but does not ship production
// rank-specific server tables. This server publishes and delivers the table above.
export async function settleTanNienPrizes(world, now = stamp(world), force = false) {
  if (now < TAN_NIEN.end || typeof world.store?.transaction !== 'function') return [];
  const events = context(world);
  if (!force && events.lastPrizes && now - events.lastPrizes < 30000) return [];
  events.lastPrizes = now;
  const candidates = fireworksRows(world).filter(row => row.so >= TAN_NIEN.minimum).slice(0, TAN_NIEN.top);
  if (!candidates.some(row => !row.character.save.flags?._independentEvents?.fireworkPrize)) return [];
  const updated = await world.store.transaction(draft => {
    const ranked = Object.entries(draft.characters).map(([id, character]) => ({ id, character, score: character.save?.flags?.tan_nien_2027_ban }))
      .filter(row => safe(row.score?.p) >= TAN_NIEN.minimum)
      .sort((a, b) => b.score.p - a.score.p || safe(a.score.t) - safe(b.score.t) || a.id.localeCompare(b.id)).slice(0, TAN_NIEN.top);
    const changed = [];
    for (let index = 0; index < ranked.length; index += 1) {
      const row = ranked[index];
      if (row.character.save.flags?._independentEvents?.fireworkPrize) continue;
      const online = [...(world.players || [])].map(([, player]) => player).find(player => player.account.id === row.id);
      const character = clone(online?.dirty ? online.character : row.character);
      const current = state(character);
      if (current.fireworkPrize) continue;
      const prizes = current.fireworkPrizePending?.items || fireworksPrizes(character);
      try {
        grant(world, character, prizes);
        current.fireworkPrize = { event: 'tan_nien_2027', rank: index + 1, at: now, items: prizes };
        delete current.fireworkPrizePending;
      } catch (error) {
        current.fireworkPrizePending = { event: 'tan_nien_2027', rank: index + 1, items: prizes, why: error.message };
      }
      draft.characters[row.id] = character;
      changed.push({ id: row.id, character, awarded: Boolean(current.fireworkPrize) });
    }
    return changed;
  });
  for (const row of updated) {
    synchronize(world, row.id, row.character);
    for (const [socket, player] of world.players || []) if (player.account.id === row.id && socket.readyState === 1) world.sendState(socket, player, row.awarded ? 'tan_nien_prize' : 'tan_nien_prize_pending');
  }
  return updated.map(({ id, awarded }) => ({ id, awarded }));
}

function requireVendor(world, character, id) {
  if (typeof world.assertNpcRange === 'function') { world.assertNpcRange(character, id); return; }
  const npc = world.data.maps[character.mapId]?.props?.find(prop => prop.type === 'npc' && prop.id === id);
  if (!npc) fail('Không có người giao dịch này trên bản đồ.');
  const x = npc.tx * 32 + 16;
  const y = npc.ty * 32 + 28;
  if (Math.hypot(character.x - x, character.y - y) > Math.max(64, (npc.r || 46) + 24)) fail('Cần đứng gần người giao dịch.');
}

async function dailyCheckin(world, player, now) {
  return change(world, player, character => {
    const save = character.save;
    if (!eligibleDaily(world, character)) fail('Cần đạt Luyện Khí tầng 7 mới điểm danh được.');
    const previous = object(save.flags.phuc_loi_diem_danh) ? save.flags.phuc_loi_diem_danh : {};
    const day = vietnamDay(now);
    if (previous.ngay === day) fail('Hôm nay đã điểm danh rồi.');
    if (save.flags.dai_hoi_ngay !== day) fail('Hôm nay cần dự một kỳ Đại Hội Tu Tiên (vào đài ít nhất một trận) mới điểm danh được.');
    const total = safe(previous.tong);
    const rewardDay = total % 30 + 1;
    const prizes = REWARDS[rewardDay - 1].map(([id, n]) => ({ id, n }));
    grant(world, character, prizes, true);
    save.flags.phuc_loi_diem_danh = { ngay: day, tong: total + 1 };
    return { ok: true, ngay: rewardDay, tong: total + 1, qua: prizes };
  });
}
async function exchange(world, player, packet) {
  return change(world, player, character => {
    const id = packet.id;
    const amount = count(packet.n);
    const price = EXCHANGE[id];
    const item = world.data.items[id];
    if (!price || !item) fail('Không có món ấy ở quầy Đại Hội.');
    requireVendor(world, character, 'chap_su_dai_hoi');
    if (item.requireGender && item.requireGender !== character.appearance.gender) fail('Trang bị không hợp giới tính.');
    if (item.slot && (amount > 1 || character.save.bag[id] > 0 || Object.values(character.save.equipment).includes(id))) fail('Trang bị chỉ đổi từng món chưa sở hữu.');
    const points = safe(character.save.flags.dai_hoi_diem);
    if (points < price * amount) fail('Không đủ Điểm Đại Hội.');
    grant(world, character, [{ id, n: amount }], true);
    character.save.flags.dai_hoi_diem = points - price * amount;
    return { ok: true, id, n: amount, gia: price * amount, con: points - price * amount, diem: points - price * amount };
  });
}
async function buyFireworks(world, player, packet, now) {
  return change(world, player, character => {
    const prior = remembered(character, packet, now);
    if (prior) return prior;
    if (now < TAN_NIEN.sale || now >= TAN_NIEN.end) fail('Chưa tới thời gian bán Pháo Hoa Tân Niên.');
    const amount = count(packet.n, 10);
    if (![1, 10].includes(amount)) fail('Chỉ mua 1 hoặc 10 quả pháo mỗi lượt.');
    requireVendor(world, character, 'ba_hang_com');
    if (character.save.stones < amount * TAN_NIEN.price) fail('Không đủ Linh Thạch.');
    grant(world, character, [{ id: TAN_NIEN.item, n: amount }]);
    character.save.stones -= amount * TAN_NIEN.price;
    const value = { ok: true, n: amount, con: character.save.bag[TAN_NIEN.item] };
    remember(character, packet, now, value);
    return value;
  });
}
async function fireFireworks(world, socket, player, packet, now) {
  const recipients = [...world.players.entries()].filter(([peer, other]) => peer.readyState === 1 && other.character?.mapId === player.character.mapId && eligibleDaily(world, other.character) && Math.hypot(other.character.x - player.character.x, other.character.y - player.character.y) <= EVENT_RULES.fireworkRadius);
  const result = await change(world, player, (character, draft) => {
    const prior = remembered(character, packet, now);
    if (prior) return { ...prior, replayed: true };
    if (now < TAN_NIEN.start || now >= TAN_NIEN.end) fail('Pháo Hoa chỉ bắn được trong giờ Tân Niên đã công bố.');
    const amount = count(packet.n, 10);
    if (![1, 10].includes(amount)) fail('Chỉ bắn 1 hoặc 10 quả pháo mỗi lượt.');
    if (character.hp <= 0) fail('Cần hồi phục trước khi bắn pháo.');
    const events = state(character);
    if (events.lastFirework && now - events.lastFirework < EVENT_RULES.fireworkCooldown) fail('Pháo còn đang nổ, hãy chờ 3 giây.');
    if (safe(character.save.bag[TAN_NIEN.item]) < amount) fail('Không đủ Pháo Hoa trong túi.');
    character.save.bag[TAN_NIEN.item] -= amount;
    if (!character.save.bag[TAN_NIEN.item]) delete character.save.bag[TAN_NIEN.item];
    character.save.bound[TAN_NIEN.item] = Math.max(0, safe(character.save.bound[TAN_NIEN.item]) - amount);
    const score = object(character.save.flags.tan_nien_2027_ban) ? character.save.flags.tan_nien_2027_ban : { p: 0, t: now };
    score.p = safe(score.p) + amount; score.t = now;
    character.save.flags.tan_nien_2027_ban = score;
    events.lastFirework = now;
    const ds = [];
    const credited = new Set();
    for (const [, recipient] of recipients) {
      const id = recipient.account.id;
      if (credited.has(id)) continue;
      credited.add(id);
      const receiver = id === player.account.id ? character : clone(draft.characters[id] || recipient.character);
      state(receiver);
      grant(world, receiver, [{ id: 'linh_thach', n: EVENT_RULES.fireworkStones * amount }]);
      if (id !== player.account.id) draft.characters[id] = receiver;
      ds.push({ id, x: receiver.x, y: receiver.y, n: amount, lt: EVENT_RULES.fireworkStones * amount });
    }
    const value = { ok: true, n: amount, m: 0, ds, p: score.p, con: safe(character.save.bag[TAN_NIEN.item]) };
    remember(character, packet, now, value);
    return value;
  });
  if (!result.replayed) {
    for (const [peer, other] of recipients) {
      const saved = world.store?.state?.characters?.[other.account.id];
      if (saved) { synchronize(world, other.account.id, saved); other.character = clone(saved); }
      world.sendState(peer, other, 'tan_nien_loot');
    }
    world.broadcast(player.character.mapId, { op: 'act', k: 'phao_hoa', id: player.account.id, x: player.character.x, y: player.character.y, n: result.n, m: result.m, ds: result.ds }, socket, player.account.id);
  }
  return result;
}

async function transfer(world, socket, player, mapId, position) {
  if (!world.data.maps[mapId]) fail('Bản đồ Đại Hội chưa có dữ liệu.');
  const character = player.character;
  world.broadcast(character.mapId, { op: 'leave', id: player.account.id }, socket, player.account.id);
  character.mapId = mapId;
  Object.assign(character, position || world.spawn(mapId));
  player.epoch += 1;
  player.lastMove = stamp(world);
  await world.save(player);
  world.sendMap(socket, player);
}
function botPacket(match) {
  return { id: match.botId, name: match.name, cfg: match.appearance, realm: match.realm,
    pos: { id: match.botId, x: match.x, y: match.y, dir: 1, st: 'idle', hp: match.hp, hm: match.maxHp, mp: 100, sp: 30, bp: 50, dn: 0 } };
}
async function startMatch(world, socket, player, now) {
  const events = state(player.character);
  const saved = events.tournament;
  if (context(world).matches.has(player.account.id)) return;
  const stats = getCharacterStats(world, player);
  const match = { id: `${saved.slot}:${player.account.id}`, botId: `training:${player.account.id}`, name: 'Đạo hữu đối luyện',
    appearance: { ...clone(player.character.appearance), name: 'Đạo hữu đối luyện' }, realm: player.character.save.realm,
    hp: stats.hpMax, maxHp: stats.hpMax, begins: now + CLOCK.countdown, ends: now + CLOCK.countdown + CLOCK.round,
    lastAttack: 0, lastBotAttack: 0, participated: false };
  context(world).matches.set(player.account.id, match);
  saved.status = 'DANG_DAU';
  saved.matchId = match.id;
  await transfer(world, socket, player, 'dai_hoi_dau');
  match.x = player.character.x + 64;
  match.y = player.character.y;
  world.send(socket, { op: 'join', ...botPacket(match) });
  sendTournament(world, socket, player, now, 'Đại Hội máy chủ độc lập đang dùng đối thủ mô phỏng.');
}
async function finishMatch(world, socket, player, won, now, reason = '') {
  const match = context(world).matches.get(player.account.id);
  const saved = state(player.character).tournament;
  if (!match || ['VO_DICH', 'BI_LOAI'].includes(saved.status)) return;
  const result = await change(world, player, character => {
    const tournament = state(character).tournament;
    if (['VO_DICH', 'BI_LOAI'].includes(tournament.status)) return null;
    tournament.status = won ? 'VO_DICH' : 'BI_LOAI'; tournament.won = won; tournament.finished = now;
    let prizes = [];
    if (won) {
      const bracket = tournament.bracket;
      prizes = [{ id: 'linh_thach', n: bracket === 'truc_co' ? 100 : 50 }];
      const champion = bracket === 'truc_co' ? [{ id: 'linh_thach', n: 1000 }, { id: 'yeu_dan_cap_4', n: 1 }, { id: 'luc_tinh_thach', n: 20 }, { id: 'yeu_dan_cap_1', n: 3 }, { id: 'linh_lang_tan_do', n: 1, khoa: true, moiKy: true }] : [{ id: 'linh_thach', n: 500 }, { id: 'yeu_dan_cap_3', n: 1 }, { id: 'truc_co_thao', n: 2 }, { id: 'dia_linh_qua', n: 2 }];
      const priorChampion = character.save.flags.dai_hoi_vo_dich_ngay === vietnamDay(now);
      prizes.push(...champion.filter(line => !priorChampion || line.id === 'linh_thach' || line.moiKy));
      grant(world, character, prizes);
      character.save.flags.dai_hoi_diem = safe(character.save.flags.dai_hoi_diem) + 1;
      character.save.flags.dai_hoi_vo_dich_ngay = vietnamDay(now);
    }
    return prizes;
  });
  context(world).matches.delete(player.account.id);
  world.send(socket, { op: 'leave', id: match.botId });
  const point = state(player.character).tournament;
  const stats = getCharacterStats(world, player);
  player.character.hp = stats.hpMax;
  await transfer(world, socket, player, point.returnMap || 'tan_vien', point.returnPosition);
  world.sendState(socket, player, 'dai_hoi_result');
  sendTournament(world, socket, player, now, reason || (won ? 'Đã thắng trận đối luyện và nhận phần thưởng Đại Hội.' : 'Đã kết thúc trận Đại Hội.'));
  return result;
}

export async function recordEventParticipation(world, socket, player, detail) {
  const now = stamp(world);
  if (detail?.kind === 'daihoi-match') {
    const match = context(world).matches.get(player.account.id);
    if (!match || now < match.begins || now > match.ends || !detail.combat) return false;
    if (match.participated) return true;
    await change(world, player, character => {
      character.save.flags.dai_hoi_ngay = vietnamDay(now);
      const events = state(character);
      events.tournament.participated = true;
      events.tournament.participatedDay = vietnamDay(now);
    });
    match.participated = true;
    world.sendState(socket, player, 'dai_hoi_participation');
    return true;
  }
  if (detail?.kind === 'boss-kill') {
    const map = world.mapState(player.character.mapId, player);
    const mob = map?.mobs.get(detail.id);
    const definition = mob && world.data.enemies[mob.t];
    if (!mob?.d || !(definition?.boss || definition?.isBoss || /^boss_/.test(mob.t))) return false;
    const key = `${player.character.mapId}:${mob.id}:${mob.respawnAt}`;
    const credited = await change(world, player, character => {
      const boss = state(character).boss;
      if (boss.credited.includes(key)) return false;
      boss.credited.push(key); boss.credited = boss.credited.slice(-128);
      boss.kills = safe(boss.kills) + 1;
      boss.day = vietnamDay(now);
      character.save.flags.independent_boss_kills = boss.kills;
      return true;
    });
    if (credited) world.sendState(socket, player, 'boss_participation');
    return credited;
  }
  return false;
}
export async function damageArenaOpponent(world, socket, player, damage, targetId) {
  const match = context(world).matches.get(player.account.id);
  if (!match) return false;
  const now = stamp(world);
  if (now < match.begins || now >= match.ends || player.character.hp <= 0) return true;
  if (targetId && String(targetId) !== match.botId) return true;
  if (Math.hypot(player.character.x - match.x, player.character.y - match.y) > getCharacterStats(world, player).reach + 40) return true;
  if (!Number.isFinite(damage) || damage <= 0) return true;
  match.hp = Math.max(0, match.hp - Math.min(1000000, Math.round(damage)));
  world.send(socket, { op: 'hit', pl: true, id: match.botId, by: player.account.id, dmg: damage, hp: match.hp });
  await recordEventParticipation(world, socket, player, { kind: 'daihoi-match', combat: true });
  world.send(socket, { op: 'snap', t: now, p: [botPacket(match).pos], e: [] });
  if (match.hp <= 0) await finishMatch(world, socket, player, true, now);
  return true;
}
async function arenaPacket(world, socket, player, packet, now) {
  const schedule = tournamentSchedule(now);
  const saved = state(player.character).tournament;
  if (packet.act === 'xem' || packet.act === 'nhanh') { sendTournament(world, socket, player, now); return; }
  if (packet.act === 'ghi_danh') {
    if (schedule.giaiDoan !== 'DANG_KY') fail('Ngoài giờ ghi danh Đại Hội.');
    const bracket = tournamentBracket(player.character.save.realm, schedule);
    await change(world, player, (character, draft) => {
      const events = state(character);
      if (events.tournament.slot === schedule.id && events.tournament.status !== 'HUY') fail('Đã ghi danh hoặc hoàn tất kỳ này.');
      const registered = Object.values(draft.characters).filter(other => {
        const tournament = other.save?.flags?._independentEvents?.tournament;
        return tournament?.slot === schedule.id && tournament.bracket === bracket && tournament.status !== 'HUY';
      }).length;
      if (registered >= (bracket === 'truc_co' ? 384 : 256)) fail('Bảng Đại Hội đã đủ người ghi danh.');
      events.tournament = { slot: schedule.id, bracket, status: 'GHI_DANH', registered: now, returnMap: character.mapId, returnPosition: { x: character.x, y: character.y } };
    });
    sendTournament(world, socket, player, now);
    return;
  }
  if (packet.act === 'huy') {
    if (schedule.giaiDoan !== 'DANG_KY' || saved.slot !== schedule.id || saved.status !== 'GHI_DANH') fail('Đã chốt sổ, không thể rút ghi danh.');
    await change(world, player, character => { state(character).tournament.status = 'HUY'; });
    sendTournament(world, socket, player, now);
    return;
  }
  if (packet.act === 'roi') {
    if (context(world).matches.has(player.account.id)) await finishMatch(world, socket, player, false, now, 'Đã rời trận Đại Hội.');
    else if (['dai_hoi_dau', 'dai_hoi_cho', 'dai_hoi_doi'].includes(player.character.mapId)) await transfer(world, socket, player, saved.returnMap || 'tan_vien', saved.returnPosition);
    sendTournament(world, socket, player, now);
    return;
  }
  if (packet.act === 'to_cao') {
    await change(world, player, character => { const events = state(character); events.reports ||= []; events.reports.push({ at: now, target: String(packet.tran || '').slice(0, 120) }); events.reports = events.reports.slice(-20); });
    sendTournament(world, socket, player, now, 'Đã lưu báo cáo trên máy chủ độc lập.');
    return;
  }
  if (packet.act === 'xem_tran') { sendTournament(world, socket, player, now, 'Máy chủ độc lập hiện hỗ trợ trực tiếp trận đối luyện của nhân vật.'); return; }
  fail('Thao tác Đại Hội không hợp lệ.');
}

export async function handleEvent(world, socket, player, packet) {
  if (!player?.character) return false;
  const now = stamp(world);
  if (packet.op === 'attack' && context(world).matches.has(player.account.id)) {
    const match = context(world).matches.get(player.account.id);
    if (now - match.lastAttack < EVENT_RULES.baseAttackMs) return true;
    match.lastAttack = now;
    await damageArenaOpponent(world, socket, player, getCharacterStats(world, player).atk, packet.targetId);
    return true;
  }
  if (packet.op === 'daihoi') {
    try { await arenaPacket(world, socket, player, packet, now); }
    catch (error) { sendTournament(world, socket, player, now, error.message); }
    return true;
  }
  if (packet.op !== 'cmd' || !COMMANDS.has(packet.cmd)) return false;
  try {
    state(player.character);
    let result;
    if (packet.cmd === 'phucloi.diemdanh') result = await dailyCheckin(world, player, now);
    else if (packet.cmd === 'sukien.xem') result = { ok: true, hacThi: legacyBoard(world, player, 'hacThi', now), vanTieu: legacyBoard(world, player, 'vanTieu', now) };
    else if (packet.cmd === 'tanNien.xem') { await settleTanNienPrizes(world, now, true); result = fireworkState(world, player, now); }
    else if (packet.cmd === 'tanNien.mua') result = await buyFireworks(world, player, packet, now);
    else if (packet.cmd === 'tanNien.ban') result = await fireFireworks(world, socket, player, packet, now);
    else result = await exchange(world, player, packet);
    if (result.ok && !['sukien.xem', 'tanNien.xem'].includes(packet.cmd)) world.sendState(socket, player, packet.cmd);
    ack(world, socket, packet, result);
  } catch (error) { ack(world, socket, packet, { ok: false, why: error.message }); }
  return true;
}
export async function bootstrapEvent(world, socket, player) {
  if (!player?.character) return;
  await settleTanNienPrizes(world, stamp(world));
  const saved = state(player.character).tournament;
  const now = stamp(world);
  const match = context(world).matches.get(player.account.id);
  if (match && now < match.ends) world.send(socket, { op: 'join', ...botPacket(match) });
  else if (match) await finishMatch(world, socket, player, false, now, 'Đã hết giờ trận Đại Hội.');
  else if (saved.status === 'DANG_DAU' || saved.slot && saved.slot !== tournamentSchedule(now).id && ['dai_hoi_dau', 'dai_hoi_cho', 'dai_hoi_doi'].includes(player.character.mapId)) {
    await change(world, player, character => { state(character).tournament.status = 'BI_LOAI'; });
    await transfer(world, socket, player, saved.returnMap || 'tan_vien', saved.returnPosition);
    world.sendState(socket, player, 'dai_hoi_recovery');
  }
  sendTournament(world, socket, player, now);
}
export async function tickEvent(world, now = stamp(world)) {
  await settleTanNienPrizes(world, now);
  const stateWorld = context(world);
  const elapsed = Math.min(0.25, Math.max(0, (now - (stateWorld.lastTick || now)) / 1000));
  stateWorld.lastTick = now;
  for (const [socket, player] of world.players || []) {
    if (!player.character || socket.readyState !== 1 || stateWorld.busy.has(player.account.id)) continue;
    stateWorld.busy.add(player.account.id);
    try {
      const saved = state(player.character).tournament;
      const schedule = tournamentSchedule(now);
      const match = stateWorld.matches.get(player.account.id);
      if (match) {
        if (player.character.mapId !== 'dai_hoi_dau') { await finishMatch(world, socket, player, false, now, 'Đã rời đấu trường.'); continue; }
        if (now >= match.ends) { await finishMatch(world, socket, player, false, now, 'Đã hết giờ trận đối luyện.'); continue; }
        if (now < match.begins) continue;
        const dx = player.character.x - match.x;
        const dy = player.character.y - match.y;
        const distance = Math.hypot(dx, dy);
        if (distance > EVENT_RULES.botReach) {
          const step = Math.min(distance - EVENT_RULES.botReach, EVENT_RULES.botSpeed * elapsed);
          const x = match.x + dx / distance * step;
          const y = match.y + dy / distance * step;
          if (world.walkable('dai_hoi_dau', x, y)) { match.x = x; match.y = y; }
        } else if (now - match.lastBotAttack >= EVENT_RULES.botAttackMs) {
          match.lastBotAttack = now;
          const damage = typeof world.modifyIncomingDamage === 'function' ? world.modifyIncomingDamage(player, EVENT_RULES.botDamage, now) : EVENT_RULES.botDamage;
          player.character.hp = Math.max(0, player.character.hp - damage);
          player.dirty = true;
          world.send(socket, { op: 'hurt', hp: player.character.hp, mp: player.character.mp, bp: player.character.bp, dmg: damage });
          await recordEventParticipation(world, socket, player, { kind: 'daihoi-match', combat: true });
          if (player.character.hp <= 0) { await finishMatch(world, socket, player, false, now, 'Đã thua trận đối luyện.'); continue; }
        }
        world.send(socket, { op: 'snap', t: now, p: [botPacket(match).pos], e: [] });
      } else if (saved.slot && saved.slot !== schedule.id && ['GHI_DANH', 'CHO'].includes(saved.status)) {
        await change(world, player, character => { state(character).tournament.status = 'BI_LOAI'; });
        if (['dai_hoi_cho', 'dai_hoi_dau', 'dai_hoi_doi'].includes(player.character.mapId)) await transfer(world, socket, player, saved.returnMap || 'tan_vien', saved.returnPosition);
        sendTournament(world, socket, player, now, 'Kỳ Đại Hội đã kết thúc.');
      } else if (saved.slot === schedule.id && ['GHI_DANH', 'CHO'].includes(saved.status)) {
        if (schedule.giaiDoan === 'PHONG_CHO' && saved.status === 'GHI_DANH') {
          saved.status = 'CHO'; await transfer(world, socket, player, 'dai_hoi_cho'); sendTournament(world, socket, player, now);
        } else if (schedule.giaiDoan === 'DANG_DAU') await startMatch(world, socket, player, now);
      }
    } finally { stateWorld.busy.delete(player.account.id); }
  }
}
