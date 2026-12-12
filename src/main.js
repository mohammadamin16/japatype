import { gsap } from 'gsap';
import { Matcher } from './romaji.js';
import { SENTENCES } from './sentences.js';
import { settings, save } from './settings.js';
import * as sfx from './audio.js';
import { burst } from './particles.js';
import { initPanel, togglePanel, applyTheme } from './panel.js';
import { initSoftKeys } from './softkeys.js';
import { createRecorder } from './attempts.js';
import { addAttempts, recentAttempts, getStore } from './store.js';
import { createSync } from './sync.js';
import { initSyncPanel } from './syncpanel.js';
import { buildItems, checkSentences, itemIdOf } from './items.js';
import { buildProgress, STAGE_NAMES } from './progress.js';
import { pickNext, helpFor, SESSION_RULES } from './session.js';
import { alignWord, baseDone } from './align.js';

const $ = (id) => document.getElementById(id);
const els = {
  card: $('card'), sentence: $('sentence'), english: $('english'),
  progress: $('progress'), wpm: $('wpm'), acc: $('acc'), combo: $('combo'), comboWrap: $('combo-wrap'), mute: $('mute'),
  kb: $('kb'), skip: $('btn-skip'), restart: $('btn-restart'), panelBtn: $('btn-panel'),
  stage: document.querySelector('.stage'),
};

const state = {
  sentence: null, // the sentence on screen (from sentences.js)
  recent: [], // ids of the sentences shown lately, newest last (session.js avoids repeats)
  help: null, // helpFor(): the help each word is drawn with
  stages: [], // per word index: its stage when the sentence was drawn
  revealed: [], // per word index: hidden help brought back (it stays back for this sentence)
  struggles: [], // per word index: bursts of wrong keys
  peeking: false, // Space held
  matcher: null,
  wordEls: [], // { root, rt: [spans], base: [spans], kanji: bool }
  combo: 0,
  wordHadError: false,
  correct: 0,
  wrong: 0,
  startTime: 0,
  transitioning: true, // until the first sentence is drawn
  errBuf: '', // wrong letters that must be backspaced
  keys: '', // correct keys typed in this sentence (for backspace replay)
};
let softKeys = null; // on-screen keyboard input (softkeys.js), set up below
const recorder = createRecorder(); // how each word was typed, for the progress log (attempts.js)

/* ---------------- what the user knows (progress.js, session.js) ---------------- */
// Rebuilt from the whole attempts log at boot and whenever another device's rows arrive; in
// between, each finished sentence's rows are applied as they're saved.
let progress = buildProgress([]);
let saving = Promise.resolve(); // the last addAttempts(), so a rebuild sees the newest rows

async function rebuildProgress() {
  await saving.catch(() => {});
  const store = await getStore();
  progress = buildProgress(await store.all());
  renderProgress();
}

function nextSentence() {
  const rules = { ...SESSION_RULES, newPerDay: settings.learn.newPerDay };
  return pickNext({ sentences: SENTENCES, progress, now: Date.now(), recent: state.recent, rules }).sentence;
}

/** Header: how many words have been met, and how many are known. */
function renderProgress() {
  const c = progress.counts();
  const met = c.reduce((a, b) => a + b, 0);
  const known = c[3] + c[4];
  els.progress.innerHTML = met
    ? `<span><b>${met}</b> words</span><span><b>${known}</b> known</span>`
    : '<span>Type to begin</span>';
  els.progress.title = STAGE_NAMES.map((n, i) => `${n}: ${c[i]}`).join('\n');
}

/** Does word `wi` have any help hidden right now? */
function hidesHelp(wi) {
  const sh = state.help?.perWord[wi]?.shown;
  return !!sh && (sh.romaji === false || sh.furigana === false);
}

/** Bring back the hidden help of word `wi` for the rest of this sentence; it grades as Again. */
function reveal(wi) {
  const w = state.wordEls[wi];
  if (!w || w.punct || state.revealed[wi] || !hidesHelp(wi)) return;
  state.revealed[wi] = true;
  recorder.peek(wi);
  w.root.classList.add('peek');
}

/** Space held: show the active word's hidden help and the English. */
function setPeeking(on) {
  state.peeking = on;
  els.english.classList.toggle('peek', on);
  const wi = state.matcher?.activeWord() ?? -1;
  if (on) {
    if (hidesHelp(wi)) reveal(wi);
    else if (wi >= 0 && els.english.classList.contains('hide')) recorder.peek(wi);
  }
}

// Help also comes back by itself when the user is stuck: a second burst of wrong keys in a word,
// or a long pause in the middle of a sentence.
const STALL_MS = 6000;
let stallTimer = 0;
function armStall() {
  clearTimeout(stallTimer);
  stallTimer = setTimeout(() => {
    // Only while the user is here: switching tabs or locking the phone isn't being stuck.
    if (state.transitioning || !(state.keys || state.errBuf) || document.hidden || !document.hasFocus()) return;
    reveal(state.matcher.activeWord());
  }, STALL_MS);
}

/** Dev check: the recorder keeps one entry per correct key in state.keys. */
function checkRecorder() {
  if (import.meta.env.DEV && recorder.keyCount !== state.keys.length) {
    console.warn(`JapaType: recorder has ${recorder.keyCount} keys, state.keys has ${state.keys.length}`);
  }
}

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

/* ---------------- rendering ---------------- */
function charSpans(text) {
  return [...text].map((ch) => {
    const s = document.createElement('span');
    s.className = 'c';
    s.textContent = ch;
    return s;
  });
}

function renderSentence(s) {
  state.sentence = s;
  state.help = settings.learn.allHelp ? null : helpFor(s, progress);
  state.stages = s.words.map((_, i) => state.help?.perWord[i]?.stage ?? 0);
  state.revealed = [];
  state.struggles = [];
  clearTimeout(stallTimer);
  state.matcher = new Matcher(s.words);
  state.wordHadError = false;
  state.errBuf = '';
  state.keys = '';
  softKeys?.forget();
  els.sentence.innerHTML = '';
  state.wordEls = s.words.map((w, wi) => {
    const shown = state.help?.perWord[wi]?.shown;
    const root = document.createElement('span');
    root.className = 'w' + (w.particle ? ' particle' : '') + (w.punct ? ' punct' : '');
    const kanji = !w.punct && w.kana && w.jp !== w.kana;
    const rt = document.createElement('span');
    rt.className = 'rt' + (kanji ? '' : ' ghost') + (kanji && shown?.furigana === false ? ' hide' : '');
    const rtSpans = kanji ? charSpans(w.kana) : [];
    rt.append(...(kanji ? rtSpans : charSpans('　')));
    const base = document.createElement('span');
    base.className = 'base';
    const baseSpans = charSpans(w.jp);
    base.append(...baseSpans);
    const ro = document.createElement('span');
    ro.className = 'ro' + (w.punct || !w.kana ? ' ghost' : '') + (shown?.romaji === false ? ' hide' : '');
    ro.textContent = '\u00a0';
    root.append(rt, base, ro);
    els.sentence.append(root);
    return { root, rt: rtSpans, base: baseSpans, ro, kanji, punct: !!w.punct, segs: kanji ? alignWord(w) : null };
  });
  // Help is hidden per word by its stage (session.js helpFor); typed letters and kana still show.
  const english = state.help ? state.help.english : true;
  recorder.start(s, state.wordEls.map((w, wi) => (w.punct ? null
    : state.help?.perWord[wi]?.shown ?? { furigana: w.kanji ? true : null, romaji: true, english: true })), state.stages);
  els.sentence.append(caret);
  caret.classList.remove('err');
  caretPos.init = false;
  els.english.textContent = s.en;
  els.english.classList.toggle('hide', !english);
  els.english.classList.toggle('peek', state.peeking);
  renderProgress();
  refresh();
}

/** After a sentence: a small label over each word whose help changed. */
function showStageChanges(before) {
  const LABEL = ['help back', 'romaji off', 'furigana off', 'English off', 'mastered'];
  state.sentence.words.forEach((w, wi) => {
    const id = state.help?.perWord[wi] && itemIdOf(w);
    if (!id) return;
    const now = progress.stageOf(id);
    if (now === before[wi]) return;
    const kanji = state.wordEls[wi].kanji;
    // Words without kanji have no furigana to lose, so say what actually changes for them.
    const text = now < before[wi] ? LABEL[0] : now === 2 && !kanji ? 'level up' : LABEL[now];
    const tag = document.createElement('span');
    tag.className = 'levelup' + (now < before[wi] ? ' down' : '');
    tag.textContent = text;
    state.wordEls[wi].root.append(tag);
    gsap.fromTo(tag, { y: 6, opacity: 0 }, { y: -14, opacity: 1, duration: 0.5, ease: 'back.out(2)' });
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
  const burstStart = !state.errBuf; // a wrong key now starts a new burst of errors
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
    recorder.reject(m, burstStart);
    if (burstStart) {
      const wi = m.activeWord();
      state.struggles[wi] = (state.struggles[wi] || 0) + 1;
      if (state.struggles[wi] >= 2) reveal(wi);
    }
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
    recorder.accept(m);
    checkRecorder();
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
  else armStall();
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
  recorder.undo();
  checkRecorder();
  const m = new Matcher(state.sentence.words);
  for (const ch of state.keys) m.feed(ch);
  state.matcher = m;
  state.wordHadError = true; // a corrected word doesn't count toward the combo
  refresh();
}

function completeSentence() {
  state.transitioning = true;
  clearTimeout(stallTimer);
  const rows = recorder.finish();
  for (const row of rows) progress.apply(row);
  saving = addAttempts(rows).then(() => sync.syncNow());
  showStageChanges(state.stages);
  state.recent = [...state.recent, state.sentence.id].slice(-20);
  sfx.chord(state.combo);
  const r = els.sentence.getBoundingClientRect();
  burst(r, { count: settings.particles.perSentence, power: 1.5 });
  screenKick(1.4);

  const a = A();
  gsap.timeline({ delay: 0.45 })
    .to(els.card, { y: -40, opacity: 0, filter: 'blur(8px)', duration: a.sentenceOutDuration, ease: 'power2.in' })
    .add(() => renderSentence(nextSentence()))
    .fromTo(els.card,
      { y: 40, opacity: 0, filter: 'blur(8px)' },
      { y: 0, opacity: 1, filter: 'blur(0px)', duration: a.sentenceInDuration, ease: a.sentenceEase })
    .add(() => { state.transitioning = false; recorder.ready(); }, `-=${a.sentenceInDuration * 0.7}`);
}

/** Skip (Tab) or restart (Esc): drop the words typed so far and note that the sentence was left. */
function leaveSentence(reason) {
  if (state.transitioning || !state.sentence) return;
  state.transitioning = true;
  clearTimeout(stallTimer);
  const left = recorder.abandon(reason);
  if (left) saving = addAttempts([left]);
  if (reason === 'skip') state.recent = [...state.recent, state.sentence.id].slice(-20);
  const next = reason === 'skip' ? nextSentence() : state.sentence;
  gsap.timeline()
    .to(els.card, { opacity: 0, x: -30, duration: 0.2, ease: 'power2.in' })
    .add(() => renderSentence(next))
    .fromTo(els.card, { opacity: 0, x: 30 }, { opacity: 1, x: 0, duration: 0.45, ease: 'expo.out' })
    .add(() => { state.transitioning = false; recorder.ready(); });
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
  if (e.key === 'Tab') { e.preventDefault(); leaveSentence('skip'); return; }
  if (e.key === 'Escape') { e.preventDefault(); leaveSentence('restart'); return; }
  // On-screen keyboards type into the hidden input; softkeys.js reads its value instead.
  if (e.target === els.kb) return;
  // Hold Space to see the active word's hidden help (it then counts as not known).
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat && !state.transitioning) setPeeking(true); return; }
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

addEventListener('keyup', (e) => { if (e.key === ' ' && state.peeking) setPeeking(false); });
addEventListener('blur', () => {
  clearTimeout(stallTimer);
  if (state.peeking) setPeeking(false);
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
onButton(els.skip, () => leaveSentence('skip'));
onButton(els.restart, () => leaveSentence('restart'));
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

/* ---------------- sync (TODO.md Phase 2) ---------------- */
let showSyncStatus = () => {};
const sync = createSync({ store: getStore(), onStatus: (s) => showSyncStatus(s), onRows: () => rebuildProgress() });
addEventListener('online', () => sync.syncNow());
// Phones may close a hidden tab without warning, so send what's waiting as the page hides.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { clearTimeout(stallTimer); sync.flush(); }
  else sync.syncNow(); // back to the tab: fetch what the other devices typed meanwhile
});

/* ---------------- boot ---------------- */
applyTheme();
const pane = initPanel();
initSyncPanel(pane, sync).then((show) => { showSyncStatus = show; sync.syncNow(); });
setMuted(settings.sound.muted);
document.fonts.ready.then(() => { caretPos.init = false; });
requestAnimationFrame(caretFrame);
// The first sentence depends on what the user knows, so it waits for the log (or its failure).
rebuildProgress().catch((err) => console.warn('JapaType: progress unreadable', err)).finally(() => {
  renderSentence(nextSentence());
  state.transitioning = false;
  recorder.ready();
  gsap.from(els.card, { y: 30, opacity: 0, filter: 'blur(10px)', duration: 1, ease: 'expo.out' });
});
setInterval(updateStats, 1000);
if (import.meta.env.DEV) {
  // await __jt.attempts() lists the latest progress rows; __jt.items() lists the tracked words.
  // __jt.sync.status shows the sync state; await __jt.sync.syncNow() syncs.
  // __jt.progress.get('w:水') shows a word's card; __jt.progress.counts() the words per stage.
  window.__jt = { captureStream: sfx.captureStream, attempts: recentAttempts, items: buildItems, sync,
    get progress() { return progress; }, get state() { return state; } };
  const problems = checkSentences();
  if (problems.length) console.warn('JapaType: problems in sentences.js\n' + problems.join('\n'));
}
