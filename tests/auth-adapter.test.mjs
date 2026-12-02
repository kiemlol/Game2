import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../frontend/auth-adapter.js', import.meta.url), 'utf8');

function environment(respond, initial = {}) {
  const storage = new Map(Object.entries(initial));
  const reads = [];
  const requests = [];
  const fetch = async (input, options = {}) => {
    const request = input instanceof Request ? input : new Request(input, options);
    requests.push(request);
    return respond(request);
  };
  const context = {
    window: { fetch }, location: { origin: 'https://own.example', href: 'https://own.example/?choi', host: 'own.example', protocol: 'https:' },
    localStorage: { getItem(key) { reads.push(key); return storage.get(key) || null; }, setItem(key, value) { storage.set(key, value); }, removeItem(key) { storage.delete(key); } },
    Request, Response, URL, DOMException, queueMicrotask, console,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { context, requests, reads, storage, client: context.window.PNTT_LOCAL_BACKEND.client };
}
const session = (name, token = 'own-' + name) => ({ access_token: token, user: { id: name, email: name + '@players.local', user_metadata: { username: name } } });
const authResponse = (name, token) => Response.json({ data: { session: session(name, token), user: session(name, token).user }, error: null });

test('legacy sessions are isolated and no original SDK is needed', async () => {
  const legacy = JSON.stringify({ access_token: 'legacy-original-token' });
  const env = environment(() => { throw new Error('Unexpected request'); }, { pntt_session_v1: legacy, 'pntt.guest.v1': legacy });
  const result = await env.client.auth.getSession();
  assert.equal(result.data.session, null);
  assert.equal(env.requests.length, 0);
  assert.deepEqual(env.reads, ['tutien-independent-session-v1']);
  assert.equal(env.storage.get('pntt_session_v1'), legacy);
});

test('guest, login, character reads and logout target only owned same-origin APIs', async () => {
  const env = environment(async req => {
    const path = new URL(req.url).pathname;
    if (path === '/api/auth/guest') {
      const body = await req.json(); assert.equal(body.username, 'kguest'); assert.equal(body.password, 'safe-local-password');
      return authResponse('kguest');
    }
    if (path === '/api/auth/login') { const body = await req.json(); assert.equal(body.username, 'Alice'); return authResponse('Alice'); }
    if (path === '/api/auth/session') { assert.equal(req.headers.get('Authorization'), 'Bearer own-Alice'); return authResponse('Alice'); }
    if (path === '/api/characters/me') return Response.json({ data: { name: 'Alice', save: {} }, error: null });
    if (path === '/api/auth/logout') return Response.json({ error: null });
    throw new Error('Unexpected path ' + path);
  });
  const events = [];
  env.client.auth.onAuthStateChange((event, value) => events.push([event, value?.user?.id]));
  assert.equal((await env.client.auth.signUp({ email: 'kguest@players.local', password: 'safe-local-password', options: { data: { username: 'kguest', guest: true } } })).error, null);
  await env.client.auth.signInWithPassword({ email: 'Alice@players.local', password: 'password' });
  const current = await env.client.auth.getSession();
  assert.equal(current.data.user.id, 'Alice');
  const character = await env.client.from('characters').select('name').eq('user_id', 'Alice').maybeSingle();
  assert.equal(character.data.name, 'Alice');
  await env.client.auth.signOut();
  assert.equal((await env.client.auth.getSession()).data.session, null);
  assert.equal(env.storage.has('tutien-independent-session-v1'), false);
  assert(env.requests.every(req => new URL(req.url).origin === 'https://own.example'));
  assert(events.some(([event, user]) => event === 'SIGNED_IN' && user === 'kguest'));
  assert(events.some(([event, user]) => event === 'SIGNED_IN' && user === 'Alice'));
});

test('a delayed invalid old session cannot erase a newly signed-in session', async () => {
  let finishOld;
  const old = session('old');
  const env = environment(req => {
    const path = new URL(req.url).pathname;
    if (path === '/api/auth/session' && req.headers.get('Authorization') === 'Bearer own-old') return new Promise(resolve => { finishOld = resolve; });
    if (path === '/api/auth/session' || path === '/api/auth/login') return authResponse('new');
    throw new Error('Unexpected request');
  }, { 'tutien-independent-session-v1': JSON.stringify(old) });
  const restoring = env.client.auth.getSession();
  await env.client.auth.signInWithPassword({ email: 'new@players.local', password: 'password' });
  finishOld(Response.json({ data: { session: null, user: null }, error: { message: 'Expired' } }, { status: 401 }));
  assert.equal((await restoring).data.session.access_token, 'own-new');
  assert.equal((await env.client.auth.getSession()).data.session.access_token, 'own-new');
});

test('external backend fetches are blocked before the browser sends them', async () => {
  const env = environment(() => { throw new Error('External request reached network'); });
  await assert.rejects(env.context.window.fetch('https://external.example/api/auth/session'), /Game chỉ kết nối/);
  assert.equal(env.requests.length, 0);
});


test('a successful empty session response clears an expired owned token', async () => {
  const env = environment(() => Response.json({ data: { session: null, user: null }, error: null }), {
    'tutien-independent-session-v1': JSON.stringify(session('expired')),
  });
  assert.equal((await env.client.auth.getSession()).data.session, null);
  assert.equal(env.storage.has('tutien-independent-session-v1'), false);
});
