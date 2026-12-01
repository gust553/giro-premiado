// Roleta em <canvas>: fatias com brilho, aro com lâmpadas animadas e giro ocioso
const TAU = Math.PI * 2;

class Wheel {
  constructor(canvas, { onTick } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.prizes = [];
    this.angle = 0;
    this.spinning = false;
    this.mode = 'idle'; // idle | spinning | win | lose
    this.onTick = onTick || (() => {});
    this.lastSeg = -1;
    this.anim = null;
    this.cache = null;
    requestAnimationFrame(this.loop.bind(this));
  }

  setPrizes(prizes) {
    const key = JSON.stringify(prizes.map(p => [p.id, p.name, p.color]));
    if (key !== this.key) { this.key = key; this.prizes = prizes; this.cache = null; }
  }

  segmentAtPointer() {
    const n = this.prizes.length;
    if (!n) return -1;
    return Math.floor(mod(-this.angle, TAU) / (TAU / n));
  }

  loop(now) {
    if (this.anim) {
      const a = this.anim;
      const t = Math.min(1, (now - a.t0) / a.duration);
      this.angle = a.from + (a.to - a.from) * easeOutQuint(t);
      if (t >= 1) { this.anim = null; this.spinning = false; this.angle = mod(this.angle, TAU); a.resolve(); }
    } else if (this.mode === 'idle') {
      this.angle += 0.0025; // giro lento para chamar atenção
    }
    const seg = this.segmentAtPointer();
    if (seg !== this.lastSeg) { if (this.spinning) this.onTick(); this.lastSeg = seg; }
    this.draw(now);
    requestAnimationFrame(this.loop.bind(this));
  }

  // Desenha as fatias uma vez num canvas fora da tela; depois só rotaciona
  buildFaces(size, r) {
    const off = document.createElement('canvas');
    off.width = off.height = size;
    const ctx = off.getContext('2d'), c = size / 2, n = this.prizes.length, slice = TAU / n, k = size / 1000;
    for (let i = 0; i < n; i++) {
      const p = this.prizes[i];
      const start = -Math.PI / 2 + i * slice;
      const g = ctx.createRadialGradient(c, c, r * 0.15, c, c, r);
      g.addColorStop(0, shade(p.color, 0.35));
      g.addColorStop(0.7, p.color);
      g.addColorStop(1, shade(p.color, -0.25));
      ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, r, start, start + slice); ctx.closePath();
      ctx.fillStyle = g; ctx.fill();

      ctx.save();
      ctx.translate(c, c); ctx.rotate(start + slice / 2);
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const fs = Math.max(24, Math.min(46, 520 / n + 16)) * k;
      ctx.font = `900 ${fs}px system-ui, sans-serif`;
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 8 * k; ctx.shadowOffsetY = 3 * k;
      ctx.fillStyle = textColor(p.color);
      wrapText(ctx, (p.is_loss ? '' : '🎁 ') + p.name, r - 30 * k, fs, r * 0.6);
      ctx.restore();
    }
    // divisórias douradas
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + i * slice;
      ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
      ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 5 * k; ctx.stroke();
    }
    // brilho de vidro por cima
    const gl = ctx.createLinearGradient(0, c - r, 0, c + r);
    gl.addColorStop(0, 'rgba(255,255,255,.22)'); gl.addColorStop(0.5, 'rgba(255,255,255,0)');
    ctx.beginPath(); ctx.arc(c, c, r, 0, TAU); ctx.fillStyle = gl; ctx.fill();
    return off;
  }

  draw(now) {
    const { ctx, canvas } = this;
    const size = canvas.width, c = size / 2;
    const k = size / 1000;
    const rimOuter = c - 6 * k, rimInner = c - 62 * k, r = rimInner;
    ctx.clearRect(0, 0, size, size);

    // aro dourado
    const rim = ctx.createLinearGradient(0, 0, size, size);
    rim.addColorStop(0, '#fde68a'); rim.addColorStop(0.3, '#b45309'); rim.addColorStop(0.55, '#fbbf24'); rim.addColorStop(1, '#78350f');
    ctx.beginPath(); ctx.arc(c, c, rimOuter, 0, TAU); ctx.fillStyle = rim; ctx.fill();
    ctx.beginPath(); ctx.arc(c, c, rimOuter - 14 * k, 0, TAU); ctx.fillStyle = '#2a0f4a'; ctx.fill();

    // fatias
    if (this.prizes.length) {
      if (!this.cache) this.cache = this.buildFaces(size, r);
      ctx.save(); ctx.translate(c, c); ctx.rotate(this.angle); ctx.drawImage(this.cache, -c, -c); ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(c, c, r, 0, TAU); ctx.fillStyle = '#2b1f55'; ctx.fill();
      ctx.fillStyle = '#a99fcc'; ctx.font = `700 ${40 * k}px system-ui`; ctx.textAlign = 'center';
      ctx.fillText('Sem prêmios no momento', c, c + 150 * k);
    }
    ctx.beginPath(); ctx.arc(c, c, r, 0, TAU); ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 6 * k; ctx.stroke();

    // lâmpadas
    const bulbs = 24, br = (rimOuter + rimInner) / 2 - 4 * k;
    for (let i = 0; i < bulbs; i++) {
      const a = (i / bulbs) * TAU - Math.PI / 2;
      let on;
      if (this.mode === 'spinning') on = (i + Math.floor(now / 60)) % 3 === 0;
      else if (this.mode === 'win') on = Math.floor(now / 140) % 2 === i % 2;
      else if (this.mode === 'lose') on = false;
      else on = (i + Math.floor(now / 450)) % 2 === 0;
      const x = c + Math.cos(a) * br, y = c + Math.sin(a) * br;
      if (on) {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 30 * k);
        glow.addColorStop(0, 'rgba(255,240,180,.9)'); glow.addColorStop(1, 'rgba(255,200,60,0)');
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 30 * k, 0, TAU); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(x, y, 11 * k, 0, TAU);
      ctx.fillStyle = on ? '#fffbe6' : (this.mode === 'lose' ? '#3f2a12' : '#92400e'); ctx.fill();
    }
  }

  // gira até o prêmio `index` ficar sob o ponteiro (topo)
  spinTo(index, duration = 6500) {
    return new Promise(resolve => {
      const n = this.prizes.length, slice = TAU / n;
      const jitter = (Math.random() - 0.5) * slice * 0.6;
      const target = mod(-(index * slice + slice / 2) + jitter, TAU);
      const from = this.angle;
      let to = from - mod(from, TAU) + TAU * 8 + target;
      if (to - from < TAU * 7) to += TAU;
      this.mode = 'spinning'; this.spinning = true;
      this.anim = { from, to, t0: performance.now(), duration, resolve };
    });
  }
}

function easeOutQuint(t) { return 1 - Math.pow(1 - t, 5); }
function mod(a, m) { return ((a % m) + m) % m; }
function shade(hex, amt) {
  const v = parseInt(hex.slice(1), 16);
  const f = ch => Math.round(amt >= 0 ? ch + (255 - ch) * amt : ch * (1 + amt));
  return `rgb(${f(v >> 16)},${f((v >> 8) & 255)},${f(v & 255)})`;
}
function textColor(hex) {
  const v = parseInt(hex.slice(1), 16);
  const l = (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
  return l > 0.65 ? '#1a1033' : '#ffffff';
}
function wrapText(ctx, text, x, fs, maxW) {
  const words = text.split(' '); const lines = []; let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  lines.push(line);
  const shown = lines.slice(0, 2);
  if (lines.length > 2) shown[1] = shown[1].replace(/.{0,2}$/, '…');
  const lh = fs * 1.1, y0 = -((shown.length - 1) * lh) / 2;
  shown.forEach((l, i) => ctx.fillText(l, x, y0 + i * lh, maxW));
}

// ---------- efeitos sonoros (Web Audio, sem arquivos) ----------
const Sfx = {
  ctx: null,
  muted: (() => { try { return localStorage.getItem('muted') === '1'; } catch { return false; } })(),
  init() { if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} } this.ctx?.resume?.(); },
  tone(freq, dur, type = 'sine', vol = 0.15, when = 0) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime + when, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur);
  },
  tick() { this.tone(1800, 0.04, 'square', 0.05); },
  start() { [300, 450, 600].forEach((f, i) => this.tone(f, 0.15, 'sawtooth', 0.06, i * 0.06)); },
  win() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.18, i * 0.12));
    [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.14, 0.55 + i * 0.09));
  },
  lose() { [392, 330, 262].forEach((f, i) => this.tone(f, 0.3, 'sine', 0.12, i * 0.2)); },
};

// ---------- confete ----------
function confetti(duration = 4500) {
  const cv = document.createElement('canvas');
  cv.className = 'confetti';
  document.body.appendChild(cv);
  const ctx = cv.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
  const resize = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
  resize(); addEventListener('resize', resize);
  const colors = ['#fbbf24', '#f472b6', '#34d399', '#60a5fa', '#a78bfa', '#f87171', '#ffffff'];
  const parts = [];
  const burst = (x, y, count) => {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU, s = 6 + Math.random() * 14;
      parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 10, w: 8 + Math.random() * 10, h: 5 + Math.random() * 6,
        rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 0.4, c: colors[(Math.random() * colors.length) | 0] });
    }
  };
  burst(cv.width / 2, cv.height * 0.45, 180);
  setTimeout(() => burst(cv.width * 0.15, cv.height * 0.7, 90), 350);
  setTimeout(() => burst(cv.width * 0.85, cv.height * 0.7, 90), 650);
  const t0 = performance.now();
  (function frame(now) {
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const p of parts) {
      p.vy += 0.35; p.vx *= 0.99; p.x += p.vx * dpr * 0.6; p.y += p.vy * dpr * 0.6; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2 * dpr, -p.h / 2 * dpr, p.w * dpr, p.h * dpr); ctx.restore();
    }
    if (now - t0 < duration) requestAnimationFrame(frame);
    else { removeEventListener('resize', resize); cv.remove(); }
  })(t0);
}
