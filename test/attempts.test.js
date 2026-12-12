import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Matcher } from '../src/romaji.js';
import { SENTENCES } from '../src/sentences.js';
import { createRecorder, IDLE_CAP_MS } from '../src/attempts.js';

const T0 = 1_800_000_000_000; // fake wall clock at t = 0

/**
 * Types into a sentence the way main.js does: wrong keys pile up until they're backspaced, and
 * Backspace on a correct key replays the rest into a fresh matcher. A fake clock moves 100 ms per
 * key. `sentence` is a sentence id, or a sentence object.
 */
function play(sentence) {
  const s = typeof sentence === 'string' ? SENTENCES.find((x) => x.id === sentence) : sentence;
  let t = 0;
  const rec = createRecorder({ now: () => t, wall: () => T0 + t });
  let m = new Matcher(s.words);
  let keys = '';
  let errBuf = '';
  rec.start(s, s.words.map((w) => (w.punct ? null : { furigana: w.jp !== w.kana ? true : null, romaji: true, english: true })));
  rec.ready();
  const h = {
    rec,
    get done() { return m.done; },
    get t() { return t; },
    type(str, step = 100) {
      for (const ch of str) {
        t += step;
        const burstStart = !errBuf;
        const events = errBuf ? [{ type: 'reject' }] : m.feed(ch);
        if (events.some((e) => e.type === 'reject')) {
          if (errBuf.length < 12) errBuf += ch;
          rec.reject(m, burstStart);
        } else {
          keys += ch;
          rec.accept(m);
        }
        assert.equal(rec.keyCount, keys.length);
      }
      return h;
    },
    back(n = 1, step = 100) {
      for (let i = 0; i < n; i++) {
        t += step;
        if (errBuf) errBuf = errBuf.slice(0, -1);
        else if (keys) {
          keys = keys.slice(0, -1);
          rec.undo();
          m = new Matcher(s.words);
          for (const ch of keys) m.feed(ch);
        }
        assert.equal(rec.keyCount, keys.length);
      }
      return h;
    },
    wait(ms) {
      t += ms;
      return h;
    },
  };
  return h;
}

test('a clean sentence gives one row per tracked word', () => {
  const h = play('water').type('watashiwamizuwonomimasu');
  assert.ok(h.done);
  const rows = h.rec.finish();
  assert.deepEqual(rows.map((r) => r.item_id), ['w:私', 'w:水', 'w:飲む']);
  assert.deepEqual(rows.map((r) => r.word_index), [0, 2, 4]);
  assert.deepEqual(rows.map((r) => r.kana), [3, 2, 4]);
  assert.deepEqual(rows.map((r) => r.ms), [600, 300, 700]); // 7, 4 and 8 keys, 100 ms apart
  assert.deepEqual(rows.map((r) => r.lead_ms), [100, 100, 100]);
  assert.deepEqual(rows.map((r) => r.ts - T0), [700, 1300, 2300]); // each word's last key
  for (const r of rows) {
    assert.equal(r.v, 1);
    assert.equal(r.type, 'word');
    assert.equal(r.sentence_id, 'water');
    assert.equal(r.stage, 0);
    assert.equal(r.rejects, 0);
    assert.deepEqual(r.reject_pos, []);
    assert.equal(r.undos, 0);
    assert.deepEqual(r.shown, { furigana: true, romaji: true, english: true });
  }
});

test('words without kanji log furigana as not applicable', () => {
  const rows = play('book').type('korehahondesu').rec.finish();
  assert.deepEqual(rows.map((r) => [r.item_id, r.shown.furigana]), [['w:これ', null], ['w:本', true], ['w:です', null]]);
});

test('a wrong key after a word-final ん counts for the next word, and the ん word ends on its n', () => {
  const h = play('book').type('korehahon');
  const nAt = h.t;
  h.type('x').back().type('desu');
  assert.ok(h.done);
  const [, hon, desu] = h.rec.finish();
  assert.equal(hon.item_id, 'w:本');
  assert.equal(hon.rejects, 0);
  assert.equal(hon.ts - T0, nAt);
  assert.equal(desu.item_id, 'w:です');
  assert.equal(desu.rejects, 1);
  assert.deepEqual(desu.reject_pos, [0]);
});

test('the extra n in "konnnichiha" counts toward こんにちは', () => {
  for (const typed of ['konnichiha', 'konnnichiha']) {
    const h = play('hello').type(typed);
    assert.ok(h.done, typed);
    const rows = h.rec.finish();
    assert.deepEqual(rows.map((r) => r.item_id), ['w:こんにちは'], typed);
    assert.equal(rows[0].ms, (typed.length - 1) * 100, typed);
  }
});

test('ん typed as "nn" before an n-row kana in the next word: the second n starts that word', () => {
  const s = { id: 'test', en: 'test', words: [{ jp: '本', kana: 'ほん' }, { jp: 'の', kana: 'の' }] };
  const rows = play(s).type('honno').rec.finish();
  assert.deepEqual(rows.map((r) => [r.item_id, r.ms]), [['w:本', 200], ['w:の', 100]]);
});

test('backing up into a finished word and retyping it still gives one row, with the undo counted', () => {
  const h = play('water').type('watashiwa').back(3).type('iwamizuwonomimasu');
  assert.ok(h.done);
  const rows = h.rec.finish();
  assert.deepEqual(rows.map((r) => r.item_id), ['w:私', 'w:水', 'w:飲む']);
  assert.deepEqual(rows.map((r) => r.undos), [1, 0, 0]); // the other 2 undone keys were は's
  assert.equal(rows[0].rejects, 0);
});

test('a burst of wrong keys counts once, even past the 12 that are kept', () => {
  const h = play('water').type('wa').type('z'.repeat(13)).back(12).type('tashiwamizuwonomimasu');
  assert.ok(h.done);
  const [watashi] = h.rec.finish();
  assert.equal(watashi.rejects, 1);
  assert.deepEqual(watashi.reject_pos, [1]);
});

test('each burst is logged at the kana where it started', () => {
  const h = play('water').type('wat').type('x').back().type('as').type('q').back().type('hiwamizuwonomimasu');
  assert.ok(h.done);
  const [watashi] = h.rec.finish();
  assert.equal(watashi.rejects, 2);
  assert.deepEqual(watashi.reject_pos, [1, 2]); // た, then し
});

test('pauses longer than the cap count as the cap', () => {
  const h = play('water').wait(60_000).type('wata').wait(60_000).type('shiwamizuwonomimasu');
  assert.ok(h.done);
  const [watashi] = h.rec.finish();
  assert.equal(watashi.lead_ms, IDLE_CAP_MS);
  assert.equal(watashi.ms, 300 + IDLE_CAP_MS + 200);
});

test('conjugated words and ですか count toward their dictionary form; が makes no row', () => {
  const ja = play('japanese').type('nihongogasukidesu');
  assert.ok(ja.done);
  assert.deepEqual(ja.rec.finish().map((r) => r.item_id), ['w:日本語', 'w:好き', 'w:です']);
  const st = play('station').type('ekiwadokodesuka');
  assert.ok(st.done);
  assert.deepEqual(st.rec.finish().map((r) => r.item_id), ['w:駅', 'w:どこ', 'w:です']);
});

test('leaving a sentence gives one abandoned row, or nothing if nothing was typed', () => {
  assert.equal(play('water').rec.abandon('skip'), null);

  const a = play('water').type('wata').type('x').back().rec.abandon('skip');
  assert.deepEqual({ ...a, ts: 0 }, { v: 1, type: 'abandoned', ts: 0, sentence_id: 'water', reason: 'skip', keys: 4, rejects: 1, undos: 0 });
  assert.equal(typeof a.ts, 'number');

  const b = play('water').type('q').rec.abandon('restart'); // only a wrong key
  assert.deepEqual([b.keys, b.rejects, b.undos], [0, 1, 0]);

  const c = play('water').type('wa').back(2).rec.abandon('restart'); // typed, then erased
  assert.deepEqual([c.keys, c.rejects, c.undos], [0, 0, 2]);
});

test('rows carry each word’s stage, and peek when hidden help came back', () => {
  const s = SENTENCES.find((x) => x.id === 'book'); // これ は 本 です 。
  let t = 0;
  const rec = createRecorder({ now: () => t, wall: () => T0 + t });
  const m = new Matcher(s.words);
  rec.start(s, s.words.map(() => null), [2, 1, 1, 3, 0]);
  rec.ready();
  for (const ch of 'korewahon') { t += 100; m.feed(ch); rec.accept(m); }
  rec.peek(2);
  for (const ch of 'desu') { t += 100; m.feed(ch); rec.accept(m); }
  assert.ok(m.done);
  const rows = rec.finish();
  assert.deepEqual(rows.map((r) => [r.item_id, r.stage, r.peek ?? false]), [['w:これ', 2, false], ['w:本', 1, true], ['w:です', 3, false]]);
});
