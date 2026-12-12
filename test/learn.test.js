import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Matcher } from '../src/romaji.js';
import { SENTENCES } from '../src/sentences.js';
import { alignWord } from '../src/align.js';
import { gradeRow, AGAIN, HARD, GOOD, EASY } from '../src/grade.js';
import { buildProgress, fsrsReview, retrievability, intervalFor, PROGRESS_RULES } from '../src/progress.js';
import { pickNext, helpFor, itemsOf } from '../src/session.js';

const DAY = 86400000;
const T0 = Date.UTC(2026, 11, 12, 9);

/* ---------------- sentences ---------------- */

/** Type a sentence by always pressing the first letter of the hint, the way the user would. */
function typeHints(s) {
  const m = new Matcher(s.words);
  let typed = '';
  for (let guard = 0; !m.done && guard < 500; guard++) {
    // A word-final ん typed as "n" waits for the next word to commit, so its hint is already used.
    let wi = m.activeWord();
    while (wi < s.words.length && !m.hintFor(wi).rest) wi++;
    const ch = m.hintFor(wi).rest[0];
    assert.ok(ch, `${s.id}: no hint at word ${wi} after "${typed}"`);
    const ev = m.feed(ch);
    assert.ok(!ev.some((e) => e.type === 'reject'), `${s.id}: hint key "${ch}" rejected after "${typed}"`);
    typed += ch;
  }
  assert.ok(m.done, `${s.id}: not done after "${typed}"`);
  return typed;
}

test('every sentence can be typed by following its romaji hints', () => {
  for (const s of SENTENCES) typeHints(s);
  assert.equal(typeHints(SENTENCES.find((s) => s.id === 'water')), 'watashiwamizuonomimasu');
});

test('every word with kanji lines its reading up with its characters', () => {
  for (const s of SENTENCES) {
    for (const w of s.words) {
      if (w.punct || !w.kana || w.jp === w.kana) continue;
      const jp = [...w.jp];
      const segs = alignWord(w);
      const total = [...w.kana].length;
      assert.equal(segs.at(-1).end, total, `${s.id}: ${w.jp}`);
      assert.equal(segs.at(-1).b1, jp.length, `${s.id}: ${w.jp}`);
      // Kana in the word (okurigana) must match the reading, or alignment falls back to one block.
      if (jp.some((c) => /[぀-ゟ]/.test(c))) assert.ok(segs.length > 1, `${s.id}: ${w.jp} / ${w.kana} doesn't align`);
      if (w.split) assert.equal(w.split.reduce((a, b) => a + b, 0), total - jp.filter((c) => /[぀-ヿ]/.test(c)).length, `${s.id}: split of ${w.jp}`);
    }
  }
});

test('sentences come in five levels, with plenty at each', () => {
  for (let l = 1; l <= 5; l++) assert.ok(SENTENCES.filter((s) => s.level === l).length >= 10, `level ${l}`);
});

/* ---------------- grading ---------------- */

const row = (o = {}) => ({ v: 1, type: 'word', ts: T0, sentence_id: 'water', word_index: 0, item_id: 'w:私', stage: 1,
  shown: null, kana: 3, rejects: 0, undos: 0, reject_pos: [], ms: 600, lead_ms: 300, ...o });

test('grading: mistakes, peeking and speed', () => {
  const usual = { usualPace: 300, history: 50 };
  assert.equal(gradeRow(row(), usual), GOOD);
  assert.equal(gradeRow(row({ rejects: 1 }), usual), HARD);
  assert.equal(gradeRow(row({ rejects: 1, undos: 1 }), usual), HARD);
  assert.equal(gradeRow(row({ rejects: 2, undos: 1 }), usual), AGAIN);
  assert.equal(gradeRow(row({ peek: true }), usual), AGAIN);
  assert.equal(gradeRow(row({ ms: 300, lead_ms: 200 }), usual), EASY); // 167 ms per kana
  assert.equal(gradeRow(row({ ms: 300, lead_ms: 200 }), { usualPace: 300, history: 5 }), GOOD); // too little history
  assert.equal(gradeRow(row({ ms: 100, lead_ms: 3000, kana: 20 }), usual), GOOD); // fast but hesitated first
});

/* ---------------- FSRS ---------------- */

test('FSRS: first ratings, retrievability and intervals', () => {
  assert.equal(fsrsReview(null, GOOD, T0).s, 3.173);
  assert.equal(fsrsReview(null, AGAIN, T0).s, 0.40255);
  assert.ok(Math.abs(retrievability(10, 10) - 0.9) < 1e-9);
  assert.ok(Math.abs(intervalFor(10) - 10) < 1e-9);
  const c = { ...fsrsReview(null, GOOD, T0), last: T0 };
  const later = fsrsReview(c, GOOD, T0 + 3 * DAY);
  assert.ok(later.s > 9 && later.s < 14, `good after 3 days: ${later.s}`);
  const lapse = fsrsReview({ ...later, last: T0 + 3 * DAY }, AGAIN, T0 + 15 * DAY);
  assert.ok(lapse.s < later.s / 2, `lapse: ${lapse.s}`);
  const sameDay = fsrsReview(c, GOOD, T0 + 60000);
  assert.ok(sameDay.s > c.s && sameDay.s < c.s * 1.5, 'a same-day Good grows stability a little');
});

/* ---------------- progress ---------------- */

let seq = 0;
const at = (days, o) => row({ id: `r${String(++seq).padStart(5, '0')}`, ts: T0 + days * DAY, ...o });

test('a word moves from copying to reviews, one stage at a time, and drops back on a lapse', () => {
  const rows = [at(0, { stage: 0 })];
  let p = buildProgress(rows);
  assert.equal(p.stageOf('w:私'), 0);
  rows.push(at(0.01, { stage: 0, rejects: 1 })); // a copy with a mistake doesn't count
  assert.equal(buildProgress(rows).stageOf('w:私'), 0);
  rows.push(at(0.02, { stage: 0 }));
  p = buildProgress(rows);
  assert.equal(p.stageOf('w:私'), 1, 'two clean copies hide the romaji');
  assert.equal(p.get('w:私').s, null, 'copies are not graded');
  rows.push(at(0.03, { stage: 1 }));
  p = buildProgress(rows);
  assert.equal(p.stageOf('w:私'), 2, 'a clean review hides the furigana');
  rows.push(at(0.04, { stage: 2 }));
  assert.equal(buildProgress(rows).stageOf('w:私'), 2, 'same-day reviews add little');
  rows.push(at(3, { stage: 2 }), at(14, { stage: 3 }));
  p = buildProgress(rows);
  assert.equal(p.stageOf('w:私'), 3, `a review days later hides the English (s=${p.get('w:私').s})`);
  rows.push(at(40, { stage: 3, peek: true }));
  p = buildProgress(rows);
  assert.ok(p.stageOf('w:私') < 3, 'peeking at the hidden help is a lapse');
  assert.equal(p.get('w:私').lapses, 1);
});

test('rebuilding is deterministic and independent of row order', () => {
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push(at(i * 0.7, { item_id: `w:${['私', '水', '本'][i % 3]}`, stage: i < 9 ? 0 : 1, rejects: i % 7 === 0 ? 1 : 0 }));
  const a = buildProgress(rows);
  const b = buildProgress([...rows].reverse());
  const snap = (p) => JSON.stringify([...p.cards.values()]);
  assert.equal(snap(a), snap(b));
  // Applying rows one at a time gives the same as one rebuild.
  const c = buildProgress([]);
  rows.forEach((r) => c.apply(r));
  assert.equal(snap(c), snap(a));
});

test('a row at stage 1 for a word still at stage 0 (another device) counts as a copy', () => {
  const p = buildProgress([at(0, { stage: 1 }), at(0.01, { stage: 1 })]);
  assert.equal(p.stageOf('w:私'), 1);
  assert.equal(p.get('w:私').reps, 0);
});

/* ---------------- session ---------------- */

const fixed = () => 0.5;

test('a new user starts on the easiest sentences, one new word at a time', () => {
  const p = buildProgress([]);
  const first = pickNext({ sentences: SENTENCES, progress: p, now: T0, random: fixed });
  assert.equal(first.sentence.level, 1);
  assert.equal(first.newItems, 1);
});

/** Simulate a user who types every sentence perfectly, at a steady pace. */
function simulate(n, { now = T0, rows = [], step = 20000 } = {}) {
  const p = buildProgress(rows);
  const recent = [];
  const shown = [];
  for (let i = 0; i < n; i++) {
    const { sentence } = pickNext({ sentences: SENTENCES, progress: p, now, recent, random: fixed });
    const help = helpFor(sentence, p);
    sentence.words.forEach((w, wi) => {
      const id = help.perWord[wi] && itemsOf({ words: [w] })[0];
      if (!id) return;
      const r = at(0, { ts: now, sentence_id: sentence.id, word_index: wi, item_id: id, stage: help.perWord[wi].stage, kana: [...w.kana].length });
      rows.push(r);
      p.apply(r);
    });
    recent.push(sentence.id);
    shown.push(sentence);
    now += step;
  }
  return { p, shown, rows, now };
}

test('the stream never repeats a sentence too soon and keeps bringing in new words', () => {
  const { p, shown } = simulate(60);
  for (let i = 6; i < shown.length; i++) {
    const window = shown.slice(i - 6, i).map((s) => s.id);
    assert.ok(!window.includes(shown[i].id), `${shown[i].id} repeated within 6 at ${i}`);
  }
  const learned = p.cards.size;
  assert.ok(learned >= 10 && learned <= 30, `new words in 60 sentences: ${learned}`);
  // At most one new word per sentence once easy sentences ran out of new words.
  assert.ok(p.counts()[1] + p.counts()[2] > 0, 'some words already have their help hidden');
});

test('after the daily cap (doubled for a perfect typist) the stream continues with reviews only', () => {
  const day1 = simulate(200);
  assert.equal(day1.p.cards.size, 30);
  const before = day1.p.cards.size;
  const more = simulate(20, { now: day1.now, rows: day1.rows });
  assert.equal(more.p.cards.size, before, 'no new words past the cap');
  const next = simulate(30, { now: T0 + 1.5 * DAY, rows: more.rows });
  assert.ok(next.p.cards.size > before, 'the next day brings new words again');
});

test('after many perfect days, harder sentences show up', () => {
  let s = { rows: [] };
  let maxLevel = 0;
  for (let d = 0; d < 12; d++) {
    s = simulate(40, { now: T0 + d * DAY, rows: s.rows });
    maxLevel = Math.max(maxLevel, ...s.shown.map((x) => x.level));
  }
  assert.ok(maxLevel >= 4, `max level reached: ${maxLevel}`);
  assert.ok(s.p.counts()[3] + s.p.counts()[4] > 5, `known words: ${s.p.counts()}`);
});

test('help per word follows each word’s stage; particles follow the weakest word', () => {
  const water = SENTENCES.find((s) => s.id === 'water');
  const rows = [];
  for (const id of ['w:私', 'w:水']) rows.push(at(0, { item_id: id, stage: 0 }), at(0.01, { item_id: id, stage: 0 }));
  const p = buildProgress(rows);
  const h = helpFor(water, p);
  assert.deepEqual(h.perWord[0], { stage: 1, shown: { furigana: true, romaji: false, english: true } }); // 私
  assert.deepEqual(h.perWord[1].shown, { furigana: null, romaji: true, english: true }); // は follows 飲む (new)
  assert.deepEqual(h.perWord[4].shown, { furigana: true, romaji: true, english: true }); // 飲みます
  assert.equal(h.perWord[5], null); // 。
  assert.equal(h.english, true);
});

test('PROGRESS_RULES stage thresholds go up', () => {
  const s = PROGRESS_RULES.stability;
  for (let i = 3; i < s.length; i++) assert.ok(s[i] > s[i - 1]);
});
