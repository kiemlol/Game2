import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GameWorld} from '../world.mjs';
test('personal gardens keep mobs and loot separate between players',async()=>{
 const data=JSON.parse(await readFile(new URL('../data-snapshot.json',import.meta.url),'utf8'));
 const world=new GameWorld(data,{}), a={account:{id:'a'}},b={account:{id:'b'}};
 const first=world.mapState('vuon_ca_nhan',a), second=world.mapState('vuon_ca_nhan',b);
 assert.notEqual(first,second);assert.equal(first.owner,'a');assert.equal(second.owner,'b');
 assert.equal(first.mobs.size,2);assert.equal(second.mobs.size,2);
 first.loot.set('drop',{item:'linh_thuy'});assert.equal(second.loot.size,0);
 const [mob]=first.mobs.values();mob.hp=0;assert.notEqual([...second.mobs.values()][0].hp,0);
});
