// src/sync.js against the real server: two "devices" (memory stores) sharing one sync code.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { createApp } from '../server/index.js';
import { createSync } from '../src/sync.js';
import { createMemoryStore } from '../src/store.js';
import { formatCode } from '../src/synccode.js';

let server, base, db, dist;

before(async () => {
  dist = mkdtempSync(join(tmpdir(), 'jt-dist-'));
  writeFileSync(join(dist, 'index.html'), '');
  db = openDb(':memory:');
  server = createApp({ db, dist, codesPerHour: 1000 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  db.close();
  rmSync(dist, { recursive: true, force: true });
});

let ts = 1_700_000_000_000;
const word = (extra = {}) => ({ v: 1, type: 'word', ts: ++ts, item_id: 'w:水', ...extra });

/** A device: its store, its sync, and a switch to cut its network. */
function device({ fetchFn } = {}) {
  const store = createMemoryStore();
  const net = { up: true, calls: [] };
  const statuses = [];
  const pulled = [];
  const sync = createSync({
    store,
    base,
    fetch: fetchFn ?? ((url, opts) => {
      net.calls.push({ url, opts });
      if (!net.up) return Promise.reject(new TypeError('fetch failed'));
      return fetch(url, opts);
    }),
    onStatus: (s) => statuses.push(s),
    onRows: (rows) => pulled.push(...rows),
  });
  return { store, sync, net, statuses, pulled };
}

const ids = async (store) => (await store.all()).map((r) => r.id).sort();

test('no code: nothing is sent', async () => {
  const a = device();
  await a.store.add([word()]);
  const s = await a.sync.syncNow();
  assert.equal(s.state, 'off');
  assert.equal(a.net.calls.length, 0);
  assert.equal(await a.store.outboxCount(), 1);
});

test('two devices end up with the same rows', async () => {
  const a = device();
  const b = device();
  await a.store.add([word(), word()]); // typed before syncing was set up
  let s = await a.sync.createCode();
  assert.equal(s.state, 'synced');
  assert.equal(s.pending, 0);
  const code = s.code;

  await b.store.add([word({ item_id: 'w:猫' })]);
  s = await b.sync.join(formatCode(code).toLowerCase()); // typed by hand
  assert.equal(s.state, 'synced');
  assert.equal(s.code, code);
  assert.equal((await b.store.all()).length, 3);

  await a.sync.syncNow();
  assert.deepEqual(await ids(a.store), await ids(b.store));

  // rows keep the device that made them
  const devices = new Set((await a.store.all()).map((r) => r.device));
  assert.deepEqual(devices, new Set([await a.store.deviceId(), await b.store.deviceId()]));

  // more typing on b reaches a; nothing comes back twice
  await b.store.add([word(), word()]);
  await b.sync.syncNow();
  await a.sync.syncNow();
  assert.equal((await a.store.all()).length, 5);
  assert.deepEqual(await ids(a.store), await ids(b.store));
  // onRows saw b's rows, so the app can rebuild what the user knows
  assert.ok(a.pulled.some((r) => r.item_id === 'w:猫'), 'a was told about b’s rows');
  const aDevice = await a.store.deviceId();
  assert.ok(a.pulled.length > 0 && a.pulled.every((r) => r.device !== aDevice), 'and never about its own');
  assert.equal(db.prepare('SELECT count(*) AS n FROM attempts').get().n >= 5, true);
});

test('offline: rows wait, then go up when the network is back', async () => {
  const a = device();
  await a.sync.createCode();
  a.net.up = false;
  await a.store.add([word(), word()]);
  let s = await a.sync.syncNow();
  assert.equal(s.state, 'offline');
  assert.equal(s.pending, 2);
  a.net.up = true;
  s = await a.sync.syncNow();
  assert.equal(s.state, 'synced');
  assert.equal(s.pending, 0);
});

test('a lost response: the rows are sent again and stored once', async () => {
  let dropNext = false;
  const a = device({
    fetchFn: async (url, opts) => {
      const res = await fetch(url, opts);
      if (dropNext && opts.method === 'POST') { dropNext = false; throw new TypeError('connection reset'); }
      return res;
    },
  });
  const { code } = await a.sync.createCode();
  await a.store.add([word(), word(), word()]);
  dropNext = true;
  assert.equal((await a.sync.syncNow()).state, 'offline');
  assert.equal(await a.store.outboxCount(), 3); // the server has them, but this device doesn't know
  assert.equal((await a.sync.syncNow()).state, 'synced');

  const b = device();
  await b.sync.join(code);
  assert.equal((await b.store.all()).length, 3);
});

test('uploads and downloads in several requests', async () => {
  const a = device();
  const { code } = await a.sync.createCode();
  await a.store.add(Array.from({ length: 1234 }, () => word()));
  const before = a.net.calls.length;
  assert.equal((await a.sync.syncNow()).pending, 0);
  const posts = a.net.calls.slice(before).filter((c) => c.opts.method === 'POST');
  assert.equal(posts.length, 7); // 200 per request

  const b = device();
  await b.sync.join(code);
  assert.equal((await b.store.all()).length, 1234);
  const gets = b.net.calls.filter((c) => c.opts.method === 'GET' && c.url.includes('limit=500'));
  assert.equal(gets.length, 3);
});

test('rows the server refuses leave the outbox, and stay on the device', async () => {
  const a = device();
  await a.sync.createCode();
  const warn = console.warn;
  const warned = [];
  console.warn = (...x) => warned.push(x);
  try {
    await a.store.add([word(), word({ type: 'NOT OK' })]);
    const s = await a.sync.syncNow();
    assert.equal(s.state, 'synced');
    assert.equal(s.pending, 0);
  } finally {
    console.warn = warn;
  }
  assert.equal(warned.length, 1);
  assert.equal((await a.store.all()).length, 2);
});

test('join: bad and unknown codes are refused, and the old code is kept', async () => {
  const a = device();
  const { code } = await a.sync.createCode();
  await assert.rejects(a.sync.join('hello'), /isn’t a sync code/);
  await assert.rejects(a.sync.join('0000-0000-0000-0000-0000-0000'), /doesn’t know that code/);
  a.net.up = false;
  const other = device();
  const { code: code2 } = await other.sync.createCode();
  await assert.rejects(a.sync.join(code2), /Can’t reach the server/);
  a.net.up = true;
  assert.equal(a.sync.status.code, code);
  assert.equal(await a.store.getMeta('syncCode'), code);
  assert.equal((await a.sync.syncNow()).state, 'synced');
});

test('a code the server no longer knows: denied, rows kept', async () => {
  const a = device();
  await a.sync.createCode();
  await a.store.add([word()]);
  db.exec('DELETE FROM attempts; DELETE FROM codes;'); // e.g. a server reset
  const s = await a.sync.syncNow();
  assert.equal(s.state, 'denied');
  assert.equal(s.pending, 1);
});

test('leave: stops syncing, keeps progress; a new code re-sends everything', async () => {
  const a = device();
  await a.sync.createCode();
  await a.store.add([word(), word()]);
  await a.sync.syncNow();
  await a.sync.leave();
  assert.equal(a.sync.status.state, 'off');
  assert.equal(await a.store.getMeta('syncCode'), undefined);
  assert.equal((await a.store.all()).length, 2);
  const calls = a.net.calls.length;
  await a.store.add([word()]);
  await a.sync.syncNow();
  assert.equal(a.net.calls.length, calls);

  const s = await a.sync.createCode();
  assert.equal(s.pending, 0);
  const b = device();
  await b.sync.join(s.code);
  assert.equal((await b.store.all()).length, 3);
});

test('the saved code is picked up on the next visit', async () => {
  const a = device();
  const { code } = await a.sync.createCode();
  const again = createSync({ store: a.store, base, fetch });
  await again.init();
  assert.equal(again.status.code, code);
  await a.store.add([word()]);
  assert.equal((await again.syncNow()).pending, 0);
});

test('syncs asked for during a sync are merged into one more run', async () => {
  const a = device();
  await a.sync.createCode();
  await a.store.add([word()]);
  const before = a.net.calls.length;
  const runs = [a.sync.syncNow(), a.sync.syncNow(), a.sync.syncNow(), a.sync.syncNow()];
  await Promise.all(runs);
  const posts = a.net.calls.slice(before).filter((c) => c.opts.method === 'POST');
  assert.equal(posts.length, 1); // the second run had nothing left to upload
  const gets = a.net.calls.slice(before).filter((c) => c.opts.method === 'GET');
  assert.equal(gets.length, 2); // one run, plus one more for the three asked for during it
});

test('flush: one small keepalive upload', async () => {
  const a = device();
  await a.sync.createCode();
  await a.store.add(Array.from({ length: 80 }, () => word()));
  const before = a.net.calls.length;
  await a.sync.flush();
  const calls = a.net.calls.slice(before);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.keepalive, true);
  assert.ok(calls[0].opts.body.length < 64 * 1024);
  assert.equal(await a.store.outboxCount(), 30);
});

test('createCode offline: a readable error, still off', async () => {
  const a = device();
  a.net.up = false;
  await assert.rejects(a.sync.createCode(), /Can’t reach the server/);
  assert.equal(a.sync.status.state, 'off');
});

test('the store can be given as a promise', async () => {
  const store = createMemoryStore();
  const s = createSync({ store: Promise.resolve(store), base, fetch });
  const { code } = await s.createCode();
  assert.equal(await store.getMeta('syncCode'), code);
});
