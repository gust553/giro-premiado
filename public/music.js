// Música de lobby original "Funk do Giro", gerada no navegador (sem arquivos, sem direitos autorais de terceiros).
// Batida inspirada no funk brasileiro, 130 bpm em mi menor: 16 compassos que se repetem.
const Music = (() => {
  const BPM = 130, S = 60 / BPM / 4, BAR = S * 16, BARS = 16;   // S = semicolcheia
  const ROOTS = [40, 36, 38, 35];
  const CHORDS = [[64, 67, 71], [60, 64, 67], [62, 66, 69], [59, 62, 66]];   // Em C D B
  const HOOK = [   // [passo, nota, duração em passos]
    [[0, 76, 1], [2, 76, 1], [3, 79, 2], [6, 76, 1], [8, 74, 2], [10, 71, 2], [12, 74, 2]],
    [[0, 76, 1], [2, 76, 1], [3, 79, 2], [6, 81, 2], [8, 79, 2], [10, 76, 4]],
    [[0, 76, 1], [2, 76, 1], [3, 79, 2], [6, 76, 1], [8, 74, 2], [10, 71, 2], [12, 74, 2]],
    [[0, 74, 2], [2, 71, 2], [4, 69, 3], [10, 71, 2], [12, 74, 3]],
  ];
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- instrumentos (funcionam em qualquer AudioContext, inclusive offline) ----------
  const noiseBufs = new WeakMap();
  const noiseBuf = ctx => {
    if (!noiseBufs.has(ctx)) { const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; noiseBufs.set(ctx, b); }
    return noiseBufs.get(ctx);
  };
  const env = (g, t, a, peak, d, sus = 0) => { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a);
    if (sus) g.gain.setValueAtTime(peak, t + a + sus); g.gain.exponentialRampToValueAtTime(0.0001, t + a + sus + d); };
  const osc = (ctx, type, f, t, end, det = 0) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; o.start(t); o.stop(end + .05); return o; };
  const noise = (ctx, t, dur) => { const s = ctx.createBufferSource(); s.buffer = noiseBuf(ctx); s.start(t, Math.random() * .5); s.stop(t + dur + .02); return s; };
  let curve808 = null;

  function kick(ctx, out, t, v = 1, hard = 1) {
    const o = osc(ctx, 'sine', 160 * hard, t, t + .5), g = ctx.createGain();
    o.frequency.setValueAtTime(170 * hard, t); o.frequency.exponentialRampToValueAtTime(48, t + .11);
    env(g, t, .002, v, .38); o.connect(g).connect(out);
    const c = noise(ctx, t, .015), cf = ctx.createBiquadFilter(), cg = ctx.createGain(); cf.type = 'highpass'; cf.frequency.value = 3000; env(cg, t, .001, .25 * v, .012); c.connect(cf).connect(cg).connect(out);
  }
  function clap(ctx, out, t, v = 1) {
    const f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 1.2; f.connect(g).connect(out);
    g.gain.setValueAtTime(0.0001, t);
    [0, .011, .022].forEach(d => { g.gain.setValueAtTime(.55 * v, t + d); g.gain.exponentialRampToValueAtTime(.08 * v, t + d + .009); });
    g.gain.setValueAtTime(.5 * v, t + .03); g.gain.exponentialRampToValueAtTime(0.0001, t + .2);
    noise(ctx, t, .22).connect(f);
  }
  function hat(ctx, out, t, v = 1) {
    const n = noise(ctx, t, .06), f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'highpass'; f.frequency.value = 8000; env(g, t, .001, .22 * v, .045); n.connect(f).connect(g).connect(out);
  }
  function tom(ctx, out, t, v = 1, f0 = 200) {
    const o = osc(ctx, 'sine', f0, t, t + .3), g = ctx.createGain(); o.frequency.setValueAtTime(f0 * 1.4, t); o.frequency.exponentialRampToValueAtTime(f0 * .8, t + .2); env(g, t, .002, .5 * v, .24); o.connect(g).connect(out);
    const n = noise(ctx, t, .05), nf = ctx.createBiquadFilter(), ng = ctx.createGain(); nf.type = 'bandpass'; nf.frequency.value = 900; env(ng, t, .001, .2 * v, .04); n.connect(nf).connect(ng).connect(out);
  }
  function b808(ctx, out, m, t, d, v = 1) {   // grave de funk com leve distorção
    if (!curve808) { curve808 = new Float32Array(256); for (let i = 0; i < 256; i++) curve808[i] = Math.tanh((i / 128 - 1) * 2.4); }
    const o = osc(ctx, 'sine', hz(m), t, t + d + .1), g = ctx.createGain(), ws = ctx.createWaveShaper(); ws.curve = curve808;
    o.frequency.setValueAtTime(hz(m) * 2, t); o.frequency.exponentialRampToValueAtTime(hz(m), t + .05);
    env(g, t, .003, .75 * v, .12, Math.max(0, d - .13)); o.connect(ws).connect(g).connect(out);
  }
  function stab(ctx, out, notes, t, v = 1) {   // metais sintéticos
    const g = ctx.createGain(), f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 4; f.frequency.setValueAtTime(4500, t); f.frequency.exponentialRampToValueAtTime(700, t + .18);
    notes.forEach(n => [-7, 7].forEach(det => osc(ctx, 'sawtooth', hz(n), t, t + .3, det).connect(f)));
    env(g, t, .004, .08 * v, .2); f.connect(g).connect(out);
  }
  function flute(ctx, out, m, t, d, v = 1) {   // flauta sintética com vibrato
    const o = osc(ctx, 'triangle', hz(m), t, t + d + .2), s = osc(ctx, 'sine', hz(m) * 2, t, t + d + .2), sg = ctx.createGain(), g = ctx.createGain();
    const vib = osc(ctx, 'sine', 5.5, t, t + d + .2), vg = ctx.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(hz(m) * .012, t + .15); vib.connect(vg).connect(o.frequency);
    sg.gain.value = .25; s.connect(sg).connect(g); o.connect(g);
    const br = noise(ctx, t, .06), bf = ctx.createBiquadFilter(), bg = ctx.createGain(); bf.type = 'bandpass'; bf.frequency.value = hz(m) * 3; env(bg, t, .005, .05 * v, .05); br.connect(bf).connect(bg).connect(out);
    env(g, t, .02, .32 * v, .12, Math.max(0, d - .12)); g.connect(out);
  }

  // ---------- mixagem: reverb, eco, compressor e limitador ----------
  function makeMix(ctx, dest) {
    const master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 3; comp.attack.value = .004; comp.release.value = .18;
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .001; lim.release.value = .05;
    master.connect(comp).connect(lim).connect(dest);
    const rev = ctx.createConvolver(), len = Math.floor(ctx.sampleRate * 1.4), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    rev.buffer = ir; const revOut = ctx.createGain(); revOut.gain.value = .15; rev.connect(revOut).connect(master);
    const delay = ctx.createDelay(1), fb = ctx.createGain(), dOut = ctx.createGain(); delay.delayTime.value = S * 2; fb.gain.value = .3; dOut.gain.value = .12;
    delay.connect(fb).connect(delay); delay.connect(dOut).connect(master);
    const bus = (vol, revSend = 0, delaySend = 0) => {
      const g = ctx.createGain(); g.gain.value = vol; g.connect(master);
      if (revSend) { const s = ctx.createGain(); s.gain.value = revSend; g.connect(s).connect(rev); }
      if (delaySend) { const s = ctx.createGain(); s.gain.value = delaySend; g.connect(s).connect(delay); }
      return g;
    };
    return { drums: bus(.75), bass: bus(.38), lead: bus(1.5, .3, .2), stab: bus(1.1, .3) };
  }

  // agenda um compasso inteiro (bar = contador global de compassos)
  function scheduleBar(ctx, mix, bar, t) {
    const i = bar % BARS, k = i % 4, intro = i < 2;
    for (let s = 0; s < 16; s++) {      // groove no estilo "tamborzão": bumbo, palmas e tambores sincopados
      const ts = t + s * S;
      if ([0, 3, 8, 11].includes(s)) kick(ctx, mix.drums, ts, 1, 1.1);
      if (!intro && (s === 4 || s === 12)) clap(ctx, mix.drums, ts, .9);
      if ([6, 7, 14].includes(s)) tom(ctx, mix.drums, ts, .7, s === 7 ? 150 : 210);
      if (!intro && s % 2 === 0) hat(ctx, mix.drums, ts, s % 4 === 2 ? .6 : .3);
    }
    if (!intro) [[0, 3], [3, 3], [8, 3], [11, 4]].forEach(([s, len]) => b808(ctx, mix.bass, ROOTS[k], t + s * S, len * S * .9, .9));
    if (!intro && i % 2 === 0) [0, 10].forEach(s => stab(ctx, mix.stab, CHORDS[k], t + s * S, 1));
    if (i >= 4) HOOK[k].forEach(([s, n, len]) => flute(ctx, mix.lead, n, t + s * S, len * S * .9, 1));
    if (i >= 12) HOOK[k].forEach(([s, n, len]) => flute(ctx, mix.lead, n + 12, t + s * S, len * S * .9, .35));
  }

  // ---------- reprodutor ao vivo ----------
  const st = { on: (() => { try { return localStorage.getItem('music') !== '0'; } catch { return true; } })(),
    playing: false, bus: null, mix: null, bar: 0, next: 0, timer: null, level: 1, hidden: false };
  const BASE = 0.1;  // volume da música (abaixo dos efeitos)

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
    while (st.next < c.currentTime + .25) { scheduleBar(c, st.mix, st.bar, st.next); st.bar++; st.next += BAR; }
  }
  function start() {
    if (st.playing || !audible()) return;
    Sfx.init(); const c = Sfx.ctx; if (!c) return;
    if (!st.bus) { st.bus = c.createGain(); st.bus.gain.value = .0001; st.bus.connect(Sfx.out); st.mix = makeMix(c, st.bus); }
    st.playing = true; st.next = c.currentTime + .1;
    tick(); st.timer = setInterval(tick, 50); apply(1.2);
  }
  function stop() { st.playing = false; clearInterval(st.timer); apply(.3); }
  function refresh() { Sfx.setPlayback(audible()); if (audible()) { if (!st.playing) start(); else apply(); } else stop(); }

  // começa no primeiro toque/tecla (regra dos navegadores)
  // (no celular o som só é liberado quando o dedo solta a tela: Sfx.unlockOnGesture cuida disso e chama refresh)
  Sfx.unlockOnGesture();
  document.addEventListener('visibilitychange', () => {
    st.hidden = document.visibilityState === 'hidden';
    if (!st.hidden && Sfx.ctx && Sfx.ctx.state !== 'running') Sfx.ctx.resume().catch(() => {});   // volta de outro app
    refresh();
  });

  return {
    scheduleBar, makeMix, BAR, BARS, BASE,
    get on() { return st.on; }, get playing() { return st.playing; }, get bus() { return st.bus; },
    toggle() { st.on = !st.on; try { localStorage.setItem('music', st.on ? '1' : '0'); } catch {} refresh(); return st.on; },
    refresh,
    // nível relativo: 1 normal, 0.45 girando, 0.06 suspense, 0 BIG WIN
    duck(level, ramp = .4) { st.level = level; apply(ramp); },
  };
})();
