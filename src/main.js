import { gsap } from 'gsap';
import { Matcher } from './romaji.js';
import { SENTENCES } from './sentences.js';
import { settings, save } from './settings.js';
import * as sfx from './audio.js';
import { burst } from './particles.js';
import { initPanel, togglePanel, applyTheme } from './panel.js';
import { initSoftKeys } from './softkeys.js';

const $ = (id) => document.getElementById(id);
const els = {
  card: $('card'), sentence: $('sentence'), english: $('english'),
  dots: $('dots'), wpm: $('wpm'), acc: $('acc'), combo: $('combo'), comboWrap: $('combo-wrap'), mute: $('mute'),
  kb: $('kb'), skip: $('btn-skip'), restart: $('btn-restart'), panelBtn: $('btn-panel'),
  stage: document.querySelector('.stage'),
};

const state = {
  idx: 0,
  matcher: null,
  wordEls: [], // { root, rt: [spans], base: [spans], kanji: bool }
  combo: 0,
  wordHadError: false,
  correct: 0,
  wrong: 0,
  startTime: 0,
  transitioning: false,
  errBuf: '', // wrong letters that must be backspaced
  keys: '', // correct keys typed in this sentence (for backspace replay)
};
let softKeys = null; // on-screen keyboard input (softkeys.js), set up below

/* ---------------- caret (lerped every frame) ---------------- */
const caret = document.createElement('div');
caret.className = 'caret';
const caretPos = { x: 0, y: 0, h: 0, tx: 0, ty: 0, th: 0, init: false };
let typingTimer = 0;

function caretTarget() {
  const m = state.matcher;
  if (!m || m.done) return null;
  const wi = m.activeWord();
  const w = state.wordEls[wi];
  const done = m.progressOf(wi);
  const b = w.kanji ? baseDone(w, done) : done;
  const ref = w.base[0].getBoundingClientRect();
  const host = els.sentence.getBoundingClientRect();
  let x;
  if (b > 0) x = w.base[b - 1].getBoundingClientRect().right;
  else x = w.base[0].getBoundingClientRect().left;
  return { x: x - host.left + 1, y: ref.top - host.top + ref.height * 0.12, h: ref.height * 0.78 };
}

function caretFrame() {
  const t = caretTarget();
  if (t) {
    caretPos.tx = t.x; caretPos.ty = t.y; caretPos.th = t.h;
    if (!caretPos.init) { Object.assign(caretPos, { x: t.x, y: t.y, h: t.h, init: true }); }
    const k = settings.anim.caretSmoothing;
    caretPos.x += (caretPos.tx - caretPos.x) * k;
    caretPos.y += (caretPos.ty - caretPos.y) * k;
    caretPos.h += (caretPos.th - caretPos.h) * k;
    caret.style.transform = `translate3d(${caretPos.x}px, ${caretPos.y}px, 0)`;
    caret.style.height = caretPos.h + 'px';
    caret.style.opacity = '';
  } else caret.style.opacity = '0';
  requestAnimationFrame(caretFrame);
}

/* ---------------- kanji ↔ reading alignment ---------------- */
const KANA = /[぀-ヿー]/;

/**
 * Split a word into segments mapping base characters to kana counts, e.g.
 * 行きます/いきます → [行:1, き:1, ま:1, す:1]; 学校/がっこう → [学:2, 校:2].
 * `w.split` (kana counts per kanji) overrides compound splits that can't be inferred.
 * Returns [{ b0, b1, end }] where `end` = cumulative kana count at segment end.
 */
function alignWord(w) {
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
function baseDone(w, n) {
  let b = 0;
  for (const sg of w.segs) if (sg.end <= n) b = sg.b1;
  return b;
}

/* ---------------- rendering ---------------- */
function charSpans(text) {
  return [...text].map((ch) => {
    const s = document.createElement('span');
    s.className = 'c';
    s.textContent = ch;
    return s;
  });
}

function renderSentence() {
  const s = SENTENCES[state.idx];
  state.matcher = new Matcher(s.words);
  state.wordHadError = false;
  state.errBuf = '';
  state.keys = '';
  softKeys?.forget();
  els.sentence.innerHTML = '';
  state.wordEls = s.words.map((w) => {
    const root = document.createElement('span');
    root.className = 'w' + (w.particle ? ' particle' : '') + (w.punct ? ' punct' : '');
    const kanji = !w.punct && w.kana && w.jp !== w.kana;
    const rt = document.createElement('span');
    rt.className = 'rt' + (kanji ? '' : ' ghost');
    const rtSpans = kanji ? charSpans(w.kana) : [];
    rt.append(...(kanji ? rtSpans : charSpans('　')));
    const base = document.createElement('span');
    base.className = 'base';
    const baseSpans = charSpans(w.jp);
    base.append(...baseSpans);
    const ro = document.createElement('span');
    ro.className = 'ro' + (w.punct || !w.kana ? ' ghost' : '');
    ro.textContent = '\u00a0';
    root.append(rt, base, ro);
    els.sentence.append(root);
    return { root, rt: rtSpans, base: baseSpans, ro, kanji, punct: !!w.punct, segs: kanji ? alignWord(w) : null };
  });
  els.sentence.append(caret);
  caret.classList.remove('err');
  caretPos.init = false;
  els.english.textContent = s.en;
  renderDots();
  refresh();
}

function renderDots() {
  els.dots.innerHTML = '';
  SENTENCES.forEach((_, i) => {
    const d = document.createElement('span');
    d.className = 'dot' + (i < state.idx ? ' done' : i === state.idx ? ' now' : '');
    els.dots.append(d);
  });
}

/** Sync classes with matcher state (cheap; called on every key). */
function refresh() {
  const m = state.matcher;
  const active = m.activeWord();
  state.wordEls.forEach((w, wi) => {
    const done = m.wordComplete(wi);
    w.root.classList.toggle('done', done);
    w.root.classList.toggle('active', wi === active);
    if (w.punct) return;
    const n = m.progressOf(wi);
    if (w.kanji) {
      w.rt.forEach((c, i) => c.classList.toggle('on', i < n || done));
      const b = baseDone(w, n);
      w.base.forEach((c, i) => c.classList.toggle('on', i < b || done));
    } else w.base.forEach((c, i) => c.classList.toggle('on', i < n || done));
  });
  renderHint();
}

function renderHint() {
  const m = state.matcher;
  const wi = m.activeWord();
  state.wordEls.forEach((w, i) => {
    if (w.punct) return;
    const h = m.hintFor(i);
    const err = i === wi && state.errBuf ? `<span class="err">${state.errBuf}</span>` : '';
    w.ro.innerHTML = `<span class="typed">${h.typed}</span>${err}<span class="rest">${h.rest}</span>`;
    w.root.classList.toggle('has-err', !!err);
    w.ro.classList.toggle('now', i === wi);
  });
}

function updateStats() {
  const mins = state.startTime ? (performance.now() - state.startTime) / 60000 : 0;
  const wpm = mins > 0.02 ? Math.round(state.correct / 5 / mins) : 0;
  const acc = state.correct + state.wrong ? Math.round((state.correct / (state.correct + state.wrong)) * 100) : 100;
  els.wpm.textContent = wpm;
  els.acc.textContent = acc;
  els.combo.textContent = state.combo;
}

/* ---------------- juice ---------------- */
const A = () => settings.anim;

function popChars(spans) {
  gsap.fromTo(spans,
    { scale: A().kanaPopScale, y: -6 },
    { scale: 1, y: 0, duration: A().kanaPopDuration, ease: A().kanaEase, overwrite: 'auto', stagger: 0.02 });
}

function popWord(w) {
  const targets = w.base;
  gsap.fromTo(targets,
    { scale: A().wordPopScale, textShadow: `0 0 ${A().glow}px ${settings.theme.accent}` },
    { scale: 1, textShadow: '0 0 0px rgba(0,0,0,0)', duration: A().wordDuration, ease: A().wordEase, overwrite: 'auto', stagger: 0.03 });
  if (w.kanji) {
    gsap.fromTo(targets, { y: 10, opacity: 0.4 }, { y: 0, opacity: 1, duration: A().wordDuration * 0.6, ease: 'power3.out' });
  }
}

function shake(el, amt = A().shakeAmount) {
  gsap.fromTo(el, { x: 0 }, {
    keyframes: [{ x: -amt }, { x: amt * 0.8 }, { x: -amt * 0.5 }, { x: amt * 0.25 }, { x: 0 }],
    duration: 0.32, ease: 'power1.out', overwrite: 'auto',
  });
}

function screenKick(power = 1) {
  const a = A().screenShake * power;
  if (!a) return;
  gsap.fromTo(els.card, { y: 0 }, { keyframes: [{ y: a }, { y: -a * 0.4 }, { y: 0 }], duration: 0.28, ease: 'power2.out' });
}

function bumpCombo() {
  gsap.fromTo(els.comboWrap, { scale: 1.5 }, { scale: 1, duration: 0.45, ease: 'back.out(3)', overwrite: 'auto' });
}

function caretRect() {
  const r = els.sentence.getBoundingClientRect();
  return { left: r.left + caretPos.x - 2, top: r.top + caretPos.y, width: 4, height: caretPos.h };
}

/* ---------------- input ---------------- */
const TYPABLE = /^[a-zA-Z'\-]$/;

/** Feed one key. Returns false if the key was dropped (not stored in keys/errBuf). */
function onType(ch) {
  if (state.transitioning || !TYPABLE.test(ch)) return false;
  const m = state.matcher;
  let stored = true;
  if (!state.startTime) state.startTime = performance.now();
  const activeBefore = m.activeWord();
  // pending wrong letters: everything typed is wrong until backspaced
  const events = state.errBuf ? [{ type: 'reject' }] : m.feed(ch);
  let rejected = false;
  let finishedSentence = false;

  for (const e of events) {
    if (e.type === 'reject') rejected = true;
    if (e.type === 'unit') {
      const w = state.wordEls[e.unit.wordIndex];
      if (w.kanji) {
        popChars(w.rt.slice(e.unit.charStart, e.unit.charEnd));
        const b0 = baseDone(w, e.unit.charStart), b1 = baseDone(w, e.unit.charEnd);
        if (b1 > b0) popChars(w.base.slice(b0, b1));
      } else popChars(w.base.slice(e.unit.charStart, e.unit.charEnd));
      sfx.blip(state.combo);
    }
    if (e.type === 'word') {
      const w = state.wordEls[e.wordIndex];
      refresh();
      popWord(w);
      if (!state.wordHadError) { state.combo++; bumpCombo(); }
      state.wordHadError = false;
      sfx.chime(state.combo);
      burst(w.root.getBoundingClientRect(), { count: settings.particles.perWord });
      screenKick(0.5);
      // punctuation right after this word pops too
      const nextW = state.wordEls[e.wordIndex + 1];
      if (nextW?.punct) setTimeout(() => popWord(nextW), 90);
    }
    if (e.type === 'done') finishedSentence = true;
  }

  if (rejected) {
    if (state.errBuf.length < 12) state.errBuf += ch;
    else stored = false;
    caret.classList.add('err');
    state.wrong++;
    state.combo = 0;
    state.wordHadError = true;
    sfx.error();
    const w = state.wordEls[activeBefore];
    if (w) {
      shake(w.root);
      w.root.animate(
        [{ filter: 'drop-shadow(0 0 0 transparent)', color: 'var(--err)' }, { filter: 'none', color: '' }],
        { duration: 380, easing: 'ease-out' },
      );
    }
  } else {
    state.keys += ch;
    state.correct++;
    sfx.key();
    if (settings.particles.perKey > 0) {
      burst(caretRect(), { count: settings.particles.perKey, power: 0.35, spread: 'up' });
    }
  }

  caret.classList.add('typing');
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => caret.classList.remove('typing'), 600);

  refresh();
  updateStats();
  if (finishedSentence) completeSentence();
  return stored;
}

/** Delete the last letter: wrong letters first, then correct ones. */
function backspace() {
  if (state.transitioning) return;
  if (state.errBuf) {
    state.errBuf = state.errBuf.slice(0, -1);
    if (!state.errBuf) caret.classList.remove('err');
    sfx.key();
    refresh();
  } else if (state.keys) {
    undoKey();
    sfx.key();
  }
}

/** Remove the last correct key by replaying the rest into a fresh matcher. */
function undoKey() {
  state.keys = state.keys.slice(0, -1);
  const m = new Matcher(SENTENCES[state.idx].words);
  for (const ch of state.keys) m.feed(ch);
  state.matcher = m;
  state.wordHadError = true; // a corrected word doesn't count toward the combo
  refresh();
}

function completeSentence() {
  state.transitioning = true;
  sfx.chord(state.combo);
  const r = els.sentence.getBoundingClientRect();
  burst(r, { count: settings.particles.perSentence, power: 1.5 });
  screenKick(1.4);

  const a = A();
  gsap.timeline({ delay: 0.45 })
    .to(els.card, { y: -40, opacity: 0, filter: 'blur(8px)', duration: a.sentenceOutDuration, ease: 'power2.in' })
    .add(() => {
      state.idx = (state.idx + 1) % SENTENCES.length;
      renderSentence();
    })
    .fromTo(els.card,
      { y: 40, opacity: 0, filter: 'blur(8px)' },
      { y: 0, opacity: 1, filter: 'blur(0px)', duration: a.sentenceInDuration, ease: a.sentenceEase })
    .add(() => { state.transitioning = false; }, `-=${a.sentenceInDuration * 0.7}`);
}

function gotoSentence(i) {
  if (state.transitioning) return;
  state.transitioning = true;
  gsap.timeline()
    .to(els.card, { opacity: 0, x: -30, duration: 0.2, ease: 'power2.in' })
    .add(() => { state.idx = (i + SENTENCES.length) % SENTENCES.length; renderSentence(); })
    .fromTo(els.card, { opacity: 0, x: 30 }, { opacity: 1, x: 0, duration: 0.45, ease: 'expo.out' })
    .add(() => { state.transitioning = false; });
}

function setMuted(m) {
  settings.sound.muted = m;
  els.mute.classList.toggle('off', m);
  save();
}

addEventListener('keydown', (e) => {
  if (e.target.closest?.('.tp-wrap')) return; // typing inside the tweak panel
  sfx.unlock();

  if (e.key === '`') { e.preventDefault(); togglePanel(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') { e.preventDefault(); setMuted(!settings.sound.muted); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Tab') { e.preventDefault(); gotoSentence(state.idx + 1); return; }
  if (e.key === 'Escape') { e.preventDefault(); gotoSentence(state.idx); return; }
  // On-screen keyboards type into the hidden input; softkeys.js reads its value instead.
  if (e.target === els.kb) return;
  if (state.transitioning) return;
  if (e.key === 'Backspace') {
    e.preventDefault();
    backspace();
    return;
  }
  if (e.key.length === 1 && TYPABLE.test(e.key)) {
    e.preventDefault();
    if (!e.repeat) onType(e.key);
  }
});

/* ---------------- phones & tablets ---------------- */
softKeys = initSoftKeys(els.kb, { type: onType, backspace });

const touchUI = matchMedia('(hover: none) and (pointer: coarse)');
let lastPointer = 'mouse';
addEventListener('pointerdown', (e) => { lastPointer = e.pointerType; }, true);

// Tapping the stage focuses the hidden input, which opens the keyboard. iOS only opens it when
// focus() runs inside the tap's own handler, and it only sends click events to elements that
// look tappable, so the listener sits on the stage itself (see .stage cursor in style.css).
els.stage.addEventListener('click', () => {
  if (!touchUI.matches && lastPointer !== 'touch') return;
  sfx.unlock();
  els.kb.focus({ preventScroll: true });
});
els.kb.addEventListener('focus', () => document.documentElement.classList.add('kb-on'));
els.kb.addEventListener('blur', () => document.documentElement.classList.remove('kb-on'));

// Footer buttons: never take focus, so the on-screen keyboard stays open when they're tapped.
function onButton(el, fn) {
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('click', () => {
    const typing = document.activeElement === els.kb;
    sfx.unlock();
    fn();
    if (typing) els.kb.focus({ preventScroll: true });
  });
}
onButton(els.mute, () => setMuted(!settings.sound.muted));
onButton(els.skip, () => gotoSentence(state.idx + 1));
onButton(els.restart, () => gotoSentence(state.idx));
onButton(els.panelBtn, () => togglePanel());

// Keep the layout inside the part of the screen the keyboard doesn't cover (iOS doesn't resize
// the page for the keyboard; it only shrinks the visual viewport).
const vv = window.visualViewport;
function syncViewport() {
  const r = document.documentElement.style;
  r.setProperty('--vv-top', (vv ? vv.offsetTop : 0) + 'px');
  r.setProperty('--vv-h', (vv ? vv.height : innerHeight) + 'px');
}
vv?.addEventListener('resize', syncViewport);
vv?.addEventListener('scroll', syncViewport);
addEventListener('resize', syncViewport);
syncViewport();

/* ---------------- boot ---------------- */
applyTheme();
initPanel();
setMuted(settings.sound.muted);
document.fonts.ready.then(() => { caretPos.init = false; });
renderSentence();
requestAnimationFrame(caretFrame);
gsap.from(els.card, { y: 30, opacity: 0, filter: 'blur(10px)', duration: 1, ease: 'expo.out' });
setInterval(updateStats, 1000);
if (import.meta.env.DEV) window.__jt = { captureStream: sfx.captureStream };
