// All sound is synthesized with Web Audio — no asset files.
import { settings } from './settings.js';

let ctx = null;
let master = null;
let out = null; // final node before the speakers
let noiseBuf = null;

// Major pentatonic, C5 upward — every combination sounds pleasant.
const PENTA = [0, 2, 4, 7, 9];
const BASE_FREQ = 523.25;

function noteFreq(step) {
  const oct = Math.floor(step / PENTA.length);
  const deg = PENTA[((step % PENTA.length) + PENTA.length) % PENTA.length];
  return BASE_FREQ * Math.pow(2, oct + deg / 12);
}

export function unlock() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  ctx = new AudioContext({ latencyHint: 'interactive' });
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master = ctx.createGain();
  master.connect(comp).connect(ctx.destination);
  out = comp;

  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

function ready() {
  if (!ctx || settings.sound.muted) return false;
  master.gain.value = settings.sound.volume;
  return true;
}

function env(gain, t, attack, peak, decay) {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

/** Soft "thock" mechanical key: filtered noise transient + low sine body. */
export function key() {
  if (!ready()) return;
  const s = settings.sound;
  const t = ctx.currentTime;
  const v = 1 + (Math.random() * 2 - 1) * s.keyVariance;

  const n = ctx.createBufferSource();
  n.buffer = noiseBuf;
  n.playbackRate.value = v;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 2400 * s.keyPitch * v;
  bp.Q.value = 1.2;
  const ng = ctx.createGain();
  env(ng, t, 0.001, 0.5 * s.keyVolume, 0.035);
  n.connect(bp).connect(ng).connect(master);
  n.start(t);
  n.stop(t + 0.06);

  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(320 * s.keyPitch * v, t);
  o.frequency.exponentialRampToValueAtTime(140 * s.keyPitch, t + 0.05);
  const og = ctx.createGain();
  env(og, t, 0.002, 0.6 * s.keyVolume, 0.06);
  o.connect(og).connect(master);
  o.start(t);
  o.stop(t + 0.09);
}

/** Tiny tick when a kana forms. */
export function blip(step = 0) {
  if (!ready()) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.value = noteFreq(step + 5) ;
  const g = ctx.createGain();
  env(g, t, 0.003, 0.08 * settings.sound.chimeVolume, 0.08);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.12);
}

function bell(freq, t, vol, decay = 0.6) {
  const o = ctx.createOscillator();
  o.type = 'triangle';
  o.frequency.value = freq;
  const o2 = ctx.createOscillator();
  o2.type = 'sine';
  o2.frequency.value = freq * 2.01; // shimmer partial
  const g = ctx.createGain();
  const g2 = ctx.createGain();
  env(g, t, 0.005, vol, decay);
  env(g2, t, 0.005, vol * 0.3, decay * 0.6);
  o.connect(g).connect(master);
  o2.connect(g2).connect(master);
  o.start(t);
  o2.start(t);
  o.stop(t + decay + 0.05);
  o2.stop(t + decay + 0.05);
}

/** Word complete chime — climbs the scale with combo. */
export function chime(combo = 0) {
  if (!ready()) return;
  const step = Math.min(combo * settings.sound.comboPitchStep, 14);
  bell(noteFreq(step), ctx.currentTime, 0.35 * settings.sound.chimeVolume);
}

/** Sentence complete: rolled arpeggio. */
export function chord(combo = 0) {
  if (!ready()) return;
  const t = ctx.currentTime;
  const root = Math.min(Math.floor(combo / 3), 5);
  [0, 2, 4, 5, 7].forEach((s, i) => bell(noteFreq(root + s), t + i * 0.055, 0.3 * settings.sound.chimeVolume, 1.1));
}

/** Wrong key: muted low thud. */
export function error() {
  if (!ready()) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = 'square';
  o.frequency.setValueAtTime(130, t);
  o.frequency.exponentialRampToValueAtTime(70, t + 0.12);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 500;
  const g = ctx.createGain();
  env(g, t, 0.003, 0.25 * settings.sound.errorVolume, 0.13);
  o.connect(lp).connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.18);
}

/** Tap the final mix as a MediaStream (used to record demo videos). */
export function captureStream() {
  unlock();
  const dest = ctx.createMediaStreamDestination();
  out.connect(dest);
  return dest.stream;
}
