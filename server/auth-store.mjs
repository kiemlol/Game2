import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { readFile, mkdir, open, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const SESSION_MS = 30 * 86400000;

export class ApiError extends Error {
  constructor(status, message, code = 'request_failed') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class AuthStore {
  static async open(file) {
    const store = new AuthStore(file);
    try {
      const text = await readFile(file, 'utf8');
      const state = JSON.parse(text);
      if (state.version !== 1 || !state.accounts || !state.sessions || !state.characters) {
        throw new Error('Unsupported independent server save format');
      }
      store.state = state;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return store;
  }

  constructor(file) {
    this.file = file;
    this.state = { version: 1, accounts: {}, sessions: {}, characters: {} };
    this.queue = Promise.resolve();
  }

  async transaction(change) {
    const operation = this.queue.catch(() => {}).then(async () => {
      const draft = structuredClone(this.state);
      const result = await change(draft);
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}.tmp`;
      const handle = await open(temporary, 'w', 0o600);
      try {
        await handle.chmod(0o600);
        await handle.writeFile(JSON.stringify(draft));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, this.file);
      this.state = draft;
      return result;
    });
    this.queue = operation;
    return operation;
  }

  username(value) {
    const name = String(value || '').trim().split('@')[0].normalize('NFC');
    if (!/^[\p{L}\p{N}_-]{3,24}$/u.test(name)) {
      throw new ApiError(400, 'Tên đăng nhập cần 3–24 chữ, số hoặc dấu gạch.', 'invalid_username');
    }
    return name;
  }

  publicUser(account) {
    return {
      id: account.id,
      email: `${account.username}@players.local`,
      user_metadata: { username: account.username, guest: account.guest },
    };
  }

  issueSession(draft, account) {
    for (const [hash, session] of Object.entries(draft.sessions)) {
      if (session.expiresAt <= Date.now()) delete draft.sessions[hash];
    }
    const existing = Object.entries(draft.sessions).filter(([, session]) => session.userId === account.id);
    for (const [hash] of existing.slice(0, Math.max(0, existing.length - 9))) delete draft.sessions[hash];
    const token = randomBytes(32).toString('hex');
    draft.sessions[tokenHash(token)] = { userId: account.id, expiresAt: Date.now() + SESSION_MS };
    return { access_token: token, token_type: 'bearer', expires_in: SESSION_MS / 1000, user: this.publicUser(account) };
  }

  async register(body, guest = false) {
    const username = this.username(body.username || body.email || (guest ? `khach_${randomBytes(5).toString('hex')}` : ''));
    const password = body.password || (guest ? randomBytes(20).toString('hex') : '');
    if (typeof password !== 'string' || password.length < 6 || password.length > 256) {
      throw new ApiError(400, 'Mật khẩu cần 6–256 ký tự.', 'invalid_password');
    }
    const salt = randomBytes(16).toString('hex');
    const key = Buffer.from(await deriveKey(password, salt, 64)).toString('hex');
    return this.transaction(draft => {
      if (Object.values(draft.accounts).some(account => account.username.toLocaleLowerCase() === username.toLocaleLowerCase())) {
        throw new ApiError(409, 'Tên đăng nhập đã tồn tại.', 'username_taken');
      }
      if (Object.keys(draft.accounts).length >= 10000) throw new ApiError(503, 'Máy chủ đã đạt giới hạn tài khoản.', 'capacity');
      const account = { id: randomUUID(), username, guest, salt, passwordHash: key, createdAt: Date.now() };
      draft.accounts[account.id] = account;
      return this.issueSession(draft, account);
    });
  }

  async login(body) {
    const username = this.username(body.username || body.email);
    const account = Object.values(this.state.accounts).find(item => item.username.toLocaleLowerCase() === username.toLocaleLowerCase());
    const password = typeof body.password === 'string' && body.password.length <= 256 ? body.password : '';
    // Unknown users still perform an equal-cost derivation.
    const actual = Buffer.from(await deriveKey(password, account?.salt || 'unknown-account-salt', 64));
    const expected = Buffer.from(account?.passwordHash || '00'.repeat(64), 'hex');
    if (!account || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new ApiError(401, 'Sai tên đăng nhập hoặc mật khẩu.', 'invalid_credentials');
    }
    return this.transaction(draft => this.issueSession(draft, draft.accounts[account.id]));
  }

  authenticate(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    const session = this.state.sessions[tokenHash(token)];
    if (!session || session.expiresAt <= Date.now()) return null;
    return this.state.accounts[session.userId] || null;
  }

  async logout(token) {
    if (typeof token === 'string') await this.transaction(draft => { delete draft.sessions[tokenHash(token)]; });
  }

  async saveCharacter(userId, character) {
    return this.saveCharacters([{userId,character}]);
  }

  async saveCharacters(entries) {
    const snapshots=entries.map(({userId,character})=>({userId,character:structuredClone(character)}));
    return this.transaction(draft=>{
      for(const {userId,character} of snapshots) {
        if(!draft.accounts[userId])throw new ApiError(401,'Phiên đã hết hạn.','bad_token');
        draft.characters[userId]=character;
      }
      const names=new Set();
      for(const character of Object.values(draft.characters)) {
        const name=character.appearance?.name?.toLocaleLowerCase();
        if(!name)continue;
        if(names.has(name))throw new ApiError(409,'Đạo hiệu đã tồn tại.','name_taken');
        names.add(name);
      }
    });
  }
}
