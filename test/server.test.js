// The sync server (server/), over real HTTP on a random port with an in-memory database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { hashCode } from '../server/api.js';
import { newCode, normalizeCode, formatCode } from '../src/synccode.js';

let server, base, db, dist, clock;

before(async () => {
  dist = mkdtempSync(join(tmpdir(), 'jt-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>JapaType</title>');
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'assets', 'app-abc.js'), 'console.log(1)');
  writeFileSync(join(dist, '..secret'), 'no'); // a file name starting with dots, inside dist
  db = openDb(':memory:');
  clock = 1_000_000;
  server = createApp({ db, dist, codesPerHour: 3, now: () => clock });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  db.close();
  rmSync(dist, { recursive: true, force: true });
});

const api = (path, { method = 'GET', code, body, headers = {} } = {}) => fetch(base + path, {
  method,
  headers: {
    ...(code ? { authorization: `Bearer ${code}` } : {}),
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...headers,
  },
  body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
});

let n = 0;
const row = (extra = {}) => ({
  v: 1, type: 'word', id: `row-${String(++n).padStart(4, '0')}`, device: 'device-aaaa', ts: 1_700_000_000_000 + n, ...extra,
});

async function freshCode() {
  clock += 60 * 60 * 1000; // a new rate-limit window, so tests can make as many codes as they like
  const res = await api('/api/codes', { method: 'POST' });
  assert.equal(res.status, 201);
  return (await res.json()).code;
}

test('sync codes: 24 Crockford base32 characters, forgiving input', () => {
  const c = newCode();
  assert.match(c, /^[0-9A-HJKMNP-TV-Z]{24}$/);
  assert.notEqual(newCode(), c);
  assert.equal(normalizeCode(formatCode(c).toLowerCase()), c);
  assert.equal(normalizeCode(` ${formatCode(c)} `), c);
  assert.equal(normalizeCode('OOOO-IIII-LLLL-0000-1111-2222'), '000011111111000011112222');
  assert.equal(normalizeCode('UUUU-0000-0000-0000-0000-0000'), null); // U isn't in the alphabet
  assert.equal(normalizeCode('0000'), null);
  assert.equal(normalizeCode(42), null);
  assert.equal(formatCode(c).split('-').length, 6);
});

test('health', async () => {
  const res = await api('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('a new code is stored only as a hash', async () => {
  const code = await freshCode();
  assert.ok(normalizeCode(code));
  const rows = db.prepare('SELECT hash FROM codes').all();
  assert.ok(rows.some((r) => r.hash === hashCode(code)));
  assert.ok(!JSON.stringify(rows).includes(code));
});

test('upload and download, idempotent, other codes see nothing', async () => {
  const a = await freshCode();
  const b = await freshCode();
  const rows = [row(), row(), row()];
  let res = await api('/api/attempts', { method: 'POST', code: a, body: { rows } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { accepted: rows.map((r) => r.id), rejected: [] });

  // the same rows again, plus one new: all accepted, stored once
  const more = [...rows, row()];
  res = await api('/api/attempts', { method: 'POST', code: formatCode(a).toLowerCase(), body: { rows: more } });
  assert.deepEqual((await res.json()).accepted, more.map((r) => r.id));

  res = await api('/api/attempts?after=0', { code: a });
  const page = await res.json();
  assert.deepEqual(page.rows, more);
  assert.equal(page.more, false);

  res = await api(`/api/attempts?after=${page.next}`, { code: a });
  assert.deepEqual(await res.json(), { rows: [], next: page.next, more: false });

  res = await api('/api/attempts?after=0', { code: b });
  assert.deepEqual((await res.json()).rows, []);

  // the same row id under another code is a different row
  res = await api('/api/attempts', { method: 'POST', code: b, body: { rows: [rows[0]] } });
  assert.deepEqual((await res.json()).accepted, [rows[0].id]);
});

test('paging', async () => {
  const c = await freshCode();
  const rows = Array.from({ length: 7 }, () => row());
  await api('/api/attempts', { method: 'POST', code: c, body: { rows } });
  const got = [];
  let after = 0;
  let pages = 0;
  for (;;) {
    const page = await (await api(`/api/attempts?after=${after}&limit=3`, { code: c })).json();
    got.push(...page.rows);
    after = page.next;
    pages++;
    if (!page.more) break;
  }
  assert.equal(pages, 3);
  assert.deepEqual(got, rows);
  for (const q of ['after=-1', 'after=x', 'limit=0', 'limit=1.5']) {
    assert.equal((await api(`/api/attempts?${q}`, { code: c })).status, 400, q);
  }
});

test('bad rows are refused one by one, good ones kept', async () => {
  const c = await freshCode();
  const good = row();
  const bad = [
    null,
    [1],
    row({ id: 'short' }),
    row({ id: 'has spaces in it' }),
    row({ device: undefined }),
    row({ ts: 0 }),
    row({ ts: 1.5 }),
    row({ v: 0 }),
    row({ type: 'DROP TABLE' }),
    row({ pad: 'x'.repeat(5000) }),
  ];
  const res = await api('/api/attempts', { method: 'POST', code: c, body: { rows: [good, ...bad] } });
  const out = await res.json();
  assert.deepEqual(out.accepted, [good.id]);
  assert.deepEqual(out.rejected.map((r) => r.reason), [
    'not an object', 'not an object', 'bad id', 'bad id', 'bad device', 'bad ts', 'bad ts', 'bad v', 'bad type', 'row too large',
  ]);
  const page = await (await api('/api/attempts', { code: c })).json();
  assert.deepEqual(page.rows, [good]);
});

test('auth', async () => {
  for (const code of [undefined, 'nonsense', newCode()]) {
    const res = await api('/api/attempts', { code });
    assert.equal(res.status, 401, String(code));
    assert.ok((await res.json()).error);
  }
  const res = await api('/api/attempts', { headers: { authorization: 'Basic abc' } });
  assert.equal(res.status, 401);
});

test('request checks', async () => {
  const c = await freshCode();
  let res = await api('/api/attempts', { method: 'POST', code: c, body: '{nope' });
  assert.equal(res.status, 400);
  res = await api('/api/attempts', { method: 'POST', code: c, body: { nope: 1 } });
  assert.equal(res.status, 400);
  res = await fetch(base + '/api/attempts', { method: 'POST', headers: { authorization: `Bearer ${c}`, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(res.status, 415);
  res = await api('/api/attempts', { method: 'POST', code: c, body: { rows: Array.from({ length: 501 }, () => row()) } });
  assert.equal(res.status, 413);
  res = await api('/api/attempts', { method: 'POST', code: c, body: { rows: [], pad: 'x'.repeat(1024 * 1024) } });
  assert.equal(res.status, 413);
  res = await api('/api/attempts', { method: 'DELETE', code: c });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, POST');
  res = await api('/api/nothing');
  assert.equal(res.status, 404);
});

test('new codes are rate limited per IP, per hour', async () => {
  clock += 60 * 60 * 1000;
  for (let i = 0; i < 3; i++) assert.equal((await api('/api/codes', { method: 'POST' })).status, 201);
  const res = await api('/api/codes', { method: 'POST' });
  assert.equal(res.status, 429);
  assert.match((await res.json()).error, /too many/);
  clock += 59 * 60 * 1000; // still the same hour
  assert.equal((await api('/api/codes', { method: 'POST' })).status, 429);
  clock += 60 * 1000;
  assert.equal((await api('/api/codes', { method: 'POST' })).status, 201);
});

test('signups can be closed', async () => {
  const closed = createApp({ db, dist, signups: false });
  await new Promise((r) => closed.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${closed.address().port}/api/codes`, { method: 'POST' });
    assert.equal(res.status, 403);
  } finally {
    await new Promise((r) => closed.close(r));
  }
});

test('static files', async () => {
  let res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  assert.match(await res.text(), /JapaType/);

  res = await fetch(base + '/assets/app-abc.js');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
  assert.match(res.headers.get('cache-control'), /immutable/);

  res = await fetch(base + '/index.html', { method: 'HEAD' });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '');

  assert.equal((await fetch(base + '/missing.js')).status, 404);
  assert.equal((await fetch(base + '/', { method: 'POST' })).status, 405);
  assert.equal((await fetch(base + '/..secret')).status, 200); // inside dist, so fine
  // fetch() normalizes "..", so send raw paths to check the traversal guard
  for (const path of ['/../package.json', '/%2e%2e/package.json', '/assets/%2e%2e%2f%2e%2e%2fpackage.json', '/%00', '/%E0%A4%A']) {
    const status = await rawStatus(path);
    assert.ok(status === 400 || status === 403 || status === 404, `${path} → ${status}`);
  }
});

async function rawStatus(path) {
  const { request } = await import('node:http');
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path, method: 'GET' }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
}

test('database: migrated once, refuses a newer schema', () => {
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
  const dir = mkdtempSync(join(tmpdir(), 'jt-db-'));
  try {
    const file = join(dir, 'sub', 'x.db'); // the folder is created
    let d = openDb(file);
    d.prepare('INSERT INTO codes (hash, created_at) VALUES (?, ?)').run('h', 1);
    d.close();
    d = openDb(file); // reopening keeps the data
    assert.equal(d.prepare('SELECT count(*) AS n FROM codes').get().n, 1);
    d.exec('PRAGMA user_version = 99');
    d.close();
    assert.throws(() => openDb(file), /newer version/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
