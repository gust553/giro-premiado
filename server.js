require('./env');
const express = require('express');
const compression = require('compression');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { db, tx, getSetting, setSetting, ON_CLOUDFLARE } = require('./db');
const totp = require('./totp');
const af = require('./antifraud');
const aff = require('./affiliates');
const shop = require('./shop');
const ann = require('./announcements');
const bonus = require('./bonus');
const events = require('./events');
const push = require('./push');
const limits = require('./limits');
const mp = require('./mercadopago');
const backup = require('./backup');
const activity = require('./activity');
const codes = require('./codes');
const support = require('./support');
const rooms = require('./rooms');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_USER = process.env.ADMIN_USER;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const IS_PROD = process.env.NODE_ENV === 'production';
const SITE_NAME = process.env.SITE_NAME || 'Giro Premiado';

if (!JWT_SECRET || !ADMIN_USER || !ADMIN_PASSWORD) {
  console.error('Defina JWT_SECRET, ADMIN_USER e ADMIN_PASSWORD no arquivo .env (veja .env.example)');
  process.exit(1);
}
const weak = ADMIN_PASSWORD.length < 12 || /^(admin|senha|password|123)/i.test(ADMIN_PASSWORD) || JWT_SECRET.length < 32;
if (weak) {
  const msg = 'ADMIN_PASSWORD precisa ter 12+ caracteres (sem começar com admin/senha/123) e JWT_SECRET 32+ caracteres.';
  if (IS_PROD) { console.error('ERRO: ' + msg); process.exit(1); }
  console.warn('⚠️  AVISO: ' + msg + ' Em produção o servidor não inicia assim.');
}

if (IS_PROD && !process.env.TRUST_PROXY && !ON_CLOUDFLARE)
  console.warn('⚠️  AVISO: defina TRUST_PROXY=1 quando o site roda atrás da hospedagem/proxy (Render, Railway, Caddy...). ' +
    'Sem isso todos os jogadores parecem ter o mesmo IP e os limites antifraude bloqueiam gente honesta.');
if (/^(true|\*)$/i.test(process.env.TRUST_PROXY || ''))
  console.warn('⚠️  AVISO: TRUST_PROXY=true deixa qualquer um falsificar o IP. Use o número de proxies (normalmente 1).');

const app = express();
app.disable('x-powered-by');
// (na Cloudflare a compressão é feita pela própria rede dela)
if (!ON_CLOUDFLARE) app.use(compression());   // textos (HTML, CSS, JS, JSON) vão comprimidos: ~4x menos dados no celular
// Na Cloudflare o IP real do jogador vem no cabeçalho CF-Connecting-IP, que a Cloudflare preenche (o jogador não consegue falsificar)
if (ON_CLOUDFLARE) app.use((req, res, next) => {
  Object.defineProperty(req, 'ip', { value: req.get('cf-connecting-ip') || '0.0.0.0', configurable: true });
  next();
});
// Atrás de proxy (Nginx, Cloudflare, Railway, Render...) defina TRUST_PROXY=1 para pegar o IP real
const tp = process.env.TRUST_PROXY;
if (tp) app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp === 'true' ? true : tp);

// cabeçalhos de segurança
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  if (IS_PROD) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});
// anúncios podem ter textos maiores; o resto da API aceita só pedidos pequenos
const jsonSmall = express.json({ limit: '20kb' }), jsonBig = express.json({ limit: '300kb' });
app.use((req, res, next) => (req.path.startsWith('/api/admin/announcements') ? jsonBig : jsonSmall)(req, res, next));
app.use(cookieParser());
app.use(af.deviceMiddleware(JWT_SECRET));

app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// Proteção CSRF: toda escrita na API precisa ser JSON (um site de terceiros não consegue enviar isso sem permissão)
app.use('/api', (req, res, next) => {
  // envio de arquivo do admin: só com o cabeçalho próprio (outro site não consegue enviar esse cabeçalho)
  if (req.method === 'POST' && req.path === '/admin/media' && req.get('X-Upload') === '1') return next();
  // (confere o cabeçalho e não o corpo: pedidos sem corpo, como "sair" ou "abrir caixa", também precisam passar.
  //  Um site de terceiros não consegue mandar este cabeçalho sem a permissão do navegador.)
  if (req.method !== 'GET' && req.method !== 'HEAD' && !/^application\/json\s*(;|$)/i.test(req.get('content-type') || ''))
    return res.status(415).json({ error: 'Requisição inválida.' });
  next();
});
// (na Cloudflare as páginas e arquivos são entregues pelo cloudflare/worker.js, antes de chegar aqui)
if (!ON_CLOUDFLARE) {
// ---------- arquivos do site com cache inteligente ----------
// Cada CSS/JS ganha uma "impressão digital" (?v=...) no HTML. O celular guarda o arquivo por 1 ano e só baixa de novo
// quando o arquivo muda (a impressão digital muda a cada atualização do site).
const PUB = path.join(__dirname, 'public');
const assetVer = {};
for (const f of fs.readdirSync(PUB)) if (/\.(js|css|svg)$/.test(f) && f !== 'sw.js')
  assetVer['/' + f] = crypto.createHash('sha1').update(fs.readFileSync(path.join(PUB, f))).digest('hex').slice(0, 10);
const htmlCache = {};
function versionedHtml(file) {
  if (!htmlCache[file]) htmlCache[file] = fs.readFileSync(path.join(PUB, file), 'utf8')
    .replace(/(src|href)="(\/[\w.-]+\.(?:js|css|svg))"/g, (m, a, u) => assetVer[u] ? `${a}="${u}?v=${assetVer[u]}"` : m);
  return htmlCache[file];
}
const sendHtml = file => (req, res) => { res.set('Cache-Control', 'no-cache'); res.type('html').send(versionedHtml(file)); };
app.get(['/', '/index.html'], sendHtml('index.html'));
app.get('/admin', sendHtml('admin.html'));
app.use(express.static(PUB, {
  index: false, cacheControl: false,
  setHeaders(res, file) {
    const q = res.req.query || {};
    if (q.v && assetVer['/' + path.basename(file)] === q.v) res.set('Cache-Control', 'public, max-age=31536000, immutable');
    else if (/[\\/](fonts|icons)[\\/]/.test(file)) res.set('Cache-Control', 'public, max-age=2592000');   // 30 dias
    else res.set('Cache-Control', 'no-cache');   // sempre confere se mudou (resposta 304 rápida quando não mudou)
  },
}));
}

// usado pela hospedagem para saber se o site está no ar
app.get('/healthz', (req, res) => { db.prepare('SELECT 1').get(); res.type('text').send('ok'); });

// ---------- helpers ----------
const baseCookie = { httpOnly: true, sameSite: 'lax', secure: IS_PROD };

function sign(payload, res, name, hours) {
  res.cookie(name, jwt.sign(payload, JWT_SECRET, { expiresIn: Math.round(hours * 3600) }), { ...baseCookie, maxAge: Math.round(hours * 3600_000) });
}
function readToken(req, name) {
  try { return jwt.verify(req.cookies[name], JWT_SECRET); } catch { return null; }
}
const fail = (status, message) => Object.assign(new Error(message), { status });

function requireUser(req, res, next) {
  const p = readToken(req, 'session');
  if (!p || p.role !== 'user') return res.status(401).json({ error: 'Faça login para continuar.' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(p.id);
  if (!user) return res.status(401).json({ error: 'Conta não encontrada.' });
  if ((p.sv || 0) !== (user.sv || 0)) { res.clearCookie('session'); return res.status(401).json({ error: 'Sua sessão expirou. Entre de novo.' }); }
  if (user.blocked) { res.clearCookie('session'); return res.status(403).json({ error: 'Sua conta está bloqueada.' }); }
  req.user = user;
  next();
}

const adminSv = () => getSetting('admin_sv', '1');
function requireAdmin(req, res, next) {
  const p = readToken(req, 'admin');
  if (!p || p.role !== 'admin' || p.sv !== adminSv()) return res.status(401).json({ error: 'Acesso restrito.' });
  next();
}

// ID da plataforma: pedido no cadastro só quando ativado no admin
const pidRequired = () => getSetting('require_platform_id', '1') === '1';
const approvalRequired = () => getSetting('require_approval', '1') === '1';   // 0 = contas novas já entram aprovadas
const winnersShown = () => getSetting('show_winners', '0') === '1';   // letreiro "AO VIVO" com os últimos ganhadores (desligado por padrão)

// e-mail canônico: ignora "+apelido" e, no Gmail, os pontos (maria+1@gmail.com = m.aria@gmail.com = maria@gmail.com)
function canonEmail(e) {
  let [local, domain] = String(e).toLowerCase().split('@');
  local = local.split('+')[0];
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return local + '@' + domain;
}
const BCRYPT_DUMMY = bcrypt.hashSync('nao-existe-' + crypto.randomBytes(8).toString('hex'), 10);

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, platform_id: u.platform_id,
           verified: !!u.verified, tokens: u.tokens };
}

// Prêmios que aparecem na roleta e podem sair: ativos, com estoque e probabilidade > 0
// kind: chave da sala ('normal' = roleta de sempre, 'sala2'...'sala5') ou 'legendary' (Roleta Lendária)
function wheelPrizes(kind = 'normal') {
  return db.prepare(`SELECT id, name, color, is_loss, probability, quantity, big, value_cents, coins FROM prizes
    WHERE active = 1 AND probability > 0 AND (quantity IS NULL OR quantity > 0) AND wheel = ? ORDER BY sort, id`).all(kind);
}
const publicPrize = p => ({ id: p.id, name: p.name, color: p.color, is_loss: !!p.is_loss });
const wheelKind = k => (k === 'legendary' || rooms.isRoom(k) ? k : 'normal');

// Salas que o jogador pode escolher: a normal e as ligadas que já têm prêmios (uma sala vazia não aparece)
function availableRooms() {
  return rooms.list().filter(r => r.active).map(r => {
    const prizes = wheelPrizes(r.key);
    if (!prizes.length) return null;
    const wins = prizes.filter(p => !p.is_loss);
    // prêmio máximo: o de maior valor (sem valor informado, o mais raro)
    const top = wins.slice().sort((a, b) => (b.value_cents || 0) - (a.value_cents || 0) || a.probability - b.probability)[0];
    const highlights = wins.slice().sort((a, b) => (b.value_cents || 0) - (a.value_cents || 0) || a.probability - b.probability)
      .filter(p => p !== top).map(p => p.name).filter((n, i, a) => a.indexOf(n) === i).slice(0, 3);
    return { key: r.key, name: r.name, cost: r.cost, color: r.color, tag: r.tag, top: top ? top.name : null, highlights, prizes: prizes.map(publicPrize) };
  }).filter(Boolean);
}

// ---------- resgate ----------
function redeemConfig() {
  const channel = getSetting('redeem_channel', 'none');
  const link = getSetting('redeem_link', '');
  return channel !== 'none' && link ? { channel, link } : null;
}
const spinCode = s => s.code || `#${s.id}`;

function redeemMessage(user, spin) {
  return `Olá! Ganhei "${spin.prize_name}" no ${SITE_NAME} 🎉\n` +
    `Código do resgate: ${spinCode(spin)}\nNome: ${user.name}` + (user.platform_id ? `\nID da plataforma: ${user.platform_id}` : '');
}

// Monta o link final; no WhatsApp a mensagem já vai preenchida
function redeemFor(user, spin) {
  const cfg = redeemConfig();
  if (!cfg || spin.is_loss) return null;
  const message = redeemMessage(user, spin);
  let url = cfg.link;
  if (cfg.channel === 'whatsapp' && /^https:\/\/(wa\.me|api\.whatsapp\.com)\//.test(url)) {
    // encodeURIComponent (e não URLSearchParams) para espaços virarem %20, que o WhatsApp entende sempre
    if (!new URL(url).searchParams.get('text')) url += (url.includes('?') ? '&' : '?') + 'text=' + encodeURIComponent(message);
  }
  return { channel: cfg.channel, url, message, code: spinCode(spin) };
}

function normalizeLink(channel, raw) {
  let v = String(raw || '').trim();
  if (channel === 'whatsapp') {
    const digits = v.replace(/\D/g, '');
    if (!/^https?:/i.test(v) && digits.length >= 10 && digits.length <= 15) v = `https://wa.me/${digits}`;
    if (!/^https:\/\/(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|(www\.)?whatsapp\.com)\//i.test(v))
      return { error: 'Link do WhatsApp inválido. Use https://wa.me/5511999999999 ou só o número com DDI e DDD.' };
  } else if (channel === 'telegram') {
    if (/^@?[A-Za-z0-9_]{5,32}$/.test(v)) v = `https://t.me/${v.replace('@', '')}`;
    if (!/^https:\/\/(t\.me|telegram\.me)\//i.test(v))
      return { error: 'Link do Telegram inválido. Use https://t.me/seuusuario ou @seuusuario.' };
  }
  return { link: v };
}

// aprova a conta: libera coins, conta o convite (com a checagem antifraude) e entrega o bônus de boas-vindas
function approveUser(id, req) {
  let referral = null;
  tx(() => {
    db.prepare('UPDATE users SET verified = 1 WHERE id = ?').run(id);
    referral = aff.onVerified(id, req); bonus.onApproved(id, req);
  });
  return referral;
}

// ---------- usuário ----------
app.post('/api/register', af.limit('register', 15, 3600_000), (req, res) => {
  let { name, email, phone, password, platform_id } = req.body || {};
  name = String(name || '').trim().replace(/\s+/g, ' ');
  email = String(email || '').trim().toLowerCase();
  phone = String(phone || '').replace(/\D/g, '');
  platform_id = pidRequired() ? String(platform_id || '').trim() : null;
  password = String(password || '');

  if (name.length < 3 || name.length > 80 || !/^[\p{L}' .-]+$/u.test(name)) return res.status(400).json({ error: 'Informe seu nome completo (só letras).' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) return res.status(400).json({ error: 'E-mail inválido.' });
  if (phone.startsWith('55') && phone.length >= 12) phone = phone.slice(2);
  if (!/^[1-9]{2}9?\d{8}$/.test(phone)) return res.status(400).json({ error: 'Telefone inválido. Use DDD + número.' });
  if (password.length < 8) return res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres.' });
  if (platform_id !== null && !/^[\w.@-]{2,64}$/.test(platform_id)) return res.status(400).json({ error: 'Informe um ID da plataforma válido.' });

  const block = af.checkRegistration(req);
  if (block) {
    af.logEvent('register_blocked', { req, detail: `${block.reason} · ${email}${platform_id ? ' · ' + platform_id : ''}` });
    return res.status(block.reason === 'too_fast' || block.reason === 'honeypot' ? 400 : 403).json({ error: block.msg });
  }

  if (db.prepare('SELECT 1 FROM users WHERE email = ? OR email_canon = ?').get(email, canonEmail(email)))
    return res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
  if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone))
    return res.status(409).json({ error: 'Este telefone já está cadastrado.' });
  if (platform_id && db.prepare('SELECT 1 FROM users WHERE platform_id = ? COLLATE NOCASE').get(platform_id)) {
    af.logEvent('duplicate_platform_id', { req, detail: `${platform_id} · ${email}` });
    return res.status(409).json({ error: 'Este ID da plataforma já está cadastrado.' });
  }

  // convite: só vale se o código existir e a conta de quem convidou não estiver bloqueada
  const inviter = aff.findByCode(req.body?.ref);
  const referredBy = inviter && !inviter.blocked ? inviter.id : null;

  const hash = bcrypt.hashSync(password, 10);
  const r = db.prepare(`INSERT INTO users (name, email, email_canon, phone, password_hash, platform_id, reg_ip, reg_device, last_ip, ref_code, referred_by, ref_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(name, email, canonEmail(email), phone, hash, platform_id, req.ip, req.device, req.ip, aff.newRefCode(), referredBy, referredBy ? 'pending' : null);
  const id = Number(r.lastInsertRowid);
  af.touchDevice(id, req);
  af.logEvent('register', { req, userId: id });
  bonus.onRegister(id, req);
  // aprovação automática (desligada no admin). Antitrapaça: conta criada no mesmo aparelho ou rede de outra
  // fica pendente para o admin olhar (é assim que alguém criaria várias contas para ganhar bônus de novo).
  if (!approvalRequired()) {
    // (mesmo aparelho a qualquer tempo, ou mesma rede com outro cadastro nos últimos 7 dias: redes de celular
    //  são compartilhadas por muita gente honesta, então IP sozinho só conta para cadastros recentes)
    const suspicious = db.prepare(`SELECT 1 FROM user_devices WHERE device = ? AND user_id <> ? LIMIT 1`).get(req.device, id)
      || db.prepare(`SELECT 1 FROM users WHERE reg_ip = ? AND id <> ? AND created_at > datetime('now', '-7 days') LIMIT 1`).get(req.ip, id);
    if (suspicious) af.logEvent('auto_approval_held', { req, userId: id, detail: 'mesmo aparelho ou rede de outra conta recente' });
    else approveUser(id, req);
  }
  sign({ id, role: 'user', sv: 0 }, res, 'session', 24 * 7);
  res.json({ ok: true });
});

app.post('/api/login', af.limit('login', 20, 900_000), (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (user && af.isLocked(user))
    return res.status(429).json({ error: 'Conta temporariamente travada por muitas senhas erradas. Tente mais tarde.' });
  // (sempre compara uma senha, mesmo se o e-mail não existir: o tempo de resposta não revela quem tem conta)
  const passOk = bcrypt.compareSync(String(req.body?.password || '').slice(0, 200), user ? user.password_hash : BCRYPT_DUMMY);
  if (!user || !passOk) {
    if (user) af.loginFailed(user, req);
    af.logEvent('login_failed', { req, userId: user?.id, detail: email });
    return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }
  if (user.blocked) return res.status(403).json({ error: 'Sua conta está bloqueada.' });
  af.loginOk(user, req);
  sign({ id: user.id, role: 'user', sv: user.sv || 0 }, res, 'session', 24 * 7);
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => { res.clearCookie('session'); res.json({ ok: true }); });

app.get('/api/me', requireUser, (req, res) => {
  const spins = db.prepare('SELECT id, code, prize_name, is_loss, delivered, created_at, coins FROM spins WHERE user_id = ? ORDER BY id DESC LIMIT 20')
    .all(req.user.id)
    .map(s => ({ ...s, code: s.coins ? null : spinCode(s), redeem: !s.delivered && !s.coins ? redeemFor(req.user, s) : null }));
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(fresh), spins, welcome: bonus.welcomeStatus(fresh) });
});

// caixas de presente
const bonusRoute = fn => (req, res) => {
  try { res.json(fn(req)); }
  catch (e) { if (!e.status) console.error(e); res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro inesperado.' }); }
};
app.get('/api/gift', af.limit('gift_check', 30, 60_000), requireUser, bonusRoute(req => bonus.check(req.user, req)));
app.post('/api/gift/:id/claim', af.limit('gift_claim', 20, 60_000), requireUser, bonusRoute(req => bonus.claim(req.user, Number(req.params.id), req)));

// Últimos ganhadores (nome abreviado) para o letreiro da página
app.get('/api/winners', (req, res) => {
  if (!winnersShown()) return res.json([]);
  const rows = db.prepare(`SELECT s.prize_name, s.created_at, u.name FROM spins s JOIN users u ON u.id = s.user_id
    WHERE s.is_loss = 0 ORDER BY s.id DESC LIMIT 15`).all();
  res.json(rows.map(r => {
    const [first, ...rest] = r.name.trim().split(/\s+/);
    return { name: first + (rest.length ? ' ' + rest[rest.length - 1][0] + '.' : ''), prize: r.prize_name, created_at: r.created_at };
  }));
});

// configuração pública usada pela página
// mídia dos anúncios (imagens, áudios, vídeos)
app.get('/media/:id', ann.serveMedia);

// anúncios que este visitante deve ver
app.get('/api/announcements', (req, res) => {
  const p = readToken(req, 'session');
  const u = p?.role === 'user' && db.prepare('SELECT blocked FROM users WHERE id = ?').get(p.id);
  res.json(ann.forViewer(!!u && !u.blocked));
});

// ---------- suporte (jogador logado ou visitante) ----------
// quem está no chat: jogador logado (mesmo bloqueado, para poder pedir ajuda) ou visitante identificado pelo cookie "sup"
function supportViewer(req) {
  const p = readToken(req, 'session');
  if (p?.role === 'user') {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(p.id);
    if (u && (p.sv || 0) === (u.sv || 0)) return { v: { userId: u.id }, user: u };
  }
  const g = req.cookies.sup;
  if (typeof g === 'string' && /^[\w-]{20,64}$/.test(g)) return { v: { guestKey: support.hashKey(g) } };
  return { v: {} };
}
const supRoute = fn => (req, res) => {
  try { res.json(fn(req, res)); }
  catch (e) { if (!e.status) console.error(e); res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro no suporte. Tente de novo.' }); }
};
app.get('/api/support', af.limit('support_poll', 120, 60_000), supRoute(req => {
  if (!support.config().enabled) throw Object.assign(new Error('Suporte indisponível no momento.'), { status: 404 });
  return support.viewerState(supportViewer(req).v, { after: req.query.after, seen: req.query.seen === '1' });
}));
app.post('/api/support/messages', af.limit('support_send', 30, 600_000), supRoute((req, res) => {
  if (!support.config().enabled) throw Object.assign(new Error('Suporte indisponível no momento.'), { status: 404 });
  const { v, user } = supportViewer(req);
  const r = support.userSend(v, req.body || {}, user);
  if (r.guestToken) res.cookie('sup', r.guestToken, { ...baseCookie, maxAge: 180 * 24 * 3600_000 });
  return r.state;
}));

app.get('/api/config', (req, res) => {
  const b = bonus.getConfig();
  res.json({ siteName: SITE_NAME, platformId: pidRequired(), shop: shop.getConfig().enabled,
    welcome: b.welcomeAmount ? { amount: b.welcomeAmount, onApproval: b.welcomeMode === 'on_approval' } : null,
    theme: events.themeConfig().active, support: support.config() });
});

// ---------- loja de tokens ----------
const shopRoute = fn => async (req, res) => {
  try { res.json(await fn(req, res)); }
  catch (e) {
    if (!e.status || e.status >= 500) console.error(e);
    res.status(e.status && e.status < 500 ? e.status : 502).json({ error: e.status && e.status < 500 ? e.message : 'Não foi possível gerar o pagamento agora. Tente de novo em instantes.' });
  }
};
app.get('/api/shop', requireUser, (req, res) => {
  const cfg = shop.getConfig();
  res.json({ enabled: cfg.enabled, method: cfg.method, packages: cfg.enabled ? shop.listPackages() : [], orders: shop.userOrders(req.user.id),
    tokenPriceCents: cfg.tokenPriceCents, custom: cfg.enabled && cfg.customEnabled && cfg.tokenPriceCents ? { min: cfg.customMin, max: cfg.customMax } : null });
});
app.post('/api/shop/orders', af.limit('order', 10, 3600_000), requireUser, shopRoute(req => shop.createOrder(req.user, { packageId: req.body?.package_id, quantity: req.body?.quantity }, req)));
app.get('/api/shop/orders/:code', af.limit('order_poll', 120, 60_000), requireUser, shopRoute(req => shop.getUserOrder(req.user, req.params.code, req)));
app.post('/api/shop/orders/:code/claim', requireUser, (req, res) => res.json({ ok: shop.claimOrder(req.user, req.params.code, req) }));
app.post('/api/shop/orders/:code/cancel', requireUser, (req, res) => res.json({ ok: shop.cancelOrder(req.user, req.params.code) }));

// aviso automático do Mercado Pago: confere a assinatura e reconsulta o pagamento na API
app.post('/api/webhooks/mercadopago', af.limit('mp_webhook', 120, 60_000), async (req, res) => {
  if (!mp.validSignature(req)) { af.logEvent('mp_webhook_invalid', { req }); return res.sendStatus(401); }
  res.sendStatus(200);
  const id = String(req.query['data.id'] || req.body?.data?.id || '');
  const type = req.query.type || req.body?.type;
  if (type !== 'payment' || !/^\d+$/.test(id)) return;
  const order = db.prepare('SELECT * FROM orders WHERE mp_payment_id = ?').get(id);
  if (order) shop.syncMercadoPago(order, req).catch(e => console.error('webhook MP:', e.message));
});

// nome de quem convidou (para mostrar no cadastro)
app.get('/api/ref/:code', af.limit('ref_lookup', 30, 600_000), (req, res) => {
  const u = aff.findByCode(req.params.code);
  if (!u || u.blocked || aff.getConfig().mode === 'off') return res.status(404).json({ error: 'Convite inválido.' });
  res.json({ name: aff.firstName(u.name) });
});

app.get('/api/affiliate', requireUser, (req, res) => res.json(aff.userSummary(req.user)));

app.get('/api/wheel', (req, res) => {
  res.json(wheelPrizes(wheelKind(req.query.kind)).map(publicPrize));
});
app.get('/api/rooms', (req, res) => res.json(availableRooms()));

// evento do momento (Roleta Lendária) e tema sazonal
app.get('/api/event', (req, res) => {
  const until = events.legendUntil();
  const lp = until ? wheelPrizes('legendary') : [];
  res.json({
    legendary: until && lp.length ? { until: until.toISOString(), cost: events.legendConfig().cost, prizes: lp.map(publicPrize) } : null,
    theme: events.themeConfig().active,
  });
});

// notificações no celular
app.get('/api/push/key', (req, res) => res.json({ key: push.publicKey() }));
app.post('/api/push/subscribe', af.limit('push_sub', 20, 3600_000), requireUser, (req, res) => {
  try { push.subscribe(req.user.id, req.body?.subscription); res.json({ ok: true }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.post('/api/push/unsubscribe', requireUser, (req, res) => { push.unsubscribe(req.body?.endpoint, req.user.id); res.json({ ok: true }); });

// código de resgate de coins (o admin cria; o jogador coleta pelo menu)
// (por rede o limite é folgado: na rede do celular muita gente sai pelo mesmo IP; o limite apertado é por conta)
app.post('/api/codes/redeem', af.limit('code_redeem', 60, 600_000), requireUser, (req, res) => {
  if (!af.hit('code_user:' + req.user.id, 12, 600_000))   // também por conta (não dá para adivinhar códigos trocando de rede)
    return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
  try {
    const r = codes.redeem(req.user, req.body?.code);
    activity.add('code_redeemed', { link: 'bonus', title: `🎟️ ${req.user.name} coletou o código ${r.code} (+${r.coins} coins)`,
      body: r.uses >= r.max ? `Último uso: o código ${r.code} esgotou (${r.uses}/${r.max}).` : `Usos: ${r.uses}/${r.max}.` });
    res.json(r);
  } catch (e) {
    if (e.status === 404) af.logEvent('code_invalid', { req, userId: req.user.id, detail: String(req.body?.code || '').slice(0, 30) });
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro ao coletar o código.' });
  }
});

// limite de gastos do jogador
app.get('/api/limits', requireUser, (req, res) => res.json(limits.status(req.user.id)));
app.put('/api/limits', af.limit('limits', 20, 3600_000), requireUser, (req, res) => {
  try { res.json(limits.setLimits(req.user.id, req.body || {})); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Faz de 1 a 50 giros numa única operação no banco (ou todos acontecem, ou nenhum).
// O estoque é conferido a cada giro: se um prêmio esgota no meio, ele sai dos giros seguintes.
const MAX_MULTI = 50;
function spinBatch(req, count) {
  return tx(() => {
    const user = db.prepare('SELECT tokens, blocked FROM users WHERE id = ?').get(req.user.id);
    if (user.blocked) throw fail(403, 'Sua conta está bloqueada.');
    // sala escolhida (sem sala = a roleta de sempre). Salas desligadas ou sem prêmios não aceitam giros.
    const roomKey = req.body?.room == null || req.body.room === '' ? 'normal' : String(req.body.room);
    const room = rooms.get(roomKey);
    if (!room || !room.active) throw fail(400, 'Esta sala não está disponível. Escolha outra sala.');
    // Roleta Lendária no ar? substitui a sala normal (com os prêmios e o custo dela)
    const legendary = roomKey === 'normal' && !!events.legendUntil() && events.legendaryPrizes().length > 0;
    const kind = legendary ? 'legendary' : roomKey, cost = legendary ? events.legendConfig().cost : room.cost;
    if (user.tokens < cost * count) throw fail(400, count > 1
      ? `Para ${count} giros você precisa de ${cost * count} coins (você tem ${user.tokens}).`
      : legendary ? `A Roleta Lendária custa ${cost} coins por giro.`
      : cost > 1 ? `Na ${room.name} cada giro custa ${cost} coins (você tem ${user.tokens}).` : 'Você não tem coins para girar.');
    let prizes = wheelPrizes(kind);
    if (!prizes.length || prizes.reduce((s, p) => s + p.probability, 0) <= 0) throw fail(503, 'A roleta está sem prêmios no momento.');
    const wheel = prizes.map(publicPrize);   // a roleta como estava na hora (a animação para no lugar certo)
    const results = []; let credited = 0;
    for (let i = 0; i < count; i++) {
      if (i) prizes = wheelPrizes(kind);
      const total = prizes.reduce((s, p) => s + p.probability, 0);
      if (!prizes.length || total <= 0) break;   // acabou o estoque de tudo: cobra só os giros feitos
      // sorteio ponderado com gerador criptográfico
      let r = (crypto.randomInt(0, 1_000_000_000) / 1_000_000_000) * total;
      let prize = prizes[prizes.length - 1];
      for (const p of prizes) { if (r < p.probability) { prize = p; break; } r -= p.probability; }
      if (prize.quantity !== null) db.prepare('UPDATE prizes SET quantity = quantity - 1 WHERE id = ? AND quantity > 0').run(prize.id);
      // prêmio em coins: entra no saldo na hora (já sai como entregue, sem código de resgate)
      const coins = !prize.is_loss && prize.coins > 0 ? prize.coins : 0;
      const code = prize.is_loss || coins ? null : af.redeemCode();
      const ins = db.prepare('INSERT INTO spins (user_id, prize_id, prize_name, is_loss, code, ip, device, legendary, room, coins, delivered) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(req.user.id, prize.id, prize.name, prize.is_loss, code, req.ip, req.device, legendary ? 1 : 0, roomKey, coins, coins ? 1 : 0);
      credited += coins;
      const spin = { id: Number(ins.lastInsertRowid), code, prize_name: prize.name, is_loss: prize.is_loss };
      results.push({ prize: { id: prize.id, name: prize.name, is_loss: !!prize.is_loss, big: !!prize.big && !prize.is_loss, coins }, code, redeem: coins ? null : redeemFor(req.user, spin) });
    }
    // só desconta se ainda houver coins (cliques simultâneos não deixam o saldo negativo)
    const charge = cost * results.length;
    if (!db.prepare('UPDATE users SET tokens = tokens - ? WHERE id = ? AND tokens >= ?').run(charge, req.user.id, charge).changes)
      throw fail(400, 'Você não tem coins para girar.');
    if (credited) db.prepare('UPDATE users SET tokens = tokens + ? WHERE id = ?').run(credited, req.user.id);
    return { results, wheel, legendary, cost, room: roomKey, roomName: room.name, credited, tokens: user.tokens - charge + credited };
  });
}
// aviso para o admin: prêmios para entregar
function notifyPrizes(req, b) {
  const won = b.results.filter(x => !x.prize.is_loss && !x.prize.coins);   // prêmios em coins já entraram no saldo: nada a entregar
  if (!won.length) return;
  if (won.length === 1) return activity.add('prize_won', { link: 'spins:' + won[0].code, title: `🏆 ${req.user.name} ganhou ${won[0].prize.name}`,
    body: `Código do resgate ${won[0].code}${b.legendary ? ' · Roleta Lendária' : b.room !== 'normal' ? ' · ' + b.roomName : ''}. Entregue quando o ganhador chamar.` });
  activity.add('prize_won', { link: 'spins:' + req.user.email, title: `🏆 ${req.user.name} ganhou ${won.length} prêmios em ${b.results.length} giros${b.room !== 'normal' && !b.legendary ? ' na ' + b.roomName : ''}`,
    body: won.map(w => `${w.prize.name} (${w.code})`).join(', ').slice(0, 280) });
}
const spinError = (res, e) => { res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro ao girar a roleta.' }); if (!e.status) console.error(e); };

// Limite de giros por JOGADOR (não por rede: na internet do celular muita gente sai pelo mesmo IP da operadora).
// Por rede fica só um teto alto, contra robôs.
const perUser = (name, max, windowMs) => (req, res, next) => af.hit(`${name}:u${req.user.id}`, max, windowMs) ? next()
  : (af.logEvent('rate_limited', { req, userId: req.user.id, detail: name }), res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' }));
app.post('/api/spin', af.limit('spin_ip', 1200, 60_000), requireUser, perUser('spin', 60, 60_000), (req, res) => {
  const wait = af.spinCooldown(req.user.id);
  if (wait) return res.status(429).json({ error: `Aguarde ${wait}s para girar de novo.`, wait });
  try {
    const b = spinBatch(req, 1), one = b.results[0];
    af.touchDevice(req.user.id, req);
    notifyPrizes(req, b);
    res.json({ prize: one.prize, wheel: b.wheel, legendary: b.legendary, cost: b.cost, room: b.room, tokens: b.tokens, code: one.code, redeem: one.redeem });
  } catch (e) { spinError(res, e); }
});

// giro múltiplo (x5, x10, x50): vários giros num toque, com um resumo no fim
app.post('/api/spin/multi', af.limit('spin_multi_ip', 400, 60_000), requireUser, perUser('spin_multi', 20, 60_000), (req, res) => {
  const count = Number(req.body?.count);
  if (!Number.isInteger(count) || count < 2 || count > MAX_MULTI) return res.status(400).json({ error: `Escolha de 2 a ${MAX_MULTI} giros.` });
  const wait = af.spinCooldown(req.user.id);
  if (wait) return res.status(429).json({ error: `Aguarde ${wait}s para girar de novo.`, wait });
  try {
    const b = spinBatch(req, count);
    af.touchDevice(req.user.id, req);
    notifyPrizes(req, b);
    res.json({ ...b, count: b.results.length });
  } catch (e) { spinError(res, e); }
});

// ---------- admin: login em 2 etapas (senha + Google Authenticator) ----------
const safeEq = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest(), hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

app.post('/api/admin/login', af.limit('admin_login', 5, 900_000), async (req, res) => {
  if (!safeEq(req.body?.user || '', ADMIN_USER) || !safeEq(req.body?.password || '', ADMIN_PASSWORD)) {
    af.logEvent('admin_login_failed', { req });
    return res.status(401).json({ error: 'Credenciais inválidas.' });
  }
  const secret = getSetting('admin_totp_secret');
  if (secret) {
    sign({ role: 'admin_pending', stage: 'verify' }, res, 'admin_pending', 1 / 6);
    return res.json({ step: 'verify' });
  }
  // primeiro acesso: gera o segredo e mostra o QR Code para cadastrar no app
  const newSecret = totp.generateSecret();
  sign({ role: 'admin_pending', stage: 'setup', secret: newSecret }, res, 'admin_pending', 1 / 6);
  const url = totp.otpauthUrl(newSecret, ADMIN_USER, SITE_NAME);
  res.json({ step: 'setup', secret: newSecret.replace(/(.{4})/g, '$1 ').trim(), qr: await QRCode.toDataURL(url, { margin: 1, width: 240 }) });
});

app.post('/api/admin/2fa', af.limit('admin_2fa', 6, 900_000), (req, res) => {
  const p = readToken(req, 'admin_pending');
  if (!p || p.role !== 'admin_pending') return res.status(401).json({ error: 'Sessão expirada. Entre com a senha de novo.' });

  let secret;
  if (p.stage === 'setup') {
    if (getSetting('admin_totp_secret')) return res.status(409).json({ error: 'O autenticador já foi configurado. Entre de novo.' });
    secret = p.secret;
  } else secret = getSetting('admin_totp_secret');

  const counter = totp.verify(secret, req.body?.code);
  const last = Number(getSetting('admin_totp_last', '0'));
  if (counter === null || counter <= last) {
    af.logEvent('admin_2fa_failed', { req });
    return res.status(401).json({ error: 'Código inválido ou já usado. Confira a hora do celular e tente de novo.' });
  }
  setSetting('admin_totp_last', String(counter)); // impede reutilizar o mesmo código
  if (p.stage === 'setup') {
    setSetting('admin_totp_secret', secret);
    setSetting('admin_sv', String(Number(adminSv()) + 1)); // derruba qualquer sessão antiga
    af.logEvent('admin_2fa_enabled', { req });
  }
  res.clearCookie('admin_pending');
  sign({ role: 'admin', sv: adminSv() }, res, 'admin', 12);
  af.logEvent('admin_login', { req });
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => { res.clearCookie('admin'); res.json({ ok: true }); });

app.use('/api/admin', requireAdmin);

// encerra todas as sessões de admin (ex.: entrou de um computador que não é seu)
app.post('/api/admin/logout-all', (req, res) => {
  setSetting('admin_sv', String(Number(adminSv()) + 1));
  af.logEvent('admin_logout_all', { req });
  res.clearCookie('admin');
  res.json({ ok: true });
});

app.get('/api/admin/stats', (req, res) => {
  res.json({
    users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    pending: db.prepare('SELECT COUNT(*) c FROM users WHERE verified = 0').get().c,
    tokens: db.prepare('SELECT COALESCE(SUM(tokens),0) c FROM users').get().c,
    spins: db.prepare('SELECT COUNT(*) c FROM spins').get().c,
    toDeliver: db.prepare('SELECT COUNT(*) c FROM spins WHERE is_loss = 0 AND delivered = 0').get().c,
    reviews: db.prepare("SELECT COUNT(*) c FROM users WHERE ref_status = 'review'").get().c,
    ordersReview: db.prepare("SELECT COUNT(*) c FROM orders WHERE status = 'claimed'").get().c,
    supportUnread: support.unreadCount(),
    shopEnabled: shop.getConfig().enabled,
    alerts: db.prepare(`SELECT COUNT(*) c FROM security_events WHERE created_at > datetime('now', '-1 day')
      AND type IN ('register_blocked','account_locked','admin_login_failed','admin_2fa_failed','duplicate_platform_id','rate_limited','referral_review','auto_approval_held','purchase_mismatch')`).get().c,
  });
});

// usuários
app.get('/api/admin/users', (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  const linked = af.linkedCounts();
  const rows = db.prepare(`SELECT u.id, u.name, u.email, u.phone, u.platform_id, u.verified, u.blocked, u.tokens, u.created_at, u.reg_ip, u.last_ip,
      u.ref_status, r.name AS ref_name
    FROM users u LEFT JOIN users r ON r.id = u.referred_by
    WHERE u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR u.platform_id LIKE ? ORDER BY u.id DESC LIMIT 200`).all(q, q, q, q);
  res.json(rows.map(u => ({ ...u, linked: linked[u.id] || 0 })));
});

// lista de jogadores do painel: busca, filtros (com contagem), ordem e páginas de 50
const USER_FILTERS = {
  all: '1 = 1', pending: 'u.verified = 0 AND u.blocked = 0', approved: 'u.verified = 1 AND u.blocked = 0',
  blocked: 'u.blocked = 1', coins: 'u.tokens > 0', review: "u.ref_status = 'review'",
};
const USER_SORTS = { recent: 'u.id DESC', coins: 'u.tokens DESC, u.id DESC', login: "COALESCE(u.last_login_at, '') DESC, u.id DESC", name: 'u.name COLLATE NOCASE, u.id' };
app.get('/api/admin/users/list', (req, res) => {
  const raw = String(req.query.q || '').trim().slice(0, 120), where = [], args = [];
  if (raw) {
    // aceita nome, e-mail, ID da plataforma, código de convite, telefone (com ou sem máscara) e número da conta (#123)
    const like = `%${raw}%`, digits = raw.replace(/\D/g, ''), id = (raw.match(/^#?(\d{1,9})$/) || [])[1];
    where.push(`(u.name LIKE ? OR u.email LIKE ? OR u.platform_id LIKE ? OR u.ref_code LIKE ?${digits.length >= 4 ? ' OR u.phone LIKE ?' : ''}${id ? ' OR u.id = ?' : ''})`);
    args.push(like, like, like, like); if (digits.length >= 4) args.push(`%${digits}%`); if (id) args.push(Number(id));
  }
  const linked = af.linkedCounts(), linkedIds = Object.keys(linked).map(Number).filter(Number.isInteger);
  const filters = { ...USER_FILTERS, linked: linkedIds.length ? `u.id IN (${linkedIds.join(',')})` : '0' };
  const base = where.length ? where.join(' AND ') : '1 = 1';
  const counts = Object.fromEntries(Object.entries(filters).map(([k, f]) => [k, db.prepare(`SELECT COUNT(*) c FROM users u WHERE ${base} AND ${f}`).get(...args).c]));
  const status = filters[req.query.status] ? String(req.query.status) : 'all';
  const sort = USER_SORTS[req.query.sort] || USER_SORTS.recent;
  const offset = Math.max(0, Math.min(1e6, parseInt(req.query.offset, 10) || 0)), limit = 50;
  const users = db.prepare(`SELECT u.id, u.name, u.email, u.phone, u.platform_id, u.verified, u.blocked, u.tokens, u.created_at, u.last_login_at, u.ref_status, r.name AS ref_name
    FROM users u LEFT JOIN users r ON r.id = u.referred_by WHERE ${base} AND ${filters[status]} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...args, limit, offset)
    .map(u => ({ ...u, linked: linked[u.id] || 0 }));
  res.json({ users, total: counts[status], counts, status, offset, limit });
});

// tudo sobre um jogador (painel "Editar"): dados, situação, números e últimos movimentos
app.get('/api/admin/users/:id/details', (req, res) => {
  const u = db.prepare(`SELECT u.id, u.name, u.email, u.phone, u.platform_id, u.verified, u.blocked, u.tokens, u.created_at, u.reg_ip, u.last_ip, u.last_login_at,
      u.locked_until, u.ref_code, u.ref_status, r.id AS ref_id, r.name AS ref_name
    FROM users u LEFT JOIN users r ON r.id = u.referred_by WHERE u.id = ?`).get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado.' });
  const sp = db.prepare(`SELECT COUNT(*) spins, COALESCE(SUM(is_loss = 0), 0) wins, COALESCE(SUM(is_loss = 0 AND delivered = 0), 0) pending FROM spins WHERE user_id = ?`).get(u.id);
  const paid = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(amount_cents), 0) cents FROM orders WHERE user_id = ? AND status = 'paid'`).get(u.id);
  res.json({
    ...u, locked: !!db.prepare("SELECT 1 FROM users WHERE id = ? AND locked_until > datetime('now')").get(u.id),
    linked: af.linkedCounts()[u.id] || 0,
    stats: { spins: sp.spins, wins: sp.wins, pending: sp.pending, paid_orders: paid.n, paid_cents: paid.cents,
             invited: db.prepare('SELECT COUNT(*) c FROM users WHERE referred_by = ?').get(u.id).c },
    coins_log: db.prepare('SELECT amount, reason, created_at FROM token_log WHERE user_id = ? ORDER BY id DESC LIMIT 15').all(u.id),
    last_spins: db.prepare('SELECT id, code, prize_name, is_loss, delivered, coins, created_at FROM spins WHERE user_id = ? ORDER BY id DESC LIMIT 10').all(u.id)
      .map(s => ({ ...s, code: s.is_loss ? null : spinCode(s) })),
  });
});

app.patch('/api/admin/users/:id', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
  const { verified, blocked } = req.body || {};
  let referral = null;
  if (verified !== undefined) {
    if (verified && !user.verified) referral = approveUser(user.id, req);
    else db.prepare('UPDATE users SET verified = ? WHERE id = ?').run(verified ? 1 : 0, user.id);
  }
  if (blocked !== undefined) {
    db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(blocked ? 1 : 0, user.id);
    af.logEvent(blocked ? 'user_blocked' : 'user_unblocked', { req, userId: user.id });
  }
  res.json({ ok: true, referral });
});

// editar os dados de um jogador (nome, e-mail, telefone, ID da plataforma) e trocar a senha de quem esqueceu
app.get('/api/admin/users/:id/profile', (req, res) => {
  const u = db.prepare('SELECT id, name, email, phone, platform_id FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Usuário não encontrado.' });
  res.json(u);
});
app.put('/api/admin/users/:id/profile', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
  const b = req.body || {};
  const name = String(b.name ?? user.name).trim().replace(/\s+/g, ' ');
  const email = String(b.email ?? user.email).trim().toLowerCase();
  let phone = String(b.phone ?? user.phone).replace(/\D/g, '');
  const pid = b.platform_id === undefined ? user.platform_id : (String(b.platform_id || '').trim() || null);
  const password = b.password ? String(b.password) : '';
  if (name.length < 3 || name.length > 80 || !/^[\p{L}' .-]+$/u.test(name)) return res.status(400).json({ error: 'Nome inválido (de 3 a 80 letras).' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) return res.status(400).json({ error: 'E-mail inválido.' });
  if (phone.startsWith('55') && phone.length >= 12) phone = phone.slice(2);
  if (!/^[1-9]{2}9?\d{8}$/.test(phone)) return res.status(400).json({ error: 'Telefone inválido. Use DDD + número.' });
  if (pid !== null && !/^[\w.@-]{2,64}$/.test(pid)) return res.status(400).json({ error: 'ID da plataforma inválido.' });
  if (password && (password.length < 8 || password.length > 200)) return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 8 caracteres.' });
  if (db.prepare('SELECT 1 FROM users WHERE (email = ? OR email_canon = ?) AND id <> ?').get(email, canonEmail(email), user.id))
    return res.status(409).json({ error: 'Este e-mail já é de outra conta.' });
  if (db.prepare('SELECT 1 FROM users WHERE phone = ? AND id <> ?').get(phone, user.id)) return res.status(409).json({ error: 'Este telefone já é de outra conta.' });
  if (pid && db.prepare('SELECT 1 FROM users WHERE platform_id = ? COLLATE NOCASE AND id <> ?').get(pid, user.id))
    return res.status(409).json({ error: 'Este ID da plataforma já é de outra conta.' });
  const changed = [];
  if (name !== user.name) changed.push('nome');
  if (email !== user.email) changed.push('e-mail');
  if (phone !== user.phone) changed.push('telefone');
  if ((pid || null) !== (user.platform_id || null)) changed.push('ID da plataforma');
  const logout = !!password && b.logoutAll !== false;
  tx(() => {
    db.prepare('UPDATE users SET name = ?, email = ?, email_canon = ?, phone = ?, platform_id = ? WHERE id = ?')
      .run(name, email, canonEmail(email), phone, pid, user.id);
    if (password) {
      // senha nova: destrava a conta (se travou por senha errada) e, por padrão, desconecta todos os aparelhos
      db.prepare(`UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL${logout ? ', sv = sv + 1' : ''} WHERE id = ?`)
        .run(bcrypt.hashSync(password, 10), user.id);
      changed.push('senha');
    }
  });
  if (changed.length) af.logEvent('user_edited_by_admin', { req, userId: user.id, detail: changed.join(', ') + (logout ? ' · aparelhos desconectados' : '') });
  res.json({ ok: true, changed, user: db.prepare('SELECT id, name, email, phone, platform_id FROM users WHERE id = ?').get(user.id) });
});

app.post('/api/admin/users/:id/tokens', (req, res) => {
  const amount = parseInt(req.body?.amount, 10);
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 10000)
    return res.status(400).json({ error: 'Quantidade inválida.' });
  try {
    const tokens = tx(() => {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
      if (!user) throw fail(404, 'Usuário não encontrado.');
      if (amount > 0 && !user.verified) throw fail(400, 'Aprove esta conta antes de dar coins.');
      if (amount > 0 && user.blocked) throw fail(400, 'Usuário bloqueado não pode receber coins.');
      // aviso de conta suspeita: precisa confirmar
      const linked = af.linkedCounts()[user.id] || 0;
      if (amount > 0 && linked && !req.body?.force)
        throw Object.assign(fail(409, `Atenção: esta conta divide aparelho ou rede com ${linked} outra(s) conta(s). Confira na aba Antifraude.`), { needsConfirm: true });
      const next = Math.max(0, user.tokens + amount);
      db.prepare('UPDATE users SET tokens = ? WHERE id = ?').run(next, user.id);
      db.prepare('INSERT INTO token_log (user_id, amount, reason) VALUES (?, ?, ?)')
        .run(user.id, next - user.tokens, String(req.body?.reason || '').slice(0, 200) || null);
      // (coins dados pelo admin ficam só com o jogador: não geram % para quem convidou)
      return next;
    });
    res.json({ ok: true, tokens });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message, needsConfirm: !!e.needsConfirm });
  }
});

// loja
app.get('/api/admin/shop', (req, res) => res.json({ config: shop.getConfig(), packages: shop.listPackages(true), stats: shop.adminStats() }));
app.put('/api/admin/shop/config', (req, res) => {
  const r = shop.setConfig(req.body || {});
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
app.post('/api/admin/shop/packages', (req, res) => { const r = shop.savePackage(null, req.body || {}); res.status(r.error ? 400 : 200).json(r); });
app.put('/api/admin/shop/packages/:id', (req, res) => { const r = shop.savePackage(Number(req.params.id), req.body || {}); res.status(r.error ? 400 : 200).json(r); });
app.delete('/api/admin/shop/packages/:id', (req, res) => { shop.deletePackage(Number(req.params.id)); res.json({ ok: true }); });
app.get('/api/admin/shop/orders', (req, res) => res.json(shop.adminOrders(String(req.query.filter || ''), String(req.query.q || '').trim())));
app.post('/api/admin/shop/orders/:id/approve', (req, res) => {
  try { res.json({ ok: true, credited: shop.markPaid(Number(req.params.id), 'aprovado pelo admin', req) }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.post('/api/admin/shop/orders/:id/reject', (req, res) => res.json({ ok: shop.rejectOrder(Number(req.params.id), req) }));
app.post('/api/admin/shop/orders/:id/sync', async (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!o) return res.status(404).json({ error: 'Pedido não encontrado.' });
  try { const r = await shop.syncMercadoPago(o, req); res.json({ ok: true, status: r.status }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});

// eventos: Roleta Lendária, tema sazonal e notificações
app.get('/api/admin/events', (req, res) => {
  const until = events.legendUntil();
  res.json({ legend: { ...events.legendConfig(), until: until && until.toISOString(), prizes: events.legendaryPrizes().length },
    theme: events.themeConfig(), push: { subscribers: push.count() } });
});
app.put('/api/admin/events', (req, res) => {
  try {
    if (req.body?.legend) events.setLegendConfig(req.body.legend);
    if (req.body?.theme) events.setTheme(String(req.body.theme));
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.post('/api/admin/legend/start', (req, res) => {
  try {
    const raw = req.body?.minutes, min = raw === undefined || raw === null || raw === '' ? undefined : Number(raw);
    if (min !== undefined && (!Number.isInteger(min) || min < 1 || min > 1440)) return res.status(400).json({ error: 'Duração inválida (1 a 1440 minutos).' });
    res.json({ ok: true, until: events.startLegend(min, 'admin').toISOString() });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.post('/api/admin/legend/stop', (req, res) => { events.stopLegend(); res.json({ ok: true }); });
app.post('/api/admin/push/send', af.limit('admin_push', 10, 3600_000), async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 60), body = String(req.body?.body || '').trim().slice(0, 160);
  if (!title) return res.status(400).json({ error: 'Escreva o título da notificação.' });
  const r = await push.toAll({ title, body, url: '/', tag: 'admin-' + Date.now() });
  af.logEvent('push_broadcast', { req, detail: `${title} · ${r.ok} entregues` });
  res.json(r);
});

// bônus
app.get('/api/admin/bonus', (req, res) => res.json(bonus.adminOverview()));
app.put('/api/admin/bonus', (req, res) => {
  try { res.json(bonus.setConfig(req.body || {})); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// anúncios (popup)
const annRoute = fn => (req, res) => {
  try { res.json(fn(req)); }
  catch (e) { if (!e.status) console.error(e); res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro ao salvar o anúncio.' }); }
};
app.post('/api/admin/media', express.raw({ type: () => true, limit: `${ann.LIMITS.video + 1}mb` }), annRoute(req => ann.saveMedia(req.body)));
app.get('/api/admin/announcements', annRoute(() => ann.list()));
app.post('/api/admin/announcements', annRoute(req => ann.save(null, req.body || {})));
app.put('/api/admin/announcements/:id', annRoute(req => ann.save(Number(req.params.id), req.body || {})));
app.patch('/api/admin/announcements/:id', annRoute(req => {
  if (req.body?.active !== undefined) ann.setActive(Number(req.params.id), !!req.body.active);
  if (req.body?.move) ann.move(Number(req.params.id), Number(req.body.move));
  return { ok: true };
}));
app.delete('/api/admin/announcements/:id', annRoute(req => { ann.remove(Number(req.params.id)); return { ok: true }; }));

// afiliados
app.get('/api/admin/affiliates', (req, res) => res.json(aff.adminOverview()));
app.get('/api/admin/affiliates/:id/network', (req, res) => {
  const r = aff.adminNetwork(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Afiliado não encontrado.' });
  res.json(r);
});
app.put('/api/admin/affiliates/config', (req, res) => {
  const r = aff.setConfig(req.body || {});
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
app.post('/api/admin/affiliates/:id/review', (req, res) => {
  const ok = tx(() => aff.review(Number(req.params.id), !!req.body?.approve, req));
  if (!ok) return res.status(404).json({ error: 'Convite não está em análise.' });
  res.json({ ok: true });
});

// antifraude
app.get('/api/admin/fraud', (req, res) => {
  const events = db.prepare(`SELECT e.*, u.name, u.email FROM security_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.type NOT IN ('register', 'admin_login', 'gift_claimed', 'welcome_bonus', 'purchase_created') ORDER BY e.id DESC LIMIT 150`).all();
  res.json({ groups: af.linkedGroups(), events, config: af.CFG });
});

// prêmios
function validPrize(b) {
  const name = String(b.name || '').trim();
  if (!name || name.length > 40) return { error: 'Nome do prêmio inválido (até 40 caracteres).' };
  const color = /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : '#f59e0b';
  const quantity = b.quantity === '' || b.quantity === null || b.quantity === undefined ? null : parseInt(b.quantity, 10);
  if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) return { error: 'Quantidade inválida.' };
  const probability = Number(b.probability);
  if (!Number.isFinite(probability) || probability < 0 || probability > 100) return { error: 'Probabilidade deve ser entre 0 e 100.' };
  // valor do prêmio (para a calculadora de retorno): o informado, ou o "R$" do nome; "não ganhou" vale 0
  let value_cents = null;
  if (b.is_loss) value_cents = 0;
  else if (b.value !== undefined && b.value !== null && String(b.value).trim() !== '') {
    value_cents = Math.round(Number(String(b.value).replace(/[^\d,.]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
    if (!Number.isInteger(value_cents) || value_cents < 0 || value_cents > 100_000_000) return { error: 'Valor do prêmio inválido.' };
  } else value_cents = events.valueFromName(name);
  // prêmio em coins (entra no saldo na hora): o valor dele sai do preço do coin, na calculadora
  const coins = b.coins === undefined || b.coins === null || String(b.coins).trim() === '' ? 0 : Number(b.coins);
  if (!Number.isInteger(coins) || coins < 0 || coins > 100000) return { error: 'Prêmio em coins: um número inteiro de 0 a 100.000.' };
  if (coins && b.is_loss) return { error: 'Um prêmio em coins não pode ser "não ganhou nada".' };
  if (coins) value_cents = null;
  return { name, color, quantity, probability, is_loss: b.is_loss ? 1 : 0, active: b.active === false ? 0 : 1,
    wheel: wheelKind(b.wheel), big: b.big && !b.is_loss ? 1 : 0, value_cents, coins };
}

// Calculadora de retorno: quanto cada giro paga em média em prêmios, comparado com o que o jogador paga pelo giro
function economics(kind) {
  const live = wheelPrizes(kind), total = live.reduce((s, p) => s + p.probability, 0);
  const coins = kind === 'legendary' ? events.legendConfig().cost : (rooms.get(kind) || { cost: 1 }).cost;
  const unit = shop.getConfig().tokenPriceCents, priceCents = unit * coins;
  const prizes = live.map(p => {
    const chance = total ? p.probability / total : 0;
    if (p.coins > 0) p.value_cents = p.coins * unit;   // prêmio em coins vale o preço dos coins
    return { id: p.id, name: p.name, is_loss: !!p.is_loss, coins: p.coins || 0, probability: p.probability, value_cents: p.is_loss ? 0 : p.value_cents,
      chance, one_in: chance ? Math.round(1 / chance) : null, ev_cents: chance * (p.is_loss ? 0 : (p.value_cents || 0)) };
  });
  const ev = prizes.reduce((s, p) => s + p.ev_cents, 0);
  return { wheel: kind, coins, price_cents: priceCents, ev_cents: ev, rtp: priceCents ? ev / priceCents : null,
    win_chance: prizes.filter(p => !p.is_loss).reduce((s, p) => s + p.chance, 0),
    missing: prizes.filter(p => !p.is_loss && p.value_cents == null).map(p => p.name), prizes };
}
// Arredonda chances para 3 casas mantendo a soma exatamente em 100% (a sobra vai para a maior fatia)
function exact100(list) {
  const units = list.map(x => Math.max(0, Math.round(x.to * 1000)));   // em milésimos de %
  const diff = 100000 - units.reduce((a, b) => a + b, 0);
  if (diff && units.length) { const i = units.indexOf(Math.max(...units)); units[i] = Math.max(0, units[i] + diff); }
  return list.map((x, i) => ({ ...x, to: units[i] / 1000 }));
}
// Ajuste do retorno: multiplica as chances dos prêmios pelo mesmo fator e os "Não foi dessa vez" completam até 100%.
// Com c = chance atual (soma 100), V = Σ c·valor dos prêmios:  retorno(g) = g·V / 100 / preço  →  g = 100·alvo / V
function rebalance(kind, rtpPercent) {
  const e = economics(kind);
  if (!e.price_cents) throw fail(400, 'Defina o preço do coin na aba Loja de coins para calcular o retorno.');
  if (e.missing.length) throw fail(400, `Informe o valor de: ${e.missing.join(', ')}.`);
  const wins = e.prizes.filter(p => !p.is_loss), losses = e.prizes.filter(p => p.is_loss);
  if (!wins.length) throw fail(400, 'Não há prêmios ativos nesta roleta.');
  if (!losses.length) throw fail(400, 'Adicione pelo menos um "Não foi dessa vez" ativo: é ele que completa os 100%.');
  const c = p => p.chance * 100;                                       // chance atual em %
  const T = rtpPercent / 100 * e.price_cents, V = wins.reduce((s, p) => s + c(p) * (p.value_cents || 0), 0);
  if (V <= 0) throw fail(400, 'Os prêmios desta roleta estão sem valor: informe o valor de cada um.');
  const g = 100 * T / V, W = wins.reduce((s, p) => s + c(p), 0) * g;
  if (W >= 100) throw fail(400, 'Esse retorno é alto demais para os valores destes prêmios. Escolha um retorno menor.');
  const L = losses.reduce((s, p) => s + c(p), 0);
  const plan = exact100([
    ...wins.map(p => ({ id: p.id, name: p.name, is_loss: false, from: p.probability, to: Math.max(c(p) > 0 ? 0.001 : 0, c(p) * g) })),
    ...losses.map(p => ({ id: p.id, name: p.name, is_loss: true, from: p.probability, to: (100 - W) * (L ? c(p) / L : 1 / losses.length) })),
  ]);
  const val = id => (e.prizes.find(p => p.id === id).value_cents || 0);
  const ev = plan.reduce((s, x) => s + x.to / 100 * (x.is_loss ? 0 : val(x.id)), 0);
  return { factor: g, before: e.rtp, after: ev / e.price_cents, win_chance_after: plan.filter(x => !x.is_loss).reduce((s, x) => s + x.to, 0) / 100, changes: plan };
}

// Salva as chances de uma roleta de uma vez. A soma dos prêmios que podem sair (ativos e com estoque) precisa dar 100%:
// assim o número digitado é exatamente a chance real.
function saveChances(kind, items) {
  if (!Array.isArray(items) || !items.length || items.length > 200) throw fail(400, 'Nenhuma chance para salvar.');
  return tx(() => {
    const own = new Map(db.prepare('SELECT id, active, quantity FROM prizes WHERE wheel = ?').all(kind).map(p => [p.id, p]));
    for (const it of items) {
      const id = Number(it.id), pr = Number(it.probability);
      if (!own.has(id)) throw fail(400, 'Prêmio de outra roleta na lista.');
      if (!Number.isFinite(pr) || pr < 0 || pr > 100 || Math.abs(pr * 1000 - Math.round(pr * 1000)) > 1e-6) throw fail(400, 'Cada chance deve ficar entre 0 e 100%, com até 3 casas decimais.');
      db.prepare('UPDATE prizes SET probability = ? WHERE id = ?').run(pr, id);
    }
    const sum = db.prepare('SELECT COALESCE(SUM(probability), 0) s FROM prizes WHERE wheel = ? AND active = 1 AND (quantity IS NULL OR quantity > 0)').get(kind).s;
    if (Math.abs(sum - 100) > 0.0005) throw fail(400, `As chances somam ${String(+sum.toFixed(3)).replace('.', ',')}%. Elas precisam somar 100%.`);
    return { ok: true, sum: 100 };
  });
}

app.get('/api/admin/prizes', (req, res) => {
  res.json(db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM spins s WHERE s.prize_id = p.id) AS won FROM prizes p ORDER BY p.wheel = 'legendary', p.sort, p.id`).all());
});

// salas: nome, custo por giro, cor, selo e se está ligada
app.get('/api/admin/rooms', (req, res) => {
  const counts = Object.fromEntries(db.prepare(`SELECT wheel, COUNT(*) c FROM prizes WHERE active = 1 AND probability > 0 AND (quantity IS NULL OR quantity > 0) GROUP BY wheel`).all().map(r => [r.wheel, r.c]));
  res.json(rooms.list().map(r => ({ ...r, live_prizes: counts[r.key] || 0 })));
});
app.put('/api/admin/rooms/:key', (req, res) => {
  try {
    const before = rooms.get(req.params.key), r = rooms.update(req.params.key, req.body || {});
    if (before && (before.active !== r.active || before.cost !== r.cost)) af.logEvent('room_changed', { req, detail: `${r.name} · ${r.active ? 'ligada' : 'desligada'} · ${r.cost} coins` });
    res.json({ ...r, visible: availableRooms().some(x => x.key === r.key) });
  } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro ao salvar a sala.' }); }
});

app.post('/api/admin/prizes', (req, res) => {
  const p = validPrize(req.body || {});
  if (p.error) return res.status(400).json(p);
  const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 s FROM prizes').get().s;   // entra no fim da roleta
  db.prepare('INSERT INTO prizes (name, color, quantity, probability, is_loss, active, wheel, big, sort, value_cents, coins) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(p.name, p.color, p.quantity, p.probability, p.is_loss, p.active, p.wheel, p.big, sort, p.value_cents, p.coins);
  res.json({ ok: true });
});

// (antes de /prizes/:id, senão "chances" seria lido como o id de um prêmio)
app.put('/api/admin/prizes/chances', (req, res) => {
  try {
    const kind = wheelKind(req.body?.wheel), r = saveChances(kind, req.body?.items);
    af.logEvent('prizes_chances', { req, detail: kind });
    res.json(r);
  } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro ao salvar as chances.' }); }
});
app.put('/api/admin/prizes/:id', (req, res) => {
  const p = validPrize(req.body || {});
  if (p.error) return res.status(400).json(p);
  const r = db.prepare('UPDATE prizes SET name=?, color=?, quantity=?, probability=?, is_loss=?, active=?, wheel=?, big=?, value_cents=?, coins=? WHERE id=?')
    .run(p.name, p.color, p.quantity, p.probability, p.is_loss, p.active, p.wheel, p.big, p.value_cents, p.coins, req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Prêmio não encontrado.' });
  res.json({ ok: true });
});

// calculadora de retorno e ajuste automático das chances
app.get('/api/admin/prizes/economics', (req, res) => res.json(economics(wheelKind(req.query.wheel))));
app.post('/api/admin/prizes/rebalance', (req, res) => {
  const kind = wheelKind(req.body?.wheel), rtp = Number(req.body?.rtp);
  if (!Number.isFinite(rtp) || rtp < 1 || rtp > 95) return res.status(400).json({ error: 'Retorno desejado: de 1% a 95%.' });
  try {
    const plan = rebalance(kind, rtp);
    if (req.body?.apply) {
      tx(() => plan.changes.forEach(c => db.prepare('UPDATE prizes SET probability = ? WHERE id = ?').run(c.to, c.id)));
      af.logEvent('prizes_rebalanced', { req, detail: `${kind} · retorno ${(plan.before * 100).toFixed(0)}% → ${(plan.after * 100).toFixed(0)}%` });
    }
    res.json({ ...plan, applied: !!req.body?.apply });
  } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro no ajuste.' }); }
});

// muda a posição do prêmio na roleta (↑ = uma fatia antes, ↓ = uma fatia depois), dentro da mesma roleta
app.post('/api/admin/prizes/:id/move', (req, res) => {
  const dir = Number(req.body?.dir);
  if (dir !== -1 && dir !== 1) return res.status(400).json({ error: 'Direção inválida.' });
  const moved = tx(() => {
    const p = db.prepare('SELECT id, wheel FROM prizes WHERE id = ?').get(req.params.id);
    if (!p) return null;
    const list = db.prepare('SELECT id FROM prizes WHERE wheel = ? ORDER BY sort, id').all(p.wheel).map(r => r.id);
    const i = list.indexOf(p.id), j = i + dir;
    if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
    list.forEach((id, n) => db.prepare('UPDATE prizes SET sort = ? WHERE id = ?').run(n + 1, id));   // renumera 1, 2, 3...
    return true;
  });
  if (!moved) return res.status(404).json({ error: 'Prêmio não encontrado.' });
  res.json({ ok: true });
});

app.delete('/api/admin/prizes/:id', (req, res) => {
  // apaga de verdade. Os giros antigos guardam o nome do prêmio (prize_name), então o histórico
  // e as entregas pendentes continuam aparecendo; só o vínculo com o prêmio apagado é solto.
  const p = db.prepare('SELECT id, name, wheel FROM prizes WHERE id = ?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Prêmio não encontrado (talvez já tenha sido excluído).' });
  const won = db.prepare('SELECT COUNT(*) c FROM spins WHERE prize_id = ?').get(p.id).c;
  tx(() => {
    db.prepare('UPDATE spins SET prize_id = NULL WHERE prize_id = ?').run(p.id);
    db.prepare('DELETE FROM prizes WHERE id = ?').run(p.id);
  });
  af.logEvent('prize_deleted', { req, detail: `${p.name} (${p.wheel}) · já tinha saído ${won}x` });
  res.json({ ok: true, deleted: true, won });
});

// configuração do resgate
app.get('/api/admin/settings', (req, res) => {
  res.json({ redeem_channel: getSetting('redeem_channel', 'none'), redeem_link: getSetting('redeem_link', ''),
             require_platform_id: pidRequired(), require_approval: approvalRequired(), show_winners: winnersShown(),
             pending: db.prepare('SELECT COUNT(*) c FROM users WHERE verified = 0 AND blocked = 0').get().c });
});

// letreiro de ganhadores ao vivo no topo do site
app.put('/api/admin/settings/winners', (req, res) => {
  setSetting('show_winners', (req.body || {}).show_winners ? '1' : '0');
  res.json({ ok: true, show_winners: winnersShown() });
});

// cadastro: pedir ou não o ID da plataforma e aprovar ou não as contas manualmente
app.put('/api/admin/settings/signup', (req, res) => {
  const b = req.body || {};
  if ('require_platform_id' in b) setSetting('require_platform_id', b.require_platform_id ? '1' : '0');
  if ('require_approval' in b) setSetting('require_approval', b.require_approval ? '1' : '0');
  res.json({ ok: true, require_platform_id: pidRequired(), require_approval: approvalRequired(),
             pending: db.prepare('SELECT COUNT(*) c FROM users WHERE verified = 0 AND blocked = 0').get().c });
});

app.put('/api/admin/settings', (req, res) => {
  const channel = String(req.body?.redeem_channel || 'none');
  if (!['none', 'whatsapp', 'telegram'].includes(channel)) return res.status(400).json({ error: 'Canal inválido.' });
  let link = '';
  if (channel !== 'none') {
    const r = normalizeLink(channel, req.body?.redeem_link);
    if (r.error) return res.status(400).json(r);
    link = r.link;
  }
  setSetting('redeem_channel', channel);
  setSetting('redeem_link', link);
  res.json({ ok: true, redeem_channel: channel, redeem_link: link });
});

// giros / entregas
app.get('/api/admin/spins', (req, res) => {
  const where = [], args = [];
  if (req.query.pending === '1') where.push('s.is_loss = 0 AND s.delivered = 0');
  const q = String(req.query.q || '').trim().replace(/^#/, '');
  if (q) {
    where.push('(s.code LIKE ? OR CAST(s.id AS TEXT) = ? OR u.name LIKE ? OR u.email LIKE ? OR u.platform_id LIKE ? OR s.prize_name LIKE ?)');
    args.push(`%${q.toUpperCase()}%`, q, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const names = Object.fromEntries(rooms.list().map(r => [r.key, r.name]));
  res.json(db.prepare(`SELECT s.id, s.code, s.prize_name, s.is_loss, s.delivered, s.created_at, s.ip, s.room, s.legendary,
      u.name, u.email, u.phone, u.platform_id, u.blocked
    FROM spins s JOIN users u ON u.id = s.user_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY s.id DESC LIMIT 300`).all(...args).map(s => ({ ...s, code: spinCode(s), room_name: s.legendary ? 'Roleta Lendária' : s.room && s.room !== 'normal' ? names[s.room] || null : null })));
});

app.patch('/api/admin/spins/:id', (req, res) => {
  db.prepare('UPDATE spins SET delivered = ? WHERE id = ?').run(req.body?.delivered ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

// códigos de resgate de coins
const codeRoute = fn => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro inesperado.' }); } };
app.get('/api/admin/codes', codeRoute(() => codes.list()));
app.post('/api/admin/codes', codeRoute(req => codes.create(req.body || {})));
app.patch('/api/admin/codes/:id', codeRoute(req => ({ ok: codes.setActive(Number(req.params.id), !!req.body?.active) })));
app.delete('/api/admin/codes/:id', codeRoute(req => codes.remove(Number(req.params.id))));
app.get('/api/admin/codes/:id/users', codeRoute(req => codes.usersOf(Number(req.params.id))));

// central de atividades e avisos no celular do admin
// suporte (conversas com jogadores e visitantes)
app.get('/api/admin/support', supRoute(req => support.adminList({ status: req.query.status, q: req.query.q })));
app.get('/api/admin/support-config', supRoute(() => support.config()));
app.put('/api/admin/support-config', supRoute(req => support.setConfig(req.body || {})));
app.get('/api/admin/support/:id', supRoute(req => support.adminThread(Number(req.params.id), req.query.after)));
app.post('/api/admin/support/:id/messages', af.limit('admin_support_send', 120, 600_000), supRoute(req => support.adminSend(Number(req.params.id), req.body?.body)));
app.patch('/api/admin/support/:id', supRoute(req => support.adminSetStatus(Number(req.params.id), req.body?.status)));
app.get('/api/admin/activity', (req, res) => res.json(activity.list(Number(req.query.after) || 0)));
app.post('/api/admin/activity/read', (req, res) => res.json(activity.markRead(req.body?.upTo)));
app.get('/api/admin/notify', (req, res) => res.json({ prefs: activity.prefs(), types: activity.TYPES, devices: push.adminCount(), key: push.publicKey() }));
app.put('/api/admin/notify', (req, res) => res.json({ prefs: activity.setPrefs(req.body || {}) }));
app.post('/api/admin/push/subscribe', af.limit('admin_push_sub', 20, 3600_000), (req, res) => {
  try { push.adminSubscribe(req.body?.subscription); res.json({ ok: true, devices: push.adminCount() }); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.post('/api/admin/push/unsubscribe', (req, res) => { push.adminUnsubscribe(req.body?.endpoint); res.json({ ok: true, devices: push.adminCount() }); });
app.post('/api/admin/push/test', af.limit('admin_push_test', 10, 3600_000), async (req, res) => {
  const r = await push.toAdmins({ title: '🔔 Avisos do Giro Premiado ligados', body: 'Assim vão chegar as compras, cadastros e prêmios.', url: '/admin', tag: 'adm-test', urgent: false });
  res.json(r);
});

// backup automático (diário, com cópia externa criptografada opcional)
app.get('/api/admin/backup/status', (req, res) => res.json(backup.status()));
app.post('/api/admin/backup/run', af.limit('admin_backup_run', 6, 3600_000), async (req, res) => {
  try { const r = await backup.runBackup('manual'); af.logEvent('admin_backup', { req, detail: `manual · externo: ${r.offsite}` }); res.json(r); }
  catch (e) { console.error(e); res.status(500).json({ error: 'Não foi possível fazer o backup: ' + e.message }); }
});

// backup: baixa uma cópia completa do banco de dados
app.get('/api/admin/backup', (req, res) => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  if (ON_CLOUDFLARE) {   // na Cloudflare não há disco: a cópia sai como arquivo SQL (abre com o restore-backup.js ou o sqlite3)
    af.logEvent('admin_backup', { req });
    res.set('Content-Disposition', `attachment; filename="giro-premiado-backup-${stamp}.sql"`);
    return res.type('application/sql').send(backup.dumpSql());
  }
  const os = require('os');
  const file = path.join(os.tmpdir(), `giro-backup-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    af.logEvent('admin_backup', { req });
    res.download(file, `giro-premiado-backup-${stamp}.db`, () => fs.unlink(file, () => {}));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Não foi possível gerar o backup.' });
  }
});


// quando a Roleta Lendária aparece, avisa todo mundo que ativou as notificações
events.setOnStart(until => {
  const min = Math.max(1, Math.round((until - Date.now()) / 60000));
  push.toAll({ title: 'A ROLETA LENDÁRIA APARECEU!', body: `Prêmios maiores por apenas ${min} minutos. Corra para girar!`, url: '/', tag: 'legend' }).catch(() => {});
});

// erros de leitura do pedido (arquivo grande demais, JSON quebrado) viram mensagens claras
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Arquivo ou conteúdo grande demais.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Requisição inválida.' });
  console.error(err);
  res.status(500).json({ error: 'Erro inesperado.' });
});

module.exports = { app };

// Na Cloudflare quem liga o servidor é o cloudflare/worker.js. Aqui é a versão Node (Railway, Render, VPS, computador).
if (!ON_CLOUDFLARE) {
  backup.start();
  const server = app.listen(PORT, () => console.log(`${SITE_NAME} rodando em http://localhost:${PORT}  (admin: /admin)`));
  // desligamento limpo quando a hospedagem reinicia o site (não corrompe o banco)
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
    server.close(() => { try { db.close(); } catch {} process.exit(0); });
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
