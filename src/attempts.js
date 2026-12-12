// Records how each word of the current sentence was typed, and turns that into rows for the
// progress log (TODO.md Phase 1). No DOM or storage code here, so tests can drive it with the real
// Matcher. store.js adds each row's `id` and `device` when it saves them.
import { itemIdOf } from './items.js';

export const IDLE_CAP_MS = 5000; // a longer pause counts as 5 s, so walking away isn't "slow"

/**
 * Call order from main.js: start() when a sentence is drawn, ready() once it takes keys, then
 * accept() / reject() / undo() as keys arrive, and finish() or abandon() when it's over.
 * `now` times the gaps between keys; `wall` gives the clock time stored in `ts`.
 */
export function createRecorder({ now = () => performance.now(), wall = () => Date.now() } = {}) {
  let sentence = null;
  let shown = [];
  let stages = [];
  let peeked = []; // per word index: hidden help was brought back while typing it
  let readyAt = 0;
  let keys = []; // each correct key still standing, in order (mirrors state.keys): { t, wall, w }
  let rejects = []; // per word index: bursts of wrong keys
  let rejectPos = []; // per word index: the kana index where each burst started
  let undos = []; // per word index: correct keys removed with Backspace
  let touched = false; // any key at all, right or wrong

  const bump = (arr, wi) => { arr[wi] = (arr[wi] || 0) + 1; };
  const total = (arr) => arr.reduce((a, b) => a + (b || 0), 0);

  return {
    /**
     * A new sentence is on screen. `shownPerWord[i]`: the help word i is drawn with;
     * `stagePerWord[i]`: its stage (progress.js), 0 when not given.
     */
    start(s, shownPerWord, stagePerWord = []) {
      sentence = s;
      shown = shownPerWord;
      stages = stagePerWord;
      peeked = [];
      readyAt = now();
      keys = [];
      rejects = [];
      rejectPos = [];
      undos = [];
      touched = false;
    },

    /** The sentence takes keys now (its fade-in is over). */
    ready() {
      readyAt = now();
    },

    /** A correct key. `m` is the matcher after feeding it. */
    accept(m) {
      // The key belongs to the unit it's still building, or else to the unit it just finished.
      // After ん typed as "nn" before an n-row kana, the second n already starts that kana (the
      // matcher treats ん as "n"), so in 本 + 何 typed "honnani" it counts for 何, as the hints
      // "hon" + "nani" suggest.
      const u = m.buffer ? m.current : m.units[m.index - 1];
      keys.push({ t: now(), wall: wall(), w: u ? u.wordIndex : -1 });
      touched = true;
    },

    /**
     * A wrong key. Only the first key of a burst counts (wrong keys pile up until they're
     * backspaced), and it counts for the word the caret is in after the key.
     */
    reject(m, burstStart) {
      touched = true;
      if (!burstStart) return;
      const wi = m.activeWord();
      if (wi < 0) return;
      bump(rejects, wi);
      (rejectPos[wi] ||= []).push(m.progressOf(wi));
    },

    /** The hidden help of word `wi` was shown (held Space, or it came back after a struggle). */
    peek(wi) {
      if (wi >= 0) peeked[wi] = true;
    },

    /** Backspace removed the last correct key. */
    undo() {
      const k = keys.pop();
      if (k) bump(undos, k.w);
    },

    get keyCount() {
      return keys.length;
    },

    /** One row per tracked word, once the sentence is done. */
    finish() {
      const rows = [];
      sentence.words.forEach((word, wi) => {
        const item_id = itemIdOf(word);
        if (!item_id) return;
        const first = keys.findIndex((k) => k.w === wi);
        const mine = keys.filter((k) => k.w === wi);
        // Typing time: first to last correct key, with each gap capped.
        let ms = 0;
        for (let i = 1; i < mine.length; i++) ms += Math.min(mine[i].t - mine[i - 1].t, IDLE_CAP_MS);
        // Time before the first key, since the key before it (or since the sentence took keys).
        let lead = null;
        if (first >= 0) {
          const since = first > 0 ? keys[first - 1].t : readyAt;
          lead = Math.min(Math.max(0, keys[first].t - since), IDLE_CAP_MS);
        }
        rows.push({
          v: 1,
          type: 'word',
          ts: mine.length ? mine[mine.length - 1].wall : wall(),
          sentence_id: sentence.id,
          word_index: wi,
          item_id,
          stage: stages[wi] ?? 0,
          shown: shown[wi] ?? null,
          kana: [...word.kana].length,
          rejects: rejects[wi] || 0,
          reject_pos: rejectPos[wi] || [],
          undos: undos[wi] || 0,
          ms: Math.round(ms),
          lead_ms: lead === null ? null : Math.round(lead),
        });
        if (peeked[wi]) rows[rows.length - 1].peek = true;
      });
      return rows;
    },

    /** A row for a sentence left with skip or restart, or null if nothing was typed in it. */
    abandon(reason) {
      if (!touched) return null;
      return {
        v: 1,
        type: 'abandoned',
        ts: wall(),
        sentence_id: sentence.id,
        reason,
        keys: keys.length,
        rejects: total(rejects),
        undos: total(undos),
      };
    },
  };
}
