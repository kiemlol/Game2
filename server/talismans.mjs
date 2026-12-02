import {getCharacterStats} from './economy.mjs';
import {skillMobControl} from './skills.mjs';
// Exact public nine-item definitions. Damage coefficients use independent character attack.
export const TALISMANS=Object.freeze({"thanh_tam":{"id":"thanh_tam","sp":2,"item":"phu_thanh_tam","short":"Thanh Tâm","name":"Thanh Tâm Phù","element":"Vô","aim":"self","cooldown":10,"restoreMp":50,"tip":"Hồi tối đa 50 Linh Lực tức thì."},"kim_giap":{"id":"kim_giap","sp":3,"item":"phu_kim_giap","short":"Kim Giáp","name":"Kim Giáp Phù","element":"Kim","aim":"self","cooldown":20,"shield":20,"duration":10,"tip":"Hộ thuẫn 20 điểm, tan sau 10 giây hoặc khi cạn."},"toc_hanh":{"id":"toc_hanh","sp":2,"item":"phu_toc_hanh","short":"Tốc Hành","name":"Tốc Hành Phù","element":"Phong","aim":"self","cooldown":15,"speedMult":1.3,"duration":8,"tip":"Chạy nhanh thêm 30% trong 8 giây."},"han_bang":{"id":"han_bang","sp":3,"item":"phu_han_bang","short":"Hàn Băng","name":"Hàn Băng Phù","element":"Thuỷ","aim":"point","cooldown":8,"range":112,"pickR":28,"dmg":2,"slowMult":0.5,"slowTime":3,"tip":"Một mục tiêu: 2 sát thương, chậm 50% trong 3 giây."},"loi_dong":{"id":"loi_dong","sp":3,"item":"phu_loi_dong","short":"Lôi Động","name":"Lôi Động Phù","element":"Lôi","aim":"point","cooldown":10,"range":280,"radius":24,"telegraph":0.15,"dmg":5,"stunTime":0.5,"tip":"Sét giáng điểm đã chọn sau 0,15 giây: 5 sát thương, choáng 0,5 giây."},"hoa_phu":{"id":"hoa_phu","sp":3,"item":"phu_hoa","short":"Hoả Phù","name":"Hoả Phù","element":"Hoả","aim":"dir","cooldown":6,"range":128,"speed":240,"hitR":12,"blastR":24,"dmg":4,"maxBoltsPerChar":2,"maxBoltsPerRoom":64,"tip":"Một quả lửa bay thẳng, chạm là nổ trong bán kính 24."},"tho_don":{"id":"tho_don","sp":2,"item":"phu_tho_don","short":"Thổ Độn","name":"Thổ Độn Phù","element":"Thổ","aim":"dir","cooldown":12,"dash":128,"sweepStep":8,"minDash":32,"tip":"Lướt tối đa 128 điểm theo hướng đang đi, dừng trước vật cản. Dùng được cả khi đang bay."},"kim_o":{"id":"kim_o","sp":3,"item":"phu_kim_o","short":"Kim Ô","name":"Kim Ô Phù","element":"Hoả","aim":"dir","cooldown":60,"range":300,"width":28,"delay":0.7,"step":0.1,"profile":[0.129,0.516,0.712,0.834,0.92,0.975,1],"tail":0.16,"coef":6,"burn":{"time":6,"dpsCoef":0.8},"maxPerChar":1,"minRealm":"truc_co_1","tip":"Kim Ô lửa lao thẳng 300 bước theo hướng ngắm, xuyên mọi kẻ trên đường: sát thương gấp 6 lần đòn chuẩn cảnh giới, thiêu đốt 6 giây."},"kim_long":{"id":"kim_long","sp":3,"item":"phu_kim_long","short":"Kim Long","name":"Kim Long Phù","element":"Kim","aim":"self","cooldown":60,"coef":6,"duration":12,"regen":{"time":6,"dpsCoef":0.8},"minRealm":"truc_co_1","tip":"Kim Long hộ thân: giáp gấp 6 lần đòn chuẩn cảnh giới, hồi giáp thêm trong 6 giây, tan sau 12 giây."}});
const clone=structuredClone;
const check=(ok,why)=>{if(!ok)throw Error(why);};
function state(p){const flags=p.character.save.flags ||= {};flags.independent_talisman_cds ||= {};flags.independent_talisman_requests ||= {};return p.talismanState ||= {pending:[],hasteUntil:0,lastTick:Date.now()};}
function skillState(p){const flags=p.character.save.flags;return p.skillState ||= {effects:{},buffs:{},cooldowns:flags.independent_skill_cds ||= {},busyUntil:0,lastTick:Date.now(),lastHp:p.character.hp};}
export function talismanSpeedMultiplier(p,now=Date.now()){return p.talismanState?.hasteUntil>now?1.3:1;}
export function talismanStatusFields(p,now=Date.now()){const s=p.talismanState,cds=p.character.save.flags?.independent_talisman_cds||{};return {ht:Math.max(0,((s?.hasteUntil||0)-now)/1000),hm:1.3,tcd:Object.fromEntries(Object.entries(cds).filter(([,v])=>v>now).map(([k,v])=>[k,(v-now)/1000]))};}
function status(world,socket,p,now){const shield=p.skillState?.shield;world.send(socket,{op:'status',sh:shield?.until>now?shield.hp:0,shT:shield?.until>now?(shield.until-now)/1000:0,shL:shield?.kind==='kim_long',...talismanStatusFields(p,now)});}

function fx(world,p,value,except=null){world.broadcast?.(p.character.mapId,{op:'fx',id:p.account.id,...value},except,p.account.id);}
function targets(world,p){return [...world.mapState(p.character.mapId,p).mobs.values()].filter(m=>!m.d&&(m.requireStage||0)<=p.character.save.stage);}
function project(point,a,b){const dx=b.x-a.x,dy=b.y-a.y,d=dx*dx+dy*dy;const t=d?Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/d)):0;return Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy);}
function memory(p,id,value){const book=p.character.save.flags.independent_talisman_requests;book[id]=value;const keys=Object.keys(book);for(const key of keys.slice(0,Math.max(0,keys.length-32)))delete book[key];}
export async function handleTalisman(world,socket,p,packet){
 if(packet.op!=='cmd'||packet.cmd!=='talisman.use')return false;
 const before=clone(p.character),runtime=p.talismanState?clone(p.talismanState):undefined,skills=p.skillState?clone(p.skillState):undefined;
 const reply=value=>world.send(socket,{op:'ack',rid:packet.rid,...value});
 try{
 const now=Date.now(),s=state(p),c=p.character,flags=c.save.flags;
 check(typeof packet.requestId==='string'&&packet.requestId.length>0&&packet.requestId.length<=64&&!['__proto__','constructor','prototype'].includes(packet.requestId),'requestId không hợp lệ');
 if(Object.hasOwn(flags.independent_talisman_requests,packet.requestId)){reply(flags.independent_talisman_requests[packet.requestId]);return true;}
 for(const key of ['dmg','damage','shield','shieldAmount','duration','cooldown','speedMult','slowMult','stunTime','targetX','targetY','x','y'])check(!Object.hasOwn(packet,key),'Trường thuộc quyền máy chủ: '+key);
 check(Number.isInteger(packet.mapEpoch)&&packet.mapEpoch===p.epoch,'Bản đồ đã thay đổi');
 const d=Object.values(TALISMANS).find(d=>d.item===packet.itemId);check(d,'Không phải phù chú');
 check(c.hp>0&&skillMobControl(p,now).canAttack,'Nhân vật không thể dùng phù');
 if(d.dash)check(skillMobControl(p,now).canMove,'Đang bị trói chân');
 check((c.save.bag[d.item]||0)>=1,'Trong túi không còn lá nào');check(c.sp>=d.sp,'Thần Thức không đủ');
 check(!(flags.independent_talisman_cds[d.id]>now||flags.independent_talisman_cds._chung>now),'Phù chưa hồi');
 if(d.minRealm)check(world.data.realms.findIndex(r=>r.id===c.save.realm)>=world.data.realms.findIndex(r=>r.id===d.minRealm),'Cần Trúc Cơ Sơ Kỳ');
 const point=Number.isFinite(packet.aimX)&&Number.isFinite(packet.aimY),dir=Number.isFinite(packet.dirX)&&Number.isFinite(packet.dirY);let aim;
 if(d.aim==='self')check(!point&&!dir&&!['aimX','aimY','dirX','dirY'].some(k=>Object.hasOwn(packet,k)),'Phù này không ngắm');
 if(d.aim==='point'){check(point&&!dir&&!Object.hasOwn(packet,'dirX')&&!Object.hasOwn(packet,'dirY'),'Thiếu điểm ngắm');check(Math.hypot(packet.aimX-c.x,packet.aimY-c.y)<=d.range,'Điểm ngắm quá xa');aim={x:packet.aimX,y:packet.aimY};}
 if(d.aim==='dir'){check(dir&&!point&&!Object.hasOwn(packet,'aimX')&&!Object.hasOwn(packet,'aimY'),'Thiếu hướng');const length=Math.hypot(packet.dirX,packet.dirY);check(length>0.0001&&length<1e9,'Hướng không hợp lệ');aim={x:packet.dirX/length,y:packet.dirY/length};}
 let effect={k:'phu_'+d.id,x:Math.round(c.x),y:Math.round(c.y)},warp;
 if(d.aim==='point')effect={...effect,x:aim.x,y:aim.y,ox:c.x,oy:c.y};
 if(d.id==='loi_dong')Object.assign(effect,{k:'phu_loi_bao',r:d.radius,t:d.telegraph});
 if(d.id==='hoa_phu')Object.assign(effect,{k:'phu_hoa_ban',bid:packet.requestId,vx:aim.x*d.speed,vy:aim.y*d.speed,d:d.range});
 if(d.id==='kim_o')Object.assign(effect,{dx:aim.x*1000,dy:aim.y*1000,d:d.range});
 if(d.restoreMp){const max=getCharacterStats(world,p).mpMax;check(c.mp<max,'Linh Lực đang đầy');c.mp=Math.min(max,c.mp+d.restoreMp);}
 if(d.shield||d.id==='kim_long'){const amount=d.shield||getCharacterStats(world,p).atk*d.coef;skillState(p).shield={hp:amount,max:amount,kind:d.id,until:now+d.duration*1000};if(d.regen)s.regen={until:now+d.regen.time*1000,next:now+1000,amount:getCharacterStats(world,p).atk*d.regen.dpsCoef};}
 if(d.speedMult){check(s.hasteUntil<=now,'Tốc Hành đang còn hiệu lực');s.hasteUntil=now+d.duration*1000;}
 if(d.dash){let end={x:c.x,y:c.y};for(let distance=d.sweepStep;distance<=d.dash;distance+=d.sweepStep){const x=c.x+aim.x*distance,y=c.y+aim.y*distance;if(!world.walkable(c.mapId,x,y))break;end={x,y};}check(Math.hypot(end.x-c.x,end.y-c.y)>=d.minDash,'Không đủ chỗ để lướt');effect={k:'phu_tho_don',x0:c.x,y0:c.y,...end};Object.assign(c,end);warp={...end,ep:p.epoch};}
 if(d.id==='han_bang')check(targets(world,p).some(m=>Math.hypot(m.x-aim.x,m.y-aim.y)<=d.pickR),'Không có mục tiêu gần điểm ngắm');
 if(['han_bang','loi_dong','hoa_phu','kim_o'].includes(d.id))s.pending.push({id:d.id,map:c.mapId,epoch:p.epoch,requestId:packet.requestId,at:now+1000*(d.telegraph||d.delay||(d.id==='han_bang'?.22:d.speed?d.range/d.speed:0)),origin:{x:c.x,y:c.y},aim,damage:d.dmg||getCharacterStats(world,p).atk*d.coef});
 c.sp-=d.sp;c.save.bag[d.item]--;if(!c.save.bag[d.item])delete c.save.bag[d.item];if(c.save.bound?.[d.item]){c.save.bound[d.item]--;if(!c.save.bound[d.item])delete c.save.bound[d.item];}
 flags.independent_talisman_cds[d.id]=now+d.cooldown*1000;flags.independent_talisman_cds._chung=now+1500;
 const result={ok:true,requestId:packet.requestId,sp:c.sp,fx:effect,...(warp?{warp}:{})};memory(p,packet.requestId,result);
 await world.save(p);world.sendState(socket,p,'talisman');status(world,socket,p,now);fx(world,p,effect,socket);reply(result);
 }catch(error){p.character=before;p.talismanState=runtime;p.skillState=skills;reply({ok:false,why:error.message,requestId:packet.requestId});}
 return true;
}
export async function tickTalismans(world,p,now=Date.now()){
 if(!p.character)return;const s=p.talismanState;if(!s)return;const socket=[...world.players.entries()].find(([,v])=>v===p)?.[0];if(!socket)return;
 if(s.regen?.until>now&&s.regen.next<=now){const shield=p.skillState?.shield;if(shield?.kind==='kim_long'&&shield.until>now)shield.hp=Math.min(shield.max,shield.hp+s.regen.amount);s.regen.next=now+1000;}
 const pending=s.pending;s.pending=[];
 for(const cast of pending){if(cast.at>now){s.pending.push(cast);continue;}if(p.character.hp<=0||p.character.mapId!==cast.map||p.epoch!==cast.epoch)continue;
 const d=TALISMANS[cast.id],mobs=targets(world,p);let hit=[];
 if(d.aim==='point'){hit=mobs.filter(m=>Math.hypot(m.x-cast.aim.x,m.y-cast.aim.y)<=(d.pickR||d.radius));if(d.pickR)hit.sort((a,b)=>Math.hypot(a.x-cast.aim.x,a.y-cast.aim.y)-Math.hypot(b.x-cast.aim.x,b.y-cast.aim.y)),hit=hit.slice(0,1);}
 else{let end=cast.origin;for(let step=8;step<=d.range;step+=8){const next={x:cast.origin.x+cast.aim.x*step,y:cast.origin.y+cast.aim.y*step};if(!world.walkable(cast.map,next.x,next.y))break;end=next;}hit=mobs.filter(m=>project(m,cast.origin,end)<=(d.width||d.hitR));if(d.id==='hoa_phu'){hit.sort((a,b)=>Math.hypot(a.x-cast.origin.x,a.y-cast.origin.y)-Math.hypot(b.x-cast.origin.x,b.y-cast.origin.y));if(hit[0])hit=mobs.filter(m=>Math.hypot(m.x-hit[0].x,m.y-hit[0].y)<=d.blastR);}}
 for(const mob of hit){mob.skillEffects ||= {};if(d.slowTime)mob.skillEffects.slow={until:now+d.slowTime*1000};if(d.stunTime)mob.skillEffects.stun={until:now+d.stunTime*1000};if(d.burn)mob.skillEffects.burn={until:now+d.burn.time*1000,next:now+1000,damage:getCharacterStats(world,p).atk*d.burn.dpsCoef,caster:p.account.id};await world.damageMob(socket,p,mob,cast.damage);}
 const impact=d.aim==='point'?cast.aim:(hit[0]||{x:cast.origin.x+cast.aim.x*d.range,y:cast.origin.y+cast.aim.y*d.range});if(!['han_bang','loi_dong'].includes(d.id))fx(world,p,{k:d.id==='hoa_phu'?'phu_hoa_no':'phu_kim_o_lao',bid:cast.requestId,r:d.blastR,dx:cast.aim.x,dy:cast.aim.y,ox:cast.origin.x,oy:cast.origin.y,x:impact.x,y:impact.y});
 }
 if(now-(s.statusAt||0)>=500){status(world,socket,p,now);s.statusAt=now;}
}
