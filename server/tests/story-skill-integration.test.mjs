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


test('real packets progress the opening quest and cast an owned skill on a real map mob',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'tutien-story-'));const app=await createGameServer({dataFile:join(directory,'world.json')});let client;
 try{
 const address=await app.listen(0),base=`http://127.0.0.1:${address.port}`;
 const res=await fetch(base+'/api/auth/guest',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});const session=(await res.json()).data.session;
 client=peer(base);await client.opened;client.send({op:'hello',proto:28,token:session.access_token});await client.wait('welcome');
 client.send({op:'create_char',appearance:{name:'StoryIntegration'}});await client.wait('map');
 const player=[...app.world.players.values()][0];
 async function at(id,map='tan_vien'){
 await app.world.exclusive(()=>{const m=app.world.data.maps[map],p=[...(m.props||[]),...(m.interactables||[])].find(x=>x.id===id);assert.ok(p,id);Object.assign(player.character,{mapId:map,x:p.tx*32+16,y:p.ty*32+28});});
 }
 await at('bia_da');assert.equal((await client.cmd('talk',{flag:'doc_bia_da'})).ok,true);assert.equal(player.character.save.stage,2);
 for(const herb of app.world.data.maps.tan_vien.props.filter(p=>p.type==='herb').slice(0,3)){await at(herb.id);assert.equal((await client.cmd('gather',{propId:herb.id})).ok,true);}
 assert.equal(player.character.save.stage,3);await at('dan_lo');assert.equal((await client.cmd('brew',{recipeId:'tay_tuy_thang'})).ok,true);
 assert.equal(player.character.save.stage,4);await at('dai_da');assert.equal((await client.cmd('meditate',{on:1})).ok,true);
 assert.equal(player.character.save.realm,'luyen_khi_1');assert.equal(player.character.save.stage,5);assert.equal(player.character.save.bag.tay_tuy_thang,undefined);
 assert.equal((await client.cmd('meditate',{on:0})).ok,true);
 await at('ly_thanh','thanh_truc_lam');assert.equal((await client.cmd('talk',{flag:'nhan_viec_ly_thanh'})).ok,true);
 assert.equal(player.character.save.bag.bat_com_linh_me,1);assert.equal((await client.cmd('item.equip',{itemId:'truc_kiem'})).ok,true);
 let target;
 await app.world.exclusive(()=>{const map=app.world.mapState('thanh_truc_lam',player);assert.ok(map.mobs.size>=60);target=[...map.mobs.values()].find(m=>m.t==='sau_truc');Object.assign(player.character,{x:target.x+16,y:target.y,hp:100,mp:100,sp:30});player.character.save.bag.bi_tich_hoa_cau=1;});
 assert.equal((await client.cmd('skill.select',{skillId:'hoa_cau'})).ok,true);
 const previous=target.hp,start=client.received.length,mp=player.character.mp;
 client.send({op:'skill',skillId:'hoa_cau',targetId:target.id});
 const result=await client.wait('skill_res',p=>p.s==='hoa_cau',start);assert.equal(result.ok,1);assert.ok(result.n>0);assert.ok(target.hp<previous);assert.ok(player.character.mp<mp);
 const cdStart=client.received.length;client.send({op:'skill',skillId:'hoa_cau',targetId:target.id});assert.equal((await client.wait('skill_res',p=>p.s==='hoa_cau',cdStart)).ok,0);
 }finally{client?.socket.terminate();await app.close();await rm(directory,{recursive:true,force:true});}
});
