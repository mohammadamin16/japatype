// Every tunable knob for the feel of the app lives here.
// The Tweakpane panel (press `) edits this object live and persists it.

export const DEFAULTS = {
  theme: {
    accent: '#ff7aa8',
    accent2: '#ffd27a',
    bg: '#14101a',
    text: '#f4eef7',
    fontSize: 64,
  },
  anim: {
    speed: 1, // global time scale for all GSAP tweens
    kanaPopScale: 1.35,
    kanaPopDuration: 0.35,
    kanaEase: 'back.out(3)',
    wordPopScale: 1.18,
    wordDuration: 0.55,
    wordEase: 'elastic.out(1, 0.45)',
    glow: 26,
    shakeAmount: 9,
    caretSmoothing: 0.28, // 0..1, how fast the caret glides
    sentenceOutDuration: 0.5,
    sentenceInDuration: 0.7,
    sentenceEase: 'expo.out',
    screenShake: 4,
  },
  particles: {
    enabled: true,
    perWord: 34,
    perSentence: 140,
    perKey: 3,
    speed: 7,
    gravity: 0.22,
    drag: 0.965,
    life: 1.1,
    size: 7,
    petals: 0.55, // fraction of particles that are petals vs sparkles
    spin: 0.18,
  },
  learn: {
    newPerDay: 15, // new words a day (session.js); up to twice that when every answer is right
    allHelp: false, // debug: draw every kind of help on every word
  },
  sound: {
    muted: false,
    volume: 0.6,
    keyVolume: 0.55,
    keyPitch: 1,
    keyVariance: 0.06,
    chimeVolume: 0.5,
    comboPitchStep: 1, // scale steps per combo
    errorVolume: 0.5,
  },
};

const KEY = 'japatype.settings.v1';

function merge(base, over) {
  const out = structuredClone(base);
  if (!over || typeof over !== 'object') return out;
  for (const k of Object.keys(out)) {
    if (over[k] === undefined) continue;
    if (typeof out[k] === 'object' && out[k] !== null) out[k] = merge(out[k], over[k]);
    else if (typeof over[k] === typeof out[k]) out[k] = over[k];
  }
  return out;
}

function load() {
  try {
    return merge(DEFAULTS, JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const settings = load();

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable: settings just won't persist */
  }
}

export function reset() {
  const fresh = structuredClone(DEFAULTS);
  for (const k of Object.keys(fresh)) Object.assign(settings[k], fresh[k]);
  save();
}

export const EASES = {
  'back.out(1.7)': 'back.out(1.7)',
  'back.out(3)': 'back.out(3)',
  'elastic.out(1, 0.3)': 'elastic.out(1, 0.3)',
  'elastic.out(1, 0.45)': 'elastic.out(1, 0.45)',
  'expo.out': 'expo.out',
  'power2.out': 'power2.out',
  'power4.out': 'power4.out',
  'circ.out': 'circ.out',
  'sine.inOut': 'sine.inOut',
  'bounce.out': 'bounce.out',
};
