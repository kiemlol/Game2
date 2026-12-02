import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {handleCompanion,tickCompanions,companionSnapshot,companionExtraSnapshot,grantCompanionLoot,COMPANION_RULES} from '../companions.mjs';
const data=JSON.parse(await readFile(new URL('../data-snapshot.json',import.meta.url),'utf8'));
function fixture(){let time=1000000;const sent=[],hits=[],socket={readyState:1},p={account:{id:'owner'},epoch:1,character:{mapId:'thanh_truc_lam',x:50,y:100,hp:100,mp:100,sp:30,bp:50,save:structuredClone(data.defaultSave)}};
 p.character.save.realm='truc_co_3';p.character.save.stage=50;
 const mob={id:'mob',t:'sau_truc',x:100,y:100,hp:100,d:false,aggressive:true};const map={mobs:new Map([[mob.id,mob]])};
 const world={data,now:()=>time,random:()=>.9,players:new Map([[socket,p]]),mapState(id,owner){assert.equal(owner,p);return map;},walkable:()=>true,send(ws,value){sent.push(value);},broadcast(id,value,except,owner){assert.equal(owner,p.account.id);sent.push(value);},async save(){},sendState(){},async damageMob(ws,owner,target,damage,options){assert.equal(owner,p);hits.push({target,damage,options});target.hp-=damage;target.d=target.hp<=0;return damage;}};
 return{world,p,socket,mob,sent,hits,time:()=>time,advance(ms){time+=ms;}};
}
async function cmd(f,action,extra={}){await handleCompanion(f.world,f.socket,f.p,{op:'cmd',cmd:'linhsung.'+action,rid:'r',...extra});return f.sent.findLast(p=>p.op==='ack');}
async function hatch(f){f.p.character.save.bag.linh_noan=1;let r=await cmd(f,'ap');assert(r.ok);f.advance(COMPANION_RULES.hatchMs);r=await cmd(f,'no',{id:r.moi});assert(r.ok);return r.moi;}
test('legacy seals convert once into isolated authentic v2 individual save and UI snapshot',async()=>{
 const f=fixture();f.p.character.save.bag.linh_ho_xich_diem=1;f.p.character.save.bound ||= {};f.p.character.save.bound.linh_ho_xich_diem=1;let r=await cmd(f,'khai',{id:'linh_ho_xich_diem'});assert(r.ok);assert.match(r.moi,/^ls_[0-9a-z]{6,12}_[0-9a-f]{8}$/);
 const s=f.p.character.save.linhSung;assert.equal(s.v,2);assert.equal(s.ds.length,1);assert.equal(s.ds[0].kb,1);assert.equal(f.p.character.save.bag.linh_ho_xich_diem,undefined);
 assert.equal((await cmd(f,'khai',{id:'linh_ho_xich_diem'})).ok,false);assert.equal(f.p.character.save.linhSung.ds.length,1);
 const snapshot=companionSnapshot(f.world,f.p);assert(snapshot.v2);assert.equal(snapshot.ds[0].k,'linh_ho_xich_diem');assert.equal(snapshot.ds[0].ep,0);
 assert.equal((await cmd(f,'goi',{id:'another-owner-pet'})).ok,false);
});
test('source realm gates, map restrictions, combat modes, LOS, owner scope and skill unlocks',async()=>{
 const f=fixture(),id=await hatch(f);f.p.character.save.realm='truc_co_2';assert.equal((await cmd(f,'goi',{id})).ok,false);
 f.p.character.save.realm='truc_co_3';assert.equal((await cmd(f,'goi',{id})).ok,true);assert.equal(companionExtraSnapshot(f.world,f.p).l[0][0],'owner');
 f.advance(2000);await tickCompanions(f.world,f.p,f.time());assert.equal(f.hits.length,1);assert.equal(f.hits[0].options.kind,'companion');assert(f.sent.some(p=>p.op==='linhsung'&&p.act==='cast'));
 await cmd(f,'cheDo',{che:'theo'});f.advance(10000);await tickCompanions(f.world,f.p,f.time());assert.equal(f.hits.length,1);
 await cmd(f,'cheDo',{che:'ho'});f.mob.aggressive=false;await tickCompanions(f.world,f.p,f.time());assert.equal(f.hits.length,1);
 f.mob.aggressive=true;f.world.walkable=()=>false;await tickCompanions(f.world,f.p,f.time());assert.equal(f.hits.length,1);
 assert.equal((await cmd(f,'chieu',{id,skillId:'foreign-or-locked-skill'})).ok,false);
 f.p.character.mapId='hac_thi';await tickCompanions(f.world,f.p,f.time());assert.equal(f.p.character.save.linhSung.ra,'');
});
test('feeding and evolution consume exact server costs atomically with closed realm gates',async()=>{
 const f=fixture(),id=await hatch(f);assert.equal((await cmd(f,'an',{id})).ok,false);f.p.character.save.bag.linh_sung_dan=4;
 for(let i=0;i<4;i++)assert((await cmd(f,'an',{id})).ok);
 let pet=f.p.character.save.linhSung.ds[0];assert.equal(pet.hx,100);assert.equal(pet.cap,2);assert.equal(f.p.character.save.bag.linh_sung_dan,undefined);
 f.p.character.save.bag.hoa_hinh_thach=1;assert.equal((await cmd(f,'tienHoa',{id})).ok,false);assert.equal(f.p.character.save.bag.hoa_hinh_thach,1);
 f.p.character.save.realm='ket_dan_1';assert((await cmd(f,'tienHoa',{id})).ok);pet=f.p.character.save.linhSung.ds[0];assert.equal(pet.ht,2);assert.equal(pet.hx,0);assert.equal(f.p.character.save.bag.hoa_hinh_thach,undefined);
});
test('egg hatch timing/capacity, locking, release and recovery resist retries and resource bypass',async()=>{
 const f=fixture();f.p.character.save.bag.linh_noan=3;const r=await cmd(f,'ap');assert(r.ok);assert.equal((await cmd(f,'no',{id:r.moi})).ok,false);
 assert((await cmd(f,'ap')).ok);assert.equal((await cmd(f,'ap')).ok,false);assert.equal(f.p.character.save.bag.linh_noan,1);
 f.advance(60000);assert((await cmd(f,'no',{id:r.moi})).ok);assert.equal((await cmd(f,'no',{id:r.moi})).ok,false);
 const id=r.moi;assert((await cmd(f,'khoa',{id,bat:true})).ok);assert.equal((await cmd(f,'tha',{id})).ok,false);
 await cmd(f,'khoa',{id,bat:false});const pet=f.p.character.save.linhSung.ds[0];pet.guc=f.time()+60000;
 assert.equal((await cmd(f,'hoi',{id})).ok,false);f.p.character.save.bag.linh_sung_dan=1;assert((await cmd(f,'hoi',{id})).ok);assert.equal((await cmd(f,'hoi',{id})).ok,false);
 assert((await cmd(f,'tha',{id})).ok);assert.equal(f.p.character.save.linhSung.ds.length,0);
});
test('boss loot is real owner inventory and one receipt per death, ordinary mobs do not grant pets',()=>{
 const f=fixture();f.world.random=()=>0;
 assert.deepEqual(grantCompanionLoot(f.world,f.p,f.mob),[]);
 const boss={id:'boss',def:{isBoss:true},respawnAt:700000};assert.equal(grantCompanionLoot(f.world,f.p,boss).length,3);
 assert.deepEqual(grantCompanionLoot(f.world,f.p,boss),[]);assert.equal(f.p.character.save.bag.linh_noan,1);
 boss.respawnAt++;assert.equal(grantCompanionLoot(f.world,f.p,boss).length,3);assert.equal(f.p.character.save.bag.linh_noan,2);
});
