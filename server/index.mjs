import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { AuthStore, ApiError } from './auth-store.mjs';
import { GameWorld } from './world.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2' };

function bearer(request) {
  return /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.authorization || '')?.[1] || '';
}

async function readJSON(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 8192) throw new ApiError(413, 'Yêu cầu quá lớn.', 'body_limit');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new ApiError(400, 'JSON không hợp lệ.', 'invalid_json'); }
}

export async function createGameServer(options = {}) {
  const store = await AuthStore.open(options.dataFile || resolve(HERE, 'data/world.json'));
  const world = await GameWorld.open(options.snapshotFile || resolve(HERE, 'data-snapshot.json'), store);
  const staticRoot = resolve(options.staticRoot || resolve(HERE, '../dist'));
  const allowedOrigins = new Set(options.allowedOrigins || []);
  const limits = new Map();
  const preauth = new Map();
  const peers = new Map();
  let stopping = false;

  function originAllowed(request) {
    const value = request.headers.origin;
    if (!value) return false;
    if (allowedOrigins.has(value)) return true;
    try {
      const origin = new URL(value);
      return ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host;
    } catch { return false; }
  }

  function rate(request, group, maximum, windowMs) {
    const key = `${request.socket.remoteAddress}:${group}`;
    const now = Date.now();
    let entry = limits.get(key);
    if (!entry || now >= entry.until) {
      for (const [oldKey, oldEntry] of limits) if (oldEntry.until <= now) limits.delete(oldKey);
      entry = { count: 0, until: now + windowMs }; limits.set(key, entry);
    }
    if (++entry.count > maximum) throw new ApiError(429, 'Vui lòng thử lại sau.', 'rate_limit');
  }

  function json(response, status, value) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
  }

  function success(response, session) {
    json(response, 200, { data: { session, user: session?.user || null }, error: null });
  }

  function requireAccount(request) {
    const account = store.authenticate(bearer(request));
    if (!account) throw new ApiError(401, 'Phiên đăng nhập đã hết hạn.', 'bad_token');
    return account;
  }

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.headers.origin) {
        if (!originAllowed(request)) throw new ApiError(403, 'Nguồn yêu cầu không được phép.', 'origin_denied');
        response.setHeader('Access-Control-Allow-Origin', request.headers.origin);
        response.setHeader('Vary', 'Origin');
      }
      response.setHeader('X-Content-Type-Options', 'nosniff');
      const host = new URL(`http://${request.headers.host || 'localhost'}`).host;
      response.setHeader('Content-Security-Policy', `default-src 'self'; connect-src 'self' ws://${host} wss://${host}; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'`);
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept' });
        response.end();
        return;
      }
      if (url.pathname === '/health') {
        json(response, 200, { ok: true, protocol: world.protocol, independentBackend: true, dataReady: world.ready, players: world.players.size });
        return;
      }
      if (url.pathname.startsWith('/api/auth/')) {
        rate(request, 'auth', 120, 600000);
        const action = url.pathname.slice('/api/auth/'.length);
        if (request.method === 'GET' && action === 'session') {
          const account = store.authenticate(bearer(request));
          success(response, account ? { access_token: bearer(request), user: store.publicUser(account) } : null);
          return;
        }
        if (request.method !== 'POST') throw new ApiError(405, 'Phương thức không được hỗ trợ.');
        const body = await readJSON(request);
        if (['register', 'signup', 'guest'].includes(action)) {
          rate(request, 'register', 20, 3600000);
          success(response, await store.register(body, action === 'guest'));
        } else if (action === 'login') success(response, await store.login(body));
        else if (action === 'logout') {
          const token = bearer(request);
          await store.logout(token);
          for (const [socket, peer] of peers) if (peer.token === token) socket.close(1000, 'Đã đăng xuất');
          success(response, null);
        } else throw new ApiError(404, 'Không tìm thấy chức năng.');
        return;
      }
      if (url.pathname === '/api/characters/me') {
        const account = requireAccount(request);
        const character = store.state.characters[account.id];
        if (request.method === 'GET') {
          const row = character ? { user_id: account.id, name: character.appearance.name, appearance: character.appearance, save: character.save, map_id: character.mapId, x: character.x, y: character.y, dir: character.dir, realm_id: character.save.realm, exp: character.save.exp } : null;
          json(response, 200, { data: row, error: null });
        } else throw new ApiError(409, 'Tiến trình được lưu bởi máy chủ trò chơi.', 'authoritative_save');
        return;
      }
      if (url.pathname.startsWith('/api/')) throw new ApiError(501, 'Chức năng này chưa được triển khai trên máy chủ độc lập.', 'not_implemented');
      if (!['GET', 'HEAD'].includes(request.method)) throw new ApiError(405, 'Phương thức không được hỗ trợ.');
      let pathname;
      try { pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); }
      catch { throw new ApiError(400, 'Đường dẫn không hợp lệ.', 'invalid_url'); }
      const file = resolve(staticRoot, `.${pathname}`);
      if (!file.startsWith(staticRoot + sep)) throw new ApiError(404, 'Không tìm thấy file.');
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) throw new ApiError(404, 'Không tìm thấy file.');
      const data = await readFile(file);
      response.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Content-Length': data.length });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 500;
      if (status === 500) console.error('HTTP request failed', error.message);
      json(response, status, { data: { session: null, user: null }, error: { message: error instanceof ApiError ? error.message : 'Máy chủ gặp lỗi.', code: error.code || 'server_error' } });
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 32768, perMessageDeflate: false });
  server.on('upgrade', (request, socket, head) => {
    let path;
    try { path = new URL(request.url, 'http://localhost').pathname; } catch { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
    const ip = request.socket.remoteAddress;
    if (path !== '/ws' && path !== '/') { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
    if (!originAllowed(request)) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const count = preauth.get(ip) || 0;
    if (stopping || peers.size >= 256 || count >= 8) { socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
    sockets.handleUpgrade(request, socket, head, connection => {
      preauth.set(ip, count + 1);
      sockets.emit('connection', connection, request);
    });
  });
  sockets.on('connection', (socket, request) => {
    const ip = request.socket.remoteAddress;
    const peer = { ip, account: null, token: '', pending: Promise.resolve(), messages: 0, since: Date.now(), freed: false };
    peers.set(socket, peer);
    const freePreauth = () => {
      if (!peer.freed) {
        peer.freed = true;
        const remaining = Math.max(0, (preauth.get(ip) || 1) - 1);
        if (remaining) preauth.set(ip, remaining); else preauth.delete(ip);
      }
    };
    const deadline = setTimeout(() => socket.close(1008, 'Đăng nhập quá hạn'), 10000);
    socket.on('error', () => {});
    socket.on('message', (bytes, binary) => {
      if (binary) { socket.close(1003, 'Cần gói JSON text'); return; }
      if (Date.now() - peer.since > 1000) { peer.since = Date.now(); peer.messages = 0; }
      if (++peer.messages > 60) { socket.close(1008, 'Gửi quá nhanh'); return; }
      peer.pending = peer.pending.then(async () => {
        let packet;
        try { packet = JSON.parse(bytes.toString()); } catch { throw new ApiError(400, 'Gói JSON không hợp lệ.', 'bad_msg'); }
        if (!packet || typeof packet !== 'object' || Array.isArray(packet)) throw new ApiError(400, 'Gói không hợp lệ.', 'bad_msg');
        if (!peer.account) {
          if (packet.op !== 'hello') throw new ApiError(401, 'Cần đăng nhập trước.', 'bad_token');
          if (packet.proto !== world.protocol) throw new ApiError(400, `Client cần giao thức ${world.protocol}.`, 'outdated');
          const account = store.authenticate(packet.token);
          if (!account) throw new ApiError(401, 'Phiên đăng nhập không hợp lệ.', 'bad_token');
          if (!world.ready) throw new ApiError(503, 'Máy chủ chưa có dữ liệu game.', 'unavailable');
          for (const [oldSocket, oldPeer] of peers) if (oldSocket !== socket && oldPeer.account?.id === account.id) oldSocket.close(1000, 'đăng nhập nơi khác');
          peer.account = account; peer.token = packet.token; clearTimeout(deadline); freePreauth();
          await world.connect(socket, account);
          return;
        }
        if (!store.authenticate(peer.token)) throw new ApiError(401, 'Phiên đăng nhập đã hết hạn.', 'bad_token');
        await world.handle(socket, packet);
      }).catch(error => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ op: 'err', code: error.code || 'server_error', msg: error instanceof ApiError ? error.message : 'Máy chủ không xử lý được yêu cầu.' }));
        if (!(error instanceof ApiError) || ['bad_token', 'outdated'].includes(error.code)) socket.close(1008, 'Yêu cầu bị từ chối');
      });
    });
    socket.on('close', () => { clearTimeout(deadline); freePreauth(); peers.delete(socket); peer.pending.finally(() => world.disconnect(socket)).catch(error => console.error('Save disconnect failed', error.message)); });
  });
  const tick = setInterval(() => world.tick().catch(error => console.error('World tick failed', error.message)), 100);
  tick.unref();
  return {
    server, store, world,
    address: () => server.address(),
    listen: (port = 3001, host = '127.0.0.1') => new Promise((accept, reject) => { server.once('error', reject); server.listen(port, host, () => { server.removeListener('error', reject); accept(server.address()); }); }),
    close: async () => {
      stopping = true; clearInterval(tick);
      const pending = [...peers.values()].map(peer => peer.pending);
      for (const socket of peers.keys()) socket.terminate();
      await Promise.allSettled(pending);
      await world.close(); await store.queue.catch(() => {});
      await new Promise(done => server.close(done));
      sockets.close();
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await createGameServer({ dataFile: process.env.DATA_FILE, snapshotFile: process.env.GAME_DATA_FILE,
    allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean), staticRoot: process.env.STATIC_ROOT });
  const address = await app.listen(Number(process.env.PORT || 3001), process.env.HOST || '0.0.0.0');
  console.log(`Independent TuTien backend listening on ${address.port}`);
  let closing = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { if (!closing) { closing = true; await app.close(); process.exit(0); } });
}
