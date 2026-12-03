import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WebSocket} from 'ws';
import {createGameServer} from '../index.mjs';
import {markSkillDowned,downedSkillPacket} from '../skills.mjs';
import {getCharacterStats} from '../economy.mjs';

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

test('one eligible protocol28 revive request succeeds at 1.2s, and dead reconnect survives server restart',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'tutien-revive-'));const dataFile=join(directory,'world.json');let app=await createGameServer({dataFile});const clients=[];
 try{
  let address=await app.listen(0),base=`http://127.0.0.1:${address.port}`;
  const response=await fetch(base+'/api/auth/guest',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'revive_regression',password:'private-revive-test-password'})});
  const session=(await response.json()).data.session;let client=peer(base);clients.push(client);await client.opened;client.send({op:'hello',proto:28,token:session.access_token});await client.wait('welcome');
  client.send({op:'create_char',appearance:{name:'ReviveOnce',gender:'male'}});await client.wait('map');
  let player=[...app.world.players.values()].find(p=>p.account.id===session.user.id);player.character.hp=0;markSkillDowned(player,Date.now());
  const first=await client.cmd('revive',{mode:'spot'});assert.equal(first.ok,false);assert(player.character.reviveReadyAt>0);
  const denial=client.received.findLast(p=>p.op==='down');assert.equal(denial.left,3);assert(denial.waitMs<=1200&&denial.waitMs>0);
  // Server-only clock fixture: use the exact original panel boundary, not the old ten-second wait.
  player.character.downedAt=Date.now()-1201;player.character.reviveReadyAt=player.character.downedAt+1200;
  const spotHp=Math.max(1,Math.round(getCharacterStats(app.world,player).hpMax*.35));
  let after=client.received.length;assert.equal((await client.cmd('revive',{mode:'spot'})).ok,true);const revived=await client.wait('revived',()=>true,after);assert.equal(revived.hp,spotHp);assert.equal(player.character.save.flags.independent_revives[player.character.mapId],1);
  player.character.hp=0;markSkillDowned(player,Date.now()-1300);const deadline=player.character.reviveReadyAt;await app.world.save(player);
  client.socket.terminate();await app.close();app=await createGameServer({dataFile});address=await app.listen(0);base=`http://127.0.0.1:${address.port}`;
  client=peer(base);clients.push(client);await client.opened;client.send({op:'hello',proto:28,token:session.access_token});await client.wait('welcome');await client.wait('map');const restoredDown=await client.wait('down');assert.equal(restoredDown.left,2);assert.equal(restoredDown.readyAt,deadline);assert.equal(restoredDown.waitMs,0);
  player=[...app.world.players.values()].find(p=>p.account.id===session.user.id);assert.equal(player.character.reviveReadyAt,deadline);after=client.received.length;
  const homeHp=Math.max(1,Math.round(getCharacterStats(app.world,player).hpMax*.6));
  assert.equal((await client.cmd('revive',{mode:'home'})).ok,true);await client.wait('revived',()=>true,after);assert.equal(player.character.hp,homeHp);assert.equal(player.character.reviveReadyAt,undefined);
  // A full inventory and a broken/migrating quest reward pipeline must not
  // participate in resurrection. This is a real WebSocket command, not a mocked handler.
  const fullBag=Object.fromEntries(Object.keys(app.world.data.items).filter(id=>id!=='linh_thach').slice(0,90).map(id=>[id,1]));
  player.character.save.bag=fullBag;const bagBefore=structuredClone(fullBag);const stageBefore=player.character.save.stage;
  let progressCalls=0;app.world.progressQuests=()=>{progressCalls++;throw Error('Inventory capacity prevents quest reward');};
  // Old saved deaths had no timestamp. One request must recover them, with no retry loop.
  player.character.hp=0;delete player.character.downedAt;delete player.character.reviveReadyAt;
  after=client.received.length;assert.equal((await client.cmd('revive',{mode:'home'})).ok,true);await client.wait('revived',()=>true,after);
  assert.equal(progressCalls,0);assert.deepEqual(player.character.save.bag,bagBefore);assert.equal(player.character.save.stage,stageBefore);assert(player.character.hp>0);
 }finally{for(const client of clients)client.socket.terminate();await app.close();await rm(directory,{recursive:true,force:true});}
});
