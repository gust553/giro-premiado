// Roleta em <canvas>: aro metálico, lâmpadas, fatias com profundidade e giro ocioso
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
    this.faces = null;   // fatias (giram)
    this.rim = null;     // aro (parado)
    this.variant = 'normal';                       // normal | legendary (aro de platina e violeta)
    this.bulbColors = null;                        // cores das lâmpadas do tema (null = dourado)
    // redesenha os textos quando a fonte própria terminar de carregar
    if (document.fonts?.load) document.fonts.load('700 40px Sora').then(() => { this.faces = null; }).catch(() => {});
    requestAnimationFrame(this.loop.bind(this));
  }

  setVariant(v) { if (v !== this.variant) { this.variant = v; this.rim = null; } }
  setBulbColors(list) { this.bulbColors = list && list.length ? list : null; }

  setPrizes(prizes) {
    const key = JSON.stringify(prizes.map(p => [p.id, p.name, p.color]));
    if (key !== this.key) { this.key = key; this.prizes = prizes; this.faces = null; }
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
      if (a.onProgress) a.onProgress(t);
      if (t >= 1) { this.anim = null; this.spinning = false; this.angle = mod(this.angle, TAU); a.resolve(); }
    } else if (this.mode === 'idle') {
      this.angle += 0.0018; // giro lento para chamar atenção
    }
    const seg = this.segmentAtPointer();
    if (seg !== this.lastSeg) { if (this.spinning) this.onTick(); this.lastSeg = seg; }
    this.draw(now);
    requestAnimationFrame(this.loop.bind(this));
  }

  geometry() {
    const size = this.canvas.width, c = size / 2, k = size / 1000;
    const rimOuter = c - 6 * k, rimInner = c - 74 * k;
    return { size, c, k, rimOuter, rimInner, r: rimInner - 2 * k };
  }

  // aro metálico dourado (desenhado uma vez)
  buildRim() {
    const { size, c, k, rimOuter, rimInner } = this.geometry();
    const off = document.createElement('canvas'); off.width = off.height = size;
    const ctx = off.getContext('2d');
    let metal;
    const legend = this.variant === 'legendary';
    const stops = legend   // Lendária: platina com violeta
      ? [[0, '#ffffff'], [.12, '#b9a6ff'], [.25, '#4c2a9e'], [.38, '#e9e4ff'], [.5, '#ffffff'], [.62, '#8b6cff'], [.75, '#3b1f86'], [.88, '#d9ceff'], [1, '#ffffff']]
      : [[0, '#fff0c2'], [.12, '#c8902a'], [.25, '#6b4410'], [.38, '#f2c46d'], [.5, '#fff3cf'], [.62, '#b07a1c'], [.75, '#5a390b'], [.88, '#e8b85a'], [1, '#fff0c2']];
    if (ctx.createConicGradient) {
      metal = ctx.createConicGradient(-Math.PI / 4, c, c);
      stops.forEach(([o, col]) => metal.addColorStop(o, col));
    } else {
      metal = ctx.createLinearGradient(0, 0, size, size);
      [[0, '#fff0c2'], [.3, '#a8731a'], [.5, '#f7d58b'], [.75, '#6b4410'], [1, '#e8b85a']].forEach(([o, col]) => metal.addColorStop(o, col));
    }
    ring(ctx, c, rimOuter, rimInner, metal);
    // canal escuro onde ficam as lâmpadas
    const mid = (rimOuter + rimInner) / 2;
    ring(ctx, c, mid + 19 * k, mid - 19 * k, '#120d06');
    const chan = ctx.createRadialGradient(c, c, mid - 19 * k, c, c, mid + 19 * k);
    chan.addColorStop(0, 'rgba(0,0,0,.55)'); chan.addColorStop(.5, 'rgba(0,0,0,0)'); chan.addColorStop(1, 'rgba(0,0,0,.55)');
    ring(ctx, c, mid + 19 * k, mid - 19 * k, chan);
    // filetes de brilho
    circle(ctx, c, rimOuter - 1 * k, null, 'rgba(255,244,210,.7)', 2 * k);
    circle(ctx, c, mid + 19 * k, null, 'rgba(255,230,170,.35)', 1.5 * k);
    circle(ctx, c, mid - 19 * k, null, 'rgba(255,230,170,.35)', 1.5 * k);
    circle(ctx, c, rimInner + 1 * k, null, 'rgba(0,0,0,.7)', 5 * k);
    circle(ctx, c, rimInner + 3 * k, null, legend ? 'rgba(220,210,255,.9)' : 'rgba(255,226,150,.8)', 2.5 * k);
    return off;
  }

  // fatias com textos (desenhadas uma vez por lista de prêmios; depois só giram)
  buildFaces() {
    const { size, c, k, r } = this.geometry();
    const off = document.createElement('canvas'); off.width = off.height = size;
    const ctx = off.getContext('2d'), n = this.prizes.length, slice = TAU / n;

    for (let i = 0; i < n; i++) {
      const p = this.prizes[i], start = -Math.PI / 2 + i * slice;
      const g = ctx.createRadialGradient(c, c, r * .12, c, c, r);
      g.addColorStop(0, shade(p.color, .22));
      g.addColorStop(.55, p.color);
      g.addColorStop(1, shade(p.color, -.38));
      ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, r, start, start + slice); ctx.closePath();
      ctx.fillStyle = g; ctx.fill();
      if (i % 2) { ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.fill(); }

      // texto
      ctx.save();
      ctx.translate(c, c); ctx.rotate(start + slice / 2);
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      // altura máxima do texto: limitada pela largura da fatia perto da borda
      const sliceH = 2 * Math.sin(slice / 2) * r * .62;
      const base = Math.min(44 * k, sliceH * .5);
      const { fs, lines } = fitText(ctx, p.name.toUpperCase(), base, r * .54, Math.max(sliceH * .9, base));
      const dark = luminance(p.color) > .62;
      ctx.fillStyle = dark ? '#1a1206' : '#ffffff';
      ctx.shadowColor = dark ? 'rgba(255,255,255,.25)' : 'rgba(0,0,0,.55)'; ctx.shadowBlur = 10 * k; ctx.shadowOffsetY = 2 * k;
      const lh = fs * 1.08, y0 = -((lines.length - 1) * lh) / 2;
      lines.forEach((l, j) => ctx.fillText(l, r - 46 * k, y0 + j * lh));
      ctx.restore();
    }

    // profundidade: sombra na borda e no centro
    const edge = ctx.createRadialGradient(c, c, r * .78, c, c, r);
    edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,.45)');
    circle(ctx, c, r, edge);
    const core = ctx.createRadialGradient(c, c, r * .14, c, c, r * .34);
    core.addColorStop(0, 'rgba(0,0,0,.55)'); core.addColorStop(1, 'rgba(0,0,0,0)');
    circle(ctx, c, r * .34, core);

    // divisórias douradas com rebites
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + i * slice, cos = Math.cos(a), sin = Math.sin(a);
      const lg = ctx.createLinearGradient(c, c, c + cos * r, c + sin * r);
      lg.addColorStop(0, 'rgba(255,226,150,0)'); lg.addColorStop(.3, 'rgba(255,226,150,.55)'); lg.addColorStop(1, 'rgba(255,236,180,.95)');
      ctx.beginPath(); ctx.moveTo(c + cos * r * .2, c + sin * r * .2); ctx.lineTo(c + cos * r, c + sin * r);
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 6 * k; ctx.stroke();
      ctx.strokeStyle = lg; ctx.lineWidth = 3 * k; ctx.stroke();
      const rx = c + cos * r * .93, ry = c + sin * r * .93, rv = ctx.createRadialGradient(rx - 2 * k, ry - 2 * k, 0, rx, ry, 8 * k);
      rv.addColorStop(0, '#fff6d6'); rv.addColorStop(.5, '#e2ad4a'); rv.addColorStop(1, '#6b4410');
      circle(ctx, rx, 7 * k, rv, null, 0, ry);
    }
    return off;
  }

  draw(now) {
    const { ctx } = this;
    const { size, c, k, rimOuter, rimInner, r } = this.geometry();
    ctx.clearRect(0, 0, size, size);

    if (!this.rim) this.rim = this.buildRim();
    ctx.drawImage(this.rim, 0, 0);

    if (this.prizes.length) {
      if (!this.faces) this.faces = this.buildFaces();
      ctx.save(); ctx.translate(c, c); ctx.rotate(this.angle); ctx.drawImage(this.faces, -c, -c); ctx.restore();
    } else {
      circle(ctx, c, r, '#15151f');
      ctx.fillStyle = '#9a9ab0'; ctx.font = `600 ${36 * k}px Sora, Inter, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('Prêmios em breve', c, c + 170 * k);
    }

    // reflexo de vidro (parado, por cima das fatias)
    const sheen = ctx.createLinearGradient(c - r, c - r, c + r * .2, c + r * .2);
    sheen.addColorStop(0, 'rgba(255,255,255,.13)'); sheen.addColorStop(.5, 'rgba(255,255,255,.03)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
    circle(ctx, c, r, sheen);

    // lâmpadas
    const bulbs = 28, br = (rimOuter + rimInner) / 2;
    for (let i = 0; i < bulbs; i++) {
      const a = (i / bulbs) * TAU - Math.PI / 2;
      let on;
      if (this.mode === 'spinning') on = (i + Math.floor(now / 55)) % 4 === 0;
      else if (this.mode === 'win') on = Math.floor(now / 160) % 2 === i % 2;
      else if (this.mode === 'lose') on = i % 7 === 0;
      else on = (i + Math.floor(now / 420)) % 3 !== 0;
      const x = c + Math.cos(a) * br, y = c + Math.sin(a) * br;
      // cor da lâmpada: tema sazonal, Lendária (violeta) ou dourado
      const hue = this.variant === 'legendary' ? (i % 2 ? '#c4b5fd' : '#ffffff') : this.bulbColors ? this.bulbColors[i % this.bulbColors.length] : '#ffe08a';
      if (on) {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 28 * k);
        glow.addColorStop(0, 'rgba(255,255,255,.95)'); glow.addColorStop(.35, hexA(hue, .5)); glow.addColorStop(1, hexA(hue, 0));
        circle(ctx, x, 28 * k, glow, null, 0, y);
      }
      const body = ctx.createRadialGradient(x - 2.5 * k, y - 2.5 * k, 0, x, y, 9 * k);
      if (on) { body.addColorStop(0, '#ffffff'); body.addColorStop(1, hue); }
      else { body.addColorStop(0, '#6a5220'); body.addColorStop(1, '#2a1d08'); }
      circle(ctx, x, 8.5 * k, body, null, 0, y);
    }
  }

  // gira até o prêmio `index` ficar sob o ponteiro (topo)
  spinTo(index, duration = 6500, onProgress = null) {
    return new Promise(resolve => {
      const n = this.prizes.length, slice = TAU / n;
      const jitter = (Math.random() - 0.5) * slice * 0.6;
      const target = mod(-(index * slice + slice / 2) + jitter, TAU);
      const from = this.angle;
      let to = from - mod(from, TAU) + TAU * 8 + target;
      if (to - from < TAU * 7) to += TAU;
      this.mode = 'spinning'; this.spinning = true;
      this.anim = { from, to, t0: performance.now(), duration, resolve, onProgress };
    });
  }
}

// ---------- utilidades de desenho ----------
function circle(ctx, x, rad, fill, stroke, lw, y) {
  const cy = y === undefined ? x : y;
  ctx.beginPath(); ctx.arc(x, cy, rad, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function ring(ctx, c, outer, inner, fill) {
  ctx.beginPath(); ctx.arc(c, c, outer, 0, TAU); ctx.arc(c, c, inner, 0, TAU, true);
  ctx.fillStyle = fill; ctx.fill('evenodd');
}
function hexA(hex, a) {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`;
}
function easeOutQuint(t) { return 1 - Math.pow(1 - t, 5); }
function mod(a, m) { return ((a % m) + m) % m; }
function shade(hex, amt) {
  const v = parseInt(hex.slice(1), 16);
  const f = ch => Math.round(amt >= 0 ? ch + (255 - ch) * amt : ch * (1 + amt));
  return `rgb(${f(v >> 16)},${f((v >> 8) & 255)},${f(v & 255)})`;
}
function luminance(hex) {
  const v = parseInt(hex.slice(1), 16);
  return (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
}
// Escolhe o maior tamanho de fonte em que o texto cabe inteiro (até 2 linhas) no espaço da fatia
function splitLines(ctx, text, maxW) {
  const words = text.split(' '); const lines = []; let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  lines.push(line);
  return lines;
}
function fitText(ctx, text, startFs, maxW, maxH) {
  let fs = startFs, lines;
  for (;;) {
    ctx.font = `700 ${fs}px Sora, Inter, system-ui, sans-serif`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${fs * .03}px`;
    lines = splitLines(ctx, text, maxW);
    const fits = lines.length <= 2 && lines.every(l => ctx.measureText(l).width <= maxW) && lines.length * fs * 1.08 <= maxH * 1.15;
    if (fits || fs <= startFs * .45) break;
    fs *= .92;
  }
  if (lines.length > 2) lines = [lines[0], lines.slice(1).join(' ')];
  return { fs, lines };
}

// ---------- efeitos sonoros (Web Audio, sem arquivos e sem vozes) ----------
const Sfx = {
  ctx: null,
  theme: null, // timbre do "tic" muda com o tema sazonal
  muted: (() => { try { return localStorage.getItem('muted') === '1'; } catch { return false; } })(),
  init() { if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} } this.ctx?.resume?.(); },
  tone(freq, dur, type = 'sine', vol = 0.15, when = 0, glideTo = 0) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime + when, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol = 0.1, when = 0, from = 800, to = 4000) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime + when, n = Math.floor(this.ctx.sampleRate * dur), buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    src.buffer = buf; f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * .3); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.ctx.destination); src.start(t); src.stop(t + dur);
  },
  tick() {
    switch (this.theme) {
      case 'natal': this.tone(2637, 0.09, 'sine', 0.05); this.tone(5274, 0.05, 'sine', 0.02); break;      // sininho
      case 'halloween': this.tone(330, 0.07, 'triangle', 0.08, 0, 220); break;                             // grave
      case 'carnaval': this.noise(0.04, 0.12, 0, 2500, 3500); this.tone(1200, 0.03, 'square', 0.03); break; // chocalho
      case 'anonovo': this.tone(3136, 0.05, 'sine', 0.05); break;                                          // brilho
      default: this.tone(2100, 0.035, 'triangle', 0.06);
    }
    Haptics.tick();
  },
  start() { this.noise(0.55, 0.09, 0, 300, 3000); [330, 495, 660].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.06, i * 0.06)); Haptics.buzz([25]); },
  heartbeat(i = 0) { this.tone(70, 0.12, 'sine', 0.35); this.tone(62, 0.14, 'sine', 0.28, 0.16); Haptics.buzz([30, 120, 30]); },
  win() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.16, i * 0.11));
    [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.55, 'sine', 0.12, 0.5 + i * 0.09));
    Haptics.buzz([60, 40, 120]);
  },
  bigWin() {
    this.noise(0.9, 0.12, 0, 200, 6000);
    [392, 523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.35, 'sawtooth', 0.07, i * 0.09));
    [1047, 1319, 1568, 2093].forEach((f, i) => this.tone(f, 1.1, 'triangle', 0.13, 0.7 + i * 0.12));
    for (let i = 0; i < 14; i++) this.tone(2400 + Math.random() * 2400, 0.12, 'sine', 0.04, 1 + i * 0.08); // moedas tilintando
    Haptics.buzz([100, 50, 100, 50, 300]);
  },
  lose() { [392, 330, 262].forEach((f, i) => this.tone(f, 0.32, 'sine', 0.1, i * 0.2)); Haptics.buzz([40]); },
  coin() { [1568, 2093, 2637].forEach((f, i) => this.tone(f, 0.18, 'sine', 0.09, i * 0.07)); Haptics.buzz([20, 30, 20]); },
  legend() {
    this.noise(1.2, 0.08, 0, 6000, 400);
    [440, 554, 659, 880, 1109, 1319, 1760].forEach((f, i) => this.tone(f, 0.6, 'sine', 0.09, i * 0.08));
    this.tone(110, 1.4, 'triangle', 0.18, 0, 55);
    Haptics.buzz([80, 40, 80, 40, 200]);
  },
};

// vibração do celular (Android; o iPhone não permite vibrar pelo navegador)
const Haptics = {
  enabled: (() => { try { return localStorage.getItem('vibrate') !== '0'; } catch { return true; } })(),
  supported: typeof navigator !== 'undefined' && 'vibrate' in navigator,
  last: 0,
  buzz(pattern) { if (this.enabled && this.supported) { try { navigator.vibrate(pattern); } catch {} } },
  tick() { const now = performance.now(); if (now - this.last > 45) { this.last = now; this.buzz(8); } },
};

// ---------- confete ----------
function confetti(duration = 4500) {
  const cv = document.createElement('canvas');
  cv.className = 'confetti';
  document.body.appendChild(cv);
  const ctx = cv.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
  const resize = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
  resize(); addEventListener('resize', resize);
  const colors = confetti.colors || ['#ffe7a8', '#f2c46d', '#d49a2e', '#fff6dc', '#8b6cff', '#34d39a'];
  const parts = [];
  const burst = (x, y, count) => {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU, s = 6 + Math.random() * 14;
      parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 10, w: 6 + Math.random() * 9, h: 4 + Math.random() * 5,
        rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 0.4, c: colors[(Math.random() * colors.length) | 0] });
    }
  };
  burst(cv.width / 2, cv.height * 0.45, 170);
  setTimeout(() => burst(cv.width * 0.15, cv.height * 0.7, 80), 350);
  setTimeout(() => burst(cv.width * 0.85, cv.height * 0.7, 80), 650);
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
