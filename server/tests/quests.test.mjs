import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {handleQuest,progressQuests,recordQuestKill,recordEconomyAction,tickQuest,reconcileQuestRewards}from '../quests.mjs';
const data=JSON.parse(fs.readFileSync(new URL('../data-snapshot.json',import.meta.url)));
function fixture(){const messages=[];const player={character:{hp:100,mapId:'tan_vien',x:0,y:0,save:structuredClone(data.defaultSave)}};const world={data,send:(s,p)=>messages.push(p),save:async()=>{},sendState:()=>{}};return{world,player,messages,at(id,map='tan_vien'){player.character.mapId=map;const m=data.maps[map],p=[...(m.props||[]),...(m.interactables||[])].find(p=>p.id===id);assert.ok(p,id);player.character.x=p.tx*32+16;player.character.y=p.ty*32+28;},async cmd(cmd,fields={}){await handleQuest(world,{},player,{op:'cmd',rid:1,cmd,...fields});return messages.at(-1);}};}
test('initial quest follows NPC, three herbs, real recipe and stage progression',async()=>{const f=fixture();f.at('bia_da');assert.equal((await f.cmd('talk',{flag:'doc_bia_da'})).ok,true);assert.equal(f.player.character.save.stage,2);for(const p of data.maps.tan_vien.props.filter(p=>p.type==='herb').slice(0,3)){f.at(p.id);assert.equal((await f.cmd('gather',{propId:p.id})).ok,true);}assert.equal(f.player.character.save.stage,3);f.at('dan_lo');assert.equal((await f.cmd('brew',{recipeId:'tay_tuy_thang'})).ok,true);assert.equal(f.player.character.save.stage,4);assert.equal(f.player.character.save.bag.tay_ue_thao,undefined);assert.equal(f.player.character.save.bag.tay_tuy_thang,1);});
test('forged flags, remote actions, premature turn-ins and depleted recipe fail atomically',async()=>{const f=fixture();const original=structuredClone(f.player.character);assert.equal((await f.cmd('talk',{flag:'bi_tich_hoan_thanh'})).ok,false);assert.deepEqual(f.player.character,original);assert.equal((await f.cmd('talk',{flag:'doc_bia_da'})).ok,false);f.at('dan_lo');assert.equal((await f.cmd('brew',{recipeId:'tay_tuy_thang'})).ok,false);assert.equal((await f.cmd('quest.turnIn')).ok,false);});
test('cached VM keeps independent nested metadata, food, inventory and two players separate',()=>{const a=fixture(),b=fixture();a.player.character.save.flags.independent_nested={x:{y:7}};a.player.character.save.custom={skills:[1,2]};a.player.character.save.bag.tay_ue_thao=2;progressQuests(a.world,a.player);progressQuests(b.world,b.player);progressQuests(a.world,a.player);assert.equal(a.player.character.save.bag.tay_ue_thao,2);assert.equal(b.player.character.save.bag.tay_ue_thao,undefined);assert.deepEqual(a.player.character.save.flags.independent_nested,{x:{y:7}});assert.deepEqual(a.player.character.save.custom,{skills:[1,2]});});
test('forest kills are stage and location filtered, generic root increment removed',()=>{const f=fixture(),s=f.player.character.save;s.stage=5;s.flags.nhan_viec_ly_thanh=true;s.kills=1;recordQuestKill(f.world,f.player,{t:'sau_truc'});assert.equal(f.player.character.save.kills,0);f.player.character.mapId='thanh_truc_lam';f.player.character.save.kills++;recordQuestKill(f.world,f.player,{t:'sau_truc'});assert.equal(f.player.character.save.kills,1);});
test('persistence failure restores state and emits failure',async()=>{const f=fixture();f.at('bia_da');f.world.save=async()=>{throw Error('disk');};const before=structuredClone(f.player.character);assert.equal((await f.cmd('talk',{flag:'doc_bia_da'})).ok,false);assert.deepEqual(f.player.character,before);});
test('farm consumes seed, denies replay and requires real water access',async()=>{const f=fixture();f.player.character.save.stage=8;f.player.character.save.realm='luyen_khi_1';f.player.character.save.bag.hat_linh_diep=1;f.at('plot_1','vuon_ca_nhan');assert.equal((await f.cmd('farm.sow',{plot:'plot_1',seed:'hat_linh_diep'})).ok,true);assert.equal(f.player.character.save.bag.hat_linh_diep,undefined);assert.equal((await f.cmd('farm.sow',{plot:'plot_1',seed:'hat_linh_diep'})).ok,false);assert.equal((await f.cmd('farm.harvest',{plot:'plot_1'})).ok,false);});
test('manual forest turn-in requires objectives, local NPC and only grants reward once',async()=>{const f=fixture(),s=f.player.character.save;s.stage=6;s.patrolKills=5;s.flags.nhan_viec_ly_thanh=true;s.harvested=Object.fromEntries(data.quest.CLUE_IDS.slice(0,3).map(id=>[id,true]));f.at('dan_lo');assert.equal((await f.cmd('quest.turnIn')).ok,false);f.at('ly_thanh','thanh_truc_lam');assert.equal((await f.cmd('quest.turnIn')).ok,true);assert.equal(f.player.character.save.stage,7);assert.equal(f.player.character.save.bag.truc_diep_boi,1);assert.equal((await f.cmd('quest.turnIn')).ok,false);assert.equal(f.player.character.save.bag.truc_diep_boi,1);});
test('quiz rejects boolean forgery and wrong answers, accepts a public tier-specific answer',async()=>{const f=fixture();f.player.character.save.stage=17;f.at('su_phu');assert.equal((await f.cmd('quest.bachKhoaAnswer',{correct:true})).ok,false);assert.equal((await f.cmd('quest.bachKhoaAnswer',{question:'Tụ Khí Đan dùng để làm gì?',answer:'wrong'})).ok,false);assert.equal((await f.cmd('quest.bachKhoaAnswer',{question:'Tụ Khí Đan dùng để làm gì?',answer:'Phá quan khi Đạo Hạnh đã đầy'})).ok,true);assert.equal(f.player.character.save.flags[data.quest.BACH_KHOA_PROGRESS_FLAG],1);});
test('garden kills grant actual quest water and resource cooldown cannot be bypassed',async()=>{const f=fixture();f.player.character.mapId='vuon_ca_nhan';f.player.character.save.kills=1;recordQuestKill(f.world,f.player,{t:'duoc_linh_thu'});assert.equal(f.player.character.save.bag.linh_thuy,1);const prop=data.maps.tan_vien.props.find(p=>p.type==='ling_chi_prop');f.at(prop.id);assert.equal((await f.cmd('resource.harvest',{propId:prop.id})).ok,true);assert.equal((await f.cmd('resource.harvest',{propId:prop.id})).ok,false);assert.equal(f.player.character.save.bag.nam_linh_chi,1);});

test('verified species provide quest loot and cave key is conditional and one-time',()=>{const f=fixture();f.player.character.save.stage=15;for(const [type,item]of [['yeu_quai_ha_pham','yeu_cot'],['doc_dang_yeu','doc_dang_doc_dich'],['bach_ho_tuyet','nanh_ho'],['xich_nhan_nguu','nguu_sung']]){recordQuestKill(f.world,f.player,{t:type});assert.equal(f.player.character.save.bag[item],1);}f.player.character.mapId='hang_dong_co';f.player.character.save.flags.hang_dong_da_nhan=true;recordQuestKill(f.world,f.player,{t:'thach_giap_yeu'});assert.equal(f.player.character.save.bag.thach_giap_tinh_hach,1);recordQuestKill(f.world,f.player,{t:'thach_giap_yeu'});assert.equal(f.player.character.save.bag.thach_giap_tinh_hach,1);});
test('escort requires trusted ordered route, movement, elapsed time and destination NPC',async()=>{const f=fixture();f.player.character.save.stage=8;f.player.character.save.realm='luyen_khi_4';f.at('dai_phu','duoc_vien');assert.equal((await f.cmd('seed.start',{taskId:'ho_tong_chau'})).ok,true);f.at('su_phu');assert.equal((await f.cmd('seed.escortComplete',{finished:true,elapsed:999999})).ok,false);
 f.player.character.mapId='duoc_vien';let r=f.player.character.save.flags.independent_escort;r.startedAt=Date.now()-30000;r.lastAt=r.startedAt;r.lastMap='duoc_vien';r.lastX=f.player.character.x;r.lastY=f.player.character.y;const t=r.startedAt;
 f.player.character.mapId='thanh_truc_lam';tickQuest(f.world,f.player,t+5000);for(let i=1;i<=4;i++){f.player.character.x+=100;tickQuest(f.world,f.player,t+5000+i*3000);}f.at('su_phu');tickQuest(f.world,f.player,t+22000);assert.equal((await f.cmd('seed.escortComplete')).ok,true);assert.equal(f.player.character.save.seedQuest.active,false);assert.ok(f.player.character.save.duocCong>0);assert.equal((await f.cmd('seed.escortComplete')).ok,false);});

test('NPC acceptance immediately grants the original one-time food, sword and garden seeds',async()=>{const f=fixture();f.player.character.save.stage=5;f.player.character.save.realm='luyen_khi_1';f.at('ly_thanh','thanh_truc_lam');assert.equal((await f.cmd('talk',{flag:'nhan_viec_ly_thanh'})).ok,true);assert.equal(f.player.character.save.bag.truc_kiem,1);assert.equal(f.player.character.save.bag.bat_com_linh_me,1);assert.equal((await f.cmd('talk',{flag:'nhan_viec_ly_thanh'})).ok,false);f.player.character.save.stage=7;f.at('dai_phu','duoc_vien');assert.equal((await f.cmd('talk',{flag:'bai_kien_dai_phu'})).ok,true);assert.equal(f.player.character.save.bag.hat_linh_diep,5);assert.equal(f.player.character.save.bag.hat_huyet_thao,5);progressQuests(f.world,f.player);assert.equal(f.player.character.save.bag.hat_linh_diep,5);});

test('a full bag cannot silently overfill or consume a harvest opportunity',async()=>{
 const f=fixture();f.player.character.save.stage=2;
 f.player.character.save.bag=Object.fromEntries(Object.keys(data.items).filter(k=>k!=='tay_ue_thao').slice(0,90).map(k=>[k,1]));
 const prop=data.maps.tan_vien.props.find(p=>p.type==='herb');f.at(prop.id);
 assert.equal((await f.cmd('gather',{propId:prop.id})).ok,false);
 assert.equal(f.player.character.save.bag.tay_ue_thao,undefined);assert.equal(f.player.character.save.harvested[prop.id],undefined);
});

test('full inventory defers verified monster quest loot until space is available',()=>{
 const f=fixture();f.player.character.mapId='vuon_ca_nhan';f.player.character.save.stage=11;
 f.player.character.save.bag=Object.fromEntries(Object.keys(data.items).filter(k=>k!=='linh_thuy').slice(0,90).map(k=>[k,1]));
 f.player.character.save.kills++;recordQuestKill(f.world,f.player,{t:'duoc_linh_thu'});
 assert.equal(f.player.character.save.bag.linh_thuy,undefined);assert.equal(f.player.character.save.flags.independent_pending_rewards.linh_thuy,1);
 delete f.player.character.save.bag[Object.keys(f.player.character.save.bag)[0]];tickQuest(f.world,f.player);
 assert.equal(f.player.character.save.bag.linh_thuy,1);assert.equal(f.player.character.save.flags.independent_pending_rewards.linh_thuy,undefined);
});

test('garden pond uses original lake.scoop command and unlocks permanent watering without water items',async()=>{
 const f=fixture();f.at('ho_bich_thuy','vuon_ca_nhan');assert.equal((await f.cmd('lake.scoop')).ok,false);
 f.player.character.save.stage=8;f.player.character.save.bag.hat_linh_diep=1;
 f.player.character.x=0;assert.equal((await f.cmd('lake.scoop')).ok,false);f.at('ho_bich_thuy','vuon_ca_nhan');
 assert.equal((await f.cmd('lake.scoop')).ok,true);assert.equal(f.player.character.save.flags.ho_bich_thuy_da_muc,true);assert.equal(f.player.character.save.bag.linh_tuyen_thuy,undefined);
 assert.equal((await f.cmd('lake.scoop')).ok,true);f.at('plot_1','vuon_ca_nhan');assert.equal((await f.cmd('farm.sow',{plot:'plot_1',seed:'hat_linh_diep'})).ok,true);assert.equal((await f.cmd('farm.water',{plot:'plot_1'})).ok,true);
});
test('Tay Ue herbs can be replenished after the tutorial and their original ninety-second regrowth',async()=>{
 const f=fixture(),prop=data.maps.tan_vien.props.find(p=>p.type==='herb');f.player.character.save.stage=5;f.at(prop.id);
 assert.equal((await f.cmd('gather',{propId:prop.id})).ok,true);const retry=await f.cmd('gather',{propId:prop.id});assert.equal(retry.ok,false);assert.ok(retry.retryAfter>0&&retry.retryAfter<=90);
 f.player.character.save.flags.independent_resources[prop.id]=Date.now()-1;assert.equal((await f.cmd('gather',{propId:prop.id})).ok,true);assert.equal(f.player.character.save.bag.tay_ue_thao,2);
});
test('original BambooShoot gather packet grants bamboo and honors ninety-second regrowth',async()=>{
 const f=fixture(),prop=data.maps.thanh_truc_lam.props.find(p=>p.type==='bamboo_shoot_prop');f.at(prop.id,'thanh_truc_lam');const first=await f.cmd('gather',{propId:prop.id});assert.equal(first.ok,true);assert.equal(first.regrowAfter,90);assert.equal(f.player.character.save.bag.mang_truc,1);assert.equal((await f.cmd('gather',{propId:prop.id})).ok,false);
 f.player.character.save.flags.independent_resources[prop.id]=Date.now()-1;assert.equal((await f.cmd('gather',{propId:prop.id})).ok,true);assert.equal(f.player.character.save.bag.mang_truc,2);
});
test('Duoc Moc fallen material IDs resolve to their real parent tree and complete exactly once',async()=>{
 const f=fixture();f.player.character.save.stage=8;f.player.character.save.realm='luyen_khi_4';f.at('dai_phu','duoc_vien');assert.equal((await f.cmd('seed.start',{taskId:'duoc_moc'})).ok,true);
 assert.equal((await f.cmd('seed.collect',{propId:'canh_kho_1'})).ok,false);f.at('co_thu_linh_moc','duoc_vien');assert.equal((await f.cmd('seed.collect',{propId:'canh_kho_99'})).ok,false);
 for(let i=1;i<=5;i++)assert.equal((await f.cmd('seed.collect',{propId:'canh_kho_'+i})).ok,true);
 assert.equal((await f.cmd('seed.collect',{propId:'canh_kho_1'})).ok,false);assert.equal(f.player.character.save.bag.canh_kho,5);f.at('dai_phu','duoc_vien');assert.equal((await f.cmd('seed.complete')).ok,true);assert.equal(f.player.character.save.seedQuest.active,false);assert.equal(f.player.character.save.bag.canh_kho,undefined);
});
test('cancelling a seed job actually removes its route metadata while retaining unrelated nested flags',async()=>{
 const f=fixture();f.player.character.save.stage=8;f.player.character.save.realm='luyen_khi_4';f.player.character.save.flags.independent_custom={nested:[1,2]};f.at('dai_phu','duoc_vien');assert.equal((await f.cmd('seed.start',{taskId:'ho_tong_chau'})).ok,true);assert.ok(f.player.character.save.flags.independent_escort);assert.equal((await f.cmd('seed.cancel')).ok,true);assert.equal(f.player.character.save.flags.independent_escort,undefined);assert.deepEqual(f.player.character.save.flags.independent_custom,{nested:[1,2]});
});
test('all original cauldron props can brew rather than only two hard-coded IDs',async()=>{
 const f=fixture();f.player.character.save.stage=3;f.player.character.save.bag.tay_ue_thao=3;f.at('dan_lo_thang_long','bat_quai_thach_phan');assert.equal((await f.cmd('brew',{recipeId:'tay_tuy_thang'})).ok,true);assert.equal(f.player.character.save.bag.tay_tuy_thang,1);
});
test('mining regrowth and retryAfter follow the original public interval instead of its slowest bound',async()=>{
 const f=fixture();const [map,prop]=Object.entries(data.maps).flatMap(([map,m])=>(m.props||[]).filter(p=>p.type==='mach_han_tinh').map(p=>[map,p]))[0];f.at(prop.id,map);const result=await f.cmd('resource.harvest',{propId:prop.id});assert.equal(result.ok,true);assert.ok(result.regrowAfter>=300&&result.regrowAfter<1200);const retry=await f.cmd('resource.harvest',{propId:prop.id});assert.equal(retry.ok,false);assert.ok(retry.retryAfter>=300&&retry.retryAfter<=1200);
});
test('native quest hydration grants the selected starter outfit and keeps genders isolated',()=>{
 const a=fixture(),b=fixture();a.player.character.appearance={...data.defaultCharacter,gender:'female',outfit:'nu_luyen_khi_y_nu_vang_cam'};b.player.character.appearance={...data.defaultCharacter,gender:'male',outfit:'nam_luyen_khi_thanh_van'};
 progressQuests(a.world,a.player);assert.equal(a.player.character.save.equipment.ao,'nu_luyen_khi_y_nu_vang_cam');assert.equal(a.player.character.save.flags.ao_tan_thu_da_trao,true);
 progressQuests(b.world,b.player);assert.equal(b.player.character.save.equipment.ao,'nam_luyen_khi_thanh_van');assert.equal(b.player.character.save.equipment.ao==='nu_luyen_khi_y_nu_vang_cam',false);
 progressQuests(a.world,a.player);assert.equal(a.player.character.save.equipment.ao,'nu_luyen_khi_y_nu_vang_cam');assert.equal(a.player.character.save.bag.nu_luyen_khi_y_nu_vang_cam,undefined);
});
test('advanced turn-in chooses the original path-priority token when both alternatives exist',async()=>{
 const f=fixture(),s=f.player.character.save;s.stage=36;s.realm='truc_co_2';s.flags.tieu_do_giao=3;s.flags.ha_tq_bien_di=50;s.bag={hon_phien:1,tru_ma_lenh:50,tu_si_hon:50,thuy_mach_bi_phien:5,xich_diem_quy_dan:2};f.at('tong_mon_quan_su','bat_quai_thach_phan');
 assert.equal((await f.cmd('quest.turnIn')).ok,true);assert.equal(f.player.character.save.stage,37);assert.equal(f.player.character.save.bag.tu_si_hon,undefined);assert.equal(f.player.character.save.bag.tru_ma_lenh,50);
});
test('stage-one completion awards exactly twelve stones and one bound public milestone gift',async()=>{
 const f=fixture();let draws=0;f.world.random=()=>{draws++;return 6.1/16;};f.at('bia_da');assert.equal((await f.cmd('talk',{flag:'doc_bia_da'})).ok,true);
 assert.equal(f.player.character.save.stage,2);assert.equal(f.player.character.save.stones,12);assert.equal(f.player.character.save.bag.ngoa_thach_de,1);assert.equal(f.player.character.save.bound.ngoa_thach_de,1);assert.equal(f.player.character.save.flags.qua_cui&2,2);assert.equal(draws,1);
 const prop=data.maps.tan_vien.props.find(p=>p.type==='herb');f.at(prop.id);assert.equal((await f.cmd('gather',{propId:prop.id})).ok,true);assert.equal(f.player.character.save.stones,12);assert.equal(draws,1);progressQuests(f.world,f.player);assert.equal(draws,1);
});
test('milestone draw avoids already owned gear and a persisted milestone never rerolls',async()=>{
 const f=fixture();f.world.random=()=>0;f.player.character.save.equipment.giap='giap_xa_lan';f.at('bia_da');assert.equal((await f.cmd('talk',{flag:'doc_bia_da'})).ok,true);assert.equal((f.player.character.save.bag.giap_xa_lan||0)+(f.player.character.save.equipment.giap==='giap_xa_lan'?1:0),1);assert.equal(f.player.character.save.bag.boi_xa_nhan,1);assert.equal(f.player.character.save.bound.boi_xa_nhan,1);
 f.player.character=structuredClone(f.player.character);f.world.random=()=>{throw Error('must not reroll persisted milestone');};progressQuests(f.world,f.player);assert.equal(f.player.character.save.bag.boi_xa_nhan,1);
});
test('last eligible stage awards milestone gear but postgame stages only award their normal stones',()=>{
 const f=fixture();let draws=0;f.world.random=()=>{draws++;return 0;};const s=f.player.character.save;s.stage=20;s.flags.hang_dong_da_lay_ruong=true;s.flags.ren_vu_khi_chinh=true;progressQuests(f.world,f.player);assert.equal(f.player.character.save.stage,21);assert.equal(draws,1);assert.equal(f.player.character.save.flags.qua_cui&(1<<20),1<<20);
 f.player.character.save.flags.huyet_sac_boss=true;f.player.character.save.flags.dai_hoi_thang=true;const before=f.player.character.save.stones;progressQuests(f.world,f.player);assert.equal(f.player.character.save.stage,22);assert.equal(draws,1);assert.equal(f.player.character.save.stones-before,50);assert.equal(f.player.character.save.flags.qua_cui&(1<<21),0);
});
test('full-bag kill milestone defers its reward without losing binding or granting it twice',()=>{
 const f=fixture();f.world.random=()=>0;const s=f.player.character.save;s.stage=5;s.kills=5;s.flags.nhan_viec_ly_thanh=true;s.equipment.vu_khi='truc_kiem';s.bag=Object.fromEntries(Object.keys(data.items).filter(id=>id!=='giap_xa_lan').slice(0,90).map(id=>[id,1]));f.player.character.mapId='thanh_truc_lam';recordQuestKill(f.world,f.player,{t:'sau_truc'});
 assert.equal(f.player.character.save.stage,6);assert.equal(f.player.character.save.bag.giap_xa_lan,undefined);assert.equal(f.player.character.save.flags.independent_pending_rewards.giap_xa_lan,1);assert.equal(f.player.character.save.flags.independent_pending_bound_rewards.giap_xa_lan,1);
 delete f.player.character.save.bag[Object.keys(f.player.character.save.bag)[0]];tickQuest(f.world,f.player);assert.equal(f.player.character.save.bag.giap_xa_lan,1);assert.equal(f.player.character.save.bound.giap_xa_lan,1);tickQuest(f.world,f.player);assert.equal(f.player.character.save.bag.giap_xa_lan,1);
});
test('invalid server RNG output fails the transaction instead of generating invalid rewards',async()=>{
 const f=fixture();f.world.random=()=>1;f.at('bia_da');const before=structuredClone(f.player.character);assert.equal((await f.cmd('talk',{flag:'doc_bia_da'})).ok,false);assert.deepEqual(f.player.character,before);f.world.random=()=>0;assert.equal((await f.cmd('talk',{flag:'doc_bia_da'})).ok,true);
});
test('old stage-five saves receive exactly four missing bound gifts once on reconnect',()=>{
 const f=fixture();let draws=0;f.world.random=()=>{draws++;return 0;};f.player.character.save.stage=5;f.player.character.save.flags.independent_custom={nested:[4,5]};
 assert.equal(reconcileQuestRewards(f.world,f.player),true);assert.equal(f.player.dirty,true);assert.equal(f.player.character.save.stage,5);assert.equal(f.player.character.save.stones,0);assert.equal(f.player.character.save.flags.qua_cui,30);assert.equal(draws,4);
 for(const id of ['giap_xa_lan','boi_xa_nhan','ngoa_xa_bi','nhan_xa_nha']){assert.equal(f.player.character.save.bag[id],1);assert.equal(f.player.character.save.bound[id],1);}assert.deepEqual(f.player.character.save.flags.independent_custom,{nested:[4,5]});
 f.player.character=structuredClone(f.player.character);f.player.dirty=false;assert.equal(reconcileQuestRewards(f.world,f.player),false);assert.equal(f.player.dirty,false);assert.equal(draws,4);
});
test('old partial gift masks repair only completed missing bits and never repeat stones',()=>{
 const f=fixture();let draws=0;f.world.random=()=>{draws++;return 0;};const s=f.player.character.save;s.stage=5;s.stones=123;s.flags.qua_cui=(1<<1)|(1<<3);reconcileQuestRewards(f.world,f.player);assert.equal(draws,2);assert.equal(f.player.character.save.flags.qua_cui,30);assert.equal(f.player.character.save.stones,123);assert.equal(Object.values(f.player.character.save.bag).reduce((sum,n)=>sum+n,0),2);
});
test('full-bag migration reserves distinct gifts and retains binding after later delivery',()=>{
 const f=fixture();f.world.random=()=>0;const gifts=['giap_xa_lan','boi_xa_nhan','ngoa_xa_bi','nhan_xa_nha'];const s=f.player.character.save;s.stage=5;s.bag=Object.fromEntries(Object.keys(data.items).filter(id=>!gifts.includes(id)).slice(0,90).map(id=>[id,1]));assert.equal(reconcileQuestRewards(f.world,f.player),true);
 for(const id of gifts){assert.equal(f.player.character.save.flags.independent_pending_rewards[id],1);assert.equal(f.player.character.save.flags.independent_pending_bound_rewards[id],1);assert.equal(f.player.character.save.bag[id],undefined);}
 assert.equal(reconcileQuestRewards(f.world,f.player),false);for(const id of Object.keys(f.player.character.save.bag).slice(0,4))delete f.player.character.save.bag[id];tickQuest(f.world,f.player);for(const id of gifts){assert.equal(f.player.character.save.bag[id],1);assert.equal(f.player.character.save.bound[id],1);}assert.equal(reconcileQuestRewards(f.world,f.player),false);
});
test('migration never grants future stages or postgame milestone bits',()=>{
 const fresh=fixture();fresh.world.random=()=>{throw Error('no completed stage');};reconcileQuestRewards(fresh.world,fresh.player);assert.equal(fresh.player.character.save.flags.qua_cui,undefined);
 const f=fixture();let draws=0;f.world.random=()=>{draws++;return 0;};f.player.character.save.stage=41;reconcileQuestRewards(f.world,f.player);assert.equal(draws,20);assert.equal(f.player.character.save.flags.qua_cui,(1<<21)-2);assert.equal(reconcileQuestRewards(f.world,f.player),false);assert.equal(draws,20);
});
test('reward repair never advances an unfinished-but-ready tutorial stage or grants its currency',()=>{
 const f=fixture();f.world.random=()=>0;f.player.character.save.stage=2;f.player.character.save.bag.tay_ue_thao=3;reconcileQuestRewards(f.world,f.player);assert.equal(f.player.character.save.stage,2);assert.equal(f.player.character.save.stones,0);assert.equal(f.player.character.save.flags.qua_cui,2);progressQuests(f.world,f.player);assert.equal(f.player.character.save.stage,3);assert.equal(f.player.character.save.stones,14);assert.equal(f.player.character.save.flags.qua_cui,6);
});
