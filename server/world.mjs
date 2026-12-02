import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { ApiError } from './auth-store.mjs';

export const PROTOCOL = 28;
const clone = value => structuredClone(value);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// These are explicit independent-server rules. Masked client fallbacks are not
// presented as recovered production balance values.
export const RULES = Object.freeze({ maxHp: 100, maxMp: 100, maxSp: 30, maxBp: 50,
  attackDamage: 8, attackDelayMs: 700, attackRange: 76, moveSpeed: 140,
  lootRange: 96, mobRespawnMs: 30000, mobDamage: 4, saveIntervalMs: 1000 });

export class GameWorld {
  static async open(file, store) {
    try { return new GameWorld(JSON.parse(await readFile(file, 'utf8')), store); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return new GameWorld(null, store);
    }
  }

  constructor(data, store) {
    this.data = data;
    this.store = store;
    this.protocol = PROTOCOL;
    this.ready = Boolean(data?.maps?.tan_vien && data?.defaultSave);
    this.players = new Map();
    this.maps = new Map();
    this.lastSave = Date.now();
    this.ticking = false;
    this.closed = false;
    this.pending = new Set();
  }

  send(socket, packet) {
    if (socket.readyState === 1) socket.send(JSON.stringify(packet));
  }

  broadcast(mapId, packet, except = null) {
    for (const [socket, player] of this.players) {
      if (socket !== except && (!mapId || player.character?.mapId === mapId)) this.send(socket, packet);
    }
  }

  identity(player) {
    const character = player.character;
    return { id: player.account.id, name: character.appearance.name, cfg: character.appearance,
      realm: character.save.realm, pos: this.position(player) };
  }

  position(player) {
    const character = player.character;
    return { id: player.account.id, x: character.x, y: character.y, dir: character.dir || 0,
      st: player.state || 'idle', hp: character.hp, hm: RULES.maxHp, mp: character.mp,
      sp: character.sp, bp: character.bp, dn: character.hp <= 0 ? 1 : 0 };
  }

  mapState(id) {
    if (!this.maps.has(id)) {
      const definition = this.data.maps[id];
      if (!definition) throw new ApiError(400, 'Không có bản đồ này.', 'bad_map');
      const mobs = new Map();
      for (const spawn of definition.enemies || []) {
        const info = this.data.enemies[spawn.type];
        if (!info) continue;
        const hp = Number.isFinite(info.hp) && info.hp > 1 ? info.hp : 30;
        mobs.set(spawn.id, { id: spawn.id, t: spawn.type, x: spawn.tx * 32 + 16,
          y: spawn.ty * 32 + 28, dir: 0, st: 'idle', hp, hm: hp, d: false, tg: false,
          respawnAt: 0, hitAt: 0, aggressive: Boolean(info.aggro > 0), exp: Math.max(1, Number(info.exp) || 1) });
      }
      this.maps.set(id, { definition, mobs, loot: new Map() });
    }
    return this.maps.get(id);
  }

  async connect(socket, account) {
    if (this.closed) return;
    const character = this.store.state.characters[account.id] ? clone(this.store.state.characters[account.id]) : null;
    const player = { account, character, epoch: 0, lastMove: Date.now(), lastAttack: 0, lastChat: 0,
      state: 'idle', dirty: false, queue: Promise.resolve(), disconnected: false };
    this.players.set(socket, player);
    this.send(socket, { op: 'welcome', selfId: account.id, serverTime: Date.now(), hasChar: Boolean(character),
      appearance: character?.appearance, snap: 1, ep: 0, features: {} });
    if (character) {
      this.sendState(socket, player);
      this.sendMap(socket, player);
    }
  }

  sendState(socket, player, reason = 'server') {
    this.send(socket, { op: 'state', save: player.character.save, reason });
    this.send(socket, { op: 'you', seq: player.sequence || 0, ep: player.epoch,
      ...this.position(player), fix: false });
  }

  sendMap(socket, player) {
    const character = player.character;
    const map = this.mapState(character.mapId);
    const roster = [...this.players.entries()].filter(([other, value]) => other !== socket && value.character?.mapId === character.mapId).map(([, value]) => this.identity(value));
    this.send(socket, { op: 'map', mapId: character.mapId, x: character.x, y: character.y,
      dir: character.dir || 0, p: roster, e: [...map.mobs.values()], l: [...map.loot.values()], ep: player.epoch,
      khu: 1, soKhu: 1 });
    this.broadcast(character.mapId, { op: 'join', ...this.identity(player) }, socket);
  }

  spawn(mapId, tile = null) {
    const map = this.data.maps[mapId];
    const spawn = tile || map.spawn || { tx: 8, ty: 26 };
    return { x: spawn.tx * 32 + 16, y: spawn.ty * 32 + 28 };
  }

  walkable(mapId, x, y) {
    const map = this.data.maps[mapId];
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= map.width * 32 || y >= map.height * 32) return false;
    const compiled = this.data.compiledMaps?.[mapId];
    for (const dx of [-5, 5]) for (const dy of [-4, 4]) {
      const tx = Math.floor((x + dx) / 32);
      const ty = Math.floor((y + dy) / 32);
      if (compiled?.blocked?.[ty * map.width + tx]) return false;
      const row = map.ground[ty];
      const symbol = typeof row === 'string' ? row[Math.floor((x + dx) / 32)] : row?.[Math.floor((x + dx) / 32)];
      if (symbol === undefined || map.legend[symbol]?.block) return false;
    }
    return true;
  }

  async save(player) {
    if (!player.character) return;
    const snapshot = clone(player.character);
    await this.store.saveCharacter(player.account.id, snapshot);
    player.dirty = false;
  }

  async createCharacter(socket, player, appearance) {
    if (player.character) throw new ApiError(409, 'Đã có nhân vật.', 'name_taken');
    if (!appearance || typeof appearance !== 'object' || typeof appearance.name !== 'string') throw new ApiError(400, 'Ngoại hình không hợp lệ.', 'bad_msg');
    const name = appearance.name.trim();
    if (!/^[\p{L}\p{N}_ -]{2,24}$/u.test(name)) throw new ApiError(400, 'Đạo hiệu cần 2–24 ký tự.', 'bad_msg');
    if (Object.values(this.store.state.characters).some(character => character.appearance.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new ApiError(409, 'Đạo hiệu đã tồn tại.', 'name_taken');
    const cfg = clone(this.data.defaultCharacter);
    const options = this.data.options || {};
    const fields = { gender: 'GENDERS', hair: 'HAIRS', hairColor: 'HAIR_COLORS', beard: 'BEARDS', outfit: 'OUTFITS', eyeColor: 'EYES', shoes: 'SHOES', accessory: 'ACCESSORIES', hat: 'HATS', bag: 'BAGS', skin: 'SKINS' };
    for (const [key, collection] of Object.entries(fields)) {
      const values = options[collection] || [];
      if (values.some(value => (typeof value === 'string' ? value : value.id) === appearance[key])) cfg[key] = appearance[key];
    }
    cfg.name = name;
    const character = { appearance: cfg, mapId: 'tan_vien', ...this.spawn('tan_vien'), dir: 0,
      hp: RULES.maxHp, mp: RULES.maxMp, sp: RULES.maxSp, bp: RULES.maxBp,
      save: clone(this.data.defaultSave), createdAt: Date.now() };
    await this.store.saveCharacter(player.account.id, character);
    player.character = character;
    this.sendState(socket, player, 'create_char');
    this.sendMap(socket, player);
  }

  async enter(socket, player, mapId) {
    const character = player.character;
    const current = this.mapState(character.mapId).definition;
    const portal = (current.portals || []).find(candidate => candidate.toMap === mapId && distance(character, { x: candidate.tx * 32 + 16, y: candidate.ty * 32 + 28 }) <= 80);
    if (!portal || !this.data.maps[mapId]) throw new ApiError(400, 'Cần đứng gần lối chuyển bản đồ.', 'bad_map');
    this.broadcast(character.mapId, { op: 'leave', id: player.account.id }, socket);
    character.mapId = mapId;
    Object.assign(character, this.spawn(mapId, portal.targetSpawn));
    player.epoch += 1;
    player.lastMove = Date.now();
    await this.save(player);
    this.sendMap(socket, player);
  }

  move(socket, player, packet) {
    const character = player.character;
    if (!Number.isInteger(packet.seq) || packet.seq <= (player.sequence || 0) || !Number.isFinite(packet.x) || !Number.isFinite(packet.y)) return;
    if (packet.ep !== undefined && packet.ep !== player.epoch) return;
    const now = Date.now();
    const elapsed = Math.min(1, Math.max(0.05, (now - player.lastMove) / 1000));
    const length = distance(character, packet);
    const permitted = RULES.moveSpeed * elapsed + 10;
    const ratio = length > permitted ? permitted / length : 1;
    const x = character.x + (packet.x - character.x) * ratio;
    const y = character.y + (packet.y - character.y) * ratio;
    let acceptedX = character.x;
    let acceptedY = character.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(x - character.x, y - character.y) / 5));
    for (let index = 1; index <= steps; index++) {
      const nextX = character.x + (x - character.x) * index / steps;
      const nextY = character.y + (y - character.y) * index / steps;
      if (!this.walkable(character.mapId, nextX, nextY)) break;
      acceptedX = nextX; acceptedY = nextY;
    }
    character.x = acceptedX; character.y = acceptedY;
    character.dir = Number.isInteger(packet.dir) && packet.dir >= 0 && packet.dir <= 3 ? packet.dir : character.dir;
    player.state = ['idle', 'walk', 'run', 'attack', 'pose', 'cast'].includes(packet.st) ? packet.st : 'idle';
    player.sequence = packet.seq; player.lastMove = now; player.dirty = true;
    this.send(socket, { op: 'you', seq: packet.seq, ep: player.epoch, ...this.position(player), fix: distance(character, packet) > 6 });
  }

  async attack(socket, player, packet) {
    const character = player.character;
    const now = Date.now();
    if (character.hp <= 0 || now - player.lastAttack < RULES.attackDelayMs) return;
    const map = this.mapState(character.mapId);
    const target = map.mobs.get(packet.targetId);
    if (!target || target.d || distance(character, target) > RULES.attackRange) return;
    player.lastAttack = now;
    target.hp = Math.max(0, target.hp - RULES.attackDamage);
    this.broadcast(character.mapId, { op: 'hit', id: target.id, by: player.account.id, dmg: RULES.attackDamage, hp: target.hp });
    if (target.hp > 0) return;
    target.d = true; target.respawnAt = now + RULES.mobRespawnMs;
    character.save.exp += target.exp;
    character.save.kills += 1;
    this.broadcast(character.mapId, { op: 'kill', id: target.id, by: player.account.id, exp: target.exp });
    const item = this.data.items.linh_thach ? 'linh_thach' : null;
    if (item) {
      const drop = { id: randomUUID(), item, n: 1, x: target.x, y: target.y, owner: player.account.id, createdAt: now };
      map.loot.set(drop.id, drop);
      this.broadcast(character.mapId, { op: 'loot', l: [drop] });
    }
    await this.save(player);
    this.sendState(socket, player, 'kill');
  }

  async command(socket, player, packet) {
    const character = player.character;
    const ack = (ok, why = '', extra = {}) => this.send(socket, { op: 'ack', rid: packet.rid, ok, why, ...extra });
    if (packet.cmd === 'ui.mo') { ack(true); return; }
    if (packet.cmd === 'loot.pick') {
      const map = this.mapState(character.mapId);
      const drop = map.loot.get(packet.id || packet.lootId);
      if (!drop || (drop.owner && drop.owner !== player.account.id) || distance(character, drop) > RULES.lootRange) { ack(false, 'Vật phẩm ở quá xa hoặc không thuộc về ngươi.'); return; }
      if (drop.item === 'linh_thach') character.save.stones += drop.n;
      else character.save.bag[drop.item] = Math.min(9999, (character.save.bag[drop.item] || 0) + drop.n);
      await this.save(player);
      map.loot.delete(drop.id);
      this.broadcast(character.mapId, { op: 'loot_gone', id: drop.id, by: player.account.id });
      this.sendState(socket, player, 'loot'); ack(true); return;
    }
    if (packet.cmd === 'item.equip' || packet.cmd === 'item.unequip') {
      const itemId = packet.itemId || packet.id;
      const item = this.data.items[itemId];
      if (!item?.slot || !Object.hasOwn(character.save.equipment, item.slot)) { ack(false, 'Vật phẩm không thể trang bị.'); return; }
      if (packet.cmd === 'item.equip') {
        if (!(character.save.bag[itemId] > 0)) { ack(false, 'Không có vật phẩm.'); return; }
        const required = this.data.realms.findIndex(realm => realm.id === item.requireRealm);
        const current = this.data.realms.findIndex(realm => realm.id === character.save.realm);
        if (required > current || item.requireDao) { ack(false, 'Chưa đủ điều kiện trang bị.'); return; }
        character.save.equipment[item.slot] = itemId;
      } else if (character.save.equipment[item.slot] === itemId) character.save.equipment[item.slot] = null;
      await this.save(player); this.sendState(socket, player, 'equipment'); ack(true); return;
    }
    ack(false, `Lệnh ${String(packet.cmd || '').slice(0, 80)} chưa được triển khai trên máy chủ độc lập.`, { code: 'not_implemented' });
  }

  async handle(socket, packet) {
    const player = this.players.get(socket);
    if (!player) return;
    if (packet.op === 'create_char') { await this.createCharacter(socket, player, packet.appearance); return; }
    if (packet.op === 'ping') { this.send(socket, { op: 'pong', t: packet.t }); return; }
    if (!player.character) throw new ApiError(409, 'Cần tạo nhân vật.', 'no_char');
    if (packet.op === 'move') this.move(socket, player, packet);
    else if (packet.op === 'enter') await this.enter(socket, player, packet.mapId);
    else if (packet.op === 'attack') await this.attack(socket, player, packet);
    else if (packet.op === 'cmd') await this.command(socket, player, packet);
    else if (packet.op === 'resync') { this.sendState(socket, player); this.sendMap(socket, player); }
    else if (packet.op === 'chat') {
      if (Date.now() - player.lastChat < 1000) return;
      const text = String(packet.text || '').trim();
      if (!text || text.length > 360) return;
      player.lastChat = Date.now();
      this.broadcast(packet.channel === 'world' ? null : player.character.mapId,
        { op: packet.channel === 'world' ? 'world_chat' : 'chat', id: player.account.id, name: player.character.appearance.name, text });
    } else if (packet.op === 'skill') this.send(socket, { op: 'skill_res', id: packet.skillId, ok: 0, why: 'Kỹ năng chưa được triển khai trên máy chủ độc lập.' });
    else if (packet.op === 'so') this.send(socket, { op: 'so', v: 'independent-v1', d: {}, c: {}, b: {} });
    else this.send(socket, { op: 'err', code: 'not_implemented', msg: `Gói ${String(packet.op || '').slice(0, 60)} chưa được hỗ trợ.` });
  }

  async tick() {
    if (this.closed || this.ticking) return;
    this.ticking = true;
    try {
      const now = Date.now();
      for (const map of this.maps.values()) for (const mob of map.mobs.values()) {
        if (mob.d && now >= mob.respawnAt) { mob.d = false; mob.hp = mob.hm; }
      }
      for (const [socket, player] of this.players) {
        if (!player.character || socket.readyState !== 1) continue;
        const map = this.mapState(player.character.mapId);
        this.send(socket, { op: 'snap', t: now, p: [...this.players.entries()]
          .filter(([other, value]) => other !== socket && value.character?.mapId === player.character.mapId).map(([, value]) => this.position(value)), e: [...map.mobs.values()] });
        if (player.dirty && now - this.lastSave >= RULES.saveIntervalMs) await this.save(player);
      }
      if (now - this.lastSave >= RULES.saveIntervalMs) this.lastSave = now;
    } finally { this.ticking = false; }
  }

  async disconnect(socket) {
    const player = this.players.get(socket);
    if (!player) return;
    player.disconnected = true;
    this.players.delete(socket);
    if (player.character) this.broadcast(player.character.mapId, { op: 'leave', id: player.account.id });
    await this.save(player);
  }

  async close() {
    this.closed = true;
    await Promise.all([...this.players.keys()].map(socket => this.disconnect(socket)));
  }
}
