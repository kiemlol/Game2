// Public auction protocol and bid limits. Daily NPC catalog is an explicit independent-server choice.
const DAY=86400000, MAX=100000000;
export const AUCTION_CATALOG=Object.freeze([{itemId:'bi_tich_hoa_cau',n:1,giaKhoi:100},{itemId:'truc_kiem',n:1,giaKhoi:30},{itemId:'phu_thanh_tam',n:5,giaKhoi:20}]);
const clock=w=>typeof w.now==='function'?w.now():Date.now();
const copy=structuredClone;
const fail=message=>{throw Error(message);};
function book(draft){return draft.auctions ||= {v:1,days:{},lots:{},pending:{},receipts:{}};}
function owed(book,uid){return book.pending[uid] ||= {stones:0,items:[]};}
function synchronize(world,uid,character){for(const p of world.players.values())if(p.account.id===uid){p.character=copy(character);p.dirty=false;}}
function near(w,p){return (w.data.maps[p.character.mapId]?.props||[]).some(n=>n.id==='dau_gia_cac'&&Math.hypot(p.character.x-(n.tx*32+16),p.character.y-(n.ty*32+28))<=96);}
function generate(draft,world,now){const a=book(draft),day=Math.floor((now+25200000)/DAY);if(a.days[day])return;a.days[day]=true;for(const row of AUCTION_CATALOG){if(!Object.hasOwn(world.data.items,row.itemId))continue;const ma=`npc:${day}:${row.itemId}`;a.lots[ma]={...row,ma,buoc:Math.max(1,Math.round(row.giaKhoi*.05)),batDau:day*DAY-25200000,ketThuc:(day+1)*DAY-25200000,top:null,soLan:0,lichSu:[],settled:false};}}
function settle(draft,now){const a=book(draft);for(const lot of Object.values(a.lots)){if(lot.settled||now<lot.ketThuc)continue;if(lot.top)owed(a,lot.top.uid).items.push({itemId:lot.itemId,n:lot.n,khoa:false});lot.settled=true;}}
function minBid(lot){return lot.top?Math.min(MAX,lot.top.gia+Math.max(lot.buoc,Math.ceil(lot.top.gia*.03))):lot.giaKhoi;}
function row(lot,uid,now){return {...copy(lot),top:undefined,dan:lot.top?{ten:lot.top.ten,gia:lot.top.gia,at:lot.top.at}:null,cuaToi:lot.top?.uid===uid,trangThai:now<lot.batDau?'sap':now<lot.ketThuc?'mo':'het',toiThieu:minBid(lot),coTheTra:!lot.settled&&lot.top?.uid!==uid};}
export async function tickAuctions(world,now=clock(world)){
 const state=world.store.state.auctions,day=Math.floor((now+25200000)/DAY);
 if(state?.days?.[day]&&!Object.values(state.lots).some(l=>!l.settled&&l.ketThuc<=now))return;
 await world.store.transaction(draft=>{generate(draft,world,now);settle(draft,now);});
}
export async function handleAuction(world,socket,player,packet){
 if(packet.op!=='cmd'||!['daugia.xem','daugia.tra','daugia.nhan'].includes(packet.cmd))return false;
 const reply=value=>world.send(socket,{op:'ack',rid:packet.rid,...value});
 try{
 const now=clock(world);await tickAuctions(world,now);const uid=player.account.id;
 if(packet.cmd==='daugia.xem'){
  const a=world.store.state.auctions,pending=a.pending[uid]||{stones:0,items:[]};
  reply({ok:true,bayGio:now,phien:Object.values(a.lots).filter(l=>!l.settled||l.ketThuc>now-DAY).slice(-60).map(l=>row(l,uid,now)),cho:{stones:pending.stones,items:pending.items.map(i=>[i.itemId,i.n])}});return true;
 }
 if(!near(world,player))fail('Hãy đến gần Đấu Giá Các.');
 if(player.character.hp<=0)fail('Nhân vật đang trọng thương.');
 const outcome=await world.store.transaction(draft=>{
  const a=book(draft);settle(draft,now);const c=copy(player.character);
  if(packet.cmd==='daugia.tra'){
   if(typeof packet.requestId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(packet.requestId)||['__proto__','prototype','constructor'].includes(packet.requestId))fail('Mã yêu cầu không hợp lệ.');
   const receipts=a.receipts[uid] ||= {};if(Object.hasOwn(receipts,packet.requestId))return {result:copy(receipts[packet.requestId]),character:null};
   const lot=typeof packet.ma==='string'&&Object.hasOwn(a.lots,packet.ma)?a.lots[packet.ma]:null;if(!lot||lot.settled||now<lot.batDau||now>=lot.ketThuc)fail('Phiên đấu giá chưa mở hoặc đã chốt.');
   if(lot.top?.uid===uid)fail('Ngươi đang trả cao nhất.');
   if(lot.top?.gia===MAX)fail('Giá đã chạm trần.');
   if(!Number.isSafeInteger(packet.gia)||packet.gia<minBid(lot)||packet.gia>MAX)fail('Giá trả không hợp lệ.');
   if(!Number.isSafeInteger(c.save.stones)||c.save.stones<packet.gia)fail('Không đủ Linh Thạch.');
   if(lot.top){const refund=owed(a,lot.top.uid);if(!Number.isSafeInteger(refund.stones+lot.top.gia))fail('Vượt giới hạn Linh Thạch.');refund.stones+=lot.top.gia;}
   c.save.stones-=packet.gia;lot.top={uid,ten:c.appearance.name,gia:packet.gia,at:now};lot.soLan++;
   lot.lichSu.push({ten:c.appearance.name,gia:packet.gia,at:now});lot.lichSu=lot.lichSu.slice(-30);
   if(lot.ketThuc-now<60000)lot.ketThuc=now+60000;
   const result={ok:true,phien:row(lot,uid,now),toast:'Đã trả giá.'};receipts[packet.requestId]=copy(result);
   for(const key of Object.keys(receipts).slice(0,Math.max(0,Object.keys(receipts).length-64)))delete receipts[key];
   draft.characters[uid]=c;return {result,character:c};
  }
  const pending=owed(a,uid);if(!pending.stones&&!pending.items.length)fail('Không có phần chờ nhận.');
  if(!Number.isSafeInteger(c.save.stones+pending.stones))fail('Vượt giới hạn Linh Thạch.');
  const cap=90+Math.min(210,(c.save.flags.oTuiThem||0)+(c.save.flags.oTuiVatPham||0));
  for(const item of pending.items){if(!Object.hasOwn(world.data.items,item.itemId))fail('Vật phẩm không hợp lệ.');const used=Object.values(c.save.bag).filter(n=>n>0).length;if(!c.save.bag[item.itemId]&&used>=cap)fail('Túi đã đầy.');if((c.save.bag[item.itemId]||0)+item.n>9999)fail('Vật phẩm vượt giới hạn cộng dồn.');c.save.bag[item.itemId]=(c.save.bag[item.itemId]||0)+item.n;if(item.khoa)c.save.bound[item.itemId]=(c.save.bound[item.itemId]||0)+item.n;}
  c.save.stones+=pending.stones;a.pending[uid]={stones:0,items:[]};draft.characters[uid]=c;
  return {result:{ok:true,toast:'Đã nhận phần đấu giá.'},character:c};
 });
 if(outcome.character){synchronize(world,uid,outcome.character);player.character=copy(outcome.character);}
 world.sendState(socket,player,'auction');reply(outcome.result);
 }catch(error){reply({ok:false,why:error.message});}
 return true;
}
