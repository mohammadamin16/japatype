// Sync with the server (TODO.md Phase 2): upload this device's unsent rows, then download rows the
// other devices sent. Works through any `store` with the interface in store.js, and any `fetch`,
// so tests can run two "devices" against a real server in Node. `store` may be a promise of one.
// syncNow() and flush() never throw.
import { normalizeCode } from './synccode.js';

const UPLOAD_BATCH = 200;
const KEEPALIVE_BATCH = 50; // keepalive requests (sent as the page hides) are capped at 64 KB in total
const PAGE = 500;

/**
 * status: { state, code, pending, lastSync, error }
 *   state: 'off' (no code) | 'syncing' | 'synced' | 'offline' | 'denied' (code not recognized)
 *          | 'error'
 * onRows(rows): called with each page of rows downloaded from other devices, once stored.
 */
export function createSync({ store: storeOrPromise, fetch: fetchFn = (...a) => globalThis.fetch(...a), base = '', onStatus = () => {}, onRows = () => {}, now = () => Date.now() }) {
  let store = null;
  let code = null;
  let status = { state: 'off', code: null, pending: 0, lastSync: null, error: null };
  let running = null; // the current run's promise
  let again = false; // another sync was asked for during the run
  let loaded = null;

  const setStatus = (patch) => {
    status = { ...status, ...patch };
    onStatus(status);
  };

  async function call(method, path, { body, keepalive = false, auth = true } = {}) {
    const headers = {};
    if (auth) headers.authorization = `Bearer ${code}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res;
    try {
      res = await fetchFn(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), keepalive });
    } catch (err) {
      const e = new Error('offline');
      e.kind = 'offline';
      e.cause = err;
      throw e;
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const e = new Error(data?.error || `HTTP ${res.status}`);
      e.kind = res.status === 401 ? 'denied' : 'error';
      e.status = res.status;
      throw e;
    }
    return data;
  }

  async function upload({ keepalive = false } = {}) {
    const batch = keepalive ? KEEPALIVE_BATCH : UPLOAD_BATCH;
    for (;;) {
      const rows = await store.outboxRows(batch);
      if (!rows.length) return;
      const res = await call('POST', '/api/attempts', { body: { rows }, keepalive });
      const rejected = res.rejected || [];
      if (rejected.length) console.warn('JapaType: the server refused some progress rows', rejected);
      // Refused rows would be refused again, so they leave the outbox too (they stay on this device).
      const sent = new Set([...(res.accepted || []), ...rejected.map((r) => r.id)]);
      await store.markSent(rows.map((r) => r.id).filter((id) => sent.has(id)));
      if (!rows.some((r) => sent.has(r.id))) throw Object.assign(new Error('upload made no progress'), { kind: 'error' });
      if (keepalive || rows.length < batch) return;
    }
  }

  async function download() {
    let cursor = (await store.getMeta('syncCursor')) ?? 0;
    const me = await store.deviceId();
    for (;;) {
      const res = await call('GET', `/api/attempts?after=${cursor}&limit=${PAGE}`);
      await store.putRemote(res.rows, res.next);
      // The server sends this device's own rows back too; only the others' are news.
      const theirs = res.rows.filter((row) => row.device !== me);
      if (theirs.length) onRows(theirs);
      cursor = res.next;
      if (!res.more) return;
    }
  }

  async function run() {
    do {
      again = false;
      if (!code) return;
      setStatus({ state: 'syncing', error: null });
      try {
        await upload();
        await download();
        setStatus({ state: 'synced', lastSync: now(), pending: await store.outboxCount() });
      } catch (err) {
        setStatus({ state: err.kind || 'error', error: err.message, pending: await store.outboxCount().catch(() => status.pending) });
        if (err.kind !== 'offline' && err.kind !== 'denied' && err.kind !== 'error') console.warn('JapaType sync failed', err);
        return;
      }
    } while (again);
  }

  /** Load the saved code (once), then sync if there is one. */
  function init() {
    loaded ??= (async () => {
      store = await storeOrPromise;
      code = (await store.getMeta('syncCode')) ?? null;
      setStatus({ state: code ? 'synced' : 'off', code, pending: await store.outboxCount() });
    })().catch((err) => console.warn('JapaType: sync settings unreadable', err));
    return loaded;
  }

  /** Sync now. If a sync is already running, run once more after it. Resolves when idle. */
  async function syncNow() {
    await init();
    if (!code) return status;
    if (running) {
      again = true;
      await running;
      return status;
    }
    running = run().finally(() => { running = null; });
    await running;
    return status;
  }

  /** Upload what's waiting, in a request that outlives the page (for when the tab is hidden). */
  async function flush() {
    if (!code || running) return;
    try {
      await upload({ keepalive: true });
    } catch {
      /* the next normal sync retries */
    }
  }

  /** Start syncing this device's progress under `newCode` (already checked with the server). */
  async function adopt(newCode) {
    await store.setMeta('syncCode', newCode);
    await store.delMeta('syncCursor');
    await store.requeueAll(); // everything on this device goes up under this code
    code = newCode;
    setStatus({ state: 'syncing', code, error: null });
    return syncNow();
  }

  return {
    get status() { return status; },
    init,
    syncNow,
    flush,

    /** Ask the server for a new code and start using it. */
    async createCode() {
      await init();
      let res;
      try {
        res = await call('POST', '/api/codes', { auth: false });
      } catch (err) {
        if (err.kind === 'offline') throw new Error('Can’t reach the server. Check the connection and try again.');
        throw err; // the server's own message, e.g. too many new codes
      }
      const fresh = normalizeCode(res?.code);
      if (!fresh) throw new Error('the server sent an invalid code');
      return adopt(fresh);
    },

    /** Use a code made on another device. Throws (with a readable message) if it isn't valid. */
    async join(input) {
      await init();
      const c = normalizeCode(input);
      if (!c) throw new Error('That isn’t a sync code. It should be 24 letters and digits.');
      const before = code;
      code = c;
      try {
        await call('GET', '/api/attempts?after=0&limit=1');
      } catch (err) {
        code = before;
        if (err.kind === 'denied') throw new Error('The server doesn’t know that code.');
        if (err.kind === 'offline') throw new Error('Can’t reach the server. Check the connection and try again.');
        throw err;
      }
      return adopt(c);
    },

    /** Stop syncing on this device. Its progress stays here. */
    async leave() {
      await init();
      await store.delMeta('syncCode');
      await store.delMeta('syncCursor');
      code = null;
      setStatus({ state: 'off', code: null, error: null, lastSync: null });
    },
  };
}
