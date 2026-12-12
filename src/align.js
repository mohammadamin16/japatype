// Kanji ↔ reading alignment: which kana of a word's reading sit over which of its characters.
const KANA = /[぀-ヿー]/;

/**
 * Split a word into segments mapping base characters to kana counts, e.g.
 * 行きます/いきます → [行:1, き:1, ま:1, す:1]; 学校/がっこう → [学:2, 校:2].
 * `w.split` (kana counts per kanji) overrides compound splits that can't be inferred.
 * Returns [{ b0, b1, end }] where `end` = cumulative kana count at segment end.
 */
export function alignWord(w) {
  const jp = [...w.jp];
  const runs = [];
  jp.forEach((ch, i) => {
    const kana = KANA.test(ch);
    const last = runs[runs.length - 1];
    if (last && last.kana === kana && !kana) last.b1 = i + 1;
    else runs.push({ kana, b0: i, b1: i + 1 });
  });
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^' + runs.map((r) => (r.kana ? esc(jp.slice(r.b0, r.b1).join('')) : '(.+?)')).join('') + '$', 'u');
  const m = w.kana.match(re);
  const total = [...w.kana].length;
  if (!m) return [{ b0: 0, b1: jp.length, end: total }];

  const segs = [];
  let end = 0, g = 1;
  let splitAt = 0;
  for (const r of runs) {
    if (r.kana) { end += 1; segs.push({ b0: r.b0, b1: r.b1, end }); continue; }
    const L = [...m[g++]].length;
    const n = r.b1 - r.b0;
    let parts = null;
    if (w.split) { parts = w.split.slice(splitAt, splitAt + n); splitAt += n; }
    else if (n > 1 && L % n === 0) parts = Array(n).fill(L / n);
    if (n === 1 || !parts || parts.length !== n) { end += L; segs.push({ b0: r.b0, b1: r.b1, end }); continue; }
    parts.forEach((k, i) => { end += k; segs.push({ b0: r.b0 + i, b1: r.b0 + i + 1, end }); });
  }
  return segs;
}

/** How many base characters are fully typed, given `n` kana typed. */
export function baseDone(w, n) {
  let b = 0;
  for (const sg of w.segs) if (sg.end <= n) b = sg.b1;
  return b;
}

