import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {handleEconomy,economyNumbers,getCharacterStats,tickEconomy} from '../economy.mjs';
const data=JSON.parse(fs.readFileSync(new URL('../data-snapshot.json',import.meta.url)));
function fixture(){
 const messages=[];
 const player={character:{appearance:{gender:'male'},mapId:'tan_vien',x:8*32+16,y:19*32+28,hp:10,mp:1,sp:1,bp:1,save:structuredClone(data.defaultSave)}};
 player.character.save.stones=50000;
 let persisted;
 const world={data,send:(ws,p)=>messages.push(p),save:async p=>{persisted=structuredClone(p.character);},sendState:(ws,p)=>messages.push({op:'state',save:structuredClone(p.character.save)})};
 const send=async(cmd,fields={})=>{await handleEconomy(world,{},player,{op:'cmd',rid:1,cmd,...fields});return messages.at(-1);};
 return{world,player,messages,send,persisted:()=>persisted};
}
test('food purchase, depletion, regeneration, persistence and expiration',async()=>{
 const f=fixture();assert.equal((await f.send('food.buy',{itemId:'bat_com_linh_me',n:1})).ok,true);
 assert.equal(f.player.character.save.stones,49700);
 assert.equal((await f.send('food.eat',{itemId:'bat_com_linh_me'})).ok,true);
 assert.equal(f.player.character.save.bag.bat_com_linh_me,undefined);
 tickEconomy(f.world,f.player,2);assert.equal(f.player.character.hp,12);assert.equal(f.player.character.mp,11);
 assert.equal((await f.send('food.eat',{itemId:'bat_com_linh_me'})).ok,false);
 assert.ok(f.persisted().save.food.bat_com_linh_me>Date.now());
 tickEconomy(f.world,f.player,1,Date.now()+73*3600000);assert.deepEqual(f.player.character.save.food,{});
});
test('shop validates proximity, quantity, stock, daily caps and capacity atomically',async()=>{
 const f=fixture();f.player.character.x=1000;const before=structuredClone(f.player.character);
 assert.equal((await f.send('food.buy',{itemId:'bat_com_linh_me',n:1})).ok,false);assert.deepEqual(f.player.character,before);
 f.player.character.x=272;
 for(const n of [-1,0,1.2,NaN,Infinity,6,'1'])assert.equal((await f.send('food.buy',{itemId:'bat_com_linh_me',n})).ok,false);
 assert.equal((await f.send('food.buy',{itemId:'linh_ke_can',n:1})).ok,true);
 assert.equal((await f.send('food.buy',{itemId:'linh_ke_can',n:1})).ok,false);
 assert.equal((await f.send('food.buy',{itemId:'truc_kiem',n:1})).ok,false);
 f.player.character.save.bag=Object.fromEntries(Object.keys(data.items).filter(id=>id!=='bat_com_linh_me').slice(0,90).map(id=>[id,1]));
 const full=structuredClone(f.player.character);assert.equal((await f.send('food.buy',{itemId:'bat_com_linh_me',n:1})).ok,false);assert.deepEqual(f.player.character,full);
});
test('gear uses ownership, derived stats, binding and reloadable inventory shape',async()=>{
 const f=fixture();f.player.character.save.bag.truc_kiem=1;
 assert.equal((await f.send('item.equip',{itemId:'truc_kiem'})).ok,true);
 assert.equal(f.player.character.save.bag.truc_kiem,undefined);
 assert.equal(getCharacterStats(f.world,f.player).atk,8);
 const reloaded={character:structuredClone(f.persisted())};assert.equal(getCharacterStats(f.world,reloaded).atk,8);
 assert.equal((await f.send('item.equip',{itemId:'truc_kiem'})).ok,false);
 assert.equal((await f.send('item.unequip',{slotId:'vu_khi'})).ok,true);assert.equal(f.player.character.save.bound.truc_kiem,1);
 assert.equal(getCharacterStats(f.world,f.player).atk,8);
});
test('failed persistence restores inventory and vitals; never success ack',async()=>{
 const f=fixture();f.world.save=async()=>{throw Error('storage unavailable');};const before=structuredClone(f.player.character);
 assert.equal((await f.send('food.buy',{itemId:'bat_com_linh_me',n:1})).ok,false);assert.deepEqual(f.player.character,before);assert.equal(f.messages.some(p=>p.op==='state'),false);
});
test('bag consumable depletion, currency charge, invalid discard and sale exceptions',async()=>{
 const f=fixture();f.player.character.save.bag.tui_can_khon=1;
 assert.equal((await f.send('bag.useItem',{itemId:'tui_can_khon'})).ok,true);assert.equal(f.player.character.save.flags.oTuiVatPham,5);
 assert.equal((await f.send('bag.useItem',{itemId:'tui_can_khon'})).ok,false);
 assert.equal((await f.send('bag.expand')).ok,true);assert.equal(f.player.character.save.stones,49500);
 f.player.character.save.bag.linh_ngu=2;
 assert.equal((await f.send('item.discard',{itemId:'linh_ngu',qty:-2})).ok,false);
 assert.equal((await f.send('item.sell',{itemId:'linh_ngu'})).ok,true);assert.equal(f.player.character.save.stones,49504);assert.equal(f.player.character.save.bag.linh_ngu,1);
 f.player.character.save.bag.truc_kiem=1;assert.equal((await f.send('item.sell',{itemId:'truc_kiem'})).ok,false);
});
test('So d table serves explicit gear balance and refuses unknown or other groups',()=>{
 const f=fixture();assert.deepEqual(economyNumbers(f.world,[['d','truc_kiem'],['d','__proto__'],['c','truc_kiem']]),{truc_kiem:{atkBonus:0,attackTime:0.8}});
});
test('public book shop requires unlock and proximity, validates packages, grants real books',async()=>{
 const f=fixture();f.player.character.x=11*32+16;f.player.character.y=13*32+28;
 assert.equal((await f.send('bitich.gacha',{poolId:'so_cap',n:1})).ok,false);
 f.player.character.save.flags.bi_tich_hoan_thanh=true;
 const first=await f.send('bitich.gacha',{poolId:'so_cap',n:1,price:0});
 assert.equal(first.ok,true);assert.equal(first.free,true);assert.equal(f.player.character.save.bag[first.draws[0].id],1);
 const paid=await f.send('bitich.gacha',{poolId:'so_cap',n:1,cost:0});assert.equal(paid.spent,100);
 assert.equal((await f.send('bitich.gacha',{poolId:'thuong_pham',n:1})).ok,false);
 for(const n of [0,-1,1.5,'1',100])assert.equal((await f.send('bitich.gacha',{poolId:'so_cap',n})).ok,false);
 f.player.character.save.stones=0;assert.equal((await f.send('bitich.gacha',{poolId:'so_cap',n:10,cost:0})).ok,false);
 f.player.character.x=1000;assert.equal((await f.send('bitich.gacha',{poolId:'bi_dong',n:1})).ok,false);
});
test('talisman shop charges server catalog and rejects stock/price tampering and far access',async()=>{
 const f=fixture();const ok=await f.send('talisman.buy',{id:'thanh_tam',n:5,cost:0});
 assert.equal(ok.ok,true);assert.equal(ok.cost,250);assert.equal(f.player.character.save.bag.phu_thanh_tam,5);
 assert.equal((await f.send('talisman.buy',{id:'truc_kiem',n:1})).ok,false);
 f.player.character.save.stones=0;assert.equal((await f.send('talisman.buy',{id:'thanh_tam',n:1})).ok,false);
 f.player.character.x=1000;assert.equal((await f.send('talisman.buy',{id:'thanh_tam',n:1})).ok,false);
});

test('gear does not invent health bonuses and observed original item numbers are returned',()=>{
 const world={data:{items:{ngoa_thach_de:{id:'ngoa_thach_de',slot:'giay',bpBonus:1},cloth:{id:'cloth',slot:'ao',bpBonus:2}},realms:[]}};
 const result=economyNumbers(world,[['d','cloth'],['d','ngoa_thach_de']]);assert.equal(result.cloth.hpBonus,undefined);assert.equal(result.ngoa_thach_de.bpBonus,5);
 const player={character:{save:{bag:{},bound:{},flags:{},food:{},equipment:{ao:'cloth',giay:'ngoa_thach_de'}}}};
 assert.equal(getCharacterStats(world,player).hpMax,100);assert.equal(getCharacterStats(world,player).bpMax,57);
});
