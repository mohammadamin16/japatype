// Canvas particle system: petals (rotating ellipses) and sparkles (4-point stars).
import { settings } from './settings.js';

const canvas = document.getElementById('fx');
const ctx = canvas.getContext('2d');
let dpr = 1;
const pool = [];

function resize() {
  dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
}
addEventListener('resize', resize);
resize();

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a, b, t) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t));
}

/**
 * Burst from a rect (DOMRect) or point.
 * opts: { count, power (speed mult), spread: 'radial'|'up' }
 */
export function burst(rect, opts = {}) {
  const p = settings.particles;
  if (!p.enabled) return;
  const count = Math.round(opts.count ?? p.perWord);
  const power = opts.power ?? 1;
  const a = hexToRgb(settings.theme.accent);
  const b = hexToRgb(settings.theme.accent2);
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  for (let i = 0; i < count; i++) {
    const ang = opts.spread === 'up'
      ? -Math.PI / 2 + (Math.random() - 0.5) * 1.6
      : Math.random() * Math.PI * 2;
    const sp = p.speed * power * (0.35 + Math.random() * 0.75);
    const petal = Math.random() < p.petals;
    pool.push({
      x: cx + (Math.random() - 0.5) * rect.width * 0.8,
      y: cy + (Math.random() - 0.5) * rect.height * 0.5,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp - (opts.spread === 'up' ? 0 : 1.5 * power),
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * p.spin * 2,
      size: p.size * (0.5 + Math.random() * 0.8) * (petal ? 1 : 0.8),
      life: 0,
      max: p.life * (0.6 + Math.random() * 0.7),
      petal,
      color: mix(a, b, petal ? Math.random() * 0.35 : 0.4 + Math.random() * 0.6),
      wobble: Math.random() * Math.PI * 2,
    });
  }
}

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 16.667, 3); // in 60fps frames, clamped
  last = now;
  const p = settings.particles;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  ctx.globalCompositeOperation = 'lighter';

  const drag = Math.pow(p.drag, dt);
  for (let i = pool.length - 1; i >= 0; i--) {
    const q = pool[i];
    q.life += dt / 60;
    if (q.life >= q.max) {
      pool[i] = pool[pool.length - 1];
      pool.pop();
      continue;
    }
    q.vx *= drag;
    q.vy = q.vy * drag + p.gravity * dt * (q.petal ? 0.55 : 1);
    q.wobble += 0.12 * dt;
    q.x += (q.vx + (q.petal ? Math.sin(q.wobble) * 0.6 : 0)) * dt;
    q.y += q.vy * dt;
    q.rot += q.vr * dt;

    const t = q.life / q.max;
    const alpha = t < 0.1 ? t / 0.1 : 1 - Math.pow((t - 0.1) / 0.9, 2);
    const s = q.size * (q.petal ? 1 : 1 - t * 0.6);
    const [r, g, b] = q.color;

    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.rotate(q.rot);
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    if (q.petal) {
      ctx.scale(1, 0.55 + 0.45 * Math.abs(Math.sin(q.wobble))); // flutter
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.quadraticCurveTo(s * 0.9, 0, 0, s);
      ctx.quadraticCurveTo(-s * 0.9, 0, 0, -s);
      ctx.fill();
    } else {
      ctx.beginPath();
      const w = s * 0.22;
      ctx.moveTo(0, -s);
      ctx.quadraticCurveTo(w, -w, s, 0);
      ctx.quadraticCurveTo(w, w, 0, s);
      ctx.quadraticCurveTo(-w, w, -s, 0);
      ctx.quadraticCurveTo(-w, -w, 0, -s);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
