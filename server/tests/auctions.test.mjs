import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {AuthStore} from '../auth-store.mjs';import {handleAuction,tickAuctions} from '../auctions.mjs';
const data=JSON.parse(await readFile(new URL('../data-snapshot.json',import.meta.url),'utf8'));
test('escrow bids refund the outbid account; winner and refund claims persist once',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'auction-'));const store=await AuthStore.open(join(directory,'state.json'));let now=Date.UTC(2026,11,2,11);const messages=[];
 const npc=data.maps.tan_vien.props.find(p=>p.id==='dau_gia_cac');assert.ok(npc);
 const make=id=>({account:{id},character:{appearance:{name:id},mapId:'tan_vien',x:npc.tx*32+16,y:npc.ty*32+28,hp:100,save:{...structuredClone(data.defaultSave),stones:1000}}});
 const a=make('a'),b=make('b'),sa={},sb={};
 const world={store,data,now:()=>now,players:new Map([[sa,a],[sb,b]]),send:(s,p)=>messages.push({s,p}),sendState:()=>{}};
 await store.transaction(d=>{for(const p of[a,b]){d.accounts[p.account.id]=p.account;d.characters[p.account.id]=structuredClone(p.character);}});
 const cmd=async(p,s,command,fields={})=>{await handleAuction(world,s,p,{op:'cmd',cmd:command,rid:messages.length+1,...fields});return messages.at(-1).p;};
 try{
 const view=await cmd(a,sa,'daugia.xem');assert.equal(view.ok,true);const lot=view.phien.find(p=>p.itemId==='bi_tich_hoa_cau');
 assert.equal((await cmd(a,sa,'daugia.tra',{ma:lot.ma,gia:100,requestId:'bid-a'})).ok,true);assert.equal(a.character.save.stones,900);
 assert.equal((await cmd(a,sa,'daugia.tra',{ma:lot.ma,gia:100,requestId:'bid-a'})).ok,true);assert.equal(a.character.save.stones,900);
 assert.equal((await cmd(b,sb,'daugia.tra',{ma:lot.ma,gia:101,requestId:'too-low'})).ok,false);assert.equal(b.character.save.stones,1000);
 assert.equal((await cmd(b,sb,'daugia.tra',{ma:'__proto__',gia:100,requestId:'invalid'})).ok,false);
 assert.equal((await cmd(b,sb,'daugia.tra',{ma:lot.ma,gia:105,requestId:'bid-b'})).ok,true);assert.equal(b.character.save.stones,895);
 assert.equal((await cmd(a,sa,'daugia.nhan')).ok,true);assert.equal(a.character.save.stones,1000);assert.equal((await cmd(a,sa,'daugia.nhan')).ok,false);
 now=lot.ketThuc+1;await tickAuctions(world,now);
 b.character.save.bag=Object.fromEntries(Object.keys(data.items).filter(k=>k!=='bi_tich_hoa_cau').slice(0,90).map(k=>[k,1]));
 assert.equal((await cmd(b,sb,'daugia.nhan')).ok,false);assert.equal(store.state.auctions.pending.b.items.length,1);
 b.character.save.bag={};
 assert.equal((await cmd(b,sb,'daugia.nhan')).ok,true);assert.equal(b.character.save.bag.bi_tich_hoa_cau,1);assert.equal((await cmd(b,sb,'daugia.nhan')).ok,false);
 const reopened=await AuthStore.open(join(directory,'state.json'));assert.equal(reopened.state.characters.b.save.bag.bi_tich_hoa_cau,1);assert.equal(reopened.state.auctions.pending.b.items.length,0);
 }finally{await store.queue.catch(()=>{});await rm(directory,{recursive:true,force:true});}
});
