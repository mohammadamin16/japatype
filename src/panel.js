// Live tweak panel (press `). Every knob in settings.js is exposed here.
import { Pane } from 'tweakpane';
import { gsap } from 'gsap';
import { settings, save, reset, EASES } from './settings.js';
import * as sfx from './audio.js';
import { burst } from './particles.js';

let wrap;
let pane;

export function applyTheme() {
  const t = settings.theme;
  const r = document.documentElement.style;
  r.setProperty('--accent', t.accent);
  r.setProperty('--accent2', t.accent2);
  r.setProperty('--bg', t.bg);
  r.setProperty('--text', t.text);
  r.setProperty('--fs', t.fontSize + 'px');
  gsap.globalTimeline.timeScale(settings.anim.speed);
}

export function togglePanel() {
  wrap.classList.toggle('hidden');
}

export function initPanel() {
  wrap = document.createElement('div');
  wrap.className = 'tp-wrap hidden';
  document.body.append(wrap);
  pane = new Pane({ container: wrap, title: 'Tweak the feel' });

  const learn = pane.addFolder({ title: 'Learning' });
  learn.addBinding(settings.learn, 'newPerDay', { label: 'new words/day', min: 0, max: 60, step: 1 });
  learn.addBinding(settings.learn, 'allHelp', { label: 'always all help' });

  const theme = pane.addFolder({ title: 'Theme' });
  theme.addBinding(settings.theme, 'accent');
  theme.addBinding(settings.theme, 'accent2', { label: 'accent 2' });
  theme.addBinding(settings.theme, 'bg', { label: 'background' });
  theme.addBinding(settings.theme, 'text');
  theme.addBinding(settings.theme, 'fontSize', { label: 'font size', min: 32, max: 110, step: 1 });

  const anim = pane.addFolder({ title: 'Animation' });
  const a = settings.anim;
  anim.addBinding(a, 'speed', { label: 'global speed', min: 0.25, max: 3, step: 0.05 });
  anim.addBinding(a, 'caretSmoothing', { label: 'caret glide', min: 0.05, max: 1, step: 0.01 });
  anim.addBlade({ view: 'separator' });
  anim.addBinding(a, 'kanaPopScale', { label: 'kana pop', min: 1, max: 2.2, step: 0.01 });
  anim.addBinding(a, 'kanaPopDuration', { label: 'kana time', min: 0.05, max: 1.2, step: 0.01 });
  anim.addBinding(a, 'kanaEase', { label: 'kana ease', options: EASES });
  anim.addBlade({ view: 'separator' });
  anim.addBinding(a, 'wordPopScale', { label: 'word pop', min: 1, max: 1.8, step: 0.01 });
  anim.addBinding(a, 'wordDuration', { label: 'word time', min: 0.1, max: 2, step: 0.01 });
  anim.addBinding(a, 'wordEase', { label: 'word ease', options: EASES });
  anim.addBinding(a, 'glow', { min: 0, max: 80, step: 1 });
  anim.addBlade({ view: 'separator' });
  anim.addBinding(a, 'shakeAmount', { label: 'error shake', min: 0, max: 30, step: 0.5 });
  anim.addBinding(a, 'screenShake', { label: 'screen kick', min: 0, max: 20, step: 0.5 });
  anim.addBinding(a, 'sentenceOutDuration', { label: 'out time', min: 0.1, max: 2, step: 0.01 });
  anim.addBinding(a, 'sentenceInDuration', { label: 'in time', min: 0.1, max: 2, step: 0.01 });
  anim.addBinding(a, 'sentenceEase', { label: 'in ease', options: EASES });

  const p = pane.addFolder({ title: 'Particles' });
  const pp = settings.particles;
  p.addBinding(pp, 'enabled');
  p.addBinding(pp, 'perWord', { label: 'per word', min: 0, max: 200, step: 1 });
  p.addBinding(pp, 'perSentence', { label: 'per sentence', min: 0, max: 600, step: 1 });
  p.addBinding(pp, 'perKey', { label: 'per key', min: 0, max: 20, step: 1 });
  p.addBinding(pp, 'speed', { min: 1, max: 20, step: 0.1 });
  p.addBinding(pp, 'gravity', { min: -0.3, max: 1, step: 0.01 });
  p.addBinding(pp, 'drag', { min: 0.85, max: 1, step: 0.001 });
  p.addBinding(pp, 'life', { min: 0.2, max: 4, step: 0.05 });
  p.addBinding(pp, 'size', { min: 2, max: 24, step: 0.5 });
  p.addBinding(pp, 'petals', { label: 'petal ratio', min: 0, max: 1, step: 0.01 });
  p.addBinding(pp, 'spin', { min: 0, max: 0.6, step: 0.01 });
  p.addButton({ title: 'Preview burst' }).on('click', () => {
    const r = document.getElementById('sentence').getBoundingClientRect();
    burst(r, { count: pp.perWord, power: 1 });
  });

  const s = pane.addFolder({ title: 'Sound', expanded: false });
  const ss = settings.sound;
  s.addBinding(ss, 'muted');
  s.addBinding(ss, 'volume', { min: 0, max: 1, step: 0.01 });
  s.addBinding(ss, 'keyVolume', { label: 'key vol', min: 0, max: 1.5, step: 0.01 });
  s.addBinding(ss, 'keyPitch', { label: 'key pitch', min: 0.4, max: 2.5, step: 0.01 });
  s.addBinding(ss, 'keyVariance', { label: 'key variance', min: 0, max: 0.3, step: 0.005 });
  s.addBinding(ss, 'chimeVolume', { label: 'chime vol', min: 0, max: 1.5, step: 0.01 });
  s.addBinding(ss, 'comboPitchStep', { label: 'combo climb', min: 0, max: 3, step: 1 });
  s.addBinding(ss, 'errorVolume', { label: 'error vol', min: 0, max: 1.5, step: 0.01 });
  s.addButton({ title: 'Preview sounds' }).on('click', () => {
    sfx.unlock();
    sfx.key();
    setTimeout(() => sfx.chime(2), 150);
    setTimeout(() => sfx.chord(3), 450);
  });

  pane.addBlade({ view: 'separator' });
  pane.addButton({ title: 'Reset to defaults' }).on('click', () => {
    reset();
    pane.refresh();
    applyTheme();
  });

  pane.on('change', () => {
    applyTheme();
    document.getElementById('mute').classList.toggle('off', settings.sound.muted);
    save();
  });
  return pane;
}
