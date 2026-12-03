import {handleCrafting,tickCrafting} from './crafting.mjs';
import {handleAuction,tickAuctions} from './auctions.mjs';
import {handleSocial,bootstrapSocial,disconnectSocial,tickSocial} from './social.mjs';
import {handleCompanion,tickCompanions,companionExtraSnapshot,grantCompanionLoot} from './companions.mjs';
import {handleFormation,bootstrapFormations,tickFormations} from './formations.mjs';
import {handleTalisman,tickTalismans,talismanSpeedMultiplier,talismanStatusFields} from './talismans.mjs';
import mapSpawns from './map-spawns.json' with { type: 'json' };
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { ApiError } from './auth-store.mjs';
import {handleQuest,progressQuests,recordQuestKill,recordEconomyAction,tickQuest,reconcileQuestRewards} from './quests.mjs';
import { tickCombat } from './combat.mjs';
import {handleSkillPacket,handleSkillCommand,tickSkills,skillNumbers,skillMobControl,modifyIncomingSkillDamage,modifyOutgoingSkillDamage,passiveMovementMultiplier,downedSkillPacket} from './skills.mjs';
import {handleEvent,bootstrapEvent,tickEvent,damageArenaOpponent,recordEventParticipation} from './events.mjs';
import { handleEconomy, economyNumbers, getCharacterStats, tickEconomy } from './economy.mjs';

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
    this.operationQueue = Promise.resolve();
    this.tickPending = false;
    this.statusCache = new WeakMap();
    this.pendingMapBootstraps=new Map();
    this.modifyIncomingDamage=(player,amount,now)=>modifyIncomingSkillDamage(this,player,amount,now);
    this.progressQuests = player => progressQuests(this,player);
    this.recordEconomyAction = (player,cmd,result) => recordEconomyAction(this,player,cmd,result);
  }

  exclusive(operation) {
    const pending=this.operationQueue.then(operation);
    this.operationQueue=pending.catch(()=>{});
    return pending;
  }
  connect(socket,account) { return this.exclusive(()=>this.connectNow(socket,account)); }
  handle(socket,packet) { return this.exclusive(()=>this.closed ? undefined : this.handlePacket(socket,packet)); }
  disconnect(socket) { return this.exclusive(()=>this.disconnectNow(socket)); }
  tick() {
    if(this.closed || this.tickPending) return Promise.resolve();
    this.tickPending=true;
    return this.exclusive(()=>this.tickNow()).finally(()=>{this.tickPending=false;});
  }

  send(socket, packet) {
    if (socket.readyState !== 1) return;
    if(packet.op==='status') {
      const player=this.players.get(socket);
      if(player?.character) { packet={...(this.statusCache.get(player)||{}),...packet,...talismanStatusFields(player)}; this.statusCache.set(player,packet); }
    }
    if (socket.bufferedAmount > 2 * 1024 * 1024) { socket.close(1013,'Kết nối nhận dữ liệu quá chậm'); return; }
    socket.send(JSON.stringify(packet));
  }

  broadcast(mapId, packet, except = null, owner = null) {
    for (const [socket, player] of this.players) {
      if (socket !== except && (!mapId || player.character?.mapId === mapId) && (!mapId || !['personal','match'].includes(this.data.maps[mapId]?.scope) || player.account.id === owner)) this.send(socket, packet);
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
      st: player.state || 'idle', hp: character.hp, hm: getCharacterStats(this,player).hpMax, mp: character.mp,
      sp: character.sp, bp: character.bp, dn: character.hp <= 0 ? 1 : 0 };
  }

  mapState(id, player = null) {
    const personal = ['personal','match'].includes(this.data.maps[id]?.scope);
    const key = personal ? id + ':' + (player?.account.id || 'unassigned') : id;
    if (!this.maps.has(key)) {
      const definition = this.data.maps[id];
      if (!definition) throw new ApiError(400, 'Không có bản đồ này.', 'bad_map');
      const mobs = new Map();
      for (const spawn of mapSpawns[id] || definition.enemies || []) {
        const info = this.data.enemies[spawn.type];
        if (!info) continue;
        const hp = Number.isFinite(info.hp) && info.hp > 1 ? info.hp : 30;
        mobs.set(spawn.id, { id: spawn.id, t: spawn.type, x: spawn.x ?? spawn.tx * 32 + 16,
          y: spawn.y ?? spawn.ty * 32 + 28, dir: 0, st: 'idle', hp, hm: hp, d: false, tg: false,
          spawnX:spawn.x??spawn.tx*32+16,spawnY:spawn.y??spawn.ty*32+28,requireStage:spawn.requireStage||0,respawnAt: 0, hitAt: 0, aggressive: Boolean(info.aggro > 0), exp: Math.max(1, Number(info.exp) || 1) });
      }
      if (id === 'vuon_ca_nhan' && !mobs.size) {
        for (let index=0;index<2;index++) {
          const x=(11+index*3)*32+16,y=12*32+28;
          if (this.walkable(id,x,y)) mobs.set('garden-herb-'+index,{id:'garden-herb-'+index,t:'duoc_linh_thu',x,y,dir:0,st:'idle',hp:23,hm:23,d:false,respawnAt:0,hitAt:0,aggressive:true,exp:9});
        }
      }
      this.maps.set(key, { definition, mapId:id, owner:personal?player?.account.id:null, mobs, loot: new Map() });
    }
    return this.maps.get(key);
  }

  async connectNow(socket, account) {
    if (this.closed) return;
    const character = this.store.state.characters[account.id] ? clone(this.store.state.characters[account.id]) : null;
    const player = { account, character, epoch: 0, lastMove: Date.now(), lastAttack: 0, lastChat: 0,
      state: 'idle', dirty: false, queue: Promise.resolve(), disconnected: false };
    this.players.set(socket, player);
    this.send(socket, { op: 'welcome', selfId: account.id, serverTime: Date.now(), hasChar: Boolean(character),
      appearance: character?.appearance, snap: 1, ep: 0, features: {formation:1} });
    this.send(socket, { op: 'so', v: 'independent-gameplay-v2', d: {}, c: {}, b: {} });
    if (character) {
      let repaired=reconcileQuestRewards(this,player);
      const caps=getCharacterStats(this,player);
      for(const key of ['hp','mp','sp','bp'])if(Number.isFinite(player.character[key])) {
        const value=Math.max(0,Math.min(player.character[key],caps[key+'Max']));
        if(value!==player.character[key]){player.character[key]=value;repaired=true;}
      }
      if(repaired)await this.save(player);
      this.sendState(socket, player);
      this.sendMap(socket, player);
      await bootstrapEvent(this,socket,player);
      const down=downedSkillPacket(player);
      if(down){this.send(socket,down);if(player.dirty)await this.save(player);}
    }
  }

  sendState(socket, player, reason = 'server') {
    player.lastFullStateAt=Date.now();
    this.send(socket, { op: 'state', save: player.character.save, reason });
    this.sendVitals(socket,player);
  }

  sendVitals(socket,player) {
    this.send(socket, { op: 'you', seq: player.sequence || 0, ep: player.epoch,
      ...this.position(player), fix: false });
  }

  sendMap(socket, player) {
    const character = player.character;
    const map = this.mapState(character.mapId,player);
    const roster = [...this.players.entries()].filter(([other, value]) => other !== socket && value.character?.mapId === character.mapId && (!['personal','match'].includes(this.data.maps[character.mapId]?.scope) || value.account.id === player.account.id)).map(([, value]) => this.identity(value));
    this.send(socket, { op: 'map', mapId: character.mapId, x: character.x, y: character.y,
      dir: character.dir || 0, p: roster, e: [...map.mobs.values()].filter(m=>(m.requireStage||0)<=character.save.stage), l: [...map.loot.values()], ep: player.epoch,
      khu: 1, soKhu: 1 });
    this.broadcast(character.mapId, { op: 'join', ...this.identity(player) }, socket,player.account.id);
    const pets=[...this.players.values()].filter(p=>p.character?.mapId===character.mapId&&(!['personal','match'].includes(this.data.maps[character.mapId]?.scope)||p.account.id===player.account.id)).flatMap(p=>companionExtraSnapshot(this,p).l);
    this.send(socket,{op:'linhsung',act:'ds',l:pets});
    this.pendingMapBootstraps.set(socket,player);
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
    await bootstrapEvent(this,socket,player);
  }

  async enter(socket, player, mapId) {
    const character = player.character;
    const current = this.mapState(character.mapId,player).definition;
    const portal = (current.portals || []).find(candidate => candidate.toMap === mapId && distance(character, { x: candidate.tx * 32 + 16, y: candidate.ty * 32 + 28 }) <= 80);
    if (!portal || !this.data.maps[mapId]) throw new ApiError(400, 'Cần đứng gần lối chuyển bản đồ.', 'bad_map');
    this.broadcast(character.mapId, { op: 'leave', id: player.account.id }, socket,player.account.id);
    character.mapId = mapId;
    Object.assign(character, this.spawn(mapId, portal.targetSpawn));
    player.epoch += 1;
    player.lastMove = Date.now();
    await this.save(player);
    this.sendMap(socket, player);
  }

  move(socket, player, packet) {
    const character = player.character;
    if (character.hp <= 0 || !skillMobControl(player).canMove) return;
    if (!Number.isInteger(packet.seq) || packet.seq <= (player.sequence || 0) || !Number.isFinite(packet.x) || !Number.isFinite(packet.y)) return;
    if (packet.ep !== undefined && packet.ep !== player.epoch) return;
    const now = Date.now();
    const elapsed = Math.min(1, Math.max(0.05, (now - player.lastMove) / 1000));
    const length = distance(character, packet);
    const permitted = getCharacterStats(this,player).moveSpeed * skillMobControl(player).speedMultiplier * talismanSpeedMultiplier(player) * passiveMovementMultiplier(this,player) * elapsed + 10;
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
    if (!skillMobControl(player).canAttack) return;
    if (await damageArenaOpponent(this,socket,player,getCharacterStats(this,player).atk,packet.targetId)) {player.lastAttack=now;return;}
    const map = this.mapState(character.mapId,player);
    const target = map.mobs.get(packet.targetId);
    if (!target || target.d || (target.requireStage||0)>character.save.stage || distance(character, target) > getCharacterStats(this,player).reach) return;
    player.lastAttack = now;
    return this.damageMob(socket, player, target, getCharacterStats(this,player).atk);
  }

  async damageMob(socket, player, target, damage, options={}) {
    const character = player.character;
    const now = Date.now();
    const map = this.mapState(character.mapId,player);
    if (!target || target.d || !Number.isFinite(damage) || damage <= 0) return 0;
    damage = Math.max(0,Math.min(1000000,Math.round(modifyOutgoingSkillDamage(this,player,target,damage,now,options.kind||"basic"))));
    if(!damage) return 0;
    target.aggressive = true;
    target.hp = Math.max(0, target.hp - damage);
    this.broadcast(character.mapId, { op: 'hit', id: target.id, by: player.account.id, dmg: damage, hp: target.hp },null,player.account.id);
    if (target.hp > 0) return damage;
    target.d = true; target.respawnAt = now + RULES.mobRespawnMs;
    character.save.exp += target.exp;
    character.save.kills += 1;
    recordQuestKill(this,player,target);
    grantCompanionLoot(this,player,target);
    player.dirty=true;
    await recordEventParticipation(this,socket,player,{kind:"boss-kill",id:target.id});
    this.broadcast(character.mapId, { op: 'kill', id: target.id, by: player.account.id, exp: target.exp },null,player.account.id);
    const item = this.data.items.linh_thach ? 'linh_thach' : null;
    if (item) {
      const drop = { id: randomUUID(), item, n: 1, x: target.x, y: target.y, owner: player.account.id, createdAt: now };
      map.loot.set(drop.id, drop);
      this.broadcast(character.mapId, { op: 'loot', l: [drop] },null,player.account.id);
    }
    await this.save(player);
    this.sendState(socket, player, 'kill');
    return damage;
  }

  async command(socket, player, packet) {
    if (await handleCrafting(this,socket,player,packet)) return;
    if (await handleAuction(this,socket,player,packet)) return;
    if (await handleQuest(this,socket,player,packet)) return;
    if (await handleEconomy(this,socket,player,packet)) return;
    if (await handleSkillCommand(this,socket,player,packet)) return;
    if (await handleTalisman(this,socket,player,packet)) return;
    if (await handleEvent(this,socket,player,packet)) return;
    const character = player.character;
    const ack = (ok, why = '', extra = {}) => this.send(socket, { op: 'ack', rid: packet.rid, ok, why, ...extra });
    if (packet.cmd === 'ui.mo') { ack(true); return; }
    if (packet.cmd === 'loot.pick') {
      const map = this.mapState(character.mapId,player);
      const drop = map.loot.get(packet.id || packet.lootId);
      if (!drop || (drop.owner && drop.owner !== player.account.id) || distance(character, drop) > RULES.lootRange) { ack(false, 'Vật phẩm ở quá xa hoặc không thuộc về ngươi.'); return; }
      if (drop.item === 'linh_thach') character.save.stones += drop.n;
      else character.save.bag[drop.item] = Math.min(9999, (character.save.bag[drop.item] || 0) + drop.n);
      map.loot.delete(drop.id);
      try { await this.save(player); }
      catch (error) { map.loot.set(drop.id, drop); throw error; }
      this.broadcast(character.mapId, { op: 'loot_gone', id: drop.id, by: player.account.id },null,player.account.id);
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

  async handlePacket(socket, packet) {
    const player = this.players.get(socket);
    if (!player) return;
    if (packet.op === 'create_char') { await this.createCharacter(socket, player, packet.appearance); return; }
    if (packet.op === 'ping') { this.send(socket, { op: 'pong', t: packet.t }); return; }
    if (!player.character) throw new ApiError(409, 'Cần tạo nhân vật.', 'no_char');
    if (await handleSocial(this,socket,player,packet)) return;
    if (await handleCompanion(this,socket,player,packet)) return;
    if (await handleFormation(this,socket,player,packet)) return;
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
        { op: packet.channel === 'world' ? 'world_chat' : 'chat', id: player.account.id, name: player.character.appearance.name, text },null,player.account.id);
    } else if (packet.op === 'skill' || packet.op === 'act') await handleSkillPacket(this,socket,player,packet);
    else if (packet.op === 'daihoi') await handleEvent(this,socket,player,packet);
    else if (packet.op === 'so') this.send(socket, { op: 'so', v: 'independent-gameplay-v2', d: economyNumbers(this,packet.x), ...skillNumbers(this,packet.x) });
    else this.send(socket, { op: 'err', code: 'not_implemented', msg: `Gói ${String(packet.op || '').slice(0, 60)} chưa được hỗ trợ.` });
  }

  async tickNow() {
    if (this.closed || this.ticking) return;
    this.ticking = true;
    try {
      const now = Date.now();
      const bootstraps=[...this.pendingMapBootstraps];this.pendingMapBootstraps.clear();
      for(const[socket,player]of bootstraps)if(socket.readyState===1&&player.character){await bootstrapFormations(this,socket,player);await bootstrapSocial(this,socket,player);}
      await tickAuctions(this,now);await tickSocial(this,now);
      const dt = Math.min(1,Math.max(0,(now-(this.resourceTick||now))/1000));
      this.resourceTick=now;
      for (const player of this.players.values()) { tickEconomy(this,player,dt,now); if(player.character) tickQuest(this,player,now); await tickSkills(this,player,now); await tickTalismans(this,player,now); tickCrafting(this,player,now); await tickCompanions(this,player,now); await tickFormations(this,player,now); }
      await tickEvent(this,now);
      tickCombat(this, now);
      for (const map of this.maps.values()) for (const mob of map.mobs.values()) {
        if (mob.d && now >= mob.respawnAt) { mob.d = false; mob.hp = mob.hm; mob.skillEffects={}; if(Number.isFinite(mob.spawnX)){mob.x=mob.spawnX;mob.y=mob.spawnY;} }
      }
      const dirtyPlayers=[];
      for (const [socket, player] of this.players) {
        if (!player.character || socket.readyState !== 1) continue;
        const map = this.mapState(player.character.mapId,player);
        this.send(socket, { op: 'snap', t: now, p: [...this.players.entries()]
          .filter(([other, value]) => other !== socket && value.character?.mapId === player.character.mapId && (!['personal','match'].includes(this.data.maps[player.character.mapId]?.scope) || value.account.id === player.account.id)).map(([, value]) => this.position(value)), e: [...map.mobs.values()].filter(m=>(m.requireStage||0)<=player.character.save.stage) });
        if (player.dirty && now - this.lastSave >= RULES.saveIntervalMs) dirtyPlayers.push(player);
      }
      if(dirtyPlayers.length) {
        await this.store.saveCharacters(dirtyPlayers.map(player=>({userId:player.account.id,character:player.character})));
        for(const player of dirtyPlayers)player.dirty=false;
      }
      if (now - this.lastSave >= RULES.saveIntervalMs) this.lastSave = now;
    } finally { this.ticking = false; }
  }

  async disconnectNow(socket) {
    const player = this.players.get(socket);
    if (!player) return;
    player.disconnected = true;
    await disconnectSocial(this,socket,player);
    this.pendingMapBootstraps.delete(socket);
    this.players.delete(socket);
    if (player.character) this.broadcast(player.character.mapId, { op: 'leave', id: player.account.id },null,player.account.id);
    await this.save(player);
  }

  async close() {
    this.closed = true;
    await this.operationQueue;
    await Promise.all([...this.players.keys()].map(socket => this.disconnectNow(socket)));
  }
}
