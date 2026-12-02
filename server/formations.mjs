import {getCharacterStats} from './economy.mjs';
import {skillMobControl} from './skills.mjs';
// Definitions and geometry from public Formations module (2026-12-02).
// Power scaling uses independent server attack, not undisclosed production realm coefficients.
export const FORMATIONS=Object.freeze({"liet_hoa":{"id":"liet_hoa","item":"tran_ban_liet_hoa","name":"Liệt Hỏa Trận","reusable":true,"aim":"point","effect":"damage","range":112,"radius":96,"coreHp":120,"maxTargets":4,"damage":2,"pvpDamage":8,"dmgCoef":0.22,"pvpCoef":0.5,"effectIntervalMs":1000,"activationMp":25,"setupStones":3,"upkeepStones":1,"durationMs":10000,"cooldownMs":25000},"tu_linh":{"id":"tu_linh","item":"tran_ban_tu_linh","name":"Tụ Linh Trận","reusable":true,"aim":"self","effect":"restore_mp","radius":96,"coreHp":90,"restoreMp":6,"mpCoef":0.4,"effectIntervalMs":1000,"activationMp":10,"setupStones":2,"upkeepStones":1,"durationMs":15000,"cooldownMs":25000},"loan_loi_hoa":{"id":"loan_loi_hoa","item":"tran_ban_loan_loi_hoa","name":"Loạn Lôi Hỏa Trận","reusable":true,"aim":"point","effect":"stun_bolt","range":128,"radius":120,"coreHp":180,"windupMs":5000,"damage":5,"pvpDamage":12,"boltStunMs":1000,"boltsPerTick":1,"effectIntervalMs":1000,"activationMp":45,"setupStones":5,"upkeepStones":2,"durationMs":10000,"cooldownMs":45000},"tu_tuong":{"id":"tu_tuong","item":"tran_ban_tu_tuong","name":"Tứ Tượng Trận","aim":"point","effect":"tu_tuong","range":112,"radius":176,"coreHp":150,"reusable":true,"minRealm":"ket_dan_1","eyeRegen":3,"pairShare":0.5,"maxTargets":6,"coef":1,"stackStep":0.25,"maxStacks":12,"guardHpPct":0.02,"guardMpPct":0.03,"effectIntervalMs":500,"activationMp":60,"setupStones":20,"upkeepStones":2,"durationMs":30000,"cooldownMs":90000},"dao_gia":{"id":"dao_gia","item":"tran_ban_dao_gia","name":"Đạo Gia Bát Quái Trận","aim":"point","effect":"dao_gia","range":112,"radius":141,"coreHp":600,"reusable":true,"dao":"chinh","maxTargets":5,"effectIntervalMs":1000,"activationMp":60,"setupStones":20,"upkeepStones":2,"durationMs":25000,"cooldownMs":90000},"ma_dao":{"id":"ma_dao","item":"tran_ban_ma_dao","name":"Ma Đạo Cửu U Trận","aim":"point","effect":"cuu_u","range":112,"radius":141,"coreHp":600,"reusable":true,"dao":"ma","maxTargets":5,"effectIntervalMs":1000,"activationMp":60,"setupStones":20,"upkeepStones":2,"durationMs":25000,"cooldownMs":90000}});
const EYES=[{"id":"moc","name":"Mộc","element":"Phong Mộc","dx":0,"dy":-1,"coef":1,"effect":{"kind":"poison","time":3,"dpsCoef":0.3}},{"id":"hoa","name":"Hỏa","element":"Hỏa","dx":1,"dy":0,"coef":1,"effect":{"kind":"burn","time":3,"dpsCoef":0.3}},{"id":"kim","name":"Kim","element":"Kim khí","dx":0,"dy":1,"coef":1.5,"effect":{"kind":"wound","time":3,"dpsCoef":0.2}},{"id":"thuy","name":"Thủy","element":"Băng","dx":-1,"dy":0,"coef":0.8,"effect":{"kind":"slow","time":1.5,"mult":0.5}}];
const QUE={"dao_gia":[{"id":"can","name":"Càn Lôi","noMs":1870,"vung":40,"coef":4,"effect":{"kind":"stun","time":0.8}},{"id":"khon","name":"Khôn Địa","noMs":2000,"vung":40,"coef":4,"effect":{"kind":"slow","time":2,"mult":0.5},"them":{"kind":"wound","time":3,"dpsCoef":0.2}}],"ma_dao":[{"id":"loi","name":"Ma Lôi","noMs":1800,"vung":40,"coef":4,"effect":{"kind":"stun","time":0.8}},{"id":"thich","name":"U Minh Thích","noMs":2000,"vung":40,"coef":4,"effect":{"kind":"slow","time":2,"mult":0.5},"them":{"kind":"wound","time":3,"dpsCoef":0.2}}]};
export const FORMATION_RULES=Object.freeze({protocol:1,maxBudget:60,maxActive:6,power:'character attack',barrierImplemented:false,pvpImplemented:false});
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,64}$/.test(v);
const check=(v,why)=>{if(!v)throw Error(why);};
const time=w=>w.now?w.now():Date.now();
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function state(p){const f=p.character.save.flags ||= {};const s=f.independent_formations ||= {active:{},cooldowns:{},requests:{},revision:0};s.active||={};s.cooldowns||={};s.requests||={};s.revision=Math.max(0,Number(s.revision)||0);return s;}
function send(w,s,p,packet){w.send(s,{op:'formation',protocol:1,ep:p.epoch,...packet});}
function entity(f,now){const d=FORMATIONS[f.defId];return {formationId:f.formationId,ownerId:f.ownerId,ownerName:f.ownerName,defId:f.defId,x:f.x,y:f.y,hp:f.hp,hpMax:f.hpMax,eyes:f.eyes,revision:f.revision,durationMs:d.durationMs,remainingMs:Math.max(0,f.end-now),budgetSpent:f.spent};}
function balance(w,s,p,d,requestId,now){send(w,s,p,{act:'balance',defId:d.id,requestId,stones:p.character.save.stones,mp:p.character.mp,item:d.item,itemCount:p.character.save.bag[d.item]||0,cooldownMs:Math.max(0,(state(p).cooldowns[d.id]||0)-now)});}
function line(w,map,a,b){const n=Math.max(1,Math.ceil(distance(a,b)/2));for(let i=0;i<=n;i++)if(!w.walkable(map,a.x+(b.x-a.x)*i/n,a.y+(b.y-a.y)*i/n))return false;return true;}
function allowedMap(w,p){const d=w.data.maps[p.character.mapId];return d&&!d.chienTruong&&!d.camTran;}
function owned(c,id){return (c.save.bag[id]||0)>0||Object.values(c.save.equipment||{}).some(v=>(typeof v==='string'?v:v?.id)===id);}
function room(w,s,p,packet){ // Personal maps: owner isolation, monotonic room revision.
 send(w,s,p,packet);
}
async function end(w,s,p,f,why){const st=state(p);delete st.active[f.formationId];f.revision++;st.revision++;await w.save(p);room(w,s,p,{act:'end',formationId:f.formationId,ownerId:f.ownerId,revision:f.revision,roomRevision:st.revision,why});}
function serialize(p,fn){const q=(p.formationQueue||Promise.resolve()).catch(()=>{}).then(fn);p.formationQueue=q.catch(()=>{});return q;}
export async function bootstrapFormations(w,s,p){
 if(!p.character)return;const now=time(w),st=state(p);let changed=false;
 for(const f of Object.values(st.active)){if(!FORMATIONS[f.defId]||f.map!==p.character.mapId||f.end<=now||p.character.hp<=0){delete st.active[f.formationId];st.revision++;changed=true;}else{f.epoch=p.epoch;f.nextEffect=now+FORMATIONS[f.defId].effectIntervalMs;}}
 if(changed)await w.save(p);
 send(w,s,p,{act:'state',revision:st.revision,formations:Object.values(st.active).map(f=>entity(f,now)),cooldowns:Object.entries(st.cooldowns).filter(([,v])=>v>now).map(([defId,v])=>({defId,remainingMs:v-now}))});
}
export async function handleFormation(w,s,p,packet){
 if(packet?.op==='cmd'&&['formation.buy','tranphap.buy'].includes(packet.cmd))return buyFormation(w,s,p,packet);
 if(packet?.op!=='formation')return false;
 await serialize(p,async()=>{
 const before=structuredClone(p.character);
 try{
 check(p.character,'Chưa có nhân vật');check(packet.protocol===1&&packet.ep===p.epoch,'Giao thức hoặc bản đồ đã cũ');const st=state(p),now=time(w);
 if(packet.act==='dismiss'){
 check(Object.keys(packet).every(k=>['op','act','protocol','ep','formationId'].includes(k)),'Trường không hợp lệ');
 check(validId(packet.formationId),'Mã trận không hợp lệ');const f=st.active[packet.formationId];check(f&&f.ownerId===p.account.id,'Không sở hữu trận này');await end(w,s,p,f,'dismiss');return;
 }
 check(packet.act==='begin','Hành động trận pháp chưa hỗ trợ');
 check(Object.keys(packet).every(k=>['op','act','protocol','ep','requestId','defId','upkeepBudget','aimX','aimY'].includes(k)),'Trường không hợp lệ');
 check(validId(packet.requestId),'requestId không hợp lệ');const d=FORMATIONS[packet.defId];check(d,'Trận pháp chưa mở');
 if(st.requests[packet.requestId]){check(st.requests[packet.requestId].defId===d.id,'requestId đã dùng');balance(w,s,p,d,packet.requestId,now);await bootstrapFormations(w,s,p);return;}
 check(Number.isSafeInteger(packet.upkeepBudget)&&packet.upkeepBudget>=d.upkeepStones&&packet.upkeepBudget<=60,'Ngân sách duy trì không hợp lệ');
 const c=p.character;check(c.hp>0&&skillMobControl(p,now).canAttack,'Đang trọng thương hoặc bị khống chế');check(allowedMap(w,p),'Bản đồ cấm trận pháp');
 const rank=id=>w.data.realms.findIndex(r=>r.id===id);check(rank(c.save.realm)>=rank(d.minRealm||'truc_co_1')&&rank(c.save.realm)>=0,'Chưa đủ cảnh giới');
 check(owned(c,d.item),'Thiếu Trận bàn');if(d.dao)check(owned(c,d.dao==='chinh'?'kiem_hap':'hon_phien'),'Thiếu tín vật đạo');
 check(!(st.cooldowns[d.id]>now),'Trận pháp chưa hồi');check(!Object.values(st.active).some(f=>f.defId===d.id),'Trận này đang hoạt động');check(Object.keys(st.active).length<6,'Quá nhiều trận pháp');
 const center=d.aim==='self'?{x:c.x,y:c.y}:{x:packet.aimX,y:packet.aimY};
 if(d.aim==='self')check(!Object.hasOwn(packet,'aimX')&&!Object.hasOwn(packet,'aimY'),'Trận này không nhận điểm ngắm');
 check(Number.isFinite(center.x)&&Number.isFinite(center.y)&&Math.abs(center.x)<=1e5&&Math.abs(center.y)<=1e5,'Điểm ngắm không hợp lệ');
 check(distance(c,center)<=(d.range||0)+.5,'Điểm ngắm quá xa');check(line(w,c.mapId,c,center),'Vật cản hoặc không có đường nhìn');
 check([[-4,-4],[-4,4],[4,-4],[4,4]].every(([x,y])=>w.walkable(c.mapId,center.x+x,center.y+y)),'Điểm dựng bị chặn');
 check(Number.isSafeInteger(c.save.stones)&&c.save.stones>=d.setupStones+d.upkeepStones,'Không đủ Linh Thạch');check(c.mp>=d.activationMp,'Không đủ Linh lực');
 c.save.stones-=d.setupStones+d.upkeepStones;c.mp-=d.activationMp;
 st.cooldowns[d.id]=now+d.cooldownMs;st.revision++;
 const id='formation:'+p.account.id+':'+st.revision;
 const f={formationId:id,ownerId:p.account.id,ownerName:c.appearance?.name||'',defId:d.id,map:c.mapId,epoch:p.epoch,...center,hp:d.coreHp*(d.id==='tu_tuong'?4:1),hpMax:d.coreHp*(d.id==='tu_tuong'?4:1),eyes:d.id==='tu_tuong'?[150,150,150,150]:null,revision:1,start:now,end:now+d.durationMs,nextUpkeep:now+1000,nextEffect:now+(d.windupMs||d.effectIntervalMs),spent:d.upkeepStones,budget:packet.upkeepBudget,strikes:0,pending:[]};
 check(validId(id),'Mã chủ nhân quá dài');st.active[id]=f;st.requests[packet.requestId]={defId:d.id,at:now};
 // Receipts are retained longer than the longest cooldown, bounded to avoid untrusted growth.
 for(const [key,value]of Object.entries(st.requests))if(now-value.at>86400000)delete st.requests[key];
 check(Object.keys(st.requests).length<=1024,'Quá nhiều yêu cầu trong ngày');
 await w.save(p);balance(w,s,p,d,packet.requestId,now);room(w,s,p,{act:'active',...entity(f,now),roomRevision:st.revision,requestId:packet.requestId});
 }catch(error){p.character=before;send(w,s,p,{act:'deny',requestId:packet.requestId,why:error.message});}
 });return true;
}
function apply(m,e,p,now,damage){m.skillEffects||={};m.skillEffects[e.kind]={until:now+e.time*1000,next:now+1000,caster:p.account.id,damage:Math.max(1,Math.round(damage*(e.dpsCoef||.2))),mult:e.mult||.5};}
export async function tickFormations(w,p,now=time(w)){
 if(!p.character)return;return serialize(p,async()=>{
 const s=[...w.players.entries()].find(([,v])=>v===p)?.[0];if(!s)return;const st=state(p);
 for(const f of Object.values(st.active)){
 const c=p.character,d=FORMATIONS[f.defId];
 if(!d||c.hp<=0||c.mapId!==f.map||p.epoch!==f.epoch||!allowedMap(w,p)||now>=f.end){await end(w,s,p,f,'expired_or_left');continue;}
 if(now>=f.nextUpkeep){const due=Math.floor((now-f.nextUpkeep)/1000)+1,cost=due*d.upkeepStones;
 if(f.spent+cost>f.budget||c.save.stones<cost){await end(w,s,p,f,'upkeep');continue;}
 c.save.stones-=cost;f.spent+=cost;f.nextUpkeep+=due*1000;f.revision++;st.revision++;
 await w.save(p);balance(w,s,p,d,undefined,now);room(w,s,p,{act:'update',formationId:f.formationId,ownerId:f.ownerId,hp:f.hp,eyes:f.eyes,budgetSpent:f.spent,revision:f.revision,roomRevision:st.revision});
 }
 const mobs=()=>[...w.mapState(f.map,p).mobs.values()].filter(m=>!m.d&&m.hp>0&&distance(m,f)<=d.radius&&line(w,f.map,f,m)).sort((a,b)=>distance(a,f)-distance(b,f)).slice(0,d.maxTargets||1);
 const atk=getCharacterStats(w,p).atk;
 const hit=async(m,damage,effects=[])=>{for(const e of effects)apply(m,e,p,now,atk);await w.damageMob(s,p,m,Math.max(1,Math.round(damage)),{kind:'formation'});};
 // Telegraphs retain chosen positions: movement can evade a delayed strike.
 const pending=f.pending||[];f.pending=[];
 for(const cast of pending){if(cast.at>now){f.pending.push(cast);continue;}for(const m of mobs())if(distance(m,cast)<=cast.radius)await hit(m,atk*cast.coef,cast.effects);}
 if(now<f.nextEffect)continue;f.nextEffect=now+d.effectIntervalMs; // Never replay missed damage after reconnect or a stalled tick.
 if(d.effect==='restore_mp'){
 if(distance(c,f)<=d.radius&&line(w,f.map,f,c)){c.mp=Math.min(getCharacterStats(w,p).mpMax,c.mp+Math.max(d.restoreMp,Math.round(atk*d.mpCoef)));await w.save(p);w.sendState(s,p,'formation');}
 }else if(d.effect==='damage'){for(const m of mobs())await hit(m,Math.max(d.damage,atk*d.dmgCoef));}
 else if(d.effect==='stun_bolt'){for(const m of mobs().slice(0,d.boltsPerTick))await hit(m,d.damage,[{kind:'stun',time:d.boltStunMs/1000}]);}
 else if(d.effect==='tu_tuong'){
 const e=EYES[f.strikes%4];const mult=1+d.stackStep*Math.min(d.maxStacks,f.strikes);f.strikes++;
 for(const m of mobs())await hit(m,atk*d.coef*e.coef*mult,[e.effect]);
 if(distance(c,f)<=d.radius&&line(w,f.map,f,c)&&now>=(f.guardNext||0)){const stats=getCharacterStats(w,p);c.hp=Math.min(stats.hpMax,c.hp+stats.hpMax*d.guardHpPct);c.mp=Math.min(stats.mpMax,c.mp+stats.mpMax*d.guardMpPct);f.guardNext=now+1000;await w.save(p);w.sendState(s,p,'formation');}
 }else{
 const q=QUE[d.id][f.strikes++%2];for(const m of mobs()){f.pending.push({x:m.x,y:m.y,at:now+q.noMs,radius:q.vung,coef:q.coef,effects:[q.effect,...(q.them?[q.them]:[])]});w.broadcast(f.map,{op:'act',id:p.account.id,k:d.id==='dao_gia'?'tran_dao_gia':'tran_cuu_u',q:(f.strikes-1)%2,t:[[m.x,m.y]],ms:q.noMs},null,p.account.id);}
 }
 p.dirty=true;
 }
 });
}

export const FORMATION_SHOP=Object.freeze({liet_hoa:2000,tu_linh:2000,loan_loi_hoa:20000,tu_tuong:100000});
async function buyFormation(w,s,p,packet){
 await serialize(p,async()=>{
 const before=structuredClone(p.character);
 try{
 check(p.character&&p.character.hp>0,'Chưa có nhân vật hoặc đang trọng thương');
 check(Object.keys(packet).every(k=>['op','cmd','rid','id'].includes(k)),'Trường mua trận không hợp lệ');
 const d=FORMATIONS[packet.id],cost=FORMATION_SHOP[packet.id];check(d&&cost,'Quầy không có Trận bàn ấy');const c=p.character;
 const npcs=w.data.maps[c.mapId]?.props?.filter(n=>n.type==='npc'&&n.id==='tran_phap_su')||[];
 check(npcs.some(n=>Math.hypot(c.x-(n.tx*32+16),c.y-(n.ty*32+28))<=Math.max(64,Number(n.r)||48)+32),'Hãy đến gần Trận Pháp Sư');
 const rank=id=>w.data.realms.findIndex(r=>r.id===id);check(rank(c.save.realm)>=rank(d.minRealm||'truc_co_1')&&rank(c.save.realm)>=0,'Chưa đủ cảnh giới mua Trận bàn');
 check(w.data.items[d.item],'Trận bàn chưa có dữ liệu');check(!owned(c,d.item),'Đã có Trận bàn này');
 check(Number.isSafeInteger(c.save.stones)&&c.save.stones>=cost,'Không đủ Linh Thạch');
 const capacity=90+Math.min(210,Math.max(0,Number(c.save.flags?.oTuiThem)||0)+Math.max(0,Number(c.save.flags?.oTuiVatPham)||0));
 check(Object.values(c.save.bag).filter(n=>n>0).length<capacity,'Túi đã đầy');c.save.stones-=cost;c.save.bag[d.item]=1;
 await w.save(p);w.sendState(s,p,'formation.buy');w.send(s,{op:'ack',cmd:packet.cmd,rid:packet.rid,ok:true,id:d.id,itemId:d.item,n:1,cost,stones:c.save.stones});
 }catch(error){p.character=before;w.send(s,{op:'ack',cmd:packet.cmd,rid:packet.rid,ok:false,why:error.message});}
 });return true;
}
