// Sound (synthesised with Web Audio, no files) and visual effects.
let ctx = null;
let enabled = true;
export function setSound(on) { enabled = on; }

function ac() {
  if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
// iOS only allows audio after a user gesture: unlock on the first tap.
export function unlockAudio() { const c = ac(); if (!c) return; const b = c.createBuffer(1, 1, 22050); const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); }

function tone(freq, dur, { type = 'sine', at = 0, vol = 0.14, slide = 0 } = {}) {
  if (!enabled) return;
  const c = ac(); if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
export const sfx = {
  tap: () => tone(520, 0.04, { type: 'triangle', vol: 0.05 }),
  correct: () => { tone(660, 0.09, { type: 'triangle' }); tone(990, 0.16, { type: 'triangle', at: 0.08 }); },
  wrong: () => tone(220, 0.28, { type: 'sawtooth', vol: 0.06, slide: -90 }),
  combo: () => [784, 988, 1175].forEach((f, i) => tone(f, 0.08, { type: 'square', vol: 0.05, at: i * 0.05 })),
  level: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.22, { type: 'triangle', at: i * 0.09 })),
  badge: () => [1319, 1568, 2093].forEach((f, i) => tone(f, 0.25, { type: 'sine', vol: 0.1, at: i * 0.07 })),
  hit: () => { tone(160, 0.18, { type: 'square', vol: 0.08, slide: -100 }); tone(90, 0.25, { type: 'sine', vol: 0.12, at: 0.02 }); },
  hurt: () => tone(300, 0.35, { type: 'sawtooth', vol: 0.07, slide: -200 }),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.2, { type: 'triangle', at: i * 0.12 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.1, at: i * 0.18 })),
  tick: () => tone(1200, 0.03, { type: 'square', vol: 0.03 }),
};

const COLORS = ['#7c5cff', '#22d3ee', '#34d399', '#fbbf24', '#f472b6', '#fb923c'];
export function confetti(n = 70) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = document.createElement('div');
  layer.className = 'confetti';
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + 'vw';
    p.style.background = COLORS[i % COLORS.length];
    p.style.animationDelay = Math.random() * 0.4 + 's';
    p.style.animationDuration = 1.6 + Math.random() * 1.2 + 's';
    p.style.setProperty('--dx', (Math.random() * 2 - 1) * 30 + 'vw');
    p.style.setProperty('--rot', Math.random() * 720 + 'deg');
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 3200);
}

export function floater(text, anchor, cls = '') {
  const el = document.createElement('div');
  el.className = 'floater ' + cls;
  el.textContent = text;
  const r = anchor?.getBoundingClientRect?.();
  el.style.left = (r ? r.left + r.width / 2 : innerWidth / 2) + 'px';
  el.style.top = (r ? r.top : innerHeight / 2) + 'px';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1200);
}

let toastTimer = null;
export function toast(html, ms = 2600) {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
  el.innerHTML = html;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
