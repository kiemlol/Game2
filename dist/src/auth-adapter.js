/* Same-origin authentication and character storage for the independent game server. */
(() => {
  'use strict';
  const SESSION_KEY = 'tutien-independent-session-v1';
  const nativeFetch = window.fetch.bind(window);
  const listeners = new Set();
  let session = null;
  let restorePromise = null;
  let restoreToken = null;
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (saved && typeof saved.access_token === 'string') session = saved;
  } catch { /* A malformed independent session is ignored. */ }

  const errorResult = (message, code = 'request_failed') => ({
    data: { session: null, user: null }, error: { message, code },
  });
  function normalizeUsername(input) {
    return String(input || '').trim().replace(/@players\.(?:local|phamnhan\.game)$/i, '');
  }
  function setSession(next, event) {
    session = next;
    try {
      if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      console.warn('Không lưu được phiên đăng nhập trên thiết bị này.');
    }
    const notifiedSession = next;
    if (event) for (const callback of listeners) {
      queueMicrotask(() => {
        try { callback(event, notifiedSession); }
        catch (error) { console.error('Không cập nhật được phiên đăng nhập.', error); }
      });
    }
  }
  async function request(path, { method = 'GET', body, authenticated = true } = {}) {
    const tokenAtRequest = session?.access_token;
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (authenticated && session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    try {
      const response = await nativeFetch(new URL(path, location.origin), {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin', cache: 'no-store',
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 401 && authenticated && session?.access_token === tokenAtRequest) setSession(null, 'SIGNED_OUT');
        return result?.error ? result : errorResult('Máy chủ riêng chưa xử lý được yêu cầu này.', 'http_' + response.status);
      }
      return result || errorResult('Máy chủ trả về dữ liệu không hợp lệ.', 'invalid_response');
    } catch {
      return errorResult('Không kết nối được máy chủ riêng. Hãy kiểm tra kết nối và thử lại.', 'network_error');
    }
  }
  async function authenticate(path, body) {
    const result = await request(path, { method: 'POST', body, authenticated: false });
    if (!result.error && result.data?.session) setSession(result.data.session, 'SIGNED_IN');
    return result;
  }
  const auth = {
    async getSession() {
      if (!session?.access_token) return { data: { session: null, user: null }, error: null };
      const token = session.access_token;
      if (!restorePromise || restoreToken !== token) {
        restoreToken = token;
        const currentRestore = request('/api/auth/session').then(result => {
          if (session?.access_token !== token) return { data: { session, user: session?.user || null }, error: null };
          if (!result.error) setSession(result.data?.session || null, result.data?.session ? undefined : 'SIGNED_OUT');
          return result;
        }).finally(() => {
          if (restorePromise === currentRestore) { restorePromise = null; restoreToken = null; }
        });
        restorePromise = currentRestore;
      }
      return restorePromise;
    },
    refreshSession() { return this.getSession(); },
    onAuthStateChange(callback) {
      listeners.add(callback);
      return { data: { subscription: { unsubscribe() { listeners.delete(callback); } } } };
    },
    signInWithPassword({ email, password }) {
      return authenticate('/api/auth/login', { username: normalizeUsername(email), password });
    },
    signUp({ email, password, options = {} }) {
      const username = options.data?.username || normalizeUsername(email);
      return authenticate(options.data?.guest ? '/api/auth/guest' : '/api/auth/register', {
        username, password,
      });
    },
    signInGuest() { return authenticate('/api/auth/guest', {}); },
    async signOut(options = {}) {
      const result = options.scope === 'local' || !session?.access_token ? { error: null } :
        await request('/api/auth/logout', { method: 'POST', body: {} });
      setSession(null, 'SIGNED_OUT');
      return { error: result.error || null };
    },
  };
  const client = {
    auth,
    from(table) {
      if (table !== 'characters') throw new Error('Bảng dữ liệu không được hỗ trợ trên máy chủ riêng.');
      const query = {
        select() { return query; },
        eq(field, value) {
          if (field !== 'user_id' || session?.user?.id !== value) query.invalid = true;
          return query;
        },
        maybeSingle() {
          return query.invalid ? Promise.resolve({ data: null, error: { message: 'Phiên nhân vật không khớp.' } }) :
            request('/api/characters/me');
        },
        upsert(payload) { return request('/api/characters/me', { method: 'PUT', body: payload }); },
      };
      return query;
    },
  };

  // Every game request is confined to this deployment. Old sessions and SDKs are never read.
  window.fetch = (input, options) => {
    const req = new Request(input, options);
    const url = new URL(req.url);
    if (url.origin !== location.origin && !['data:', 'blob:'].includes(url.protocol)) {
      return Promise.reject(new DOMException('Game chỉ kết nối máy chủ riêng cùng địa chỉ.', 'SecurityError'));
    }
    return nativeFetch(req);
  };
  window.PNTT_LOCAL_BACKEND = Object.freeze({ client, sessionKey: SESSION_KEY });
})();
