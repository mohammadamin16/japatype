// Picks the next sentence (TODO.md Phase 5). There are no lessons or levels: every pick scores
// all sentences against what the user knows, so the stream never ends and gets harder as words
// are learned. Pure: give it the sentences, a progress object (progress.js) and the time.
import { itemIdOf } from './items.js';

export const SESSION_RULES = {
  newPerDay: 15, // new words a day; after that the stream is reviews only…
  // …unless the user is breezing through: no word still being copied and few misses lately.
  // Then up to this many times newPerDay.
  stretch: 2,
  breezeAt: 0.1,
  pauseNewAt: 0.35, // no new words while this share of recent reviews or more were Again
  recentBlock: 6, // a sentence isn't repeated within this many sentences (if there are enough)
};

const DAY = 86400000;

/** Start of the local day containing `now`. */
export function dayStart(now) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The tracked words of a sentence, each once. */
export function itemsOf(sentence) {
  return [...new Set(sentence.words.map(itemIdOf).filter(Boolean))];
}

/**
 * Score every sentence and return the best: { sentence, reason, newItems }.
 * - `recent`: ids of the sentences shown lately, newest last.
 * - `random`: () => [0, 1), for small tie-breaking jitter (tests pass a fixed one).
 */
export function pickNext({ sentences, progress, now, recent = [], rules = SESSION_RULES, random = Math.random }) {
  const block = new Set(recent.slice(-Math.min(rules.recentBlock, sentences.length - 1)));
  const newToday = progress.newSince(dayStart(now));
  const again = progress.againRate();
  const breezing = again < rules.breezeAt && progress.counts()[0] === 0;
  const cap = breezing ? rules.newPerDay * rules.stretch : rules.newPerDay;
  const allowNew = newToday < cap && again < rules.pauseNewAt;

  const scored = sentences.map((s, order) => {
    const items = itemsOf(s);
    let unseen = 0, need = 0, learning = 0;
    for (const id of items) {
      const c = progress.get(id);
      if (!c) { unseen++; continue; }
      if (c.stage === 0) { learning++; need += 1; continue; } // still being copied: show it again soon
      // Reviews: the lower the chance of remembering, the more it's needed. Overdue words weigh most.
      const r = progress.recall(id, now);
      need += (1 - r) * 4;
      if (c.due != null && c.due <= now) need += 1;
      if (c.stage < 3) need += 0.15; // words still on the way up get extra practice
    }
    const level = s.level ?? 1;
    return { s, order, items, unseen, learning, need, level };
  });

  // How far the user has got: one level past the hardest sentence whose words are all at least
  // Learning. Sentences beyond it wait (they still come up if nothing else is left).
  let reached = 0;
  for (const x of scored) {
    if (x.level > reached && x.items.every((id) => progress.stageOf(id) >= 2)) reached = x.level;
  }
  const frontier = reached + 1;

  const fresh = scored.filter((x) => !block.has(x.s.id));
  const pool = fresh.length ? fresh : scored;
  // i+1: at most one new word per sentence. When no sentence has just one (at the very start, or
  // when the easy ones are used up), allow the fewest any sentence has.
  // Counted within the levels reached, so one hard sentence with a single new word doesn't block
  // the easy ones with two.
  const near = pool.filter((x) => x.level <= frontier);
  const withNew = (near.length ? near : pool).filter((x) => x.unseen > 0).map((x) => x.unseen);
  const maxNew = Math.max(1, withNew.length ? Math.min(...withNew) : 1);

  let best = null;
  for (const x of pool) {
    if (x.unseen > maxNew) continue;
    let score = x.need;
    // New words come in when nothing more pressing waits, easy sentences first.
    if (x.unseen > 0) score += allowNew ? 0.7 - x.level * 0.1 : -5;
    else if (x.learning === 0 && x.need < 0.2) score -= 0.5; // all comfortable: little to gain
    score -= x.level * 0.03; // easier sentences first among equals
    if (x.level > frontier) score -= (x.level - frontier) * 1.5;
    // A sentence last shown long ago is fresher than one shown an hour ago.
    const last = progress.lastShown(x.s.id);
    if (last != null) score -= Math.max(0, 0.3 - (now - last) / DAY);
    score += random() * 0.1;
    if (!best || score > best.score) best = { ...x, score };
  }
  if (!best) best = pool[0];
  const reason = best.unseen ? 'new' : best.need >= 1 ? 'review' : 'practice';
  return { sentence: best.s, reason, newItems: best.unseen };
}

/** The help each word of a sentence is drawn with, from the words' stages. */
export function helpFor(sentence, progress) {
  const words = sentence.words.map((w) => {
    if (w.punct) return null;
    const id = itemIdOf(w);
    const kanji = !!w.kana && w.jp !== w.kana;
    // Untracked words (particles) follow the weakest word in the sentence, so a sentence whose
    // words are all past stage 1 doesn't keep romaji under its particles.
    const stage = id ? progress.stageOf(id) : null;
    return { id, stage, kanji };
  });
  const tracked = words.filter((w) => w && w.id);
  const minStage = tracked.length ? Math.min(...tracked.map((w) => w.stage)) : 0;
  const perWord = words.map((w) => {
    if (!w) return null;
    const stage = w.stage ?? minStage;
    return {
      stage,
      shown: { furigana: w.kanji ? stage < 2 : null, romaji: stage < 1, english: minStage < 3 },
    };
  });
  return { perWord, english: minStage < 3, minStage };
}
