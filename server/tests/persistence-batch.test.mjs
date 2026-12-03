import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {AuthStore} from '../auth-store.mjs';
test('multi-player periodic saves commit atomically in one durable transaction',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'save-batch-')),file=join(dir,'state.json');const store=await AuthStore.open(file);
 try{
 await store.transaction(d=>{d.accounts.a={id:'a'};d.accounts.b={id:'b'};});
 let commits=0;const original=store.transaction.bind(store);store.transaction=fn=>{commits++;return original(fn);};
 await store.saveCharacters([{userId:'a',character:{appearance:{name:'Alpha'},save:{stones:7}}},{userId:'b',character:{appearance:{name:'Beta'},save:{stones:9}}}]);assert.equal(commits,1);
 let restored=await AuthStore.open(file);assert.equal(restored.state.characters.a.save.stones,7);assert.equal(restored.state.characters.b.save.stones,9);
 await assert.rejects(store.saveCharacters([{userId:'a',character:{appearance:{name:'Alpha'},save:{stones:0}}},{userId:'missing',character:{appearance:{name:'Bad'},save:{stones:999}}}]),/Phiên/);
 restored=await AuthStore.open(file);assert.equal(restored.state.characters.a.save.stones,7);assert.equal(store.state.characters.a.save.stones,7);
 await assert.rejects(store.saveCharacters([{userId:'b',character:{appearance:{name:'Alpha'},save:{stones:99}}}]),/Đạo hiệu/);
 assert.equal(store.state.characters.b.save.stones,9);
 }finally{await store.queue.catch(()=>{});await rm(dir,{recursive:true,force:true});}
});
