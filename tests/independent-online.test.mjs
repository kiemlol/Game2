import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createGameServer } from '../server/index.mjs';
const { WebSocket } = createRequire(new URL('../server/package.json', import.meta.url))('ws');

function connection(base, token) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin: base });
  const packets = [];
  const listeners = new Set();
  ws.on('error', () => {});
  ws.on('message', raw => { const packet = JSON.parse(raw.toString()); packets.push(packet); for (const fn of listeners) fn(); });
  const opened = new Promise((accept, reject) => { ws.once('open', accept); ws.once('error', reject); });
  function wait(predicate, offset = 0) {
    return new Promise((accept, reject) => {
      const timer = setTimeout(() => { listeners.delete(check); reject(new Error('Packet timeout: ' + JSON.stringify(packets.slice(offset).map(p => p.op)))); }, 4000);
      function check() {
        const value = packets.slice(offset).find(predicate);
        if (value) { clearTimeout(timer); listeners.delete(check); accept(value); }
      }
      listeners.add(check); check();
    });
  }
  return { ws, packets, wait, async hello() { await opened; ws.send(JSON.stringify({ op: 'hello', token, name: 'Independent test', proto: 28, snap: 1 })); return wait(p => p.op === 'welcome'); } };
}

test('own accounts, multiplayer chat, server persistence and logout are independent', { timeout: 25000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tutien-online-'));
  let app;
  const connections = [];
  try {
    const dataFile = join(dir, 'world.json');
    async function start() { app = await createGameServer({ dataFile }); const address = await app.listen(0); return `http://127.0.0.1:${address.port}`; }
    let base = await start();
    async function request(path, body, token) {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, value: await response.json() };
    }
    const health = await request('/health');
    assert.equal(health.value.protocol, 28);
    assert.equal(health.value.independentBackend, true);
    const password = 'test independent account 2026';
    const registration = await request('/api/auth/register', { username: 'test_owner', password });
    assert.equal(registration.status, 200);
    const session = registration.value.data.session;
    assert.match(session.access_token, /^[a-f0-9]{64}$/);
    const guest = await request('/api/auth/guest', {});
    assert.equal(guest.status, 200);
    assert.notEqual(session.user.id, guest.value.data.user.id);
    const a = connection(base, session.access_token); connections.push(a);
    const b = connection(base, guest.value.data.session.access_token); connections.push(b);
    const welcomeA = await a.hello(); const welcomeB = await b.hello();
    assert.notEqual(welcomeA.selfId, welcomeB.selfId);
    assert.equal(welcomeA.hasChar, false);
    a.ws.send(JSON.stringify({ op: 'create_char', appearance: { name: 'OwnerTest' } }));
    b.ws.send(JSON.stringify({ op: 'create_char', appearance: { name: 'GuestTest' } }));
    const initialMap = await a.wait(p => p.op === 'map');
    assert.equal(typeof initialMap.mapId, 'string');
    await a.wait(p => p.op === 'state');
    await b.wait(p => p.op === 'map');
    const marker = b.packets.length;
    a.ws.send(JSON.stringify({ op: 'chat', channel: 'map', text: 'Independent world test' }));
    await b.wait(p => p.op === 'chat' && (p.text === 'Independent world test' || p.msg === 'Independent world test'), marker);
    const ackStart = a.packets.length;
    a.ws.send(JSON.stringify({ op: 'cmd', cmd: 'unimplemented.test.command', rid: 991 }));
    const rejected = await a.wait(p => p.op === 'ack' && p.rid === 991, ackStart);
    assert.equal(rejected.ok, false, 'unsupported commands must not report success');
    for (const client of connections) client.ws.terminate();
    await app.close(); app = null;
    const disk = await readFile(dataFile, 'utf8');
    assert.ok(!disk.includes(password), 'no plaintext password at rest');
    assert.ok(!disk.includes(session.access_token), 'no plaintext token at rest');
    base = await start();
    const restored = await request('/api/auth/session', undefined, session.access_token);
    assert.equal(restored.value.data.user.id, session.user.id);
    const character = await request('/api/characters/me', undefined, session.access_token);
    assert.equal(character.status, 200);
    assert.ok(character.value.data?.save, 'character survives process restart');
    const resumed = connection(base, session.access_token); connections.push(resumed);
    assert.equal((await resumed.hello()).selfId, welcomeA.selfId);
    assert.equal((await request('/api/auth/logout', {}, session.access_token)).status, 200);
    assert.equal((await request('/api/auth/session', undefined, session.access_token)).value.data.session, null);
    assert.equal((await request('/server/data/world.json')).status, 404);
  } finally {
    for (const client of connections) client.ws.terminate();
    if (app) await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
