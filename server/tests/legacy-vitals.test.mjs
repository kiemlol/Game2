import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createGameServer} from '../index.mjs';import {getCharacterStats} from '../economy.mjs';
test('legacy vitals above corrected equipment caps are repaired without reviving a dead player',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'legacy-vitals-')),app=await createGameServer({dataFile:join(dir,'world.json')});await app.listen(0);
 try{const session=await app.store.register({username:'legacy_caps',password:'temporary-fixture'});const account=app.store.authenticate(session.access_token);
 const character={appearance:{...app.world.data.defaultCharacter,name:'LegacyCaps'},mapId:'tan_vien',...app.world.spawn('tan_vien'),hp:0,mp:999,sp:999,bp:999,save:structuredClone(app.world.data.defaultSave)};
 await app.store.saveCharacter(account.id,character);const packets=[],socket={readyState:1,send:s=>packets.push(JSON.parse(s))};await app.world.connect(socket,account);
 const player=app.world.players.get(socket),caps=getCharacterStats(app.world,player);assert.equal(player.character.hp,0);for(const key of ['mp','sp','bp'])assert.equal(player.character[key],caps[key+'Max']);assert.ok(packets.some(p=>p.op==='down'));assert.equal(app.store.state.characters[account.id].mp,caps.mpMax);
 }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
