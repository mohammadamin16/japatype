// Items: the things progress is tracked for (TODO.md Phase 1). For now they're words by dictionary
// form, from VOCAB in sentences.js, and derived from that file rather than stored. Kanji items
// (`k:学`) wait on open decision 1.
import { SENTENCES, VOCAB } from './sentences.js';

/** Item ID of a word, e.g. `w:飲む` for 飲みます, or null if the word isn't tracked. */
export function itemIdOf(word) {
  if (word.item === false || word.punct || !word.kana) return null;
  return `w:${word.lemma ?? word.jp}`;
}

/** Every item: { id, kind, lemma, reading, gloss, ext_id }. ext_id waits for JMdict (Phase 7). */
export function buildItems(vocab = VOCAB) {
  return Object.entries(vocab).map(([lemma, v]) => ({
    id: `w:${lemma}`, kind: 'word', lemma, reading: v.kana, gloss: v.gloss, ext_id: null,
  }));
}

/** Which item each tracked word is: { sentence_id, word_index, item_id }. */
export function sentenceItems(sentences = SENTENCES) {
  return sentences.flatMap((s) => s.words
    .map((w, word_index) => ({ sentence_id: s.id, word_index, item_id: itemIdOf(w) }))
    .filter((r) => r.item_id));
}

/** Mistakes in the sentence data, as readable lines. Empty when everything is consistent. */
export function checkSentences(sentences = SENTENCES, vocab = VOCAB) {
  const problems = [];
  const ids = new Set();
  const used = new Set();
  for (const s of sentences) {
    if (!s.id) problems.push(`"${s.en}" has no id`);
    else if (ids.has(s.id)) problems.push(`two sentences have the id "${s.id}"`);
    ids.add(s.id);
    for (const w of s.words) {
      if (!itemIdOf(w)) continue;
      const lemma = w.lemma ?? w.jp;
      const v = vocab[lemma];
      if (!v) {
        problems.push(`${s.id}: ${lemma}${w.lemma ? ` (for ${w.jp})` : ''} isn't in VOCAB; add it, or mark the word item: false`);
        continue;
      }
      used.add(lemma);
      if (!w.lemma && v.kana !== w.kana) problems.push(`${s.id}: ${w.jp} is typed as ${w.kana}, but VOCAB reads it ${v.kana}`);
    }
  }
  for (const [lemma, v] of Object.entries(vocab)) {
    if (!v.kana || !v.gloss) problems.push(`VOCAB ${lemma} needs both kana and gloss`);
    if (!used.has(lemma)) problems.push(`VOCAB ${lemma} isn't used by any sentence`);
  }
  return problems;
}
