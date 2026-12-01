// Efeitos especiais: temas sazonais, BIG WIN em tela cheia, app instalável e notificações.

// ---------- temas sazonais ----------
const Season = {
  THEMES: {
    natal:     { greet: 'Feliz Natal!',      bulbs: ['#ff4d5e', '#4ade80', '#ffffff', '#ffe08a'], confetti: ['#ff4d5e', '#4ade80', '#ffffff', '#f2c46d'] },
    anonovo:   { greet: 'Feliz Ano Novo!',   bulbs: ['#ffffff', '#ffe08a', '#e5e7eb', '#f2c46d'], confetti: ['#ffffff', '#f2c46d', '#e5e7eb', '#ffe7a8'] },
    carnaval:  { greet: 'É Carnaval!',       bulbs: ['#ff3d8b', '#22d3ee', '#facc15', '#a3e635', '#c084fc'], confetti: ['#ff3d8b', '#22d3ee', '#facc15', '#a3e635', '#c084fc', '#fb923c'] },
    halloween: { greet: 'Feliz Halloween!',  bulbs: ['#fb923c', '#a855f7', '#fde047'], confetti: ['#fb923c', '#a855f7', '#111827', '#fde047'] },
  },
  current: null, canvas: null, parts: [], raf: 0, lastBurst: 0,

  apply(theme, wheels = []) {
    const t = this.THEMES[theme] ? theme : null;
    if (t === this.current) return;
    this.current = t;
    document.body.dataset.season = t || '';
    const chip = document.getElementById('seasonChip');
    if (chip) { chip.classList.toggle('hidden', !t); if (t) chip.textContent = this.THEMES[t].greet; }
    wheels.forEach(w => w.setBulbColors(t ? this.THEMES[t].bulbs : null));
    Sfx.theme = t;
    confetti.colors = t ? this.THEMES[t].confetti : null;
    this.start();
  },

  // partículas leves no fundo (neve, fogos, confete, morcegos)
  start() {
    cancelAnimationFrame(this.raf); this.parts = [];
    if (!this.current || matchMedia('(prefers-reduced-motion: reduce)').matches) { this.canvas?.remove(); this.canvas = null; return; }
    if (!this.canvas) { this.canvas = document.createElement('canvas'); this.canvas.className = 'season-fx'; document.body.appendChild(this.canvas); }
    // desempenho: partículas não precisam de alta resolução (dpr 1), 30 quadros por segundo e imagens prontas no lugar de sombras
    const cv = this.canvas, ctx = cv.getContext('2d'), dpr = 1, small = innerWidth < 760;
    const sprites = {};
    const sprite = (key, r, color, glow) => sprites[key] || (sprites[key] = (() => {
      const R = Math.ceil(r + glow) + 1, c = document.createElement('canvas'); c.width = c.height = R * 2; const g = c.getContext('2d');
      g.fillStyle = color; g.shadowColor = color === '#fff' ? 'rgba(255,255,255,.9)' : color; g.shadowBlur = glow;
      g.beginPath(); g.arc(R, R, r, 0, 6.283); g.fill(); return c; })());
    const resize = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
    if (this.onResize) removeEventListener('resize', this.onResize);
    this.onResize = resize; resize(); addEventListener('resize', resize);
    const theme = this.current, W = () => cv.width, H = () => cv.height, rnd = (a, b) => a + Math.random() * (b - a);
    const spawn = () => {
      if (theme === 'natal') return { x: rnd(0, W()), y: -10, r: rnd(1.6, 4.6) * dpr, vy: rnd(.5, 1.4) * dpr, vx: rnd(-.3, .3) * dpr, sway: rnd(0, 6.28) };
      if (theme === 'carnaval') return { x: rnd(0, W()), y: -10, w: rnd(6, 12) * dpr, h: rnd(3, 5) * dpr, vy: rnd(.8, 1.8) * dpr, vx: rnd(-.5, .5) * dpr, rot: rnd(0, 6), vr: rnd(-.1, .1), c: this.THEMES.carnaval.confetti[(Math.random() * 6) | 0] };
      if (theme === 'halloween') return { x: -60, y: rnd(H() * .1, H() * .65), s: rnd(1.6, 2.8) * dpr, vx: rnd(1.4, 2.6) * dpr, flap: rnd(0, 6), bat: true };
      return null;
    };
    const max = Math.round((theme === 'natal' ? 140 : theme === 'carnaval' ? 120 : theme === 'halloween' ? 9 : 0) * (small && theme !== 'halloween' ? .55 : 1));
    // começa já com o céu cheio (neve e confete espalhados pela tela)
    if (theme === 'natal' || theme === 'carnaval') for (let i = 0; i < max * .7; i++) { const q = spawn(); q.y = rnd(0, H()); this.parts.push(q); }
    if (theme === 'halloween') for (let i = 0; i < 4; i++) { const q = spawn(); q.x = rnd(0, W() * .8); this.parts.push(q); }
    let last = 0;
    const frame = now => {
      this.raf = requestAnimationFrame(frame);
      if (now - last < 31 || (typeof Wheel !== 'undefined' && Wheel.paused)) return;   // ~30 quadros por segundo; para durante o BIG WIN
      const k = last ? Math.min(3, (now - last) / 16.7) : 1; last = now;   // mesmo ritmo de movimento que antes
      ctx.clearRect(0, 0, W(), H());
      if (this.parts.length < max && Math.random() < (theme === 'halloween' ? .025 : .5)) { const p = spawn(); if (p) this.parts.push(p); }
      // fogos de Ano Novo a cada ~1,6 s
      if (theme === 'anonovo' && now - this.lastBurst > 1100) {
        this.lastBurst = now;
        const cx = rnd(W() * .1, W() * .9), cy = rnd(H() * .08, H() * .45), col = ['#ffe7a8', '#ffffff', '#f2c46d', '#c4b5fd'][(Math.random() * 4) | 0];
        for (let i = 0; i < 60; i++) { const a = (i / 60) * 6.283, sp = rnd(1.8, 4.2) * dpr; this.parts.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, c: col, spark: true }); }
      }
      this.parts = this.parts.filter(p => {
        if (p.spark) {
          p.x += p.vx * k; p.y += p.vy * k; p.vy += .03 * dpr * k; p.vx *= Math.pow(.985, k); p.life -= .012 * k;
          const sp = sprite('s' + p.c, 2.4, p.c, 8);
          ctx.globalAlpha = Math.max(0, p.life); ctx.drawImage(sp, p.x - sp.width / 2, p.y - sp.height / 2);
          return p.life > 0;
        }
        if (p.bat) {
          p.x += p.vx * k; p.flap += .28 * k; p.y += Math.sin(p.flap * .45) * .7 * k;
          const f = Math.sin(p.flap);                       // batida das asas
          ctx.save(); ctx.translate(p.x, p.y); ctx.scale(p.s, p.s);
          ctx.globalAlpha = .95; ctx.fillStyle = '#1c0a30'; ctx.shadowColor = 'rgba(251,146,60,.9)'; ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.moveTo(0, -1);
          // asa esquerda com a borda recortada
          ctx.quadraticCurveTo(-9, -9 + f * 6, -22, -3 + f * 9);
          ctx.quadraticCurveTo(-18, 1 + f * 4, -15, 0 + f * 3); ctx.quadraticCurveTo(-12, 4 + f * 2, -8, 2 + f);
          ctx.quadraticCurveTo(-5, 5, -2, 3);
          // corpo
          ctx.quadraticCurveTo(0, 7, 2, 3);
          // asa direita
          ctx.quadraticCurveTo(5, 5, 8, 2 + f); ctx.quadraticCurveTo(12, 4 + f * 2, 15, 0 + f * 3);
          ctx.quadraticCurveTo(18, 1 + f * 4, 22, -3 + f * 9); ctx.quadraticCurveTo(9, -9 + f * 6, 0, -1);
          ctx.fill();
          // cabeça com orelhas
          ctx.beginPath(); ctx.arc(0, -2, 2.6, 0, 6.283); ctx.fill();
          ctx.beginPath(); ctx.moveTo(-2.2, -3.5); ctx.lineTo(-1.6, -7); ctx.lineTo(-.4, -4); ctx.moveTo(2.2, -3.5); ctx.lineTo(1.6, -7); ctx.lineTo(.4, -4); ctx.fill();
          ctx.restore();
          return p.x < W() + 80;
        }
        p.y += p.vy * k; p.x += p.vx * k;
        if (theme === 'natal') { p.sway += .02 * k; p.x += Math.sin(p.sway) * .3 * dpr * k; ctx.globalAlpha = .9;
          const sp = sprite('n' + Math.round(p.r * 2), Math.round(p.r * 2) / 2, '#fff', Math.round(p.r * 2)); ctx.drawImage(sp, p.x - sp.width / 2, p.y - sp.height / 2); }
        else { p.rot += p.vr * k; ctx.globalAlpha = .75; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore(); }
        return p.y < H() + 20;
      });
      ctx.globalAlpha = 1;
    };
    this.raf = requestAnimationFrame(frame);
  },
};

// ---------- BIG WIN em tela cheia ----------
const BigWin = {
  show(prizeName) {
    return new Promise(resolve => {
      const el = document.getElementById('bigWin');
      const prize = document.getElementById('bigWinPrize');
      prize.textContent = prizeName; prize.dataset.text = prizeName;
      prize.parentElement.style.setProperty('--fs', prizeName.length > 18 ? '.62' : prizeName.length > 11 ? '.8' : '1');
      // poucas moedas, devagar, com profundidade (as do fundo ficam desfocadas)
      const rain = document.getElementById('bigWinRain');
      rain.innerHTML = Array.from({ length: 12 }, (_, i) => {
        const depth = i % 3, size = [22, 34, 52][depth], blur = [2.5, .8, 0][depth], x = 4 + Math.random() * 92;
        return `<svg class="bw-coin" style="left:${x}%;width:${size}px;height:${size}px;filter:blur(${blur}px);opacity:${[.45, .75, 1][depth]};`
          + `animation-delay:${(1 + Math.random() * 2.2).toFixed(2)}s;animation-duration:${(5 - depth + Math.random()).toFixed(2)}s"><use href="#i-coin"/></svg>`;
      }).join('');
      el.classList.remove('hidden', 'out', 'play'); void el.offsetWidth; el.classList.add('play');
      setTimeout(() => { Wheel.paused = true; }, 500);   // a roleta fica coberta: para de desenhá-la
      Sfx.bigWin();
      setTimeout(() => confetti(5200, { container: el, intensity: 1.3 }), 520);   // no momento do impacto
      let done = false;
      const finish = () => {
        if (done) return; done = true;
        el.classList.add('out'); Wheel.paused = false;
        setTimeout(() => { el.classList.add('hidden'); el.classList.remove('play', 'out'); rain.innerHTML = ''; el.querySelectorAll('canvas').forEach(c => c.remove()); resolve(); }, 600);
      };
      setTimeout(finish, 5600);
      setTimeout(() => { el.onclick = finish; }, 900);   // evita fechar por um toque acidental no começo
    });
  },
};

// ---------- app instalável ----------
const Pwa = {
  deferred: null,
  standalone: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
  isIOS: () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  canInstall() { return !this.standalone() && (!!this.deferred || this.isIOS()); },
  async install() {
    if (this.deferred) {
      this.deferred.prompt();
      const r = await this.deferred.userChoice.catch(() => ({}));
      this.deferred = null;
      return r.outcome === 'accepted' ? 'installed' : 'dismissed';
    }
    return this.isIOS() ? 'ios' : 'unavailable';
  },
};
addEventListener('beforeinstallprompt', e => { e.preventDefault(); Pwa.deferred = e; document.dispatchEvent(new Event('pwa-change')); });
addEventListener('appinstalled', () => { Pwa.deferred = null; document.dispatchEvent(new Event('pwa-change')); });
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

// ---------- notificações ----------
const PushClient = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  // no iPhone, notificação só funciona com o app instalado na tela de início
  needsInstall: () => Pwa.isIOS() && !Pwa.standalone(),
  async current() {
    if (!this.supported()) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  },
  async enable() {
    if (this.needsInstall()) throw new Error('No iPhone, instale o app na tela de início primeiro (menu → Instalar app). Depois ative as notificações por lá.');
    if (!this.supported()) throw new Error('Este navegador não aceita notificações.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Você não permitiu as notificações. Dá para liberar nas configurações do navegador.');
    const reg = await navigator.serviceWorker.ready;
    const { key } = await (await fetch('/api/push/key')).json();
    const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - key.length % 4) % 4));
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, ch => ch.charCodeAt(0)) });
    const res = await fetch('/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON() }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Não foi possível ativar.');
    return true;
  },
  async disable() {
    const sub = await this.current();
    if (!sub) return;
    await fetch('/api/push/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    await sub.unsubscribe();
  },
};
