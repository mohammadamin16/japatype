// The local progress log, in IndexedDB (TODO.md Phases 1–2). Rows are only ever added, each with
// an ID made on this device, so uploading a row twice is harmless and devices merge by ID. Rows
// waiting to be uploaded are listed in `outbox`. Saving never blocks or breaks typing: if
// IndexedDB is unavailable or a write fails, the rows are kept in memory for this visit instead.

const DB_NAME = 'japatype';
const DB_VERSION = 2;
let dbPromise = null;
let devicePromise = null;

/** Random UUID (v4). crypto.randomUUID() only exists on https and localhost, not on `dev:lan`. */
export function uuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* ---------------- the same interface, kept in memory (fallback, and tests) ---------------- */

export function createMemoryStore() {
  const rows = new Map();
  const outbox = new Set();
  const meta = new Map();
  const device = uuid();
  return {
    persistent: false,
    async deviceId() { return device; },
    async add(list) {
      for (const r of list) {
        r.id ??= uuid();
        r.device ??= device;
        if (!rows.has(r.id)) { rows.set(r.id, r); outbox.add(r.id); }
      }
    },
    async recent(n) { return [...rows.values()].sort((a, b) => a.ts - b.ts).slice(-n); },
    async all() { return [...rows.values()]; },
    async outboxRows(limit) { return [...outbox].slice(0, limit).map((id) => rows.get(id)); },
    async outboxCount() { return outbox.size; },
    async markSent(ids) { for (const id of ids) outbox.delete(id); },
    async requeueAll() { for (const id of rows.keys()) outbox.add(id); },
    async putRemote(list, cursor) {
      let added = 0;
      for (const r of list) if (!rows.has(r.id)) { rows.set(r.id, r); added++; }
      meta.set('syncCursor', cursor);
      return added;
    },
    async getMeta(k) { return meta.get(k); },
    async setMeta(k, v) { meta.set(k, v); },
    async delMeta(k) { meta.delete(k); },
  };
}

/* ---------------- IndexedDB ---------------- */

const done = (t) => new Promise((resolve, reject) => {
  t.oncomplete = () => resolve();
  t.onerror = t.onabort = () => reject(t.error || new Error('IndexedDB transaction failed'));
});
const result = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

/** The database, or null if this browser won't give us one (it then stays null for the visit). */
function openDb() {
  dbPromise ??= new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (e.oldVersion < 1) {
        const attempts = db.createObjectStore('attempts', { keyPath: 'id' });
        attempts.createIndex('ts', 'ts');
        attempts.createIndex('item_id', 'item_id'); // rows without an item (abandoned) are left out
        db.createObjectStore('meta');
      }
      if (e.oldVersion < 2) {
        // ids of rows not uploaded yet. Rows saved before sync existed are queued too.
        const outbox = db.createObjectStore('outbox');
        if (e.oldVersion >= 1) {
          req.transaction.objectStore('attempts').openKeyCursor().onsuccess = (ev) => {
            const c = ev.target.result;
            if (!c) return;
            outbox.put(1, c.primaryKey);
            c.continue();
          };
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close(); // let a newer version of the app upgrade it
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => console.warn('JapaType: close other JapaType tabs so the progress database can update');
  });
  return dbPromise;
}

function idbStore(db) {
  const tx = (stores, mode = 'readonly') => db.transaction(stores, mode);
  const s = {
    persistent: true,
    async deviceId() {
      const t = tx('meta', 'readwrite');
      const meta = t.objectStore('meta');
      let id = await result(meta.get('device'));
      if (!id) {
        id = uuid();
        meta.put(id, 'device');
      }
      await done(t);
      return id;
    },
    async add(list) {
      const device = await s.deviceId();
      const t = tx(['attempts', 'outbox'], 'readwrite');
      for (const r of list) {
        r.id ??= uuid();
        r.device ??= device;
        t.objectStore('attempts').put(r);
        t.objectStore('outbox').put(1, r.id);
      }
      await done(t);
    },
    async recent(n) {
      const out = [];
      await new Promise((resolve, reject) => {
        const req = tx('attempts').objectStore('attempts').index('ts').openCursor(null, 'prev');
        req.onsuccess = () => {
          const c = req.result;
          if (c && out.length < n) { out.push(c.value); c.continue(); } else resolve();
        };
        req.onerror = () => reject(req.error);
      });
      return out.reverse();
    },
    async all() {
      return result(tx('attempts').objectStore('attempts').getAll());
    },
    async outboxRows(limit) {
      const t = tx(['attempts', 'outbox']);
      const ids = await result(t.objectStore('outbox').getAllKeys(null, limit));
      const rows = await Promise.all(ids.map((id) => result(t.objectStore('attempts').get(id))));
      // An outbox entry without its row can't be sent; drop it so it doesn't block the queue.
      const missing = ids.filter((_, i) => !rows[i]);
      if (missing.length) await s.markSent(missing);
      return rows.filter(Boolean);
    },
    async outboxCount() {
      return result(tx('outbox').objectStore('outbox').count());
    },
    async markSent(ids) {
      const t = tx('outbox', 'readwrite');
      for (const id of ids) t.objectStore('outbox').delete(id);
      await done(t);
    },
    async requeueAll() {
      const t = tx(['attempts', 'outbox'], 'readwrite');
      const ids = await result(t.objectStore('attempts').getAllKeys());
      for (const id of ids) t.objectStore('outbox').put(1, id);
      await done(t);
    },
    /** Rows from other devices. Never replaces a local row. Saves the cursor in the same step. */
    async putRemote(list, cursor) {
      const t = tx(['attempts', 'meta'], 'readwrite');
      const attempts = t.objectStore('attempts');
      let added = 0;
      for (const r of list) {
        const req = attempts.add(r);
        req.onsuccess = () => { added++; };
        req.onerror = (e) => {
          e.preventDefault(); // already have it: keep ours, and don't abort the transaction
          e.stopPropagation();
        };
      }
      t.objectStore('meta').put(cursor, 'syncCursor');
      await done(t);
      return added;
    },
    async getMeta(k) { return result(tx('meta').objectStore('meta').get(k)); },
    async setMeta(k, v) { const t = tx('meta', 'readwrite'); t.objectStore('meta').put(v, k); await done(t); },
    async delMeta(k) { const t = tx('meta', 'readwrite'); t.objectStore('meta').delete(k); await done(t); },
  };
  return s;
}

/* ---------------- the store the app uses ---------------- */

let storePromise = null;

/** IndexedDB if it works here, otherwise memory (for this visit only). */
export function getStore() {
  storePromise ??= openDb().then(async (db) => {
    if (db) {
      try {
        const s = idbStore(db);
        await s.deviceId();
        return s;
      } catch (err) {
        console.warn('JapaType: IndexedDB unusable, progress kept for this visit only', err);
      }
    }
    return createMemoryStore();
  });
  return storePromise;
}

const unsaved = []; // rows whose save failed; retried with the next save

/** Save rows to the log. Never throws; a failed save is retried with the next one. */
export async function addAttempts(rows) {
  if (!rows.length && !unsaved.length) return;
  const batch = [...unsaved.splice(0), ...rows];
  try {
    await (await getStore()).add(batch);
  } catch (err) {
    unsaved.push(...batch);
    console.warn('JapaType: progress not saved yet (will retry)', err);
  }
}

/** The latest `n` rows, oldest first. For checking the log by hand: `await __jt.attempts()`. */
export async function recentAttempts(n = 20) {
  const saved = await (await getStore()).recent(n);
  return [...saved, ...unsaved].sort((a, b) => a.ts - b.ts).slice(-n);
}
