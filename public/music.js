// Música de lobby original, gerada no navegador (sem arquivos, sem direitos autorais de terceiros).
// Pop eletrônico 108 bpm em lá menor, 8 compassos que se repetem com pequenas variações.
const Music = (() => {
  const BPM = 108, STEP = 60 / BPM / 2;            // colcheia
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62], [57, 60, 64], [53, 57, 60], [48, 52, 55], [52, 56, 59]]; // Am F C G Am F C E
  const BASS = [45, 41, 36, 43, 45, 41, 36, 40];
  const _ = null;
  const HOOK = [ // refrão (8 colcheias por compasso)
    [76, _, 81, _, 79, 76, _, 74], [72, _, 72, 74, 76, _, 74, _],
    [76, _, 81, _, 79, 76, _, 79], [81, _, 79, _, 74, _, _, _],
    [76, _, 81, _, 79, 76, _, 74], [72, _, 72, 74, 76, _, 79, _],
    [81, 79, 76, _, 79, _, 76, 74], [71, _, 74, _, 76, _, _, _],
  ];
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- instrumentos (funcionam em qualquer AudioContext, inclusive offline) ----------
  function env(ctx, g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + d); }
  function lead(ctx, out, m, t, d) {
    const g = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 3200; f.Q.value = 2;
    [['square', 0, .1], ['triangle', 7, .55], ['sawtooth', -7, .06]].forEach(([type, det, v]) => {
      const o = ctx.createOscillator(), og = ctx.createGain(); o.type = type; o.frequency.value = hz(m); o.detune.value = det; og.gain.value = v;
      o.connect(og).connect(f); o.start(t); o.stop(t + d + .05);
    });
    env(ctx, g, t, .01, .5, d); f.connect(g).connect(out);
  }
  function pluck(ctx, out, m, t) {
    const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.value = hz(m); f.type = 'lowpass'; f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(300, t + .18);
    env(ctx, g, t, .004, .16, .22); o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + .25);
  }
  function bass(ctx, out, m, t, d) {
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    o.type = 'sawtooth'; o2.type = 'sine'; o.frequency.value = o2.frequency.value = hz(m);
    f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(180, t + d);
    env(ctx, g, t, .006, .55, d); o.connect(f); o2.connect(f); f.connect(g).connect(out);
    [o, o2].forEach(x => { x.start(t); x.stop(t + d + .05); });
  }
  function pad(ctx, out, notes, t, d) {
    const g = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(.07, t + .4); g.gain.linearRampToValueAtTime(.0001, t + d);
    notes.forEach(n => [-8, 8].forEach(det => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(n); o.detune.value = det; o.connect(f); o.start(t); o.stop(t + d + .05); }));
    f.connect(g).connect(out);
  }
  let noiseBuf = null;
  function noise(ctx) {
    if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * .5, ctx.sampleRate); const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return noiseBuf;
  }
  function kick(ctx, out, t) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + .12);
    env(ctx, g, t, .002, .9, .28); o.connect(g).connect(out); o.start(t); o.stop(t + .3);
  }
  function hit(ctx, out, t, type, freq, vol, dur) {   // caixa (clap) e chimbal
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise(ctx); f.type = type; f.frequency.value = freq; env(ctx, g, t, .001, vol, dur);
    s.connect(f).connect(g).connect(out); s.start(t); s.stop(t + dur + .02);
  }

  // agenda um compasso inteiro (bar = contador global de compassos)
  function scheduleBar(ctx, out, bar, t, fx) {
    const i = bar % 8, loop = Math.floor(bar / 8) % 4;
    const drums = loop !== 3 || i >= 6;          // 4ª volta: respiro sem bateria até a virada
    const melody = loop !== 2;                   // 3ª volta: só arpejo (descansa o ouvido do refrão)
    pad(ctx, out, CHORDS[i], t, STEP * 8);
    for (let s = 0; s < 8; s++) {
      const ts = t + s * STEP;
      if (s === 0 || s === 3 || s === 4 || s === 6) bass(ctx, out, BASS[i] + (s === 6 ? 12 : 0), ts, STEP * (s === 0 ? 2 : 1));
      pluck(ctx, out, CHORDS[i][s % 3] + 12 + (s >= 4 ? 12 : 0), ts);
      if (drums) {
        if (s === 0 || s === 4 || (s === 7 && i % 2)) kick(ctx, out, ts);
        if (s === 2 || s === 6) hit(ctx, out, ts, 'bandpass', 1800, .35, .16);
        hit(ctx, out, ts, 'highpass', 7000, s % 2 ? .12 : .06, s % 2 ? .09 : .04);
      }
      const n = HOOK[i][s];
      if (melody && n) { let len = 1; while (s + len < 8 && HOOK[i][s + len] === null && len < 3) len++; lead(ctx, fx, n, ts, STEP * len * .95); }
    }
  }

  // ---------- reprodutor ao vivo ----------
  const st = { on: (() => { try { return localStorage.getItem('music') !== '0'; } catch { return true; } })(),
    playing: false, bus: null, fx: null, bar: 0, next: 0, timer: null, level: 1, hidden: false };
  const BASE = 0.16; // volume da música (abaixo dos efeitos)

  function graph(ctx) {
    const bus = ctx.createGain(); bus.gain.value = 0.0001;
    const fx = ctx.createGain(), delay = ctx.createDelay(1), fb = ctx.createGain(), wet = ctx.createGain();
    delay.delayTime.value = STEP * 1.5; fb.gain.value = .32; wet.gain.value = .3;
    fx.connect(bus); fx.connect(delay); delay.connect(fb).connect(delay); delay.connect(wet).connect(bus);   // eco na melodia
    return { bus, fx };
  }
  function audible() { return st.on && !Sfx.muted && !st.hidden; }
  function apply(ramp = .4) {
    if (!st.bus) return;
    const c = Sfx.ctx, n = c.currentTime, v = audible() ? Math.max(.0001, BASE * st.level) : .0001;
    st.bus.gain.cancelScheduledValues(n); st.bus.gain.setValueAtTime(Math.max(st.bus.gain.value, .0001), n); st.bus.gain.exponentialRampToValueAtTime(v, n + ramp);
  }
  function tick() {
    const c = Sfx.ctx;
    if (!audible()) return;                                   // pausado: não agenda nada (economiza bateria)
    if (st.next < c.currentTime) st.next = c.currentTime + .05;
    while (st.next < c.currentTime + .25) { scheduleBar(c, st.bus, st.bar, st.next, st.fx); st.bar++; st.next += STEP * 8; }
  }
  function start() {
    if (st.playing || !audible()) return;
    Sfx.init(); const c = Sfx.ctx; if (!c) return;
    if (!st.bus) { const g = graph(c); st.bus = g.bus; st.fx = g.fx; st.bus.connect(Sfx.out); }
    st.playing = true; st.next = c.currentTime + .1;
    tick(); st.timer = setInterval(tick, 50); apply(1.2);
  }
  function stop() { st.playing = false; clearInterval(st.timer); apply(.3); }
  function refresh() { if (audible()) { if (!st.playing) start(); else apply(); } else stop(); }

  // começa no primeiro toque/tecla (regra dos navegadores)
  const first = () => { if (st.on) start(); };
  ['pointerdown', 'keydown', 'touchstart'].forEach(e => addEventListener(e, first, { passive: true }));
  document.addEventListener('visibilitychange', () => { st.hidden = document.visibilityState === 'hidden'; refresh(); });

  return {
    scheduleBar, STEP, BASE,
    get on() { return st.on; }, get playing() { return st.playing; }, get bus() { return st.bus; },
    toggle() { st.on = !st.on; try { localStorage.setItem('music', st.on ? '1' : '0'); } catch {} refresh(); return st.on; },
    refresh,
    // nível relativo: 1 normal, 0.45 girando, 0.06 suspense, 0 BIG WIN
    duck(level, ramp = .4) { st.level = level; apply(ramp); },
  };
})();
