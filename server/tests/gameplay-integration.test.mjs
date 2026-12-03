import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WebSocket} from 'ws';
import {createGameServer} from '../index.mjs';

function peer(base) {
  const socket=new WebSocket(base.replace('http:','ws:')+'/ws',{origin:base});
  const received=[];
  const listeners=new Set();
  socket.on('error',()=>{});
  socket.on('message',raw=>{received.push(JSON.parse(raw));for(const notify of listeners)notify();});
  const opened=new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  const wait=(op,predicate=()=>true,after=0)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{listeners.delete(check);reject(Error(`Missing ${op}: ${JSON.stringify(received.slice(after))}`));},4000);
    function check(){const found=received.slice(after).find(p=>p.op===op && predicate(p));if(found){clearTimeout(timer);listeners.delete(check);resolve(found);}}
    listeners.add(check);check();
  });
  let rid=0;
  return {socket,received,opened,wait,send:p=>socket.send(JSON.stringify(p)),async cmd(cmd,data={}){
    const id=++rid,after=received.length;
    socket.send(JSON.stringify({op:'cmd',cmd,rid:id,...data}));
    return wait('ack',p=>p.rid===id,after);
  }};
}

test('real protocol28 economy commands, So hydration and saved character survive restart',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'tutien-gameplay-'));
  const dataFile=join(directory,'world.json');
  let app=await createGameServer({dataFile});
  const clients=[];
  try {
    let address=await app.listen(0),base=`http://127.0.0.1:${address.port}`;
    const auth=await fetch(base+'/api/auth/guest',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'integration_guest',password:'integration-private-password'})});
    assert.equal(auth.status,200);
    const session=(await auth.json()).data.session;
    const client=peer(base);clients.push(client);await client.opened;
    client.send({op:'hello',proto:28,token:session.access_token});
    assert.equal((await client.wait('welcome')).hasChar,false);
    client.send({op:'create_char',appearance:{name:'EconomyIntegration',gender:'male'}});
    assert.equal((await client.wait('map')).mapId,'tan_vien');
    const player=[...app.world.players.values()].find(p=>p.account.id===session.user.id);
    assert.ok(player?.character);
    // Server-only fixture: no client endpoint permits teleporting or minting.
    Object.assign(player.character,{x:272,y:636,hp:10,mp:1,sp:1,bp:1});
    player.character.save.stones=20000;
    player.character.save.bag.truc_kiem=1;
    await app.world.save(player);
    let wallet=player.character.save.stones;
    const bad=await client.cmd('food.buy',{itemId:'bat_com_linh_me',n:-1,cost:0});
    assert.equal(bad.ok,false);assert.equal(player.character.save.stones,wallet);
    player.character.x=1000;
    assert.equal((await client.cmd('food.buy',{itemId:'bat_com_linh_me',n:1,cost:0})).ok,false);
    assert.equal(player.character.save.stones,wallet);player.character.x=272;
    player.character.save.stones=0;
    assert.equal((await client.cmd('food.buy',{itemId:'bat_com_linh_me',n:1,cost:0})).ok,false);
    assert.equal(player.character.save.stones,0);player.character.save.stones=wallet;
    const bought=await client.cmd('food.buy',{itemId:'bat_com_linh_me',n:1,cost:0,price:0});
    assert.equal(bought.ok,true);assert.equal(bought.cost,300);assert.equal(player.character.save.stones,wallet-300);
    const after=client.received.length;
    assert.equal((await client.cmd('food.eat',{itemId:'bat_com_linh_me'})).ok,true);
    const foodState=await client.wait('state',p=>p.reason==='food.eat',after);
    assert.equal(foodState.save.bag.bat_com_linh_me,undefined);assert.ok(foodState.save.food.bat_com_linh_me>Date.now());
    assert.equal((await client.cmd('food.eat',{itemId:'bat_com_linh_me'})).ok,false);
    assert.equal((await client.cmd('item.equip',{itemId:'truc_kiem'})).ok,true);
    assert.equal(player.character.save.equipment.vu_khi,'truc_kiem');
    assert.equal(player.character.save.bag.truc_kiem,undefined);
    assert.equal((await client.cmd('item.unequip',{slotId:'vu_khi'})).ok,true);
    assert.equal(player.character.save.bag.truc_kiem,1);assert.equal(player.character.save.bound.truc_kiem,1);
    const soAfter=client.received.length;
    client.send({op:'so',x:[['d','truc_kiem'],['d','does_not_exist']]});
    const numbers=await client.wait('so',p=>p.d?.truc_kiem,soAfter);
    assert.equal(numbers.d.truc_kiem.atkBonus,0);assert.equal(numbers.d.does_not_exist,undefined);
    Object.assign(player.character,{x:368,y:444});player.character.save.flags.bi_tich_hoan_thanh=true;
    const draw=await client.cmd('bitich.gacha',{poolId:'so_cap',n:1,cost:0});
    assert.equal(draw.ok,true);assert.equal(draw.free,true);assert.ok(app.world.data.items[draw.draws[0].id]);
    assert.equal(player.character.save.bag[draw.draws[0].id],1);
    wallet=player.character.save.stones;
    assert.equal((await client.cmd('bitich.gacha',{poolId:'so_cap',n:2,cost:0})).ok,false);
    assert.equal(player.character.save.stones,wallet);
    const paid=await client.cmd('bitich.gacha',{poolId:'so_cap',n:1,cost:0,price:0});
    assert.equal(paid.ok,true);assert.equal(paid.spent,100);
    assert.equal(player.character.save.stones,wallet-100+paid.refunded);
    const expected=structuredClone(player.character.save);
    const readCharacter=async()=>{
      const response=await fetch(base+'/api/characters/me',{headers:{Authorization:`Bearer ${session.access_token}`}});
      assert.equal(response.status,200);return (await response.json()).data;
    };
    const row=await readCharacter();assert.equal(row.name,'EconomyIntegration');assert.deepEqual(row.save.bag,expected.bag);
    client.socket.terminate();await app.close();
    app=await createGameServer({dataFile});address=await app.listen(0);base=`http://127.0.0.1:${address.port}`;
    const restored=await readCharacter();assert.deepEqual(restored.save.bag,expected.bag);assert.deepEqual(restored.save.bound,expected.bound);assert.equal(restored.save.stones,expected.stones);assert.deepEqual(restored.save.food,expected.food);
    const reconnect=peer(base);clients.push(reconnect);await reconnect.opened;
    reconnect.send({op:'hello',proto:28,token:session.access_token});assert.equal((await reconnect.wait('welcome')).hasChar,true);
    const restoredState=await reconnect.wait('state');assert.deepEqual(restoredState.save.bag,expected.bag);assert.deepEqual(restoredState.save.equipment,expected.equipment);
  } finally {
    for(const client of clients)client.socket.terminate();
    await app.close();await rm(directory,{recursive:true,force:true});
  }
});
