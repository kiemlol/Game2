import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
// Frozen public client rules; no DOM events, timers or network execute in this VM.
const errors = [];
const messages = [];
const noop = () => {};
const storage = new Map();
const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key), key: i => [...storage.keys()][i] ?? null, get length() { return storage.size; } };
const ctx = new Proxy({ measureText: text => ({ width: String(text).length * 8 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }), getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }), createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }) }, { get(target, key) { return target[key] ?? noop; }, set(target, key, value) { target[key] = value; return true; } });
function element(tag) { return { tagName: String(tag).toUpperCase(), style: {}, dataset: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false }, setAttribute: noop, getAttribute: () => null, removeAttribute: noop, addEventListener: noop, removeEventListener: noop, appendChild: node => node, append: noop, remove: noop, querySelector: () => null, querySelectorAll: () => [], getContext: () => ctx, toDataURL: () => '', getBoundingClientRect: () => ({ x: 0, y: 0, width: 440, height: 260, left: 0, top: 0, right: 440, bottom: 260 }), width: 440, height: 260, textContent: '', innerHTML: '', contentWindow: null }; }
class InertImage { constructor() { this.width = 32; this.height = 32; this.complete = false; } addEventListener() {} set src(value) { this._src = value; } get src() { return this._src; } }
const sandbox = { console: { log: (...args) => messages.push(args.map(String).join(' ')), info: noop, debug: noop, warn: (...args) => messages.push(args.map(String).join(' ')), error: (...args) => errors.push(args.map(String).join(' ')) },
  document: { readyState: 'loading', cookie: '', hidden: false, body: element('body'), head: element('head'), documentElement: element('html'), addEventListener: noop, removeEventListener: noop, createElement: element, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
  location: { href: 'http://snapshot.invalid/?choi', origin: 'http://snapshot.invalid', protocol: 'http:', hostname: 'snapshot.invalid', host: 'snapshot.invalid', pathname: '/', search: '?choi', hash: '' },
  navigator: { userAgent: 'StaticDataSnapshot', maxTouchPoints: 0, language: 'vi', languages: ['vi'] }, localStorage, sessionStorage: localStorage,
  crypto: crypto.webcrypto, performance: { now: () => 0 }, Image: InertImage, Audio: class { addEventListener() {} play() { return Promise.resolve(); } pause() {} },
  URL, URLSearchParams, TextEncoder, TextDecoder, Blob, Uint8Array, Uint8ClampedArray, Float32Array, Float64Array, ArrayBuffer, DataView, Map, Set, WeakMap, WeakSet, Promise,
  setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop, requestAnimationFrame: noop, cancelAnimationFrame: noop, addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }),
  fetch: () => { throw Error('Network disabled in data extraction'); }, WebSocket: class { constructor() { throw Error('Network disabled in data extraction'); } },
  atob: value => Buffer.from(value, 'base64').toString('binary'), btoa: value => Buffer.from(value, 'binary').toString('base64'), structuredClone,
};
sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
const context = vm.createContext(sandbox);
const bundlePath = new URL('./quest-client-snapshot.js', import.meta.url);
let source = fs.readFileSync(bundlePath, 'utf8');
if(crypto.createHash('sha256').update(source).digest('hex') !== '1a1cfbd25ac7ce2720ff0f9d4307be5bc9477a96aa3176c2729676f584d5e158') throw Error('Quest source integrity mismatch');
source = source.replace(/var __loi_ = function \(e\) \{[^\n]+\};/, 'var __loi_ = function(e) { globalThis.__snapshotErrors.push(String(e.stack || e)); };');
source = source.replace(/\}\)\.call\(this\);\s*$/, 'globalThis.__snapshotNamespace = __ns_;\n}).call(this);');
sandbox.__snapshotErrors = errors;
vm.runInContext(source, context, { timeout: 15000, filename: String(bundlePath) });
const ns = sandbox.__snapshotNamespace;
if (!ns) throw Error('Namespace extraction failed');

let grantMode='strict', deferredGrants=[], boundGrant=false;
const nativeAdd=ns.Inventory.add;
const nativeAddBound=ns.Inventory.addBound;
ns.Inventory.addBound=function(...args){const previous=boundGrant;boundGrant=true;try{return nativeAddBound.apply(ns.Inventory,args);}finally{boundGrant=previous;}};
ns.Inventory.add=function(id,count=1){
 id=ns.Inventory.MA_MON_DOI?.[id]||id;
 const old=ns.Inventory.count(id);
 const valid=Object.hasOwn(ns.ITEMS,id)&&Number.isSafeInteger(count)&&count>0;
 const fits=valid&&ns.Inventory.canFit(id)&&old+count<=ns.Inventory.MAX_STACK;
 if(!fits){if(grantMode==='drop'&&valid){deferredGrants.push([id,count,boundGrant]);return old;}throw Error('Túi đã đầy hoặc vật phẩm vượt giới hạn cộng dồn');}
 return nativeAdd.call(ns.Inventory,id,count);
};
const clone=v=>JSON.parse(JSON.stringify(v));
const need=(condition,message='Chưa đủ điều kiện')=>{if(!condition)throw Error(message);};
function run(world,player,action,mode="strict"){
 grantMode=mode;deferredGrants=[];
 const original=clone(player.character.save),q=ns.Quest;
 // The public milestone algorithm deliberately leaves its RNG callback null in
 // the browser. Supply it on this server so eligible advances award their gear.
 // Production server weights are unavailable: this is an explicit uniform draw
 // through the public pool algorithm, not a claim of recovered hidden weights.
 q.bocQuaCui=()=>{
  const value=typeof world.random==='function'?world.random():crypto.randomInt(0x100000000)/0x100000000;
  need(Number.isFinite(value)&&value>=0&&value<1,'Bộ sinh quà nhiệm vụ không hợp lệ');return value;
 };
 storage.clear();ns.SceneWorld.player=null;ns.Gateway.sect=null;ns.Gateway.party=null;
 const appearance=player.character.appearance;
 ns.Progress.gender=appearance?.gender==='female'?'female':'male';
 if(appearance)localStorage.setItem(ns.CONFIG.STORAGE_KEY,JSON.stringify(appearance));
 localStorage.setItem(ns.CONFIG.PROGRESS_KEY,JSON.stringify(original));
 sandbox.__questAction=()=>{
  q.load();
  // No other player's scene/entity state is retained in the cached VM.
  ns.SceneWorld.map=null;ns.SceneWorld.player=null;
  const value=action(ns);need(!value||typeof value.then!=='function','Asynchronous client rule rejected');
  q.save();
  const save=JSON.parse(localStorage.getItem(ns.CONFIG.PROGRESS_KEY));
  // Quest.load hydrates every flag, and Quest.save serializes that complete map.
  // Merging the old map here would resurrect flags deliberately removed by rules.
  player.character.save={...original,...save};
  if(deferredGrants.length){const flags=player.character.save.flags,pending=flags.independent_pending_rewards ||= {},bound=flags.independent_pending_bound_rewards ||= {};for(const[id,count,isBound]of deferredGrants){pending[id]=Math.min(1000000,(pending[id]||0)+count);if(isBound)bound[id]=Math.min(pending[id],(bound[id]||0)+count);}}
  return value;
 };
 try{return vm.runInContext('__questAction()',context,{timeout:1500});}finally{delete sandbox.__questAction;q.bocQuaCui=null;grantMode="strict";deferredGrants=[];}
}
function mapData(world,player){return world.data.maps[player.character.mapId]||{};}
function props(world,player){const m=mapData(world,player);return [...(m.props||[]),...(m.interactables||[])];}
function near(world,player,id){const p=props(world,player).find(p=>p.id===id);if(!p)return false;const c=player.character;return Math.hypot(c.x-(p.tx*32+16),c.y-(p.ty*32+28))<=Math.min(112,(p.r||48)+48);}
function at(world,player,ids){need(ids.some(id=>near(world,player,id)),'Hãy đến gần nhân vật hoặc tài nguyên');}
function advance(q){for(let i=0;i<20&&q.isActive()&&q.autoAdvances()&&q.stageComplete();i++){if(!q.advance())break;}}
export function progressQuests(world,player){tickQuest(world,player);run(world,player,n=>advance(n.Quest));}
// Repair only missing milestone bits in saves produced by this independent
// server before its public quest-gift RNG hook was enabled. Currency and quest
// stage rewards are not replayed. The native method owns eligibility and bits.
export function reconcileQuestRewards(world,player){
 const before=JSON.stringify(player.character.save);
 const completed=Math.max(0,Math.min(Math.floor(player.character.save.stage)-1,ns.Quest.QUA_CUI_DUOI_STAGE-1));
 const autoAdvances=ns.Quest.autoAdvances;
 // Loading a save normally advances ready tutorial stages. This repair must
 // grant only stages already recorded as completed, without advancing or money.
 ns.Quest.autoAdvances=()=>false;
 try{run(world,player,n=>{
  const q=n.Quest,I=n.Inventory,owns=I.owns;
  // Deferred gifts already belong to this player, although a full bag prevents
  // receiving them yet. Reserve them during draws to avoid promising duplicates.
  I.owns=function(id){return owns.call(I,id)||(q.flags.independent_pending_rewards?.[id]||0)>0||deferredGrants.some(([key,count])=>key===id&&count>0);};
  try{for(let stage=1;stage<=completed;stage++)q.traoQuaCui(stage);}finally{I.owns=owns;}
 },"drop");}finally{ns.Quest.autoAdvances=autoAdvances;}
 const changed=before!==JSON.stringify(player.character.save);if(changed)player.dirty=true;return changed;
}
export function recordEconomyAction(world,player,action,details={}){run(world,player,n=>{if(action==='food.eat')n.Quest.markAteFood(details.itemId);if(action==='item.equip')n.Quest.markEquipmentTutorial(details.itemId);if(action==='bitich.gacha')n.Quest.recordBiTichGachaNew((details.draws||[]).some(d=>!d.dup));advance(n.Quest);});}
export function recordQuestKill(world,player,mob){
 const s=player.character.save,type=mob.t||mob.type;
 // Main world currently counts every kill; tutorial counters only count its forest enemies.
 s.kills=Math.max(0,(s.kills||0)-1);
 run(world,player,n=>{const q=n.Quest;if(player.character.mapId==='thanh_truc_lam'&&['sau_truc','son_chuot'].includes(type))q.addKill(n.ENEMY_DEFS[type]);
 if(type==='duoc_linh_thu'&&player.character.mapId==='vuon_ca_nhan'){n.Inventory.add('linh_thuy',1);q.markLinhThuy();}
 q.recordXichLongKill({type});q.ghiHaMaBao({type});
 // Original Loot.rollKill identifies these species; masked rates are an explicit
 // independent-server policy: one quest material per verified eligible kill.
 if(type==='yeu_quai_ha_pham'){n.Inventory.add(q.biTichNeedsHa()?q.MANH_HA:'yeu_cot',1);}
 if(['thach_yeu','thach_giap_yeu'].includes(type))n.Inventory.add('huyen_thiet_khoang',1);
 if(type==='doc_dang_yeu')n.Inventory.add(q.DOC_DANG_ITEM,1);
 if(type==='thach_giap_yeu'&&player.character.mapId==='hang_dong_co'&&q.needHangDongKey())n.Inventory.add(q.HANG_DONG_KEY,1);
 if(type==='bach_ho_tuyet')n.Inventory.add('nanh_ho',1);
 if(type==='xich_nhan_nguu')n.Inventory.add('nguu_sung',1);
 if(type==='xuyen_son_giap'){n.Inventory.add('xuyen_son_giap_phien',1);}
 
 advance(q);},"drop");
}
const commands=new Set(['talk','quest.turnIn','quest.bachKhoaAnswer','gather','resource.harvest','lake.scoop','brew','seed.start','seed.collect','seed.complete','seed.escortComplete','seed.cancel','seed.buyPack','cave.start','cave.chest','bitich.point','bitich.equipTask','bitich.start','bitich.finish','quest.binhKhi','farm.sow','farm.water','farm.harvest']);
const talkNpcs={doc_bia_da:['bia_da'],hoi_dao_dong:['su_phu'],nhan_viec_ly_thanh:['ly_thanh'],bai_kien_dai_phu:['dai_phu'],nhan_phuong_dan:['dai_phu']};
const turnNpcs={6:'ly_thanh',13:'dai_phu',15:'tang_kinh_lao_nhan',16:'dai_phu',23:'tho_ren',27:'tong_mon_quan_su',28:'tong_mon_quan_su',29:'tong_mon_quan_su',36:'tong_mon_quan_su'};
export async function handleQuest(world,socket,player,p){
 if(p.op!=='cmd'||!commands.has(p.cmd))return false;
 const before=clone(player.character);let extra={};
 try{
 need(player.character.hp>0,'Nhân vật đã gục');
 run(world,player,n=>{
 const q=n.Quest,I=n.Inventory,S=n.Progress;let result;
 switch(p.cmd){
 case 'talk':{
  need(Object.hasOwn(talkNpcs,p.flag));at(world,player,talkNpcs[p.flag]);
  const stages={doc_bia_da:[0,1],hoi_dao_dong:[0,1],nhan_viec_ly_thanh:[5],bai_kien_dai_phu:[7],nhan_phuong_dan:[11]};need(stages[p.flag].includes(q.stage));need(!q.flags[p.flag]);
  if(q.stage===0)q.start();q.setFlag(p.flag);if(p.flag==='nhan_viec_ly_thanh'){I.add('truc_kiem',1);I.add('bat_com_linh_me',1);}if(p.flag==='bai_kien_dai_phu'){I.add('hat_linh_diep',q.NEED_LINH_DIEP);I.add('hat_huyet_thao',q.NEED_HUYET_THAO);q.flags.rw_hat_gd8=true;}break;
 }
 case 'quest.turnIn':{
  need(!q.autoAdvances()&&q.stageComplete());at(world,player,[turnNpcs[q.stage]]);
  const r=q.STAGE_REWARD[q.stage];if(r&&!q.flags[r.flag]){const costs=q.chiPhiNop();need(costs);for(const [id,count]of costs)need(I.count(id)>=count);for(const [id,count]of costs)I.remove(id,count);for(const[id,count]of q.rewardItems(q.stage))I.add(id,count);q.setFlag(r.flag);}need(q.advance());break;
 }
 case 'quest.bachKhoaAnswer':{at(world,player,['su_phu']);need(q.stage===q.BACH_KHOA_STAGE);const bank=quizBank[q.bachKhoaProgress()]||[];need(bank.some(v=>v.question===p.question&&v.answer===p.answer),'Câu trả lời không hợp lệ');need(q.recordBachKhoaAnswer(true));break;}
 case 'lake.scoop':{
  need(q.stage>=8,'Chưa mở Vườn Cá Nhân');at(world,player,['ho_bich_thuy']);
  // The original pond action grants permanent irrigation, not a water item.
  n.Farm.unlockWaterAccess();break;
 }
 case 'gather':case 'resource.harvest':{
  const prop=props(world,player).find(x=>x.id===p.propId);need(prop);at(world,player,[prop.id]);
  if(p.cmd==='gather'){
   const regrows=['herb','bamboo_shoot_prop'].includes(prop.type);
   const timers=q.flags.independent_resources||(q.flags.independent_resources={});const now=Date.now();
   if(regrows&&timers[prop.id]>now){const error=Error('Tài nguyên đang hồi phục');error.retryAfter=Math.ceil((timers[prop.id]-now)/1000);throw error;}
   if(!regrows)need(!S.harvested[prop.id],'Đã thu nhặt');
   if(prop.type==='herb'){need(q.stage>=2&&I.count('tay_ue_thao')<q.NEED_HERB);I.add('tay_ue_thao',1);}
   else if(prop.type==='bamboo_shoot_prop')I.add('mang_truc',1);
   else if(prop.type==='clue_prop'){need(q.stage===6&&q.CLUE_IDS.includes(prop.id)&&q.clueCount()<q.NEED_CLUES);}
   else if(prop.type==='bi_tich_prop'){need(q.biTichActive()&&!I.has(q.MANH_THUONG));I.add(q.MANH_THUONG,1);}
   else throw Error('Tài nguyên chưa được hỗ trợ');
   if(regrows){timers[prop.id]=now+90000;extra.regrowAfter=90;}
   S.markHarvested(prop.id);
  }else{
   const items={ling_chi_prop:'nam_linh_chi',bamboo_shoot_prop:'mang_truc',doc_dang_prop:'doc_dang_doc_dich',phong_linh_thao:'phong_linh_thao',mach_han_tinh:'han_tinh_thach',mach_tu_tinh:'tu_tinh_thach',mach_luc_tinh:'luc_tinh_thach',phong_tinh_mach:'phong_tinh_thach'};
   const id=items[prop.type];need(id);const timers=q.flags.independent_resources||(q.flags.independent_resources={});const now=Date.now();
   if(timers[prop.id]>now){const error=Error('Tài nguyên đang hồi phục');error.retryAfter=Math.ceil((timers[prop.id]-now)/1000);throw error;}
   if(id==='nam_linh_chi')need(q.pickLinhChi());else I.add(id,1);
   const interval=({mach_han_tinh:[300,1200],mach_tu_tinh:[300,1200],mach_luc_tinh:[1800,3600],ling_chi_prop:[10,10],bamboo_shoot_prop:[90,90]})[prop.type]||[20,20];
   const seconds=interval[0]+Math.random()*(interval[1]-interval[0]);timers[prop.id]=now+seconds*1000;extra.regrowAfter=seconds;
   if(id==='nam_linh_chi')extra.du=q.linhChiDu();
  }break;
 }
 case 'brew':{
  at(world,player,props(world,player).filter(prop=>prop.type==='cauldron').map(prop=>prop.id));const recipe=q.brewRecipe(p.recipeId);need(recipe&&q.hasRecipe(recipe.recipe),'Thiếu nguyên liệu hoặc đan phương');const bound=q.payBrew(recipe);const success=!recipe.tiLe||Math.random()<recipe.tiLe;if(success){if(bound&&I.addBound)I.addBound(recipe.ketQua||recipe.id,1);else I.add(recipe.ketQua||recipe.id,1);}if(recipe.id==='tu_khi_dan')q.setFlag('luyen_tu_khi_dan');extra.success=success;break;
 }
 case 'seed.start':at(world,player,['dai_phu']);need(q.startSeedQuest(p.taskId));if(q.seedTaskInfo().kind==='escort'){const c=player.character;q.flags.independent_escort={task:p.taskId,startedAt:Date.now(),lastAt:Date.now(),lastMap:c.mapId,lastX:c.x,lastY:c.y,phase:0,distance:0};}break;
 case 'seed.cancel':at(world,player,['dai_phu']);need(q.hasActiveSeedQuest());q.cancelSeedQuest();delete q.flags.independent_escort;break;
 case 'seed.collect':{
  const task=q.seedTaskInfo();need(task&&task.propIds?.includes(p.propId));
  const material=props(world,player).find(prop=>prop.id===p.propId&&prop.seedTask===task.id);
  // Dược Mộc's canh_kho_1..5 are fallen branches generated by the original
  // chopping animation, not permanent map props. Validate their parent tree.
  const anchors=material?[material.id]:props(world,player).filter(prop=>prop.chopTask===task.id).map(prop=>prop.id);
  at(world,player,anchors);need(q.collectSeedMaterial(task.id,p.propId));break;
 }
 case 'seed.complete':at(world,player,['dai_phu']);need(q.seedTaskInfo()?.kind!=='escort');need(q.completeSeedQuest());break;
 case 'seed.escortComplete':{at(world,player,['su_phu']);need(q.seedTaskInfo()?.kind==='escort');const route=q.flags.independent_escort;need(route&&route.task===q.seedQuest.task&&route.phase===2&&route.distance>=320&&Date.now()-route.startedAt>=20000,'Hãy dẫn người qua Rừng Trúc về làng');need(q.completeEscortSeedQuest());delete q.flags.independent_escort;break;}
 case 'seed.buyPack':at(world,player,['dai_phu']);need(q.buySeedPack(p.packId));break;
 case 'cave.start':at(world,player,['lao_dao_hang_cave']);need(q.startHangDongQuest());break;
 case 'cave.chest':at(world,player,['linh_duoc_ruong']);need(q.claimHangDongChest());break;
 case 'bitich.point':at(world,player,['dai_phu']);need(q.pointToTangKinh());break;
 case 'bitich.equipTask':at(world,player,['tang_kinh_lao_nhan']);need(q.acceptEquipmentTask());break;
 case 'bitich.start':at(world,player,['tang_kinh_lao_nhan']);need(q.startBiTichQuest());break;
 case 'bitich.finish':at(world,player,['tang_kinh_lao_nhan']);need(q.isBiTichChoice(p.choiceId));need(q.finishBiTichQuest(p.choiceId));break;
 case 'quest.binhKhi':at(world,player,['dai_phu']);need(q.BINH_KHI_CHOICES.includes(p.itemId));need(q.canChonBinhKhi());need(q.chonBinhKhi(p.itemId));break;
 case 'farm.sow':case 'farm.water':case 'farm.harvest':{
  need(player.character.mapId==='vuon_ca_nhan');at(world,player,[p.plot]);const method=p.cmd.split('.')[1];if(method==='sow')need(q.stage>=8,'Chưa mở Vườn Cá Nhân');if(method==='water'){need(n.Farm.hasWaterAccess()||I.has('linh_tuyen_thuy'),'Cần múc nước');if(!n.Farm.hasWaterAccess())I.remove('linh_tuyen_thuy',1);}result=n.Farm[method](p.plot,p.seed);need(result);break;
 }
 }
 advance(q);
 });
 await world.save(player);world.sendState(socket,player,'quest');world.send(socket,{op:'ack',rid:p.rid,ok:true,...extra});
 }catch(error){player.character=before;world.send(socket,{op:'ack',rid:p.rid,ok:false,why:error.message,...(Number.isFinite(error.retryAfter)?{retryAfter:error.retryAfter}:{})});}
 return true;
}
// Static export for authoritative mob spawning: the original TileMap compiler expands symbolic map entries.
export function compiledQuestSpawns(){const result={};for(const map of Object.values(ns.MapData)){if(!map?.id||!map.legend||result[map.id])continue;const built=ns.TileMap.load(map);result[map.id]=clone(built.enemySpawns||[]);}return result;}

const quizBank=[[{"question":"Tụ Khí Đan dùng để làm gì?","answer":"Phá quan khi Đạo Hạnh đã đầy","choices":["Phá quan khi Đạo Hạnh đã đầy","Câu Linh Ngư","Tăng số ô hành trang"]},{"question":"Yêu Cốt Vụn thường lấy từ đâu?","answer":"Yêu Quái Nhất Giai Hạ Phẩm ở Miếu Hoang","choices":["Yêu Quái Nhất Giai Hạ Phẩm ở Miếu Hoang","Cá ở Hồ Bích Thủy","Đan lô trong làng"]},{"question":"Độc Đằng Độc Dịch rơi từ đâu?","answer":"Độc Đằng Yêu ở Thảo Dược Cốc","choices":["Độc Đằng Yêu ở Thảo Dược Cốc","Thợ Rèn làng Tản Viên","Lão Đạo Hành Cước"]},{"question":"Bí Tịch dùng để làm gì?","answer":"Học pháp quyết mới","choices":["Học pháp quyết mới","Đổi lấy cá","Mở luống linh thảo"]}],[{"question":"Có thể câu Linh Ngư ở đâu?","answer":"Hồ Bích Thủy hoặc Suối Dẫn Thủy","choices":["Hồ Bích Thủy hoặc Suối Dẫn Thủy","Miếu Hoang hoặc Long Uyên","Đan Lô hoặc Rừng Trúc"]},{"question":"Muốn tìm Trúc Tâm thì nên tới đâu?","answer":"Rừng Trúc","choices":["Rừng Trúc","Huyết Xích Cấm Địa","Hang Động"]}],[{"question":"Muốn vào Hang Động cần đạt cảnh giới nào?","answer":"Luyện Khí Tầng 7","choices":["Luyện Khí Tầng 7","Luyện Khí Tầng 3","Phàm Nhân"]},{"question":"Ai chỉ đường vào Hang Động?","answer":"Lão Đạo Hành Cước ở cửa hang Long Uyên Cốc","choices":["Lão Đạo Hành Cước ở cửa hang Long Uyên Cốc","Đại Phu trong Dược Viên","Chấp Sự ở Đại Hội"]},{"question":"Mở Linh Dược Rương cuối Hang Động cần vật gì?","answer":"Chìa Khoá","choices":["Chìa Khoá","Huyền Thiết Khoáng","Linh Ngư"]}],[{"question":"Rèn Vũ Khí Huyền Thiết cần gì?","answer":"2 Huyền Thiết Khoáng và 50 Linh Thạch","choices":["2 Huyền Thiết Khoáng và 50 Linh Thạch","10 Yêu Cốt Vụn và 1 Linh Ngư","3 Huyết Thảo và 2 Linh Thúy"]},{"question":"Mang nguyên liệu tới đâu để rèn vũ khí?","answer":"Thợ Rèn ở làng Tản Viên","choices":["Thợ Rèn ở làng Tản Viên","Đại Phu ở Thảo Dược Cốc","Tàng Kinh Lão Nhân ở Miếu Hoang"]},{"question":"Huyền Thiết Khoáng chủ yếu dùng để làm gì?","answer":"Rèn vũ khí","choices":["Rèn vũ khí","Luyện Tụ Khí Đan","Đổi lấy hạt giống"]},{"question":"Sau khi rèn xong vũ khí, người chơi sẽ bước vào phần nào?","answer":"Thử Lửa Đạo Tâm","choices":["Thử Lửa Đạo Tâm","Câu Một Linh Ngư","Thu Hái Linh Thảo"]}],[{"question":"Muốn lấy Long Huyết cần làm gì?","answer":"Góp sức hạ Thần Thú Xích Long","choices":["Góp sức hạ Thần Thú Xích Long","Mở Linh Dược Rương","Đổi bằng Dược Công"]},{"question":"Long Uyên nằm ở đâu?","answer":"Qua rìa phía đông Rừng Trúc","choices":["Qua rìa phía đông Rừng Trúc","Bên dưới Đan Lô","Giữa Vườn Cá Nhân"]},{"question":"Bảng gỗ trước cửa Long Uyên dùng để làm gì?","answer":"Xem thời gian Xích Long xuất hiện","choices":["Xem thời gian Xích Long xuất hiện","Nhận Huyền Thiết Khoáng","Học pháp quyết"]},{"question":"Huyết Xích Cấm Địa và Đại Hội Tu Tiên lần lượt thử điều gì?","answer":"Thử thân và thử tâm","choices":["Thử thân và thử tâm","Thử câu cá và luyện đan","Thử trồng cây và khai khoáng"]}]];

// Called on the authoritative world tick; packet-provided route/time is never read.
export function tickQuest(world,player,now=Date.now()){
 const c=player.character,s=c.save,r=s.flags?.independent_escort;
 const pending=s.flags?.independent_pending_rewards;
 if(pending){const cap=90+Math.min(210,(s.flags.oTuiThem||0)+(s.flags.oTuiVatPham||0));for(const[id,count]of Object.entries(pending)){
  if(!Object.hasOwn(world.data.items,id)||!Number.isSafeInteger(count)||count<=0){delete pending[id];continue;}
  const used=Object.entries(s.bag).filter(([key,n])=>world.data.items[key]&&n>0).length;
  if(!s.bag[id]&&used>=cap)continue;const take=Math.min(count,9999-(s.bag[id]||0));if(take<=0)continue;
  s.bag[id]=(s.bag[id]||0)+take;
  const boundPending=s.flags.independent_pending_bound_rewards,bind=Math.min(take,boundPending?.[id]||0);
  if(bind){s.bound ||= {};s.bound[id]=(s.bound[id]||0)+bind;boundPending[id]-=bind;if(!boundPending[id])delete boundPending[id];}
  pending[id]-=take;if(!pending[id])delete pending[id];player.dirty=true;
 }}
 if(!r||!s.seedQuest?.active||s.seedQuest.task!==r.task||c.hp<=0)return;
 const elapsed=Math.max(0,Math.min(5000,now-r.lastAt));
 if(c.mapId===r.lastMap){const distance=Math.hypot(c.x-r.lastX,c.y-r.lastY);if(distance<=elapsed*.5+8)r.distance+=distance;}
 if(r.phase===0&&r.lastMap==='duoc_vien'&&c.mapId==='thanh_truc_lam')r.phase=1;
 else if(r.phase===1&&r.lastMap==='thanh_truc_lam'&&c.mapId==='tan_vien')r.phase=2;
 // Going elsewhere breaks the required continuous three-map route.
 else if(c.mapId!==r.lastMap&&!(r.phase===0&&c.mapId==='duoc_vien'))r.phase=-1;
 r.lastMap=c.mapId;r.lastX=c.x;r.lastY=c.y;r.lastAt=now;player.dirty=true;
}
