// The JSON API (TODO.md Phase 2). One handler serves both the production server (server/index.js)
// and the Vite dev server (server/vite-plugin.js).
//
//   GET  /api/health                   → { ok: true }
//   POST /api/codes                    → 201 { code }  a new sync code
//   POST /api/attempts   { rows }      → { accepted: [id], rejected: [{ id, reason }] }
//   GET  /api/attempts?after=&limit=   → { rows, next, more }
//
// Everything except health and new codes needs `Authorization: Bearer <sync code>`.
import { createHash } from 'node:crypto';
import { newCode, normalizeCode } from '../src/synccode.js';

const MAX_BODY = 1024 * 1024; // bytes
const MAX_ROWS = 500; // per upload
const MAX_ROW = 4096; // bytes of JSON per row
const PAGE = 500;
const MAX_PAGE = 1000;
const ROW_ID = /^[0-9A-Za-z-]{8,64}$/;
const TYPE = /^[a-z_]{1,32}$/;

export const hashCode = (code) => createHash('sha256').update(code).digest('hex');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Fixed-window counter per key, e.g. new codes per IP per hour. Lives in memory. */
function rateLimiter(limit, windowMs, now) {
  const hits = new Map();
  return (key) => {
    const t = now();
    for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
    const h = hits.get(key) ?? { start: t, n: 0 };
    hits.set(key, h);
    h.n++;
    return h.n <= limit;
  };
}

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(json);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    if (!type.startsWith('application/json')) {
      reject(new HttpError(415, 'send JSON (content-type: application/json)'));
      req.resume();
      return;
    }
    if (Number(req.headers['content-length']) > MAX_BODY) {
      reject(new HttpError(413, 'request too large'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > MAX_BODY) {
        failed = true;
        reject(new HttpError(413, 'request too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (failed) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'invalid JSON'));
      }
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

/** Why a row can't be stored, or null if it's fine. */
function rowProblem(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'not an object';
  if (typeof r.id !== 'string' || !ROW_ID.test(r.id)) return 'bad id';
  if (typeof r.device !== 'string' || !ROW_ID.test(r.device)) return 'bad device';
  if (!Number.isSafeInteger(r.ts) || r.ts <= 0) return 'bad ts';
  if (!Number.isSafeInteger(r.v) || r.v < 1) return 'bad v';
  if (typeof r.type !== 'string' || !TYPE.test(r.type)) return 'bad type';
  if (Buffer.byteLength(JSON.stringify(r)) > MAX_ROW) return 'row too large';
  return null;
}

/**
 * The API handler: `(req, res) => Promise`. Options:
 * - db: from openDb()
 * - signups: false refuses POST /api/codes
 * - trustProxy: take the client IP from X-Forwarded-For (only behind a proxy you run)
 * - codesPerHour: new codes per client IP per hour
 * - now: clock, for tests
 */
export function createApi({ db, signups = true, trustProxy = false, codesPerHour = 5, now = () => Date.now() }) {
  const q = {
    addCode: db.prepare('INSERT INTO codes (hash, created_at) VALUES (?, ?)'),
    codeId: db.prepare('SELECT id FROM codes WHERE hash = ?'),
    insert: db.prepare(`INSERT INTO attempts (code_id, id, device, ts, row, received_at)
                        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (code_id, id) DO NOTHING`),
    page: db.prepare('SELECT seq, row FROM attempts WHERE code_id = ? AND seq > ? ORDER BY seq LIMIT ?'),
  };
  const allowCode = rateLimiter(codesPerHour, 60 * 60 * 1000, now);

  function clientIp(req) {
    if (trustProxy) {
      const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (fwd) return fwd;
    }
    return req.socket.remoteAddress || '?';
  }

  function auth(req) {
    const m = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
    const code = m && normalizeCode(m[1]);
    if (!code) throw new HttpError(401, 'missing or malformed sync code');
    const row = q.codeId.get(hashCode(code));
    if (!row) throw new HttpError(401, 'unknown sync code');
    return row.id;
  }

  function createCode(req) {
    if (!signups) throw new HttpError(403, 'this server does not hand out new sync codes');
    if (!allowCode(clientIp(req))) throw new HttpError(429, 'too many new codes; try again later');
    for (;;) {
      const code = newCode();
      try {
        q.addCode.run(hashCode(code), now());
        return code;
      } catch (err) {
        if (!/UNIQUE/.test(err.message)) throw err; // a repeat of a 120-bit code: just try again
      }
    }
  }

  function upload(codeId, body) {
    const rows = body?.rows;
    if (!Array.isArray(rows)) throw new HttpError(400, 'expected { rows: [...] }');
    if (rows.length > MAX_ROWS) throw new HttpError(413, `at most ${MAX_ROWS} rows per request`);
    const accepted = [];
    const rejected = [];
    const t = now();
    db.exec('BEGIN');
    try {
      for (const r of rows) {
        const problem = rowProblem(r);
        if (problem) {
          rejected.push({ id: typeof r?.id === 'string' ? r.id.slice(0, 64) : null, reason: problem });
          continue;
        }
        q.insert.run(codeId, r.id, r.device, r.ts, JSON.stringify(r), t);
        accepted.push(r.id); // new, or already stored: either way the device can stop sending it
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { accepted, rejected };
  }

  function download(codeId, url) {
    const after = url.searchParams.has('after') ? Number(url.searchParams.get('after')) : 0;
    const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : PAGE;
    if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, 'bad after');
    if (!Number.isSafeInteger(limit) || limit < 1) throw new HttpError(400, 'bad limit');
    const n = Math.min(limit, MAX_PAGE);
    const found = q.page.all(codeId, after, n + 1);
    const more = found.length > n;
    const page = found.slice(0, n);
    return {
      rows: page.map((r) => JSON.parse(r.row)),
      next: page.length ? page[page.length - 1].seq : after,
      more,
    };
  }

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://x');
      const route = `${req.method} ${url.pathname}`;
      if (route === 'GET /api/health') return send(res, 200, { ok: true });
      if (route === 'POST /api/codes') return send(res, 201, { code: createCode(req) });
      if (url.pathname === '/api/attempts') {
        if (req.method === 'POST') {
          const codeId = auth(req);
          return send(res, 200, upload(codeId, await readJson(req)));
        }
        if (req.method === 'GET') return send(res, 200, download(auth(req), url));
        res.setHeader('allow', 'GET, POST');
        throw new HttpError(405, 'method not allowed');
      }
      throw new HttpError(404, 'not found');
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message });
      console.error('JapaType API error:', err);
      return send(res, 500, { error: 'server error' });
    }
  };
}
