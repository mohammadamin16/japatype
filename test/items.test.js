import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SENTENCES, VOCAB } from '../src/sentences.js';
import { itemIdOf, buildItems, sentenceItems, checkSentences } from '../src/items.js';

test('the sentence data is consistent', () => {
  assert.deepEqual(checkSentences(), []);
});

const GRAMMAR = ['が', 'に', 'で', 'と', 'も', 'の', 'か', 'や', 'から', 'まで', 'より', 'な', 'ね', 'よ'];

test('particles, punctuation and grammar words are not items; every other word is', () => {
  for (const s of SENTENCES) {
    for (const w of s.words) {
      if (w.particle || w.punct || GRAMMAR.includes(w.jp)) assert.equal(itemIdOf(w), null, `${s.id}: ${w.jp}`);
      else assert.match(itemIdOf(w), /^w:/, `${s.id}: ${w.jp}`);
    }
  }
});

test('conjugated forms count toward their dictionary form', () => {
  const ids = sentenceItems().map((r) => `${r.sentence_id} ${r.item_id}`);
  for (const x of ['water w:飲む', 'tea w:飲む', 'school w:行く', 'newspaper w:読む', 'stamp w:買う', 'station w:です']) {
    assert.ok(ids.includes(x), x);
  }
});

test('one item per VOCAB entry, with its reading and gloss', () => {
  const items = buildItems();
  assert.equal(items.length, Object.keys(VOCAB).length);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  assert.deepEqual(items.find((i) => i.id === 'w:飲む'), {
    id: 'w:飲む', kind: 'word', lemma: '飲む', reading: 'のむ', gloss: 'to drink', ext_id: null,
  });
});

test('checkSentences reports missing words, wrong readings, unused entries and bad ids', () => {
  const vocab = { 水: { kana: 'みず', gloss: 'water' }, 火: { kana: 'ひ', gloss: 'fire' } };
  const sentences = [
    { id: 'a', en: 'A', words: [{ jp: '水', kana: 'みづ' }, { jp: '飲みます', kana: 'のみます', lemma: '飲む' }] },
    { id: 'a', en: 'B', words: [] },
    { en: 'C', words: [] },
  ];
  const problems = checkSentences(sentences, vocab);
  for (const re of [/水 is typed as みづ/, /飲む \(for 飲みます\) isn't in VOCAB/, /two sentences have the id "a"/, /"C" has no id/, /VOCAB 火 isn't used/]) {
    assert.ok(problems.some((p) => re.test(p)), `${re} in:\n${problems.join('\n')}`);
  }
  assert.equal(problems.length, 5);
});
