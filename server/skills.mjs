import { getCharacterStats } from './economy.mjs';

/* Independent skill rules use public skill geometry and timing. Masked production
   coefficients are replaced by these explicit server rules, never presented as recovered. */
export const SKILL_RULES = Object.freeze({ power: 10, thunderCoefficient: 1.6, minimumCastGapMs: 150,
  maxTargets: 12, healFraction: 0.25, shieldFraction: 0.25, slowMultiplier: 0.5,
  dotCoefficient: 0.15, meditateHp: 5, meditateMp: 6, meditateSp: 4, meditateBp: 3,
  meditateExp: 8, reviveWaitMs: 1200, reviveShieldMs: 3000, maxSpotRevives: 3 });

const own = (object, key) => Boolean(object && Object.hasOwn(object, key));
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const positive = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const cap = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));


// Public triggers/timings are preserved; these coefficients replace masked values
// with independent, explicit rules. They are not recovered production formulas.
export const PASSIVE_RULES = Object.freeze({ defense: 10, manaFraction: .08,
  lowHealth: .4, heartReduction: .25, dodgeChance: .05, dodgeHeal: .03,
  swordBonus: .5, controlReduction: .35, fireChance: .15, earthShield: .15,
  killRecovery: .04, idleDiscount: .2, heavyThreshold: .2, heavyReduction: .35,
  supportFraction: .04, supportBelow: .8 });
function selectedPassives(world, player) {
  const selected = player.character.save.flags?.bi_dong_chon;
  const ids = Array.isArray(selected) ? selected : Object.keys(world.data.passives).filter(id => !lockReason(world, player, world.data.passives[id])).slice(0, 5);
  return ids.filter(id => own(world.data.passives, id) && !lockReason(world, player, world.data.passives[id])).slice(0, 5);
}
function hasPassive(world, player, id) { return selectedPassives(world, player).includes(id); }
function passiveProc(world, player, id, now, cooldown = true) {
  if (!hasPassive(world, player, id) || player.character.hp <= 0) return false;
  const def = world.data.passives[id], current = state(player), key = 'passive:' + id;
  if (cooldown && finite(current.cooldowns[key]) > now || player.character.sp < def.sp) return false;
  player.character.sp -= def.sp;
  if (cooldown) current.cooldowns[key] = now + positive(def.cooldown, 0) * 1000;
  player.dirty = true;
  return true;
}
function passiveFx(world, player, id, values = {}) {
  const c = player.character;
  world.broadcast(c.mapId, { op: 'act', id: player.account.id, k: 'bi_dong', s: id, x: c.x, y: c.y, ...values }, null, player.account.id);
}
export function passiveMovementMultiplier(world, player) {
  return player.character && hasPassive(world, player, 'phong_hanh') ? 1.05 : 1;
}
export function recordSkillDodge(world, player, now = Date.now()) {
  const c = player.character, current = state(player);
  if (c.hp < caps(world, player).hp && passiveProc(world, player, 'phong_hanh', now)) {
    const heal = Math.max(1, Math.round(caps(world, player).hp * PASSIVE_RULES.dodgeHeal));
    current.pendingHeal = finite(current.pendingHeal) + heal;
    passiveFx(world, player, 'phong_hanh', { g: heal });
  }
}
// Numeric synchronous contract: changes SP/cooldowns/shield, never subtracts HP.
// Healing is deferred until tickSkills, after the caller applies returned damage.
export function modifyIncomingSkillDamage(world, player, amount, now = Date.now()) {
  const c = player.character, current = state(player), maximum = caps(world, player);
  if (c.hp <= 0 || !(amount > 0)) return 0;
  if (hasPassive(world, player, 'phong_hanh') && (world.random ? world.random() : Math.random()) < PASSIVE_RULES.dodgeChance) {
    recordSkillDodge(world, player, now); return 0;
  }
  let damage = absorbSkillDamage(player, amount, now);
  if (!(damage > 0)) return 0;
  if (current.hoTamUntil > now && hasPassive(world, player, 'ho_tam')) damage *= 1 - PASSIVE_RULES.heartReduction;
  if (damage >= maximum.hp * PASSIVE_RULES.heavyThreshold && hasPassive(world, player, 'ma_khi')) {
    if (current.maKhiUntil > now && passiveProc(world, player, 'ma_khi', now, false)) {
      damage *= 1 - PASSIVE_RULES.heavyReduction; passiveFx(world, player, 'ma_khi');
    }
    current.maKhiUntil = now + world.data.passives.ma_khi.window * 1000;
  }
  if (passiveProc(world, player, 'kim_quang_chao', now)) {
    const block = Math.min(damage, PASSIVE_RULES.defense); damage -= block;
    passiveFx(world, player, 'kim_quang_chao', { w: block });
  } else if (passiveProc(world, player, 'moc_xuan', now)) {
    current.pendingHeal = finite(current.pendingHeal) + PASSIVE_RULES.defense;
    passiveFx(world, player, 'moc_xuan', { g: PASSIVE_RULES.defense });
  }
  damage = Math.max(0, Math.round(damage));
  if (c.hp - damage > 0 && c.hp - damage < maximum.hp * PASSIVE_RULES.lowHealth && passiveProc(world, player, 'ho_tam', now)) {
    current.hoTamUntil = now + world.data.passives.ho_tam.time * 1000;
    passiveFx(world, player, 'ho_tam');
  }
  return damage;
}
export function modifyOutgoingSkillDamage(world, player, target, amount, now = Date.now(), kind = 'basic') {
  const c = player.character, current = state(player);
  let damage = Math.max(0, Math.round(amount));
  if (kind === 'basic') {
    const sword = Object.values(c.save.equipment || {}).some(id => typeof id === 'string' && /kiem/.test(id));
    if (sword && hasPassive(world, player, 'kiem_y')) {
      if (now - finite(current.lastBasicAt) > 3000) current.comboCount = 0;
      current.lastBasicAt = now; current.comboCount = finite(current.comboCount) + 1;
      if (current.comboCount >= 4 && passiveProc(world, player, 'kiem_y', now, false)) {
        damage = Math.round(damage * (1 + PASSIVE_RULES.swordBonus)); current.comboCount = 0;
        passiveFx(world, player, 'kiem_y');
      }
    } else current.comboCount = 0;
  }
  if (target && !target.d && target.hp > 0 && damage >= target.hp && hasPassive(world, player, 'moc_sinh')) {
    current.pendingKills ||= new Set(); current.pendingKills.add(target);
  }
  return damage;
}
function sameGroup(world, a, b) {
  if (a === b) return true;
  if (world.areAllies) return world.areAllies(a, b);
  const ac = a.character, bc = b.character;
  const partyA = a.partyId || ac.save.partyId, partyB = b.partyId || bc.save.partyId;
  const sectA = ac.save.sect?.id, sectB = bc.save.sect?.id;
  return Boolean(partyA && partyA === partyB || sectA && sectA === sectB);
}
function tickPassives(world, player, now) {
  const c = player.character, current = state(player), maximum = caps(world, player);
  if (c.hp <= 0) { current.pendingHeal = 0; current.pendingKills?.clear(); return; }
  let changed = false;
  if (current.pendingHeal > 0) { c.hp = Math.min(maximum.hp, c.hp + current.pendingHeal); current.pendingHeal = 0; changed = true; }
  for (const target of current.pendingKills || []) {
    current.pendingKills.delete(target);
    if (target.d && (c.hp < maximum.hp || c.mp < maximum.mp) && passiveProc(world, player, 'moc_sinh', now, false)) {
      c.hp = Math.min(maximum.hp, c.hp + Math.round(maximum.hp * PASSIVE_RULES.killRecovery));
      c.mp = Math.min(maximum.mp, c.mp + Math.round(maximum.mp * PASSIVE_RULES.killRecovery));
      passiveFx(world, player, 'moc_sinh'); changed = true;
    }
  }
  const timers = current.passiveTimers ||= {};
  if (hasPassive(world, player, 'tu_linh')) {
    timers.tu_linh ??= now;
    if (now - timers.tu_linh >= 5000 && c.mp < maximum.mp && passiveProc(world, player, 'tu_linh', now, false)) {
      c.mp = Math.min(maximum.mp, c.mp + Math.round(maximum.mp * PASSIVE_RULES.manaFraction));
      timers.tu_linh = now; passiveFx(world, player, 'tu_linh'); changed = true;
    }
  } else delete timers.tu_linh;
  if (!current.stillPoint || current.stillPoint.mapId !== c.mapId || dist(current.stillPoint, c) > .5) {
    current.stillPoint = { x: c.x, y: c.y, mapId: c.mapId }; current.stillSince = now;
  }
  const earth = Math.round(maximum.hp * PASSIVE_RULES.earthShield);
  if (now - current.stillSince >= 2000 && !(current.shield?.until > now && current.shield.hp >= earth) && passiveProc(world, player, 'tho_thuan', now)) {
    current.shield = { hp: earth, max: earth, until: now + 8000, kind: 'tho_thuan' }; passiveFx(world, player, 'tho_thuan', { w: earth }); changed = true;
  }
  for (const [kind, effect] of Object.entries(player.skillEffects || current.effects || {})) {
    if (!effect || effect.bangTamReduced || effect.until <= now || !['slow','root','stun'].includes(effect.kind || kind)) continue;
    if (finite(current.cooldowns['passive:bang_tam']) > now && hasPassive(world, player, 'bang_tam') || passiveProc(world, player, 'bang_tam', now)) {
      effect.until = now + (effect.until - now) * (1 - PASSIVE_RULES.controlReduction); effect.bangTamReduced = true; changed = true;
    }
  }
  for (const id of ['cat_tuong', 'thao_duoc']) {
    if (!hasPassive(world, player, id) || finite(current.cooldowns['passive:' + id]) > now) continue;
    const def = world.data.passives[id], stat = def.stat;
    const candidates = [...world.players.values()].filter(other => other.character?.hp > 0 && other.character.mapId === c.mapId && sameGroup(world, player, other) && dist(c, other.character) <= def.range * 32 && (other === player || world.mapState(c.mapId, other) === world.mapState(c.mapId, player)) && other.character[stat] < caps(world, other)[stat] * PASSIVE_RULES.supportBelow).slice(0, def.maxTargets);
    if (candidates.length && passiveProc(world, player, id, now)) {
      for (const other of candidates) {
        const max = caps(world, other)[stat]; other.character[stat] = Math.min(max, other.character[stat] + Math.round(max * PASSIVE_RULES.supportFraction)); other.dirty = true;
        const socket = socketFor(world, other); if (socket) world.sendState(socket, other, 'passive');
      }
      passiveFx(world, player, id); changed = true;
    }
  }
  if (changed) { player.dirty = true; const socket = socketFor(world, player); if (socket) world.sendState(socket, player, 'passive'); }
}

function state(player) {
  const save = player.character.save;
  save.flags ||= {};
  const flags = save.flags;
  if (!flags.independent_skill_cds || typeof flags.independent_skill_cds !== 'object' || Array.isArray(flags.independent_skill_cds)) flags.independent_skill_cds = {};
  player.skillState ||= { effects: {}, buffs: {}, cooldowns: flags.independent_skill_cds, busyUntil: 0, lastTick: Date.now(), lastHp: player.character.hp };
  player.skillState.cooldowns = flags.independent_skill_cds;
  return player.skillState;
}
function realm(world, player) {
  return world.data.realms.find(entry => entry.id === player.character.save.realm) || world.data.realms[0];
}
function caps(world, player) {
  const stats = getCharacterStats(world, player);
  return { hp: positive(stats.hpMax, 100), mp: positive(stats.mpMax, 100), sp: positive(stats.spMax, 30), bp: positive(stats.bpMax, 50) };
}
function realmIndex(world, id) { return world.data.realms.findIndex(entry => entry.id === id); }
function ownsBook(player, definition) {
  const save = player.character.save;
  return [definition.book, definition.legacyBook].filter(Boolean).some(book =>
    Number(save.bag?.[book] || 0) > 0 || Object.values(save.equipment || {}).includes(book));
}
function definitionFor(world, id) {
  if (id === 'loi_chuong') {
    const thunder = world.data.config?.THUNDER || {};
    return { id, book: 'bi_tich_loi_chuong', name: 'Lôi Chưởng', shape: 'ground',
      cooldown: positive(thunder.COOLDOWN, 5), cast: positive(thunder.CAST, 0.34), mp: positive(thunder.MP_COST, 14),
      sp: positive(thunder.SP_COST, 6), range: positive(thunder.RANGE, 96), blastR: positive(thunder.RADIUS, 30),
      coef: SKILL_RULES.thunderCoefficient, maxTargets: 5 };
  }
  return own(world.data.skills, id) ? world.data.skills[id] : null;
}
function lockReason(world, player, definition) {
  if (!definition || !ownsBook(player, definition)) return 'Chưa có bí tịch của kỹ năng này.';
  if (definition.requireRealm && realmIndex(world, player.character.save.realm) < realmIndex(world, definition.requireRealm)) return 'Cảnh giới chưa đủ để dùng kỹ năng này.';
  if (definition.canVuKhi && !definition.canVuKhi.some(id => (player.character.save.bag?.[id] || 0) > 0 || Object.values(player.character.save.equipment || {}).includes(id))) return 'Chưa có pháp khí cần thiết.';
  return '';
}
function lineOfSight(world, mapId, from, to) {
  const steps = Math.ceil(dist(from, to) / 8);
  for (let index = 1; index < steps; index++) {
    const share = index / steps;
    if (!world.walkable(mapId, from.x + (to.x - from.x) * share, from.y + (to.y - from.y) * share)) return false;
  }
  return true;
}
function result(world, socket, id, ok, why = '', count = 0) {
  world.send(socket, { op: 'skill_res', s: id, ok: ok ? 1 : 0, n: count, why });
  if (!ok && why) world.send(socket, { op: 'ack', rid: null, ok: false, why });
}
function socketFor(world, player) { return [...world.players].find(([, candidate]) => candidate === player)?.[0]; }
function act(world, player, id, point, target) {
  const c = player.character;
  world.broadcast(c.mapId, { op: 'act', id: player.account.id, k: id === 'loi_chuong' ? 'thunder' : 'spell', s: id,
    x: c.x, y: c.y, dir: c.dir || 0, ax: point.x, ay: point.y, t: target ? ['e', target.id] : null }, null, player.account.id);
}
function targets(world, player, definition, packet) {
  const c = player.character;
  const map = world.mapState(c.mapId, player);
  const range = positive(definition.range, 100);
  let primary = map.mobs.get(packet.targetId);
  if (primary?.d) primary = null;
  const aimed = Number.isFinite(packet.hx) && Number.isFinite(packet.hy);
  let point = primary || (aimed ? { x: packet.hx, y: packet.hy } : c);
  if (definition.shape === 'self' || definition.shape === 'aura') point = c;
  if (dist(c, point) > range + 8 || !lineOfSight(world, c.mapId, c, point)) return { error: 'Mục tiêu ở quá xa hoặc bị địa hình che khuất.' };
  if (definition.playerTargetOnly) return { error: 'Kỹ năng này cần mục tiêu người chơi trong một trận giao đấu.' };
  if (definition.shape === 'self') return { point: { x: c.x, y: c.y }, victims: [] };
  if (!primary && !aimed && definition.shape !== 'aura') {
    primary = [...map.mobs.values()].filter(mob => !mob.d && mob.hp > 0 && dist(c, mob) <= range && lineOfSight(world, c.mapId, c, mob))
      .sort((a, b) => dist(c, a) - dist(c, b))[0];
    if (primary) point = primary;
  }
  const radius = positive(definition.blastR, positive(definition.hitR, 20));
  let victims = [...map.mobs.values()].filter(mob => !mob.d && mob.hp > 0 && lineOfSight(world, c.mapId, c, mob) &&
    (mob === primary || dist(mob, point) <= radius));
  if (definition.shape === 'aura') victims = victims.filter(mob => dist(c, mob) <= radius);
  victims.sort((a, b) => (a === primary ? -1 : b === primary ? 1 : dist(a, point) - dist(b, point)));
  victims = victims.slice(0, cap(Math.floor(positive(definition.maxTargets, definition.blastR > 0 ? 5 : 1)) + Number(Boolean(definition.primaryTarget)), 1, SKILL_RULES.maxTargets));
  return victims.length ? { point: { x: point.x, y: point.y }, victims } : { error: 'Không có mục tiêu hợp lệ trong tầm.' };
}
function sendStatus(world, socket, player, now) {
  const current = state(player);
  const shield = current.shield?.until > now ? current.shield : null;
  const form = current.buffs.transformation?.until > now ? current.buffs.transformation : null;
  if (!shield && !form && !current.statusWasActive) return;
  world.send(socket, { op: 'status', sh: shield?.hp || 0, shT: shield ? (shield.until - now) / 1000 : 0,
    shB: shield?.kind === 'kim_chung_trao', hn: form ? (form.until - now) / 1000 : 0,
    hi: form?.id || '', hg: shield?.hp || 0, hgm: shield?.max || 0 });
  current.statusWasActive = Boolean(shield || form);
}
function effects(definition) {
  if (Array.isArray(definition.effect)) return definition.effect;
  return definition.effect ? [definition.effect] : [];
}
function applyEffects(world, player, mob, definition, now, baseDamage) {
  mob.skillEffects ||= {};
  for (const effect of effects(definition)) {
    if (!['burn', 'wound', 'poison', 'slow', 'root', 'stun', 'fear', 'me'].includes(effect.kind)) continue;
    const random = world.random ? world.random() : Math.random();
    const chance = effect.chance === undefined ? 1 : effect.chance > 0 ? cap(effect.chance, 0, 1) : 0.25;
    if (random > chance) continue;
    let duration = cap(positive(effect.time, 2), 0.1, 30) * 1000;
    if (effect.kind === 'burn' && definition.element === 'Hỏa' && (world.random ? world.random() : Math.random()) < PASSIVE_RULES.fireChance && passiveProc(world, player, 'hoa_mach', now, false)) {
      duration += 1000; passiveFx(world, player, 'hoa_mach');
    }
    mob.skillEffects[effect.kind] = { until: now + duration, next: now + 1000, caster: player.account.id,
      damage: Math.max(1, Math.round(baseDamage * SKILL_RULES.dotCoefficient)), mult: SKILL_RULES.slowMultiplier };
  }
}
async function finishCast(world, socket, player, cast, now) {
  const definition = definitionFor(world, cast.id);
  const chosen = targets(world, player, definition, cast.packet);
  if (chosen.error) { result(world, socket, cast.id, false, chosen.error); return; }
  const c = player.character;
  const current = state(player);
  const maximum = caps(world, player);
  const power = SKILL_RULES.power;
  let count = 0;
  if (definition.shape === 'self') {
    if (definition.hoiKhi || definition.thanhChu || definition.nhapDinh) {
      const amount = definition.hoiKhi ? positive(definition.hoiKhi.goc, maximum.hp * SKILL_RULES.healFraction) : maximum.hp * SKILL_RULES.healFraction;
      c.hp = Math.min(maximum.hp, c.hp + Math.round(amount));
    }
    if (definition.hoThe || definition.thanhAn || definition.haoNhien || definition.macTruc || definition.bienHinh || !definition.hoiKhi) {
      const shield = definition.hoThe ? positive(definition.hoThe.goc, maximum.hp * SKILL_RULES.shieldFraction) : maximum.hp * SKILL_RULES.shieldFraction;
      current.shield = { hp: Math.round(shield), max: Math.round(shield), kind: definition.id, until: now + positive(definition.hoThe?.time || definition.thanhAn?.time || definition.bienHinh?.time, 6) * 1000 };
    }
    if (definition.bienHinh) current.buffs.transformation = { id: definition.id, until: now + positive(definition.bienHinh.time, 12) * 1000, attackMultiplier: 1.2 };
    count = 1;
  } else {
    const damage = Math.max(1, Math.round(power * positive(definition.coef, 1) * Math.min(3, positive(definition.shots, 1))));
    for (const mob of chosen.victims) {
      const actual = await world.damageMob(socket, player, mob, damage, { kind: 'skill' });
      if (actual !== false) count += 1;
      if (!mob.d) applyEffects(world, player, mob, definition, now, damage);
    }
    if (definition.lifesteal && count) c.hp = Math.min(maximum.hp, c.hp + Math.max(1, Math.round(maximum.hp * 0.05 * Math.min(count, 3))));
  }
  player.dirty = true;
  result(world, socket, cast.id, true, '', count);
  sendStatus(world, socket, player, now);
  world.sendState(socket, player, 'skill');
}

export async function handleSkillPacket(world, socket, player, packet) {
  if (packet.op !== 'skill') return false;
  if (!player.character) { result(world, socket, packet.skillId, false, 'Cần tạo nhân vật trước.'); return true; }
  const c = player.character;
  const definition = definitionFor(world, packet.skillId);
  const reason = lockReason(world, player, definition);
  if (reason) { result(world, socket, packet.skillId, false, reason); return true; }
  const now = Date.now(); const current = state(player);
  if (c.hp <= 0 || !skillMobControl(player, now).canAttack) { result(world, socket, packet.skillId, false, 'Hiện không thể thi triển.'); return true; }
  if (current.pending || current.busyUntil > now || finite(current.cooldowns[packet.skillId]) > now) { result(world, socket, packet.skillId, false, 'Kỹ năng chưa hồi phục.'); return true; }
  const chosen = targets(world, player, definition, packet);
  if (chosen.error) { result(world, socket, packet.skillId, false, chosen.error); return true; }
  let mp = Math.max(0, finite(definition.mp)); let sp = Math.max(0, finite(definition.sp));
  if (hasPassive(world, player, 'tinh_tam') && now - finite(current.cooldowns['passive:lastCast']) >= 4000) {
    const discountedMp = Math.round(mp * (1 - PASSIVE_RULES.idleDiscount));
    const discountedSp = Math.round(sp * (1 - PASSIVE_RULES.idleDiscount)) + world.data.passives.tinh_tam.sp;
    if (c.mp >= discountedMp && c.sp >= discountedSp) { mp = discountedMp; sp = discountedSp; passiveFx(world, player, 'tinh_tam'); }
  }
  if (c.mp < mp || c.sp < sp) { result(world, socket, packet.skillId, false, 'Không đủ Linh Lực hoặc Thể Lực.'); return true; }
  c.mp -= mp; c.sp -= sp; current.cooldowns['passive:lastCast'] = now;
  const delay = Math.max(0, finite(definition.cast)) * 1000;
  current.cooldowns[packet.skillId] = now + Math.max(0.15, positive(definition.cooldown, 1)) * 1000;
  current.busyUntil = now + Math.max(SKILL_RULES.minimumCastGapMs, delay);
  current.meditating = false;
  const cast = { id: packet.skillId, packet: { targetId: packet.targetId, hx: packet.hx, hy: packet.hy }, at: now + delay,
    map: c.mapId, x: c.x, y: c.y };
  act(world, player, packet.skillId, chosen.point, chosen.victims[0]);
  if (delay > 0) current.pending = cast;
  else await finishCast(world, socket, player, cast, now);
  player.dirty = true;
  await world.save(player);
  return true;
}

// Public BREAKTHROUGH table from the 2026-12-02 client. Its KetDan.mo() gate
// resolves false because the same snapshot has HacSatGiao.MO=false.
function breakthroughRule(id) {
  if (id === 'pham_nhan') return { blocked: 'Cần hoàn tất nghi thức Tẩy Tủy trước.' };
  if (['truc_co_3', 'gia_dan'].includes(id)) return { blocked: 'Kết Đan chưa khai mở. Cứ tích Đạo Hạnh, cơ duyên sẽ tới.' };
  const rules = {
    luyen_khi_2: { questStage: 12, item: 'tu_khi_dan', qty: 1 },
    luyen_khi_3: { item: 'tu_khi_dan', qty: 1 },
    luyen_khi_4: { item: 'luyen_khi_dan', qty: 1 },
    luyen_khi_5: { questStage: 14, item: 'luyen_khi_dan', qty: 1 },
    luyen_khi_6: { item: 'luyen_khi_dan', qty: 1 },
    luyen_khi_7: { item: 'pha_canh_dan', qty: 1 },
    luyen_khi_8: { item: 'pha_canh_dan', qty: 1 },
    luyen_khi_9: { item: 'pha_canh_dan', qty: 1 },
    luyen_khi_10: { item: 'pha_canh_dan', qty: 2 },
    luyen_khi_11: { item: 'pha_canh_dan', qty: 2 },
    luyen_khi_12: { item: 'pha_canh_dan', qty: 3 },
    luyen_khi_13: { item: 'truc_co_dan', qty: 1 },
    truc_co_1: { questStage: 35, questFlag: 'thang_tam_kiep', items: [
      { id: 'ngung_nguyen_dan', qty: 1 }, { ids: ['yeu_dan_cap_2','yeu_dan_cap_3','yeu_dan_cap_4','yeu_dan_cap_5','yeu_dan_cap_6'], qty: 20 },
      { id: 'truc_co_thao', qty: 30 }, { id: 'bao_menh_phu', qty: 10 }] },
    truc_co_2: { questStage: 38, questFlag: 'thang_tam_kiep_hau_ky', items: [{ id: 'dinh_co_dan', qty: 1 }] },
  };
  return rules[id] || {};
}

// A death owns one persisted deadline. Legacy dead saves without a timestamp
// are immediately eligible instead of restarting a fresh wait on every click.
export function markSkillDowned(player, now = Date.now()) {
  const c = player.character;
  if (!c || c.hp > 0) return null;
  c.downedAt = Number.isFinite(c.downedAt) ? c.downedAt : now;
  c.reviveReadyAt = Number.isFinite(c.reviveReadyAt) ? c.reviveReadyAt : c.downedAt + SKILL_RULES.reviveWaitMs;
  player.dirty = true;
  return c.reviveReadyAt;
}
export function downedSkillPacket(player, now = Date.now()) {
  const c = player.character;
  if (!c || c.hp > 0) return null;
  if (!Number.isFinite(c.reviveReadyAt)) {
    c.reviveReadyAt = Number.isFinite(c.downedAt) ? c.downedAt + SKILL_RULES.reviveWaitMs : now;
    if (!Number.isFinite(c.downedAt)) c.downedAt = c.reviveReadyAt - SKILL_RULES.reviveWaitMs;
    player.dirty = true;
  }
  const used = Math.max(0, finite(c.save.flags?.independent_revives?.[c.mapId]));
  return { op: 'down', left: Math.max(0, SKILL_RULES.maxSpotRevives - used), lostExp: 0,
    readyAt: c.reviveReadyAt, waitMs: Math.max(0, c.reviveReadyAt - now) };
}

function ack(world, socket, packet, ok, why = '') { world.send(socket, { op: 'ack', rid: packet.rid, ok, why }); }
async function changed(world, socket, player, reason) {
  player.dirty = true;
  // Revival must not run reward grants: bag capacity or quest migration cannot
  // prevent an otherwise eligible player from getting back up.
  if (reason !== 'revive' && world.progressQuests) await world.progressQuests(player);
  await world.save(player); world.sendState(socket, player, reason); player.lastFullStateAt = Date.now();
}
export async function handleSkillCommand(world, socket, player, packet) {
  const commands = ['skill.select', 'skill.biDong', 'meditate', 'breakthrough', 'revive', 'pref.thanhChieu'];
  if (!commands.includes(packet.cmd)) return false;
  if (!player.character) { ack(world, socket, packet, false, 'Cần tạo nhân vật.'); return true; }
  const c = player.character; const save = c.save; const current = state(player); const now = Date.now();
  if (packet.cmd === 'skill.select') {
    const definition = definitionFor(world, packet.skillId); const why = lockReason(world, player, definition);
    if (why) { ack(world, socket, packet, false, why); return true; }
    save.flags.phap_thuat_dung = packet.skillId;
  } else if (packet.cmd === 'skill.biDong') {
    const definition = own(world.data.passives, packet.skillId) ? world.data.passives[packet.skillId] : null;
    const why = lockReason(world, player, definition);
    if (why && packet.on) { ack(world, socket, packet, false, why); return true; }
    const selected = selectedPassives(world, player);
    const remaining = selected.filter(id => id !== packet.skillId);
    if (packet.on) { if (remaining.length >= 5) { ack(world, socket, packet, false, 'Chỉ được mang 5 kỹ năng bị động.'); return true; } remaining.push(packet.skillId); }
    save.flags.bi_dong_chon = remaining;
  } else if (packet.cmd === 'meditate') {
    if (packet.on && (c.hp <= 0 || !skillMobControl(player, now).canAttack)) { ack(world, socket, packet, false, 'Hiện chưa thể đả tọa.'); return true; }
    if (packet.on && save.stage === 4 && !save.flags.tay_tuy_xong) {
      const stone = world.data.maps[c.mapId]?.props?.find(prop => prop.id === 'dai_da');
      if (c.mapId !== 'tan_vien' || !stone || dist(c, { x: stone.tx * 32 + 16, y: stone.ty * 32 + 28 }) > 64 || !(save.bag.tay_tuy_thang > 0)) {
        ack(world, socket, packet, false, 'Cần mang Tẩy Tủy Thang đến Đài Đá Bên Suối.'); return true;
      }
      save.bag.tay_tuy_thang -= 1; if (!save.bag.tay_tuy_thang) delete save.bag.tay_tuy_thang;
      save.flags.tay_tuy_xong = true; save.realm = 'luyen_khi_1'; save.exp = 0;
      world.broadcast(c.mapId, { op: 'act', id: player.account.id, k: 'ascend', x: c.x, y: c.y, r: save.realm }, null, player.account.id);
    }
    current.meditating = Boolean(packet.on); current.meditationPoint = { x: c.x, y: c.y }; current.lastTick = now;
    player.state = packet.on ? 'pose' : 'idle';
  } else if (packet.cmd === 'breakthrough') {
    const index = realmIndex(world, save.realm); const next = world.data.realms[index + 1];
    if (!next || index < 1 || c.hp <= 0 || save.exp < positive(realm(world, player).expMax, 1000)) { ack(world, socket, packet, false, 'Cần viên mãn Đạo Hạnh và hoàn thành khai linh trước khi đột phá.'); return true; }
    const rule = breakthroughRule(save.realm);
    if (rule.blocked || (rule.questStage && save.stage < rule.questStage) || (rule.questFlag && !save.flags[rule.questFlag])) {
      ack(world, socket, packet, false, rule.blocked || 'Chưa hoàn thành điều kiện nhiệm vụ phá quan.'); return true;
    }
    const costs = rule.items || (rule.item ? [{ id: rule.item, qty: rule.qty || 1 }] : []);
    const bag = { ...save.bag };
    for (const cost of costs) {
      let left = cost.qty || 1;
      for (const id of cost.ids || [cost.id]) { const amount = Math.min(left, Math.max(0, Math.floor(finite(bag[id])))); bag[id] = (bag[id] || 0) - amount; left -= amount; }
      if (left > 0) { ack(world, socket, packet, false, 'Chưa đủ vật phẩm phá quan.'); return true; }
    }
    save.bag = Object.fromEntries(Object.entries(bag).filter(([, count]) => count > 0));
    save.exp -= positive(realm(world, player).expMax, 1000); save.realm = rule.dich || next.id; save.lenCanhLuc = now;
    const maximum = caps(world, player); c.hp = maximum.hp; c.mp = maximum.mp; c.sp = maximum.sp; c.bp = maximum.bp;
    world.broadcast(c.mapId, { op: 'act', id: player.account.id, k: 'ascend', x: c.x, y: c.y, r: next.id }, null, player.account.id);
  } else if (packet.cmd === 'revive') {
    if (c.hp > 0) { ack(world, socket, packet, false, 'Nhân vật chưa trọng thương.'); return true; }
    const down = downedSkillPacket(player, now);
    if (down.waitMs > 0) { world.send(socket, down); ack(world, socket, packet, false, 'Hãy chờ hồi sinh.'); return true; }
    if (!['home', 'spot'].includes(packet.mode)) { ack(world, socket, packet, false, 'Cách hồi sinh không hợp lệ.'); return true; }
    save.flags.independent_revives ||= {};
    if (packet.mode === 'spot') {
      const used = finite(save.flags.independent_revives[c.mapId]);
      if (used >= SKILL_RULES.maxSpotRevives) { ack(world, socket, packet, false, 'Đã dùng hết lượt hồi sinh tại chỗ ở bản đồ này.'); return true; }
      save.flags.independent_revives[c.mapId] = used + 1;
    } else {
      world.broadcast(c.mapId, { op: 'leave', id: player.account.id }, socket, player.account.id);
      c.mapId = world.data.config?.DOWNED?.HOME_MAP || 'tan_vien'; Object.assign(c, world.spawn(c.mapId));
      player.epoch = (player.epoch || 0) + 1; world.sendMap(socket, player);
    }
    const maximum = caps(world, player); const fraction = packet.mode === 'spot' ? 0.35 : 0.6;
    c.hp = Math.max(1, Math.round(maximum.hp * fraction)); c.mp = Math.max(0, c.mp); c.bp = Math.round(maximum.bp * fraction);
    delete c.downedAt; delete c.reviveReadyAt; current.pending = null; current.effects = {}; current.invulnerableUntil = now + SKILL_RULES.reviveShieldMs; current.meditating = false;
    world.send(socket, { op: 'revived', x: c.x, y: c.y, hp: c.hp, mp: c.mp, bp: c.bp, ep: player.epoch });
    world.broadcast(c.mapId, { op: 'act', id: player.account.id, k: 'revive', x: c.x, y: c.y }, null, player.account.id);
  } else if (packet.cmd === 'pref.thanhChieu') {
    const ids = new Set(['loi_chuong', ...Object.keys(world.data.skills)]);
    const bits = value => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).filter(([id, on]) => ids.has(id) && on).map(([id]) => [id, 1]));
    save.flags.thanh_chieu = { tat: bits(packet.tat), an: bits(packet.an), t: now,
      thuTu: Array.isArray(packet.thuTu) ? packet.thuTu.filter(id => typeof id === 'string' && ids.has(id)).slice(0, 128) : [] };
  }
  await changed(world, socket, player, packet.cmd); ack(world, socket, packet, true); return true;
}

export function skillMobControl(target, now = Date.now()) {
  const all = target.skillEffects || target.skillState?.effects || {};
  const active = kind => all[kind]?.until > now;
  return { canMove: !(active('stun') || active('root') || active('fear') || active('me')),
    canAttack: !(active('stun') || active('fear') || active('me')),
    speedMultiplier: active('slow') ? SKILL_RULES.slowMultiplier : 1 };
}
export function absorbSkillDamage(player, amount, now = Date.now()) {
  const current = state(player);
  current.meditating = false;
  if (current.invulnerableUntil > now) return 0;
  let damage = Math.max(0, Math.round(amount));
  if (current.shield?.until > now && current.shield.hp > 0) {
    const absorbed = Math.min(current.shield.hp, damage); current.shield.hp -= absorbed; damage -= absorbed;
  }
  return damage;
}
export async function tickSkills(world, player, now = Date.now()) {
  if (!player.character) return;
  const c = player.character; const current = state(player); const socket = socketFor(world, player);
  if (!socket) return;
  tickPassives(world, player, now);
  const elapsed = cap((now - current.lastTick) / 1000, 0, 2); current.lastTick = now;
  if (current.pending && current.pending.at <= now) {
    const cast = current.pending; current.pending = null;
    if (c.hp <= 0 || c.mapId !== cast.map || dist(c, cast) > 20 || !skillMobControl(player, now).canAttack) result(world, socket, cast.id, false, 'Thi triển bị gián đoạn.');
    else await finishCast(world, socket, player, cast, now);
  }
  if (current.meditating && (c.hp <= 0 || c.hp < current.lastHp || dist(c, current.meditationPoint) > 10)) { current.meditating = false; player.state = 'idle'; }
  if (current.meditating && elapsed > 0 && c.hp > 0) {
    const maximum = caps(world, player);
    c.hp = Math.min(maximum.hp, c.hp + SKILL_RULES.meditateHp * elapsed);
    c.mp = Math.min(maximum.mp, c.mp + SKILL_RULES.meditateMp * elapsed);
    c.sp = Math.min(maximum.sp, c.sp + SKILL_RULES.meditateSp * elapsed);
    c.bp = Math.min(maximum.bp, c.bp + SKILL_RULES.meditateBp * elapsed);
    if (realm(world, player).canMeditate) c.save.exp = Math.min(positive(realm(world, player).expMax, 1000), c.save.exp + SKILL_RULES.meditateExp * elapsed);
    player.dirty = true;
  }
  for (const mob of world.mapState(c.mapId, player).mobs.values()) {
    if (mob.d) continue;
    for (const [kind, effect] of Object.entries(mob.skillEffects || {})) {
      if (effect.until <= now) { delete mob.skillEffects[kind]; continue; }
      if (effect.caster !== player.account.id || !['burn', 'wound', 'poison'].includes(kind) || effect.next > now) continue;
      effect.next = now + 1000; await world.damageMob(socket, player, mob, effect.damage, { kind: 'dot' });
    }
  }
  if (now >= (current.statusNext || 0)) { sendStatus(world, socket, player, now); current.statusNext = now + 250; }
  current.lastHp = c.hp;
  if (elapsed > 0 && current.meditating) {
    // Full state reloads Quest, inventory/HUD and localStorage in the client.
    // Keep vitals responsive at the simulation rate; persistently changing EXP
    // needs a full progress snapshot at most once per second.
    if (now - finite(player.lastFullStateAt) >= 1000) {
      world.sendState(socket, player, 'meditate'); player.lastFullStateAt = now;
    } else world.sendVitals?.(socket, player);
  }
}
function numeric(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (!value || typeof value !== 'object') return undefined;
  const result = {};
  for (const [key, entry] of Object.entries(value)) { const child = numeric(entry); if (child !== undefined) result[key] = child; }
  return Object.keys(result).length ? result : undefined;
}
export function skillNumbers(world, requests) {
  const result = { c: {}, b: {} };
  for (const request of (Array.isArray(requests) ? requests : []).slice(0, 80)) {
    if (!Array.isArray(request) || !['c', 'b'].includes(request[0]) || typeof request[1] !== 'string') continue;
    const table = request[0] === 'c' ? world.data.skills : world.data.passives;
    if (own(table, request[1])) {
      const value = numeric(table[request[1]]) || {};
      if (request[0] === 'b') Object.assign(value, ({
        kim_quang_chao: { amountCoef: PASSIVE_RULES.defense }, moc_xuan: { amountCoef: PASSIVE_RULES.defense },
        tu_linh: { pct: PASSIVE_RULES.manaFraction }, ho_tam: { below: PASSIVE_RULES.lowHealth, reduce: PASSIVE_RULES.heartReduction },
        phong_hanh: { healPct: PASSIVE_RULES.dodgeHeal }, kiem_y: { bonus: PASSIVE_RULES.swordBonus },
        bang_tam: { reduce: PASSIVE_RULES.controlReduction }, hoa_mach: { chance: PASSIVE_RULES.fireChance },
        tho_thuan: { amount: PASSIVE_RULES.earthShield * 100 }, moc_sinh: { hpPct: PASSIVE_RULES.killRecovery, mpPct: PASSIVE_RULES.killRecovery },
        tinh_tam: { discount: PASSIVE_RULES.idleDiscount }, ma_khi: { heavy: PASSIVE_RULES.heavyThreshold, reduce: PASSIVE_RULES.heavyReduction },
        cat_tuong: { pct: PASSIVE_RULES.supportFraction, below: PASSIVE_RULES.supportBelow },
        thao_duoc: { pct: PASSIVE_RULES.supportFraction, below: PASSIVE_RULES.supportBelow }
      })[request[1]] || {});
      result[request[0]][request[1]] = value;
    }
  }
  return result;
}
