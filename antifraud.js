// Camada antifraude: limites de tentativas, dispositivo, contas ligadas e registro de eventos
const crypto = require('crypto');
const { db } = require('./db');

const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d);
const CFG = {
  maxAccountsPerIp24h: num(process.env.MAX_ACCOUNTS_PER_IP_24H, 5),
  maxAccountsPerDevice: num(process.env.MAX_ACCOUNTS_PER_DEVICE, 2),
  spinCooldownMs: num(process.env.SPIN_COOLDOWN_SECONDS, 2) * 1000,   // (2 s: dá para o giro automático, que leva ~3 s por giro)
  loginMaxFails: num(process.env.LOGIN_MAX_FAILS, 5),
  loginLockMinutes: num(process.env.LOGIN_LOCK_MINUTES, 15),
};

// ---------- limitador de requisições em memória ----------
const buckets = new Map();
function hit(key, limit, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now);
  buckets.set(key, arr);
  return arr.length <= limit;
}
function cleanupBuckets() {
  const now = Date.now();
  for (const [k, arr] of buckets) if (!arr.length || now - arr[arr.length - 1] > 3600_000) buckets.delete(k);
}
if (!globalThis.__giroDurable) setInterval(cleanupBuckets, 600_000).unref();   // (na Cloudflare: alarme do Durable Object)

// middleware: limit tentativas por IP em uma janela
function limit(name, max, windowMs) {
  return (req, res, next) => {
    if (hit(`${name}:${req.ip}`, max, windowMs)) return next();
    logEvent('rate_limited', { req, detail: name });
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
  };
}

// ---------- identificação do dispositivo ----------
// Cookie persistente e assinado; usado para ligar contas criadas no mesmo aparelho.
function deviceMiddleware(secret) {
  const sign = v => crypto.createHmac('sha256', secret).update(v).digest('base64url').slice(0, 16);
  return (req, res, next) => {
    const raw = req.cookies?.did || '';
    const [id, sig] = raw.split('.');
    if (id && sig && sig === sign(id)) req.device = id;
    else {
      req.device = crypto.randomBytes(12).toString('base64url');
      res.cookie('did', `${req.device}.${sign(req.device)}`, {
        httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 2 * 365 * 86400_000,
      });
    }
    next();
  };
}

function touchDevice(userId, req) {
  db.prepare(`INSERT INTO user_devices (user_id, device, ip) VALUES (?, ?, ?)
    ON CONFLICT(user_id, device, ip) DO UPDATE SET last_seen = datetime('now')`).run(userId, req.device, req.ip);
}

// ---------- regras de cadastro ----------
const DISPOSABLE = new Set(`mailinator.com guerrillamail.com guerrillamail.net 10minutemail.com tempmail.com temp-mail.org
yopmail.com yopmail.net trashmail.com getnada.com sharklasers.com dispostable.com maildrop.cc throwawaymail.com
fakeinbox.com mintemail.com mohmal.com emailondeck.com tempmailo.com tempr.email discard.email spamgourmet.com
mailnesia.com mytemp.email burnermail.io moakt.com tmail.ws tmpmail.org tmpmail.net emailfake.com 33mail.com
inboxkitten.com mail.tm mail.gw linshiyouxiang.net 1secmail.com 1secmail.org 1secmail.net`.split(/\s+/));

function isDisposable(email) { return DISPOSABLE.has(email.split('@')[1]); }

// Retorna mensagem de bloqueio ou null
function checkRegistration(req) {
  const b = req.body || {};
  // campo armadilha invisível: só robôs preenchem
  if (b.website) return { reason: 'honeypot', msg: 'Não foi possível concluir o cadastro.' };
  // formulário preenchido rápido demais (robô)
  const elapsed = Date.now() - Number(b.ts || 0);
  if (!b.ts || elapsed < 2500 || elapsed > 6 * 3600_000) return { reason: 'too_fast', msg: 'Não foi possível concluir o cadastro. Recarregue a página e tente de novo.' };

  const email = String(b.email || '').toLowerCase();
  if (isDisposable(email)) return { reason: 'disposable_email', msg: 'Use um e-mail pessoal (e-mails temporários não são aceitos).' };

  const byDevice = db.prepare('SELECT COUNT(DISTINCT user_id) c FROM user_devices WHERE device = ?').get(req.device).c;
  if (byDevice >= CFG.maxAccountsPerDevice)
    return { reason: 'device_limit', msg: 'Já existe uma conta cadastrada neste aparelho. Entre com ela.' };

  const byIp = db.prepare(`SELECT COUNT(*) c FROM users WHERE reg_ip = ? AND created_at > datetime('now', '-1 day')`).get(req.ip).c;
  if (byIp >= CFG.maxAccountsPerIp24h)
    return { reason: 'ip_limit', msg: 'Limite de cadastros nesta rede atingido. Tente novamente amanhã.' };
  return null;
}

// ---------- bloqueio de login por conta ----------
function isLocked(user) {
  return user.locked_until && new Date(user.locked_until.replace(' ', 'T') + 'Z') > new Date();
}
function loginFailed(user, req) {
  const fails = user.failed_logins + 1;
  if (fails >= CFG.loginMaxFails) {
    db.prepare(`UPDATE users SET failed_logins = 0, locked_until = datetime('now', ?) WHERE id = ?`)
      .run(`+${CFG.loginLockMinutes} minutes`, user.id);
    logEvent('account_locked', { req, userId: user.id, detail: `${fails} senhas erradas` });
  } else db.prepare('UPDATE users SET failed_logins = ? WHERE id = ?').run(fails, user.id);
}
function loginOk(user, req) {
  db.prepare(`UPDATE users SET failed_logins = 0, locked_until = NULL, last_ip = ?, last_login_at = datetime('now') WHERE id = ?`)
    .run(req.ip, user.id);
  touchDevice(user.id, req);
}

// ---------- giro ----------
const lastSpin = new Map();
function spinCooldown(userId) {
  const now = Date.now(), prev = lastSpin.get(userId) || 0;
  if (now - prev < CFG.spinCooldownMs) return Math.ceil((CFG.spinCooldownMs - (now - prev)) / 1000);
  lastSpin.set(userId, now);
  return 0;
}

// código de resgate aleatório (não dá para adivinhar o de outra pessoa)
function redeemCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += A[crypto.randomInt(A.length)];
  return s.slice(0, 4) + '-' + s.slice(4);
}

// ---------- eventos e contas ligadas ----------
function logEvent(type, { req, userId = null, detail = null } = {}) {
  db.prepare('INSERT INTO security_events (type, user_id, ip, device, detail) VALUES (?, ?, ?, ?, ?)')
    .run(type, userId, req?.ip || null, req?.device || null, detail ? String(detail).slice(0, 300) : null);
  // vira aviso para o admin (central de atividades e notificação no celular)
  try { require('./activity').fromEvent(type, userId, detail); } catch (e) { console.error('central de atividades:', e.message); }
}

// Para cada usuário, quantas OUTRAS contas compartilham aparelho ou IP com ele
function linkedCounts() {
  const rows = db.prepare(`
    SELECT a.user_id AS id, COUNT(DISTINCT b.user_id) AS n FROM user_devices a
    JOIN user_devices b ON b.user_id <> a.user_id AND (b.device = a.device OR b.ip = a.ip)
    GROUP BY a.user_id`).all();
  return Object.fromEntries(rows.map(r => [r.id, r.n]));
}

// Grupos de contas que usam o mesmo aparelho ou o mesmo IP
function linkedGroups() {
  const q = col => db.prepare(`
    SELECT ${col} AS value, GROUP_CONCAT(DISTINCT user_id) AS ids FROM user_devices
    GROUP BY ${col} HAVING COUNT(DISTINCT user_id) > 1 ORDER BY MAX(last_seen) DESC LIMIT 100`).all();
  const users = id => db.prepare('SELECT id, name, email, platform_id, verified, blocked, tokens FROM users WHERE id = ?').get(id);
  const mk = (type, rows) => rows.map(r => ({ type, value: r.value, users: r.ids.split(',').map(Number).map(users).filter(Boolean) }));
  return [...mk('device', q('device')), ...mk('ip', q('ip'))];
}

module.exports = {
  CFG, limit, hit, deviceMiddleware, touchDevice, checkRegistration, isLocked, loginFailed, loginOk,
  spinCooldown, redeemCode, logEvent, linkedCounts, linkedGroups, cleanupBuckets,
};
