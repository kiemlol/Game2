import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleSkillPacket, handleSkillCommand, tickSkills, absorbSkillDamage, skillMobControl, skillNumbers, markSkillDowned, downedSkillPacket, modifyIncomingSkillDamage, modifyOutgoingSkillDamage, passiveMovementMultiplier, PASSIVE_RULES } from '../skills.mjs';
const data = JSON.parse(await readFile(new URL('../data-snapshot.json', import.meta.url), 'utf8'));
function fixture() {
  const sent = [], damaged = [];
  const socket = { readyState: 1 };
  const character = { mapId: 'thanh_truc_lam', x: 50, y: 100, dir: 2, hp: 100, mp: 100, sp: 30, bp: 50,
    save: structuredClone(data.defaultSave), appearance: { name: 'Skill test' } };
  const player = { account: { id: 'own-player' }, character, epoch: 0, dirty: false };
  const mob = { id: 'mob', t: 'sau_truc', x: 100, y: 100, hp: 1000, hm: 1000, d: false };
  const world = { data, players: new Map([[socket, player]]),
    mapState(id, owner) { assert.equal(owner, player, 'private map owner is supplied'); return { mobs: new Map([[mob.id, mob]]) }; },
    send(ws, packet) { sent.push(packet); },
    broadcast(map, packet, except, owner) { assert.equal(owner, player.account.id, 'personal effects are scoped'); sent.push(packet); },
    walkable() { return true; },
    async damageMob(ws, p, target, amount) { damaged.push({ id: target.id, amount }); target.hp = Math.max(0, target.hp - amount); target.d = !target.hp; return amount; },
    async save() {}, sendState(ws,p,reason) { sent.push({op:'state', reason, save: structuredClone(p.character.save)}); },
    sendMap() {}, spawn() { return { x: 272, y: 860 }; },
  };
  return { world, socket, player, character, mob, sent, damaged };
}
const ownBook = (f, id) => { f.character.save.bag[data.skills[id].book] = 1; };
const cast = (f, id, extra = {}) => handleSkillPacket(f.world, f.socket, f.player, { op: 'skill', skillId: id, targetId: f.mob.id, ...extra });
const command = (f, cmd, extra = {}) => handleSkillCommand(f.world, f.socket, f.player, { op: 'cmd', rid: 'test', cmd, ...extra });
const lastAck = f => f.sent.filter(packet => packet.op === 'ack').at(-1);

test('book ownership, realm, mana, cooldown and invalid targets cannot be bypassed', async () => {
  const f = fixture(); await cast(f, 'hoa_cau'); assert.equal(f.character.mp, 100); assert.equal(f.damaged.length, 0);
  ownBook(f, 'hoa_cau'); f.character.mp = 0; await cast(f, 'hoa_cau'); assert.equal(f.damaged.length, 0);
  f.character.mp = 100; f.mob.x = 800; await cast(f, 'hoa_cau'); assert.equal(f.character.mp, 100);
  f.mob.x = 100; f.world.walkable = () => false; await cast(f, 'hoa_cau'); assert.equal(f.character.mp, 100);
  f.world.walkable = () => true;
  const before = Date.now(); await cast(f, 'hoa_cau'); assert.equal(f.character.mp, 86); assert.equal(f.damaged.length, 0);
  await tickSkills(f.world, f.player, before + 600); assert.equal(f.damaged.length, 1); assert.equal(f.sent.findLast(p=>p.op==='skill_res').s,'hoa_cau');
  await cast(f,'hoa_cau'); assert.equal(f.character.mp,86); assert.equal(f.damaged.length,1);
  const high = fixture(); ownBook(high,'xich_ma_hoa_than'); await cast(high,'xich_ma_hoa_than'); assert.equal(high.character.mp,100);
});

test('cast interruption, damage over time and private owner scope use authoritative state', async () => {
  const f = fixture(); ownBook(f,'hoa_cau'); const now=Date.now(); await cast(f,'hoa_cau');
  f.character.x += 30; await tickSkills(f.world,f.player,now+700); assert.equal(f.damaged.length,0);
  const burn = fixture(); ownBook(burn,'hoa_cau'); const at=Date.now(); await cast(burn,'hoa_cau');
  await tickSkills(burn.world,burn.player,at+600); await tickSkills(burn.world,burn.player,at+1700);
  assert.equal(burn.damaged.length,2); assert(burn.damaged[1].amount < burn.damaged[0].amount);
});

test('self shielding changes real incoming damage and emits original status packet fields', async () => {
  const f=fixture();ownBook(f,'kim_chung_trao');const now=Date.now();await cast(f,'kim_chung_trao');
  await tickSkills(f.world,f.player,now+500);const shield=f.sent.findLast(p=>p.op==='status');assert(shield.sh>0);assert(shield.shT>0);
  assert.equal(absorbSkillDamage(f.player,8,now+600),0);assert.equal(absorbSkillDamage(f.player,5,now+700),3);
  assert.equal(absorbSkillDamage(f.player,5,now+7000),5);
  const root={skillEffects:{root:{until:now+1000}}};assert.equal(skillMobControl(root,now).canMove,false);assert.equal(skillMobControl(root,now).canAttack,true);
  assert.equal(skillMobControl(root,now+2000).canMove,true);
});

test('active selection and passive equip are backed by owned books and persisted source keys',async()=>{
  const f=fixture();await command(f,'skill.select',{skillId:'hoa_cau'});assert.equal(lastAck(f).ok,false);
  ownBook(f,'hoa_cau');await command(f,'skill.select',{skillId:'hoa_cau'});assert.equal(f.character.save.flags.phap_thuat_dung,'hoa_cau');
  f.character.save.bag[data.passives.moc_xuan.book]=1;await command(f,'skill.biDong',{skillId:'moc_xuan',on:1});assert.deepEqual(f.character.save.flags.bi_dong_chon,['moc_xuan']);
  await command(f,'skill.biDong',{skillId:'moc_xuan',on:0});assert.deepEqual(f.character.save.flags.bi_dong_chon,[]);
});

test('meditation validates tutorial item and stone, then regenerates authoritative resources',async()=>{
  const f=fixture();f.character.save.stage=4;f.character.mapId='tan_vien';
  await command(f,'meditate',{on:1});assert.equal(lastAck(f).ok,false);
  const stone=data.maps.tan_vien.props.find(p=>p.id==='dai_da');f.character.x=stone.tx*32+16;f.character.y=stone.ty*32+28;f.character.save.bag.tay_tuy_thang=1;
  await command(f,'meditate',{on:1});assert.equal(lastAck(f).ok,true);assert.equal(f.character.save.realm,'luyen_khi_1');assert.equal(f.character.save.flags.tay_tuy_xong,true);assert.equal(f.character.save.bag.tay_tuy_thang,undefined);
  f.character.hp=50;f.player.skillState.lastHp=50;f.character.mp=50;
  await tickSkills(f.world,f.player,Date.now()+1000);assert(f.character.hp>50);assert(f.character.mp>50);assert(f.character.save.exp>0);
});

test('breakthrough requires exact source items and quest gates and preserves closed realms',async()=>{
  const f=fixture();f.character.save.realm='luyen_khi_2';f.character.save.exp=1000;f.character.save.stage=11;f.character.save.bag.tu_khi_dan=1;
  await command(f,'breakthrough');assert.equal(lastAck(f).ok,false);assert.equal(f.character.save.bag.tu_khi_dan,1);
  f.character.save.stage=12;await command(f,'breakthrough');assert.equal(lastAck(f).ok,true);assert.equal(f.character.save.realm,'luyen_khi_3');assert.equal(f.character.save.bag.tu_khi_dan,undefined);
  f.character.save.realm='truc_co_3';f.character.save.stage=99;f.character.save.exp=1000;f.character.save.flags.thang_tam_kiep_ket_dan=true;f.character.save.bag.hang_tran_dan=1;f.character.save.bag.van_nien_linh_chi=1;
  await command(f,'breakthrough');assert.equal(lastAck(f).ok,false);assert.equal(f.character.save.realm,'truc_co_3');assert.equal(f.character.save.bag.hang_tran_dan,1);
});

test('home and spot revival enforce waiting, limits and invulnerability',async()=>{
  const f=fixture();f.character.hp=0;f.character.downedAt=Date.now();await command(f,'revive',{mode:'spot'});assert.equal(lastAck(f).ok,false);
  f.character.downedAt-=11000;f.character.reviveReadyAt-=11000;await command(f,'revive',{mode:'spot'});assert.equal(lastAck(f).ok,true);assert.equal(f.character.hp,35);assert.equal(absorbSkillDamage(f.player,10),0);
  f.character.hp=0;f.character.downedAt=Date.now()-11000;await command(f,'revive',{mode:'home'});assert.equal(f.character.mapId,'tan_vien');assert.equal(f.character.hp,60);assert(f.sent.some(p=>p.op==='revived'));
});

test('numeric UI requests return only source table numeric values',()=>{
  const f=fixture();const result=skillNumbers(f.world,[['c','hoa_cau'],['b','moc_xuan'],['c','__proto__']]);
  assert.equal(result.c.hoa_cau.mp,14);assert.equal(result.b.moc_xuan.cooldown,7);assert.equal(Object.hasOwn(result.c,'__proto__'),false);
});

function passives(f, ids) {
  f.character.save.realm='truc_co_1'; f.character.save.flags.bi_dong_chon=ids;
  for(const id of ids)f.character.save.bag[data.passives[id].book]=1;
  f.world.random=()=>.99;
}
test('automatic Kim Quang blocks with resource and persisted cooldown; ownership and realm remain enforced',()=>{
  const f=fixture();passives(f,['kim_quang_chao']);const now=Date.now();
  assert.equal(modifyIncomingSkillDamage(f.world,f.player,15,now),5);assert.equal(f.character.hp,100);assert.equal(f.character.sp,29);
  assert.equal(modifyIncomingSkillDamage(f.world,f.player,15,now+1),15);
  const persisted=structuredClone(f.character.save.flags);delete f.player.skillState;f.character.save.flags=persisted;
  assert.equal(modifyIncomingSkillDamage(f.world,f.player,15,now+2),15);
  delete f.character.save.bag.bi_tich_kim_quang_chao;assert.equal(modifyIncomingSkillDamage(f.world,f.player,15,now+6000),15);
  passives(f,['ho_tam']);f.character.save.realm='pham_nhan';f.character.hp=20;
  assert.equal(modifyIncomingSkillDamage(f.world,f.player,10,now+7000),10);assert.equal(f.character.sp,29);
});
test('Moc Xuan heals after hit, never resurrects and cannot proc without SP',async()=>{
  const f=fixture();passives(f,['moc_xuan']);const now=Date.now();
  const damage=modifyIncomingSkillDamage(f.world,f.player,20,now);assert.equal(f.character.hp,100);f.character.hp-=damage;
  await tickSkills(f.world,f.player,now+1);assert.equal(f.character.hp,90);
  f.character.sp=0;assert.equal(modifyIncomingSkillDamage(f.world,f.player,20,now+8000),20);assert.equal(f.player.skillState.pendingHeal,0);
  f.character.sp=30;f.character.hp=5;f.character.hp-=modifyIncomingSkillDamage(f.world,f.player,20,now+9000);
  await tickSkills(f.world,f.player,now+9001);assert(f.character.hp<=0);
});
test('Phong Hanh independently dodges only when selected and defers dodge healing',async()=>{
  const f=fixture();passives(f,['phong_hanh']);f.world.random=()=>0;f.character.hp=70;
  assert.equal(passiveMovementMultiplier(f.world,f.player),1.05);assert.equal(modifyIncomingSkillDamage(f.world,f.player,20),0);
  assert.equal(f.character.hp,70);await tickSkills(f.world,f.player);assert.equal(f.character.hp,73);
  f.character.save.flags.bi_dong_chon=[];assert.equal(passiveMovementMultiplier(f.world,f.player),1);assert.equal(modifyIncomingSkillDamage(f.world,f.player,20),20);
});
test('Ho Tam protects subsequent hits; Ma Khi arms on first heavy hit and reduces next',()=>{
  const f=fixture();passives(f,['ho_tam']);f.character.hp=45;const now=Date.now();
  assert.equal(modifyIncomingSkillDamage(f.world,f.player,10,now),10);
  assert.equal(modifyIncomingSkillDamage(f.world,f.player,20,now+1),15);
  const m=fixture();passives(m,['ma_khi']);assert.equal(modifyIncomingSkillDamage(m.world,m.player,30,now),30);
  assert.equal(modifyIncomingSkillDamage(m.world,m.player,30,now+1),20);
});
test('Kiem Y counts sword basic hits only, and Moc Sinh rewards actual kills only once',async()=>{
  const f=fixture();passives(f,['kiem_y','moc_sinh']);f.character.save.equipment.weapon='kiem_go';const now=Date.now();
  assert.deepEqual([0,1,2].map(i=>modifyOutgoingSkillDamage(f.world,f.player,f.mob,10,now+i)),[10,10,10]);
  assert.equal(modifyOutgoingSkillDamage(f.world,f.player,f.mob,10,now+3,'dot'),10);
  assert.equal(modifyOutgoingSkillDamage(f.world,f.player,f.mob,10,now+4),15);
  f.character.hp=50;f.character.mp=50;f.mob.hp=5;
  modifyOutgoingSkillDamage(f.world,f.player,f.mob,10,now+5,'skill');f.mob.hp=0;f.mob.d=true;
  await tickSkills(f.world,f.player,now+6);assert.equal(f.character.hp,54);assert.equal(f.character.mp,54);
  await tickSkills(f.world,f.player,now+7);assert.equal(f.character.hp,54);
});
test('Tu Linh, Tho Thuan and support passives restore real stats, respect cooldowns and SP',async()=>{
  const f=fixture();passives(f,['tu_linh','tho_thuan','cat_tuong','thao_duoc']);f.character.mp=50;f.character.hp=50;f.character.bp=10;
  const now=Date.now();await tickSkills(f.world,f.player,now);assert.equal(f.character.hp,54);assert.equal(f.character.bp,12);
  await tickSkills(f.world,f.player,now+2100);assert.equal(f.player.skillState.shield.hp,15);
  await tickSkills(f.world,f.player,now+5100);assert.equal(f.character.mp,58);
  assert.equal(f.character.hp,54);assert.equal(f.character.bp,12);
});
test('Bang Tam shortens control once, fire passive extends burn and Tinh Tam discounts next cast',async()=>{
  const f=fixture();passives(f,['bang_tam']);const now=Date.now();
  await tickSkills(f.world,f.player,now);f.player.skillState.effects.root={until:now+10001};
  await tickSkills(f.world,f.player,now+1);const until=f.player.skillState.effects.root.until;
  assert.equal(until,now+6501);await tickSkills(f.world,f.player,now+2);assert.equal(f.player.skillState.effects.root.until,until);
  const fire=fixture();passives(fire,['hoa_mach','tinh_tam']);ownBook(fire,'hoa_cau');fire.world.random=()=>0;
  await cast(fire,'hoa_cau');assert.equal(fire.character.mp,89);assert.equal(fire.character.sp,24);
  const castAt=Date.now();await tickSkills(fire.world,fire.player,castAt+600);
  assert(fire.mob.skillEffects.burn.until>=castAt+3500);assert.equal(fire.character.sp,21);
});


test('death deadline is stable and missing legacy timestamps cannot permanently block revive',async()=>{
 const f=fixture();f.character.hp=0;const now=Date.now();markSkillDowned(f.player,now);
 assert.equal(downedSkillPacket(f.player,now).waitMs,1200);assert.equal(downedSkillPacket(f.player,now).left,3);
 markSkillDowned(f.player,now+500);assert.equal(f.character.reviveReadyAt,now+1200);
 f.character.reviveReadyAt=now-1;await command(f,'revive',{mode:'spot'});assert.equal(lastAck(f).ok,true);assert.equal(f.character.reviveReadyAt,undefined);
 const legacy=fixture();legacy.character.hp=0;await command(legacy,'revive',{mode:'home'});assert.equal(lastAck(legacy).ok,true);
});

test('meditation keeps 100ms vitals while full quest/save state is limited to 1Hz and commands stay immediate',async()=>{
 const f=fixture();f.character.save.realm='luyen_khi_1';f.character.save.stage=5;
 Object.assign(f.character,{hp:40,mp:40,sp:5,bp:10});
 f.world.sendVitals=(socket,p)=>f.sent.push({op:'you',hp:p.character.hp,mp:p.character.mp,sp:p.character.sp,bp:p.character.bp});
 await command(f,'meditate',{on:1});const start=f.player.lastFullStateAt;
 f.player.skillState.lastTick=start;f.player.skillState.lastHp=40;
 f.sent.length=0;
 for(let i=1;i<=10;i++)await tickSkills(f.world,f.player,start+i*100);
 const full=f.sent.filter(p=>p.op==='state');const vitals=f.sent.filter(p=>p.op==='you');
 assert.equal(full.length,1);assert.equal(vitals.length,9);
 assert(vitals.at(-1).hp>vitals[0].hp);assert(vitals.at(-1).mp>vitals[0].mp);
 assert.equal(full[0].reason,'meditate');assert(full[0].save.exp>0);
 // A real quest/inventory-affecting command still emits an immediate full state.
 ownBook(f,'hoa_cau');f.character.save.flags.quest_sync_test=true;
 await command(f,'skill.select',{skillId:'hoa_cau'});
 assert.equal(f.sent.filter(p=>p.op==='state').length,2);
 assert.equal(f.sent.findLast(p=>p.op==='state').save.flags.quest_sync_test,true);
});
