import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
function quality(){const html=fs.readFileSync(new URL('../dist/index.html',import.meta.url),'utf8'),bundle=/src="(src\/game\.independent\.[^"]+)"/.exec(html)[1];const text=fs.readFileSync(new URL('../dist/'+bundle,import.meta.url),'utf8');const begin=text.indexOf('!function(e){"use strict";var t=e.Utils,n="pntt_gfx_quality"');assert.ok(begin>=0);const end=text.indexOf('}(__ns_);',begin)+10;const player={state:'idle',path:[],downed:false};const ns={Utils:{store:{get:(_,fallback)=>fallback,set:()=>true},detectTouch:()=>false},SceneWorld:{player,autoOn:true,map:{data:{id:'tan_vien'}}},Input:{hasManualMove:()=>false}};
 const document={hidden:false,documentElement:{classList:{toggle:()=>{}},style:{setProperty:()=>{}}}};const context={__ns_:ns,document,window:{addEventListener:()=>{},matchMedia:()=>({matches:false}),screen:{width:1280,height:800},innerWidth:1280,innerHeight:800},navigator:{maxTouchPoints:0},performance:{now:()=>0},setTimeout:()=>{},clearTimeout:()=>{}};vm.runInNewContext(text.slice(begin,end),context);return {q:ns.Quality,player,document};}
test('active auto travel and combat retain frame rate after inactivity timeout',()=>{
 const {q,player}=quality();for(const state of ['walk','run','attack','cast']){player.state=state;assert.equal(q.idle(120000),false);assert.equal(q.lowPower(120000),false);assert.equal(q.fpsCap(120000),0);}
 player.state='idle';player.path=[{x:10,y:20}];assert.equal(q.fpsCap(120000),0);q.set('thap');assert.equal(q.fpsCap(120000),60);q.set('sieu_lo');assert.equal(q.fpsCap(120000),30);
});
test('stationary, downed and hidden scenes retain original power-saving behaviour',()=>{
 const {q,player,document}=quality();assert.equal(q.lowPower(120000),true);assert.equal(q.fpsCap(120000),10);
 player.path=[{x:10,y:20}];player.downed=true;assert.equal(q.fpsCap(120000),10);
 player.downed=false;document.hidden=true;assert.equal(q.fpsCap(120000),10);
});
