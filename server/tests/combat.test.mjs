import test from 'node:test';
import assert from 'node:assert/strict';
import {tickCombat} from '../combat.mjs';
test('mobs hurt only living nearby players and obey attack interval',()=>{
 const sent=[],socket={readyState:1};const character={mapId:'test',x:10,y:10,hp:8,mp:10,bp:2,save:{stage:0,flags:{},bag:{},equipment:{},bound:{},food:{}}};
 const player={character,epoch:0};const mob={x:12,y:10,aggressive:true,hp:20};
 const world={data:{items:{},passives:{}},players:new Map([[socket,player]]),maps:new Map([['test',{mobs:new Map([['a',mob]])}]]),walkable:()=>true,position:()=>({hp:character.hp}),send:(_,p)=>sent.push(p)};
 tickCombat(world,10000);assert.equal(character.hp,4);tickCombat(world,10100);assert.equal(character.hp,4);
 tickCombat(world,11201);assert.equal(character.hp,0);assert.equal(sent.filter(x=>x.op==='down').length,1);
 tickCombat(world,14000);assert.equal(sent.filter(x=>x.op==='down').length,1);
});
