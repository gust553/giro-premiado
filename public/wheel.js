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
    if (document.fonts?.load) document.fonts.load('700 40px Sora').then(() => { this.faces = null; this.dirty = true; }).catch(() => {});
    // desempenho: resolução do tamanho real na tela (não 1100 px fixos) e só desenha quando está visível
    this.maxSize = canvas.width; this.visible = true; this.last = 0; this.dirty = true; this.raf = 0;
    // camada das fatias: desenhada uma vez e girada pela placa de vídeo (CSS), sem redesenhar a cada quadro.
    // O <canvas> original fica por cima só com o aro, o reflexo e as lâmpadas (redesenhado só quando as lâmpadas piscam).
    this.facesCv = document.createElement('canvas'); this.facesCv.setAttribute('aria-hidden', 'true');
    this.facesCv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;box-shadow:none;border-radius:0;pointer-events:none;will-change:transform';
    // moldura que corta os cantos do quadrado girado (senão eles alargam a página no celular)
    const frame = document.createElement('div'); frame.className = 'wheel-faces';
    frame.style.cssText = 'position:absolute;inset:0;overflow:hidden;z-index:1;pointer-events:none';
    frame.appendChild(this.facesCv); canvas.parentNode.insertBefore(frame, canvas);
    this.fctx = this.facesCv.getContext('2d'); this.shownAngle = null; this.overlayKey = '';
    this.loopFn = this.loop.bind(this);
    if (window.ResizeObserver) new ResizeObserver(() => this.fit()).observe(canvas);
    if (window.IntersectionObserver) new IntersectionObserver(es => {
      this.visible = es[es.length - 1].isIntersecting; if (this.visible) this.wake();
    }).observe(canvas);
    this.fit(); this.wake();
  }

  fit() {
    const css = this.canvas.clientWidth; if (!css) return;
    const px = Math.max(240, Math.min(this.maxSize, Math.round(css * Math.min(2, devicePixelRatio || 1))));
    if (px !== this.canvas.width) { this.canvas.width = this.canvas.height = px; this.rim = this.faces = this.bulbSprites = this.sheen = null; this.dirty = true; }
  }
  wake() { if (!this.raf) this.raf = requestAnimationFrame(this.loopFn); }

  setVariant(v) { if (v !== this.variant) { this.variant = v; this.rim = null; this.dirty = true; } }
  setBulbColors(list) { this.bulbColors = list && list.length ? list : null; this.dirty = true; }

  setPrizes(prizes) {
    const key = JSON.stringify(prizes.map(p => [p.id, p.name, p.color]));
    if (key !== this.key) { this.key = key; this.prizes = prizes; this.faces = null; this.dirty = true; }
  }

  segmentAtPointer() {
    const n = this.prizes.length;
    if (!n) return -1;
    return Math.floor(mod(-this.angle, TAU) / (TAU / n));
  }

  loop(now) {
    this.raf = 0;
    if (!this.visible && !this.anim) { this.last = 0; return; }   // fora da tela: para (o observador acorda de novo)
    const dt = this.last ? Math.min(100, now - this.last) : 16; this.last = now;
    if (this.anim) {
      const a = this.anim;
      const t = Math.min(1, (now - a.t0) / a.duration);
      this.angle = a.from + (a.to - a.from) * easeOutCubic(t);   // freada gradual: gira visível até o fim
      if (a.onProgress) a.onProgress(t);
      if (t >= 1) { this.anim = null; this.spinning = false; this.angle = mod(this.angle, TAU); a.resolve(); }
    } else if (this.mode === 'idle') {
      this.angle += 0.000108 * dt; // giro lento para chamar atenção (mesma velocidade em qualquer tela)
    }
    const seg = this.segmentAtPointer();
    if (seg !== this.lastSeg) { if (this.spinning) this.onTick(); this.lastSeg = seg; }
    if (!Wheel.paused) this.draw(now);   // não desenha enquanto uma tela cheia (BIG WIN) cobre a roleta
    this.raf = requestAnimationFrame(this.loopFn);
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
    const { size, c, k, rimOuter, rimInner, r } = this.geometry();
    // 1) fatias: redesenha só quando mudam (prêmios, tamanho, fonte); o giro é só uma rotação CSS
    if (this.dirty || !this.faces || this.facesCv.width !== size) {
      if (this.facesCv.width !== size) this.facesCv.width = this.facesCv.height = size;
      const f = this.fctx; f.clearRect(0, 0, size, size);
      if (this.prizes.length) { if (!this.faces) this.faces = this.buildFaces(); f.drawImage(this.faces, 0, 0); }
      else {
        this.faces = this.faces || true;
        circle(f, c, r, '#15151f');
        f.fillStyle = '#9a9ab0'; f.font = `600 ${36 * k}px Sora, Inter, sans-serif`; f.textAlign = 'center'; f.textBaseline = 'middle';
        f.fillText('Prêmios em breve', c, c + 170 * k);
      }
    }
    if (this.angle !== this.shownAngle) { this.shownAngle = this.angle; this.facesCv.style.transform = `rotate(${this.angle}rad)`; }

    // 2) aro + reflexo + lâmpadas: só quando o estado das lâmpadas muda
    const phase = this.mode === 'spinning' ? Math.floor(now / 55) : this.mode === 'win' ? Math.floor(now / 160) : this.mode === 'lose' ? 0 : Math.floor(now / 420);
    const key = `${this.mode}|${phase}|${size}|${this.variant}`;
    if (!this.dirty && key === this.overlayKey) return;
    this.overlayKey = key; this.dirty = false;
    const { ctx } = this;
    ctx.clearRect(0, 0, size, size);
    if (!this.rim) this.rim = this.buildRim();
    ctx.drawImage(this.rim, 0, 0);

    // reflexo de vidro (parado, por cima das fatias)
    if (!this.sheen) { this.sheen = ctx.createLinearGradient(c - r, c - r, c + r * .2, c + r * .2);
      this.sheen.addColorStop(0, 'rgba(255,255,255,.13)'); this.sheen.addColorStop(.5, 'rgba(255,255,255,.03)'); this.sheen.addColorStop(1, 'rgba(255,255,255,0)'); }
    circle(ctx, c, r, this.sheen);

    // lâmpadas
    const bulbs = 28, br = (rimOuter + rimInner) / 2;
    for (let i = 0; i < bulbs; i++) {
      const a = (i / bulbs) * TAU - Math.PI / 2;
      let on;
      if (this.mode === 'spinning') on = (i + phase) % 4 === 0;
      else if (this.mode === 'win') on = phase % 2 === i % 2;
      else if (this.mode === 'lose') on = i % 7 === 0;
      else on = (i + phase) % 3 !== 0;
      const x = c + Math.cos(a) * br, y = c + Math.sin(a) * br;
      // cor da lâmpada: tema sazonal, Lendária (violeta) ou dourado
      const hue = this.variant === 'legendary' ? (i % 2 ? '#c4b5fd' : '#ffffff') : this.bulbColors ? this.bulbColors[i % this.bulbColors.length] : '#ffe08a';
      const spr = this.bulbSprite(on ? hue : 'off', k), h = spr.width / 2;
      ctx.drawImage(spr, x - h, y - h);
    }
  }

  // lâmpada pré-desenhada (acesa com brilho, ou apagada): desenhar 28 imagens prontas é muito mais leve que 56 gradientes por quadro
  bulbSprite(hue, k) {
    if (!this.bulbSprites || this.bulbSprites.k !== k) this.bulbSprites = { k };
    let spr = this.bulbSprites[hue];
    if (spr) return spr;
    const R = Math.ceil(28 * k) + 1, cv = document.createElement('canvas'); cv.width = cv.height = R * 2;
    const g = cv.getContext('2d'), x = R, y = R;
    if (hue !== 'off') {
      const glow = g.createRadialGradient(x, y, 0, x, y, 28 * k);
      glow.addColorStop(0, 'rgba(255,255,255,.95)'); glow.addColorStop(.35, hexA(hue, .5)); glow.addColorStop(1, hexA(hue, 0));
      circle(g, x, 28 * k, glow, null, 0, y);
    }
    const body = g.createRadialGradient(x - 2.5 * k, y - 2.5 * k, 0, x, y, 9 * k);
    if (hue !== 'off') { body.addColorStop(0, '#ffffff'); body.addColorStop(1, hue); }
    else { body.addColorStop(0, '#6a5220'); body.addColorStop(1, '#2a1d08'); }
    circle(g, x, 8.5 * k, body, null, 0, y);
    return (this.bulbSprites[hue] = cv);
  }

  // gira até o prêmio `index` ficar sob o ponteiro (topo)
  spinTo(index, duration = 6500, onProgress = null, turns = 11) {
    return new Promise(resolve => {
      const n = this.prizes.length, slice = TAU / n;
      const jitter = (Math.random() - 0.5) * slice * 0.6;
      const target = mod(-(index * slice + slice / 2) + jitter, TAU);
      const from = this.angle;
      let to = from - mod(from, TAU) + TAU * turns + target;   // 11 voltas no giro normal; menos no modo rápido
      if (to - from < TAU * (turns - 1)) to += TAU;
      this.mode = 'spinning'; this.spinning = true;
      this.anim = { from, to, t0: performance.now(), duration, resolve, onProgress }; this.wake();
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
function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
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
  out: null, // saída principal: tudo passa por um compressor (som mais cheio e mais alto sem estourar)
  init() {
    if (!this.ctx) {
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
        this.out = this.ctx.createGain(); this.out.gain.value = 1.4;
        this.comp = comp; this.out.connect(comp).connect(this.ctx.destination);
      } catch {}
    }
    if (this.ctx && this.ctx.state !== 'running') this.ctx.resume?.().catch?.(() => {});
  },
  // Celulares só liberam o som quando o dedo SOLTA a tela (touchend/click), não ao encostar.
  // Fica escutando sempre: o iPhone também suspende o áudio depois de ligações ou de trocar de app.
  // iPhone no modo silencioso (chave lateral): o Safari cala o som dos sites. Com a música ligada, o site toca
  // "como um vídeo" (igual ao YouTube); com a música desligada, volta a respeitar o modo silencioso.
  // iOS 17+: sessão de áudio oficial do Safari. iOS mais antigo: um áudio silencioso nativo destrava o som.
  setPlayback(on) {
    try {
      if (navigator.audioSession) { navigator.audioSession.type = on ? 'playback' : 'auto'; return; }
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (!ios) return;
      if (on) {
        if (!this.keepAlive) { const a = document.createElement('audio'); a.src = '/silence.wav'; a.loop = true; a.setAttribute('playsinline', ''); this.keepAlive = a; }
        this.keepAlive.play().catch(() => {});
      } else if (this.keepAlive) this.keepAlive.pause();
    } catch {}
  },
  unlockOnGesture() {
    const go = () => {
      if (typeof Music !== 'undefined') this.setPlayback(Music.on && !this.muted && document.visibilityState === 'visible');
      if (!this.ctx || this.ctx.state !== 'running') { this.init(); if (typeof Music !== 'undefined') Music.refresh(); }
    };
    ['touchend', 'click', 'keydown', 'pointerup'].forEach(e => addEventListener(e, go, { capture: true, passive: true }));
  },
  tone(freq, dur, type = 'sine', vol = 0.15, when = 0, glideTo = 0) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime + when, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol = 0.1, when = 0, from = 800, to = 4000) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime + when, n = Math.floor(this.ctx.sampleRate * dur), buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    src.buffer = buf; f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * .3); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.out); src.start(t); src.stop(t + dur);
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
  // batida de coração "tum-tum": corpo grave com queda de tom + harmônico (aparece em alto-falante de celular) + ataque
  thump(when, vol) {
    this.tone(130, 0.22, 'sine', vol, when, 42);
    this.tone(260, 0.10, 'triangle', vol * .45, when, 90);
    this.noise(0.035, vol * .35, when, 900, 300);
  },
  heartbeat(intensity = 0) {
    if (this.muted || !this.ctx) return;
    const v = 0.75 + 0.25 * intensity;            // vai ficando mais forte
    this.thump(0, v); this.thump(0.17 - 0.05 * intensity, v * 0.72);
    Haptics.buzz([35, 110, 25]);
  },
  // tom de suspense: grave tenso que cresce, abre e treme cada vez mais rápido; corta seco no fim
  suspense(seconds) {
    if (this.muted || !this.ctx) return { stop() {} };
    const c = this.ctx, t = c.currentTime, end = t + seconds;
    const bus = c.createGain(), lp = c.createBiquadFilter(), trem = c.createGain(), lfo = c.createOscillator(), lfoAmt = c.createGain();
    lp.type = 'lowpass'; lp.Q.value = 6; lp.frequency.setValueAtTime(180, t); lp.frequency.exponentialRampToValueAtTime(2200, end);
    bus.gain.setValueAtTime(0.0001, t); bus.gain.linearRampToValueAtTime(0.1, t + 0.3); bus.gain.linearRampToValueAtTime(0.34, end); // entra audível e cresce até o fim
    lfo.frequency.setValueAtTime(12, t); lfo.frequency.exponentialRampToValueAtTime(2.5, end);   // tremor acompanha a roleta: rápido → lento
    lfoAmt.gain.value = 0.45; trem.gain.value = 0.55;
    lfo.connect(lfoAmt).connect(trem.gain);
    const oscs = [[55, 'sawtooth', 0], [55, 'sawtooth', 9], [82.41, 'sawtooth', -6], [77.78, 'triangle', 0], [880, 'sine', 0]].map(([f, type, det]) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = det;
      if (f === 880) { o.frequency.exponentialRampToValueAtTime(1244, end); g.gain.value = 0.05; }     // agudo que sobe (tensão)
      else { o.frequency.exponentialRampToValueAtTime(f * 1.06, end); g.gain.value = type === 'triangle' ? 0.35 : 0.25; }
      o.connect(g).connect(lp); o.start(t); return o;
    });
    lp.connect(trem).connect(bus).connect(this.out); lfo.start(t);
    let done = false;
    return {
      stop: () => {
        if (done) return; done = true;
        const n = c.currentTime;
        bus.gain.cancelScheduledValues(n); bus.gain.setValueAtTime(Math.max(bus.gain.value, 0.0001), n); bus.gain.exponentialRampToValueAtTime(0.0001, n + 0.06);
        [...oscs, lfo].forEach(o => { try { o.stop(n + 0.1); } catch {} });
      },
    };
  },
  // acorde que cresce (cordas sintéticas): abre o filtro devagar
  pad(freqs, dur, vol = .08, when = 0) {
    if (this.muted || !this.ctx) return;
    const c = this.ctx, t = c.currentTime + when, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.Q.value = 1; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(3800, t + dur * .45);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + dur * .25); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    freqs.forEach(fr => [-7, 7].forEach(det => { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = det; o.connect(f); o.start(t); o.stop(t + dur + .05); }));
    f.connect(g).connect(this.out);
  },
  // sino: fundamental + parcial inarmônico, decaimento longo
  bell(freq, when = 0, vol = .09, dur = 1.6) { this.tone(freq, dur, 'sine', vol, when); this.tone(freq * 2.76, dur * .5, 'sine', vol * .3, when); this.tone(freq * 5.4, dur * .25, 'sine', vol * .12, when); },
  win() {
    this.pad([440, 554.37, 659.25], 1.6, .06);
    [880, 1108.73, 1318.51, 1760].forEach((f, i) => this.bell(f, .05 + i * .1, .08, 1.3));
    Haptics.buzz([60, 40, 120]);
  },
  bigWin() {
    // 1) subida (luz atravessando a tela)  2) impacto  3) acorde amplo + sinos
    this.noise(0.5, 0.1, 0, 300, 7000);
    this.tone(120, 1.1, 'sine', .9, .5, 32); this.noise(.7, .28, .5, 2500, 120);
    this.pad([110, 220, 277.18, 329.63, 440, 554.37], 3.2, .09, .5);
    [880, 1108.73, 1318.51, 1760, 2217.46].forEach((f, i) => this.bell(f, .75 + i * .13, .075, 2));
    this.bell(3520, 1.6, .05, 2.5);
    Haptics.buzz([40, 420, 160, 60, 80]);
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

// ---------- comemoração: folhas de ouro, faíscas e poeira dourada (substitui o confete colorido) ----------
// confetti(duração, { container, intensity }) — mantém o nome usado no resto do site
function confetti(duration = 4500, opts = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // com uma janela aberta (resultado, presente...), as partículas ficam atrás do cartão, nunca por cima do texto
  const box = opts.container || document.querySelector('.modal:not(.hidden)') || document.body, inside = box !== document.body;
  const cv = document.createElement('canvas');
  cv.className = 'confetti' + (inside ? ' inside' : '');
  box.insertBefore(cv, box.firstChild);
  const ctx = cv.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
  const resize = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
  resize(); addEventListener('resize', resize);
  const W = () => cv.width, H = () => cv.height, rnd = (a, b) => a + Math.random() * (b - a);
  const palette = confetti.colors || ['#fff3cf', '#f6d27e', '#e8b85a', '#c98a1f'];
  const k = (opts.intensity || 1) * (reduce ? .35 : 1) * Math.min(1.2, Math.max(.6, innerWidth / 1100));

  // brilho pré-desenhado (bem mais leve do que sombra a cada quadro)
  const glow = document.createElement('canvas'); glow.width = glow.height = 64;
  const gx = glow.getContext('2d'), gg = gx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gg.addColorStop(0, 'rgba(255,255,255,1)'); gg.addColorStop(.18, 'rgba(255,236,180,.9)'); gg.addColorStop(.45, 'rgba(242,196,109,.25)'); gg.addColorStop(1, 'rgba(242,196,109,0)');
  gx.fillStyle = gg; gx.fillRect(0, 0, 64, 64);

  const parts = [];
  const shade = (hex, f) => { const v = parseInt(hex.slice(1), 16); const c = x => Math.max(0, Math.min(255, Math.round(x * f))); return `rgb(${c(v >> 16)},${c((v >> 8) & 255)},${c(v & 255)})`; };
  const tones = Object.fromEntries(palette.map(h => [h, Array.from({ length: 12 }, (_, i) => shade(h, .5 + .45 * i / 11))]));
  const foil = (x, y, angle, speed) => parts.push({ t: 'foil', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    w: rnd(4, 7) * dpr, h: rnd(10, 16) * dpr, rot: rnd(0, TAU), vr: rnd(-.08, .08), flip: rnd(0, TAU), vf: rnd(.08, .2), sway: rnd(0, TAU),
    c: palette[(Math.random() * palette.length) | 0], life: 1 });
  const spark = (x, y) => parts.push({ t: 'spark', x, y, vx: rnd(-.4, .4) * dpr, vy: rnd(-1.6, -.4) * dpr, r: rnd(6, 16) * dpr, tw: rnd(0, TAU), life: 1, decay: rnd(.006, .014) });
  const dust = () => parts.push({ t: 'dust', x: rnd(0, W()), y: rnd(-H() * .2, 0), vx: rnd(-.2, .2) * dpr, vy: rnd(.3, .9) * dpr, r: rnd(3, 7) * dpr, tw: rnd(0, TAU), life: 1, decay: rnd(.002, .005) });

  // dois "canhões" nas laterais de baixo, apontados para o centro, e uma chuva suave de cima
  const cannon = (fromLeft, n) => {
    const x = fromLeft ? -10 * dpr : W() + 10 * dpr, y = H() * .92;
    for (let i = 0; i < n; i++) foil(x, y, fromLeft ? rnd(-1.35, -.9) : rnd(-2.25, -1.8), rnd(13, 21) * dpr);
  };
  cannon(true, 40 * k); cannon(false, 40 * k);
  for (let i = 0; i < 26 * k; i++) spark(W() / 2 + rnd(-W() * .18, W() * .18), H() * rnd(.35, .6));
  for (let i = 0; i < 40 * k; i++) dust();
  let rainUntil = performance.now() + duration * .55;

  const t0 = performance.now();
  (function frame(now) {
    ctx.clearRect(0, 0, W(), H());
    if (now < rainUntil && Math.random() < .28 * k) foil(rnd(0, W()), -20 * dpr, Math.PI / 2 + rnd(-.3, .3), rnd(1, 3) * dpr);
    const ending = now - t0 > duration * .7;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (p.t === 'foil') {
        p.vy += .16 * dpr; p.vx *= .985; p.vy *= .985; p.sway += .05; p.x += p.vx + Math.sin(p.sway) * .6 * dpr; p.y += p.vy;
        if (p.vy > 2.4 * dpr) p.vy = 2.4 * dpr;           // cai flutuando, como papel metálico
        p.rot += p.vr; p.flip += p.vf;
        if (ending) p.life -= .02;
        const f = Math.cos(p.flip), lit = .5 + .45 * Math.abs(f), cs = Math.cos(p.rot), sn = Math.sin(p.rot);
        // girar + "virar" (escala vertical) num único cálculo: bem mais leve do que salvar/restaurar o estado
        ctx.setTransform(cs, sn, -sn * f, cs * f, p.x, p.y); ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = tones[p.c][Math.round((lit - .5) / .45 * 11)]; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        if (Math.abs(f) > .985) { ctx.globalAlpha *= .6; ctx.fillStyle = 'rgba(255,248,225,.8)'; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * .25); } // reflexo rápido
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (p.y > H() + 40 || p.life <= 0) parts.splice(i, 1);
      } else {
        p.x += p.vx; p.y += p.vy; p.tw += .15; p.life -= p.decay;
        const a = Math.max(0, p.life) * (.55 + .45 * Math.sin(p.tw));
        ctx.globalAlpha = a; ctx.drawImage(glow, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
        if (p.life <= 0) parts.splice(i, 1);
      }
    }
    ctx.globalAlpha = 1;
    if (now - t0 < duration + 1200 && parts.length) requestAnimationFrame(frame);
    else { removeEventListener('resize', resize); cv.remove(); }
  })(t0);
}
