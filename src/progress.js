// What the user knows (TODO.md Phases 3 and 4), worked out by replaying the attempts log. Pure:
// no DOM or storage, so the same log always gives the same result, on any device.
//
// Each word gets one card, scheduled with FSRS-5 (the formulas and default weights published by
// open-spaced-repetition; Anki's FSRS). A small built-in copy instead of the ts-fsrs package: it is
// synchronous, has no random card IDs, so replays are deterministic, and needs no dependency.
//
// Stages (how much help a word is drawn with):
//   0 New       everything shown; typing it is copying, so it isn't graded. Clean copies move it on.
//   1 Seen      romaji hidden. From here on every typing is a graded review.
//   2 Learning  furigana hidden too.
//   3 Known     English hidden too (the sentence's English goes once all its words are Known).
//   4 Mastered  for reverse mode later (Phase 6); drawn like Known for now.
// A review moves a word up at most one stage; a lapse can drop it several.
import { gradeRow, isClean, paceOf, AGAIN } from './grade.js';

export const STAGE_NAMES = ['New', 'Seen', 'Learning', 'Known', 'Mastered'];

export const PROGRESS_RULES = {
  copies: 2, // clean copies at stage 0 before romaji is hidden
  stability: [0, 0, 2, 10, 40], // days of FSRS stability needed for each stage (from 2 up)
};

const DAY = 86400000;

// FSRS-5 default weights.
const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const DECAY = -0.5;
const FACTOR = 19 / 81; // so that retrievability is 0.9 after `stability` days
const clampD = (d) => Math.min(10, Math.max(1, d));
const initD = (g) => W[4] - Math.exp(W[5] * (g - 1)) + 1;

/** Probability of recalling a card `days` after its last review. */
export function retrievability(stability, days) {
  return (1 + (FACTOR * Math.max(0, days)) / stability) ** DECAY;
}

/** Days until retrievability falls to `r`. */
export function intervalFor(stability, r = 0.9) {
  return (stability / FACTOR) * (r ** (1 / DECAY) - 1);
}

/** One FSRS-5 review. `card` is { s, d, last } or null for the first; returns the new { s, d }. */
export function fsrsReview(card, grade, now) {
  if (!card || card.s == null) return { s: W[grade - 1], d: clampD(initD(grade)) };
  const days = (now - card.last) / DAY;
  const d = clampD(W[7] * initD(4) + (1 - W[7]) * (card.d - (W[6] * (grade - 3) * (10 - card.d)) / 9));
  let s;
  if (days < 1) {
    s = card.s * Math.exp(W[17] * (grade - 3 + W[18])); // a review the same day
  } else {
    const r = retrievability(card.s, days);
    if (grade === AGAIN) {
      s = Math.min(card.s, W[11] * card.d ** -W[12] * ((card.s + 1) ** W[13] - 1) * Math.exp(W[14] * (1 - r)));
    } else {
      const hard = grade === 2 ? W[15] : 1;
      const easy = grade === 4 ? W[16] : 1;
      s = card.s * (Math.exp(W[8]) * (11 - card.d) * card.s ** -W[9] * (Math.exp(W[10] * (1 - r)) - 1) * hard * easy + 1);
    }
  }
  return { s: Math.max(0.01, s), d };
}

/** Stage for a stability, from the rules. */
function stageForStability(s, rules) {
  let st = 1;
  for (let i = 2; i < rules.stability.length; i++) if (s >= rules.stability[i]) st = i;
  return st;
}

const median = (xs) => {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/**
 * Replay rows (any order; sorted here by ts, then id) into cards. Returns a progress object.
 * Rows arriving later go through apply(); they should be newer than everything already applied.
 */
export function buildProgress(rows = [], rules = PROGRESS_RULES) {
  const cards = new Map(); // item_id → card
  const paces = []; // recent clean paces, for grading speed
  const PACE_WINDOW = 200;
  const lastShown = new Map(); // sentence_id → ts
  const recentGrades = []; // last graded ratings, newest last

  function card(id) {
    let c = cards.get(id);
    if (!c) {
      c = { item_id: id, stage: 0, copies: 0, s: null, d: null, last: null, due: null,
        reps: 0, lapses: 0, seen: 0, first: null, lastSeen: null };
      cards.set(id, c);
    }
    return c;
  }

  function apply(row) {
    if (!row || row.type !== 'word' || !row.item_id) return;
    if (row.sentence_id) lastShown.set(row.sentence_id, Math.max(lastShown.get(row.sentence_id) ?? 0, row.ts));
    const c = card(row.item_id);
    c.seen++;
    c.first ??= row.ts;
    c.lastSeen = row.ts;
    const usualPace = median(paces);
    // What was on screen decides whether this was a test: stage 0 drew every kind of help.
    if ((row.stage ?? 0) >= 1 && c.stage >= 1) {
      const g = gradeRow(row, { usualPace, history: paces.length });
      const prevLast = c.last;
      const next = fsrsReview(c, g, row.ts);
      c.s = next.s;
      c.d = next.d;
      c.last = row.ts;
      c.reps++;
      if (g === AGAIN) c.lapses++;
      c.due = row.ts + intervalFor(c.s) * DAY;
      // Up one stage at most, and to Known or beyond only on a review a day or more after the last
      // one, so a word typed many times in one sitting doesn't lose all its help by the evening.
      const gap = prevLast == null ? 0 : row.ts - prevLast;
      let up = Math.min(c.stage + 1, stageForStability(c.s, rules));
      if (up >= 3 && gap < DAY && up > c.stage) up = Math.max(c.stage, 2);
      c.stage = up;
      recentGrades.push(g);
      if (recentGrades.length > 20) recentGrades.shift();
    } else if (c.stage === 0 && isClean(row)) {
      c.copies++;
      if (c.copies >= rules.copies) c.stage = 1;
    }
    const p = paceOf(row);
    if (isClean(row) && p !== null) {
      paces.push(p);
      if (paces.length > PACE_WINDOW) paces.shift();
    }
  }

  [...rows].sort((a, b) => a.ts - b.ts || String(a.id).localeCompare(String(b.id))).forEach(apply);

  return {
    apply,
    get(id) { return cards.get(id) ?? null; },
    stageOf(id) { return cards.get(id)?.stage ?? 0; },
    /** Chance the word is remembered now (1 for a word that was never graded). */
    recall(id, now) {
      const c = cards.get(id);
      if (!c || c.s == null) return 1;
      return retrievability(c.s, (now - c.last) / DAY);
    },
    lastShown(sentenceId) { return lastShown.get(sentenceId) ?? null; },
    /** Share of Again among the last graded words (0 when there are none). */
    againRate() {
      return recentGrades.length ? recentGrades.filter((g) => g === AGAIN).length / recentGrades.length : 0;
    },
    /** Words first typed since `since` (a timestamp). */
    newSince(since) {
      let n = 0;
      for (const c of cards.values()) if (c.first >= since) n++;
      return n;
    },
    /** How many words are at each stage. */
    counts() {
      const out = [0, 0, 0, 0, 0];
      for (const c of cards.values()) out[c.stage]++;
      return out;
    },
    /** Words whose review is due by `now`. */
    dueCount(now) {
      let n = 0;
      for (const c of cards.values()) if (c.due != null && c.due <= now) n++;
      return n;
    },
    cards,
  };
}
