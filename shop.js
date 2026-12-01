// Loja de tokens: pacotes, pedidos e pagamento por Pix manual ou Mercado Pago
const crypto = require('crypto');
const QRCode = require('qrcode');
const { db, tx, getSetting, setSetting } = require('./db');
const pix = require('./pix');
const mp = require('./mercadopago');
const af = require('./antifraud');
const aff = require('./affiliates');

db.exec(`
CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tokens INTEGER NOT NULL,
  price_cents INTEGER NOT NULL,
  label TEXT,
  highlight INTEGER NOT NULL DEFAULT 0,   -- 1 = "mais vendido"
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  package_id INTEGER REFERENCES packages(id),
  tokens INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  method TEXT NOT NULL,                   -- manual | mercadopago
  status TEXT NOT NULL DEFAULT 'pending', -- pending | claimed | paid | rejected | canceled | expired
  pix_code TEXT,
  mp_payment_id TEXT,
  expires_at TEXT,
  paid_at TEXT,
  note TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_mp ON orders(mp_payment_id);
`);

const OPEN = ['pending', 'claimed'];
const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- configuração ----------
function getConfig() {
  return {
    enabled: getSetting('shop_enabled', '0') === '1',
    method: getSetting('shop_method', 'manual'),
    pixKeyType: getSetting('pix_key_type', ''),
    pixKey: getSetting('pix_key', ''),
    pixName: getSetting('pix_name', ''),
    pixCity: getSetting('pix_city', ''),
    affiliateOnPurchase: getSetting('aff_on_purchase', '1') === '1',
    mpConfigured: mp.configured(),
    mpWebhookSecret: !!process.env.MP_WEBHOOK_SECRET,
    publicUrl: process.env.PUBLIC_URL || '',
  };
}

function setConfig(b) {
  const method = b.method === 'mercadopago' ? 'mercadopago' : 'manual';
  let key = getSetting('pix_key', ''), type = getSetting('pix_key_type', '');
  if (b.pixKey !== undefined || b.pixKeyType !== undefined) {
    type = String(b.pixKeyType || '');
    if (b.pixKey) {
      const r = pix.normalizeKey(type, b.pixKey);
      if (r.error) return r;
      key = r.key;
    } else key = '';
  }
  const name = String(b.pixName ?? getSetting('pix_name', '')).trim().slice(0, 25);
  const city = String(b.pixCity ?? getSetting('pix_city', '')).trim().slice(0, 15);
  if (b.enabled && method === 'manual' && (!key || !name || !city))
    return { error: 'Para ligar a loja com Pix manual, preencha a chave Pix, o nome e a cidade de quem recebe.' };
  if (b.enabled && method === 'mercadopago' && !mp.configured())
    return { error: 'O Mercado Pago ainda não está configurado no servidor (falta MP_ACCESS_TOKEN). Veja as instruções nesta aba.' };
  if (b.enabled && !db.prepare('SELECT 1 FROM packages WHERE active = 1').get())
    return { error: 'Cadastre pelo menos um pacote ativo antes de ligar a loja.' };
  setSetting('shop_enabled', b.enabled ? '1' : '0');
  setSetting('shop_method', method);
  setSetting('pix_key_type', type);
  setSetting('pix_key', key);
  setSetting('pix_name', name);
  setSetting('pix_city', city);
  setSetting('aff_on_purchase', b.affiliateOnPurchase === false ? '0' : '1');
  return getConfig();
}

// ---------- pacotes ----------
function parsePrice(v) {
  const n = Math.round(Number(String(v ?? '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
  return Number.isFinite(n) ? n : NaN;
}
function validPackage(b) {
  const tokens = parseInt(b.tokens, 10);
  const price = parsePrice(b.price);
  if (!Number.isInteger(tokens) || tokens < 1 || tokens > 100000) return { error: 'Quantidade de tokens inválida.' };
  if (!Number.isInteger(price) || price < 100 || price > 1_000_000_00) return { error: 'Preço inválido (mínimo R$ 1,00).' };
  return { tokens, price_cents: price, label: String(b.label || '').trim().slice(0, 30) || null, highlight: b.highlight ? 1 : 0, active: b.active === false ? 0 : 1 };
}
const listPackages = (all = false) =>
  db.prepare(`SELECT id, tokens, price_cents, label, highlight, active FROM packages ${all ? '' : 'WHERE active = 1'} ORDER BY price_cents`).all();

function savePackage(id, b) {
  const p = validPackage(b);
  if (p.error) return p;
  if (id) {
    const r = db.prepare('UPDATE packages SET tokens=?, price_cents=?, label=?, highlight=?, active=? WHERE id=?')
      .run(p.tokens, p.price_cents, p.label, p.highlight, p.active, id);
    if (!r.changes) return { error: 'Pacote não encontrado.' };
  } else db.prepare('INSERT INTO packages (tokens, price_cents, label, highlight, active) VALUES (?, ?, ?, ?, ?)')
    .run(p.tokens, p.price_cents, p.label, p.highlight, p.active);
  return { ok: true };
}
function deletePackage(id) {
  if (db.prepare('SELECT 1 FROM orders WHERE package_id = ?').get(id)) db.prepare('UPDATE packages SET active = 0 WHERE id = ?').run(id);
  else db.prepare('DELETE FROM packages WHERE id = ?').run(id);
}

// ---------- pedidos ----------
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = 'GP';
    for (let i = 0; i < 8; i++) c += A[crypto.randomInt(A.length)];
    if (!db.prepare('SELECT 1 FROM orders WHERE code = ?').get(c)) return c;
  }
}

function publicOrder(o) {
  return { code: o.code, tokens: o.tokens, amount_cents: o.amount_cents, method: o.method, status: o.status,
    pix_code: OPEN.includes(o.status) ? o.pix_code : null, expires_at: o.expires_at, created_at: o.created_at, paid_at: o.paid_at };
}

async function withQr(o) {
  const out = publicOrder(o);
  if (out.pix_code) out.qr = await QRCode.toDataURL(out.pix_code, { margin: 1, width: 260 });
  return out;
}

// libera os tokens de um pedido pago (uma única vez)
function markPaid(orderId, how, req) {
  return tx(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
    if (!o) throw fail(404, 'Pedido não encontrado.');
    if (o.status === 'paid') return false;
    db.prepare("UPDATE orders SET status = 'paid', paid_at = datetime('now'), note = ? WHERE id = ?").run(how, o.id);
    db.prepare('UPDATE users SET tokens = tokens + ? WHERE id = ?').run(o.tokens, o.user_id);
    db.prepare('INSERT INTO token_log (user_id, amount, reason) VALUES (?, ?, ?)').run(o.user_id, o.tokens, `compra ${o.code}`);
    if (getConfig().affiliateOnPurchase) aff.onTokensGranted(o.user_id, o.tokens);
    af.logEvent('purchase_paid', { req, userId: o.user_id, detail: `${o.code} · ${o.tokens} tokens · R$ ${(o.amount_cents / 100).toFixed(2)} · ${how}` });
    return true;
  });
}

async function createOrder(user, packageId, req) {
  const cfg = getConfig();
  if (!cfg.enabled) throw fail(400, 'A loja está fechada no momento.');
  const pkg = db.prepare('SELECT * FROM packages WHERE id = ? AND active = 1').get(packageId);
  if (!pkg) throw fail(404, 'Pacote indisponível.');
  // antifraude: no máximo 3 pedidos em aberto por conta
  const open = db.prepare(`SELECT COUNT(*) c FROM orders WHERE user_id = ? AND status IN ('pending','claimed')`).get(user.id).c;
  if (open >= 3) throw fail(429, 'Você já tem pedidos em aberto. Pague ou cancele um deles antes de fazer outro.');

  const code = newCode();
  const base = { code, user_id: user.id, package_id: pkg.id, tokens: pkg.tokens, amount_cents: pkg.price_cents, method: cfg.method };
  let pixCode, mpId = null, expires = null;
  if (cfg.method === 'mercadopago') {
    const r = await mp.createPix({ order: base, email: user.email, description: `${pkg.tokens} tokens - Giro Premiado` });
    pixCode = r.qr; mpId = r.id; expires = r.expiresAt;
  } else {
    pixCode = pix.payload({ key: cfg.pixKey, name: cfg.pixName, city: cfg.pixCity, amountCents: pkg.price_cents, txid: code });
  }
  db.prepare(`INSERT INTO orders (code, user_id, package_id, tokens, amount_cents, method, pix_code, mp_payment_id, expires_at, ip)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(code, user.id, pkg.id, pkg.tokens, pkg.price_cents, cfg.method, pixCode, mpId, expires, req.ip);
  af.logEvent('purchase_created', { req, userId: user.id, detail: `${code} · ${pkg.tokens} tokens · R$ ${(pkg.price_cents / 100).toFixed(2)}` });
  return withQr(db.prepare('SELECT * FROM orders WHERE code = ?').get(code));
}

// Mercado Pago: reconsulta o pagamento na API e libera se aprovado (nunca confia só no aviso)
async function syncMercadoPago(order, req) {
  if (order.method !== 'mercadopago' || !order.mp_payment_id || !OPEN.includes(order.status) || !mp.configured()) return order;
  const p = await mp.getPayment(order.mp_payment_id);
  const amountOk = Math.round(Number(p.transaction_amount) * 100) === order.amount_cents;
  if (p.status === 'approved' && p.external_reference === order.code && amountOk) markPaid(order.id, `mercadopago #${p.id}`, req);
  else if (p.status === 'approved') af.logEvent('purchase_mismatch', { req, userId: order.user_id, detail: `${order.code} · pagamento ${p.id} não confere` });
  else if (['cancelled', 'rejected', 'expired'].includes(p.status))
    db.prepare("UPDATE orders SET status = 'expired' WHERE id = ? AND status IN ('pending','claimed')").run(order.id);
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
}

const lastSync = new Map();
async function getUserOrder(user, code, req) {
  let o = db.prepare('SELECT * FROM orders WHERE code = ? AND user_id = ?').get(String(code), user.id);
  if (!o) throw fail(404, 'Pedido não encontrado.');
  // consulta o Mercado Pago no máximo a cada 4 s por pedido
  if (o.method === 'mercadopago' && OPEN.includes(o.status) && Date.now() - (lastSync.get(o.id) || 0) > 4000) {
    lastSync.set(o.id, Date.now());
    try { o = await syncMercadoPago(o, req); } catch (e) { console.error(e.message); }
  }
  return withQr(o);
}

function userOrders(userId) {
  return db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 10').all(userId).map(publicOrder);
}

function claimOrder(user, code, req) {
  const r = db.prepare("UPDATE orders SET status = 'claimed' WHERE code = ? AND user_id = ? AND status = 'pending' AND method = 'manual'").run(String(code), user.id);
  if (r.changes) af.logEvent('purchase_claimed', { req, userId: user.id, detail: code });
  return !!r.changes;
}
function cancelOrder(user, code) {
  return !!db.prepare("UPDATE orders SET status = 'canceled' WHERE code = ? AND user_id = ? AND status IN ('pending','claimed')").run(String(code), user.id).changes;
}

// ---------- admin ----------
function adminOrders(filter, q) {
  const where = [], args = [];
  if (filter === 'review') where.push("o.status = 'claimed'");
  else if (filter === 'open') where.push("o.status IN ('pending','claimed')");
  else if (filter === 'paid') where.push("o.status = 'paid'");
  if (q) { where.push('(o.code LIKE ? OR u.name LIKE ? OR u.email LIKE ?)'); args.push(`%${q.toUpperCase()}%`, `%${q}%`, `%${q}%`); }
  return db.prepare(`SELECT o.*, u.name, u.email, u.phone FROM orders o JOIN users u ON u.id = o.user_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (o.status = 'claimed') DESC, o.id DESC LIMIT 200`).all(...args);
}
function adminStats() {
  const one = sql => db.prepare(sql).get();
  return {
    review: one("SELECT COUNT(*) c FROM orders WHERE status = 'claimed'").c,
    todayCents: one("SELECT COALESCE(SUM(amount_cents),0) s FROM orders WHERE status = 'paid' AND paid_at >= date('now')").s,
    monthCents: one("SELECT COALESCE(SUM(amount_cents),0) s FROM orders WHERE status = 'paid' AND paid_at >= date('now','start of month')").s,
    paidCount: one("SELECT COUNT(*) c FROM orders WHERE status = 'paid'").c,
    tokensSold: one("SELECT COALESCE(SUM(tokens),0) s FROM orders WHERE status = 'paid'").s,
  };
}
function rejectOrder(id, req) {
  const r = db.prepare("UPDATE orders SET status = 'rejected', note = 'recusado pelo admin' WHERE id = ? AND status IN ('pending','claimed')").run(id);
  if (r.changes) af.logEvent('purchase_rejected', { req, detail: `pedido #${id}` });
  return !!r.changes;
}

module.exports = {
  getConfig, setConfig, listPackages, savePackage, deletePackage, createOrder, getUserOrder, userOrders,
  claimOrder, cancelOrder, markPaid, syncMercadoPago, adminOrders, adminStats, rejectOrder, OPEN,
};
