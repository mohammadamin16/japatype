// Grading (TODO.md Phase 3): turns one typed word (an attempt row from attempts.js) into an
// FSRS rating, 1 Again · 2 Hard · 3 Good · 4 Easy. Pure: no DOM, no storage.

export const AGAIN = 1;
export const HARD = 2;
export const GOOD = 3;
export const EASY = 4;

export const GRADE_RULES = {
  againAt: 3, // this many mistakes (rejects + undos) or more is Again; 1 up to here is Hard
  easyPace: 0.75, // Easy needs a pace at most this fraction of the user's usual pace
  minHistory: 20, // and at least this many earlier clean words to know the usual pace
  hesitateMs: 2500, // a pause before the first key longer than this is never Easy
};

/** Time per kana for one row (typing time plus the pause before it), or null. */
export function paceOf(row) {
  if (!row.kana) return null;
  return (row.ms + (row.lead_ms ?? 0)) / row.kana;
}

/**
 * The rating for a row. `usualPace` is the user's median pace (ms per kana) over recent clean
 * words, and `history` how many words that median is from.
 */
export function gradeRow(row, { usualPace = null, history = 0 } = {}, rules = GRADE_RULES) {
  if (row.peek) return AGAIN; // the hidden help had to come back
  const mistakes = (row.rejects || 0) + (row.undos || 0);
  if (mistakes >= rules.againAt) return AGAIN;
  if (mistakes > 0) return HARD;
  const pace = paceOf(row);
  if (pace !== null && usualPace && history >= rules.minHistory
    && pace <= usualPace * rules.easyPace && (row.lead_ms ?? 0) <= rules.hesitateMs) return EASY;
  return GOOD;
}

/** True if a row was typed without any mistake. */
export function isClean(row) {
  return !row.peek && !row.rejects && !row.undos;
}
