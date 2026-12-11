// Romaji → kana matching engine.
// A sentence is flattened into "units" (one kana, or a yōon pair like きょ,
// or っ merged with the following unit). Each unit has a list of accepted
// romaji spellings; the first one is the canonical spelling shown as a hint.

const BASE = {
  あ: ['a'], い: ['i'], う: ['u'], え: ['e'], お: ['o'],
  か: ['ka', 'ca'], き: ['ki'], く: ['ku', 'cu'], け: ['ke'], こ: ['ko', 'co'],
  が: ['ga'], ぎ: ['gi'], ぐ: ['gu'], げ: ['ge'], ご: ['go'],
  さ: ['sa'], し: ['shi', 'si', 'ci'], す: ['su'], せ: ['se', 'ce'], そ: ['so'],
  ざ: ['za'], じ: ['ji', 'zi'], ず: ['zu'], ぜ: ['ze'], ぞ: ['zo'],
  た: ['ta'], ち: ['chi', 'ti'], つ: ['tsu', 'tu'], て: ['te'], と: ['to'],
  だ: ['da'], ぢ: ['di', 'ji'], づ: ['du', 'zu'], で: ['de'], ど: ['do'],
  な: ['na'], に: ['ni'], ぬ: ['nu'], ね: ['ne'], の: ['no'],
  は: ['ha'], ひ: ['hi'], ふ: ['fu', 'hu'], へ: ['he'], ほ: ['ho'],
  ば: ['ba'], び: ['bi'], ぶ: ['bu'], べ: ['be'], ぼ: ['bo'],
  ぱ: ['pa'], ぴ: ['pi'], ぷ: ['pu'], ぺ: ['pe'], ぽ: ['po'],
  ま: ['ma'], み: ['mi'], む: ['mu'], め: ['me'], も: ['mo'],
  や: ['ya'], ゆ: ['yu'], よ: ['yo'],
  ら: ['ra'], り: ['ri'], る: ['ru'], れ: ['re'], ろ: ['ro'],
  わ: ['wa'], を: ['wo'], ゔ: ['vu'],
  ぁ: ['xa', 'la'], ぃ: ['xi', 'li'], ぅ: ['xu', 'lu'], ぇ: ['xe', 'le'], ぉ: ['xo', 'lo'],
  ゃ: ['xya', 'lya'], ゅ: ['xyu', 'lyu'], ょ: ['xyo', 'lyo'], っ: ['xtu', 'ltu', 'xtsu'],
  ー: ['-'],
};

const YOON = {
  きゃ: ['kya'], きゅ: ['kyu'], きょ: ['kyo'],
  ぎゃ: ['gya'], ぎゅ: ['gyu'], ぎょ: ['gyo'],
  しゃ: ['sha', 'sya'], しゅ: ['shu', 'syu'], しょ: ['sho', 'syo'], しぇ: ['she', 'sye'],
  じゃ: ['ja', 'jya', 'zya'], じゅ: ['ju', 'jyu', 'zyu'], じょ: ['jo', 'jyo', 'zyo'], じぇ: ['je', 'jye', 'zye'],
  ちゃ: ['cha', 'tya', 'cya'], ちゅ: ['chu', 'tyu', 'cyu'], ちょ: ['cho', 'tyo', 'cyo'], ちぇ: ['che', 'tye', 'cye'],
  ぢゃ: ['dya'], ぢゅ: ['dyu'], ぢょ: ['dyo'],
  にゃ: ['nya'], にゅ: ['nyu'], にょ: ['nyo'],
  ひゃ: ['hya'], ひゅ: ['hyu'], ひょ: ['hyo'],
  びゃ: ['bya'], びゅ: ['byu'], びょ: ['byo'],
  ぴゃ: ['pya'], ぴゅ: ['pyu'], ぴょ: ['pyo'],
  みゃ: ['mya'], みゅ: ['myu'], みょ: ['myo'],
  りゃ: ['rya'], りゅ: ['ryu'], りょ: ['ryo'],
  ふぁ: ['fa'], ふぃ: ['fi'], ふぇ: ['fe'], ふぉ: ['fo'],
  てぃ: ['thi'], でぃ: ['dhi'], とぅ: ['twu'], どぅ: ['dwu'],
  うぃ: ['wi'], うぇ: ['we'], うぉ: ['who'],
  ゔぁ: ['va'], ゔぃ: ['vi'], ゔぇ: ['ve'], ゔぉ: ['vo'],
};

// Spoken spelling first for particles, so the hint teaches pronunciation.
const PARTICLE = { は: ['wa', 'ha'], へ: ['e', 'he'], を: ['o', 'wo'] };

const VOWELS = new Set(['a', 'i', 'u', 'e', 'o']);

function toHira(ch) {
  const c = ch.charCodeAt(0);
  return c >= 0x30a1 && c <= 0x30f6 ? String.fromCharCode(c - 0x60) : ch;
}

function spellingsFor(kana, isParticle) {
  const h = [...kana].map(toHira).join('');
  if (isParticle && PARTICLE[h]) return PARTICLE[h];
  return YOON[h] || BASE[h] || null;
}

/** Split a reading into raw units (っ and ん resolved later). */
function splitKana(kana) {
  const chars = [...kana];
  const out = [];
  for (let i = 0; i < chars.length; i++) {
    const pair = chars[i] + (chars[i + 1] || '');
    if (chars[i + 1] && YOON[[...pair].map(toHira).join('')]) {
      out.push(pair);
      i++;
    } else out.push(chars[i]);
  }
  return out;
}

/**
 * Build typing units for a whole sentence.
 * words: [{ jp, kana, particle?, punct? }]
 */
export function buildUnits(words) {
  const raw = []; // { kana, wordIndex, charStart, charEnd, particle }
  words.forEach((w, wi) => {
    if (w.punct || !w.kana) return;
    let pos = 0;
    for (const k of splitKana(w.kana)) {
      const len = [...k].length;
      raw.push({ kana: k, wordIndex: wi, charStart: pos, charEnd: pos + len, particle: !!w.particle });
      pos += len;
    }
  });

  // Resolve spellings back-to-front so っ / ん can look at the next unit.
  const units = [];
  for (let i = raw.length - 1; i >= 0; i--) {
    const r = raw[i];
    const h = toHira(r.kana[0]);
    const next = units[0];
    let sp;

    if (h === 'ん') {
      sp = ['nn', "n'", 'xn'];
      if (!next) sp = ['n']; // sentence end: a single n finishes it
      else {
        const first = next.spellings.map((s) => s[0]);
        const loose = first.every((c) => !VOWELS.has(c) && c !== 'y' && c !== 'n' && c !== "'");
        if (loose) sp = ['n', ...sp];
      }
      units.unshift({ ...r, spellings: sp, isN: true });
      continue;
    }

    if (h === 'っ' && next && next.wordIndex === r.wordIndex) {
      // Merge into next unit: doubled consonant.
      const merged = [];
      for (const s of next.spellings) {
        if (!VOWELS.has(s[0]) && s[0] !== 'n') {
          merged.push(s[0] + s);
          if (s.startsWith('ch')) merged.push('t' + s);
        }
      }
      for (const s of next.spellings) merged.push('xtu' + s, 'ltu' + s);
      units[0] = {
        ...next,
        kana: r.kana + next.kana,
        charStart: r.charStart,
        spellings: [...new Set(merged)],
      };
      continue;
    }

    sp = spellingsFor(r.kana, r.particle) || [r.kana]; // unknown char: type it literally
    units.unshift({ ...r, spellings: sp });
  }
  return units;
}

/**
 * Stateful matcher. feed(key) returns an array of events:
 *  { type: 'accept' } | { type: 'reject' }
 *  { type: 'unit', unit, index }        a unit (kana) completed
 *  { type: 'word', wordIndex }          all units of a word done
 *  { type: 'done' }                     sentence complete
 */
export class Matcher {
  constructor(words) {
    this.words = words;
    this.units = buildUnits(words);
    this.index = 0;
    this.buffer = '';
    this.typed = []; // actual romaji typed for each completed unit
    this.nCarry = false; // after "nn" for ん before an n-row kana
  }

  get done() {
    return this.index >= this.units.length;
  }

  get current() {
    return this.units[this.index];
  }

  /** Chars of word `wi` already converted to kana. */
  progressOf(wi) {
    let chars = 0;
    for (let i = 0; i < this.index; i++) {
      const u = this.units[i];
      if (u.wordIndex === wi) chars = u.charEnd;
    }
    return chars;
  }

  wordComplete(wi) {
    const w = this.words[wi];
    if (w.punct || !w.kana) return this.isReached(wi);
    const last = this.lastUnitIndexOf(wi);
    return last < this.index;
  }

  isReached(wi) {
    // punctuation counts as reached when everything before it is complete
    for (let i = 0; i < wi; i++) {
      const w = this.words[i];
      if (!w.punct && w.kana && !this.wordComplete(i)) return false;
    }
    return true;
  }

  lastUnitIndexOf(wi) {
    let idx = -1;
    this.units.forEach((u, i) => {
      if (u.wordIndex === wi) idx = i;
    });
    return idx;
  }

  activeWord() {
    return this.done ? -1 : this.current.wordIndex;
  }

  /** Romaji hint for a word: typed parts as typed, rest canonical. */
  /** Spelling to show as a hint: ん before an n-row kana reads as one "n" ("konnichiha"). */
  hintSpelling(i) {
    const u = this.units[i];
    const next = this.units[i + 1];
    if (u.isN && next && next.spellings.some((s) => s.startsWith('n'))) return 'n';
    return u.spellings[0];
  }

  hintFor(wi) {
    let typed = '';
    let rest = '';
    this.units.forEach((u, i) => {
      if (u.wordIndex !== wi) return;
      if (i < this.index) typed += this.typed[i];
      else if (i === this.index) {
        const pref = this.hintSpelling(i);
        const best = pref.startsWith(this.buffer) ? pref : u.spellings.find((s) => s.startsWith(this.buffer)) || pref;
        typed += this.buffer;
        rest += best.slice(this.buffer.length);
      } else rest += this.hintSpelling(i);
    });
    return { typed, rest };
  }

  feed(rawKey) {
    const key = rawKey.toLowerCase();
    const events = [];
    if (this.done) return events;

    if (this.nCarry) {
      this.nCarry = false;
      if (key === 'n') {
        // "konnnichi" style: third n is absorbed.
        events.push({ type: 'accept' });
        return events;
      }
    }

    const u = this.current;
    const cand = this.buffer + key;
    if (u.spellings.some((s) => s.startsWith(cand))) {
      this.buffer = cand;
      events.push({ type: 'accept' });
      const exact = u.spellings.includes(cand);
      const longer = u.spellings.some((s) => s.length > cand.length && s.startsWith(cand));
      if (exact && !longer) this.commit(events, cand);
      return events;
    }

    // Buffer already a full spelling (e.g. ん typed as "n") → commit and retry key.
    if (this.buffer && u.spellings.includes(this.buffer)) {
      this.commit(events, this.buffer);
      if (this.done) {
        events.push({ type: 'reject' });
        return events;
      }
      const more = this.feed(key);
      return events.concat(more);
    }

    events.push({ type: 'reject' });
    return events;
  }

  commit(events, typed) {
    const u = this.current;
    const idx = this.index;
    this.typed[idx] = typed;
    this.index++;
    this.buffer = '';
    events.push({ type: 'unit', unit: u, index: idx });

    const next = this.current;
    // ん typed as "nn" right before an n-row kana: second n also starts the next kana.
    if (u.isN && typed === 'nn' && next && next.spellings.some((s) => s.startsWith('n'))) {
      this.buffer = 'n';
      this.nCarry = true;
      // Re-assign: ん is effectively "n", the extra n belongs to next unit.
      this.typed[idx] = 'n';
    }

    if (!next || next.wordIndex !== u.wordIndex) {
      events.push({ type: 'word', wordIndex: u.wordIndex });
    }
    if (this.done) events.push({ type: 'done' });
  }
}
