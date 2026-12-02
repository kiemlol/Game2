import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createGameServer } from '../index.mjs';

function client(base, origin = base) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws', { origin });
  const messages = [];
  const listeners = new Set();
  ws.on('error', () => {});
  ws.on('message', bytes => { messages.push(JSON.parse(bytes)); for (const notify of listeners) notify(); });
  const opened = new Promise((accept, reject) => { ws.once('open', accept); ws.once('error', reject); });
  function wait(op, predicate = () => true) {
    return new Promise((accept, reject) => {
      const timer = setTimeout(() => { listeners.delete(check); reject(new Error(`Timed out waiting for ${op}`)); }, 3000);
      function check() {
        const value = messages.find(message => message.op === op && predicate(message));
        if (value) { clearTimeout(timer); listeners.delete(check); accept(value); }
      }
      listeners.add(check); check();
    });
  }
  return { ws, opened, messages, wait, send: packet => ws.send(JSON.stringify(packet)) };
}

test('own auth hashes credentials and rejects invalid sessions/origins while preserving character creation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tutien-server-auth-'));
  const dataFile = join(directory, 'world.json');
  let app = await createGameServer({ dataFile });
  const clients = [];
  try {
    let address = await app.listen(0);
    let base = `http://127.0.0.1:${address.port}`;
    const request = async (path, body, token) => {
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, value: await response.json() };
    };
    const password = 'new-server-only-password';
    const signup = await request('/api/auth/register', { username: 'own_account', password });
    assert.equal(signup.status, 200);
    const session = signup.value.data.session;
    assert.match(session.access_token, /^[a-f0-9]{64}$/);
    assert.equal((await request('/api/auth/login', { username: 'own_account', password: 'wrong-password' })).status, 401);
    assert.equal((await request('/api/auth/register', { username: 'own_account', password })).status, 409);
    const denied = client(base, 'https://untrusted.example');
    await assert.rejects(denied.opened, /403/);
    const invalid = client(base); clients.push(invalid); await invalid.opened;
    invalid.send({ op: 'hello', proto: 28, token: 'guest' });
    assert.equal((await invalid.wait('err')).code, 'bad_token');
    const valid = client(base); clients.push(valid); await valid.opened;
    valid.send({ op: 'hello', proto: 28, token: session.access_token });
    assert.equal((await valid.wait('welcome')).hasChar, false);
    valid.send({ op: 'create_char', appearance: { name: 'IndependentHero', gender: 'male' } });
    const map = await valid.wait('map'); assert.equal(map.mapId, 'tan_vien');
    assert.equal((await valid.wait('state')).save.realm, 'pham_nhan');
    valid.send({ op: 'cmd', cmd: 'not.real', rid: 7 });
    assert.equal((await valid.wait('ack', message => message.rid === 7)).ok, false);
    const oldX = map.x;
    valid.send({ op: 'move', seq: 1, ep: 0, x: map.x + 10000, y: map.y, dir: 2, st: 'walk' });
    const corrected = await valid.wait('you', message => message.seq === 1);
    assert(corrected.x - oldX < 100, 'server limits client teleporting');
    assert.equal(corrected.fix, true);
    for (const item of clients) item.ws.terminate();
    await app.close();
    const text = await readFile(dataFile, 'utf8');
    assert(!text.includes(password)); assert(!text.includes(session.access_token));
    const state = JSON.parse(text);
    const account = state.accounts[session.user.id];
    assert.equal(account.salt.length, 32); assert.equal(account.passwordHash.length, 128);
    app = await createGameServer({ dataFile }); address = await app.listen(0); base = `http://127.0.0.1:${address.port}`;
    const restored = await request('/api/characters/me', undefined, session.access_token);
    assert.equal(restored.value.data.name, 'IndependentHero');
    await request('/api/auth/logout', {}, session.access_token);
    assert.equal((await request('/api/auth/session', undefined, session.access_token)).value.data.session, null);
    assert.equal((await request('/server/data/world.json')).status, 404);
  } finally {
    for (const item of clients) item.ws.terminate();
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
