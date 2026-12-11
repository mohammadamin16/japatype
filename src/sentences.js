// Beginner sentences. Each word: jp (display), kana (reading to type).
// particle: true → は/へ/を accept spoken romaji (wa/e/o).
// punct: true → filled in automatically.

const P = (jp) => ({ jp, kana: jp, particle: true });
const D = (jp) => ({ jp, kana: '', punct: true });

export const SENTENCES = [
  { en: 'I drink water.', words: [{ jp: '私', kana: 'わたし' }, P('は'), { jp: '水', kana: 'みず' }, P('を'), { jp: '飲みます', kana: 'のみます' }, D('。')] },
  { en: 'Hello!', words: [{ jp: 'こんにちは', kana: 'こんにちは' }, D('！')] },
  { en: 'This is a book.', words: [{ jp: 'これ', kana: 'これ' }, P('は'), { jp: '本', kana: 'ほん' }, { jp: 'です', kana: 'です' }, D('。')] },
  { en: 'I go to school.', words: [{ jp: '学校', kana: 'がっこう' }, P('へ'), { jp: '行きます', kana: 'いきます' }, D('。')] },
  { en: 'The cat is cute.', words: [{ jp: '猫', kana: 'ねこ' }, P('は'), { jp: 'かわいい', kana: 'かわいい' }, { jp: 'です', kana: 'です' }, D('。')] },
  { en: 'I read the newspaper every morning.', words: [{ jp: '毎朝', kana: 'まいあさ' }, { jp: '新聞', kana: 'しんぶん' }, P('を'), { jp: '読みます', kana: 'よみます' }, D('。')] },
  { en: 'Let’s drink tea.', words: [{ jp: 'お茶', kana: 'おちゃ' }, P('を'), { jp: '飲みましょう', kana: 'のみましょう' }, D('。')] },
  { en: 'Where is the station?', words: [{ jp: '駅', kana: 'えき' }, P('は'), { jp: 'どこ', kana: 'どこ' }, { jp: 'ですか', kana: 'ですか' }, D('？')] },
  { en: 'I like Japanese.', words: [{ jp: '日本語', kana: 'にほんご', split: [1, 2, 1] }, { jp: 'が', kana: 'が' }, { jp: '好き', kana: 'すき' }, { jp: 'です', kana: 'です' }, D('。')] },
  { en: 'Thank you very much.', words: [{ jp: 'ありがとう', kana: 'ありがとう' }, { jp: 'ございます', kana: 'ございます' }, D('。')] },
  { en: 'I bought a stamp.', words: [{ jp: '切手', kana: 'きって', split: [1, 2] }, P('を'), { jp: '買いました', kana: 'かいました' }, D('。')] },
  { en: 'See you tomorrow.', words: [{ jp: 'また', kana: 'また' }, { jp: '明日', kana: 'あした' }, D('。')] },
];
