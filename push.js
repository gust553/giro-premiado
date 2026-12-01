// Notificações no celular/computador (Web Push). As chaves VAPID são geradas uma vez e guardadas no banco.
const webpush = require('web-push');
const { db, getSetting, setSetting } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subs(user_id);
`);

function keys() {
  let pub = getSetting('vapid_public'), priv = getSetting('vapid_private');
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    setSetting('vapid_public', pub); setSetting('vapid_private', priv);
  }
  return { pub, priv };
}
function configure() {
  const { pub, priv } = keys();
  const contact = (process.env.PUBLIC_URL || '').startsWith('https://') ? process.env.PUBLIC_URL : 'mailto:contato@giropremiado.local';
  webpush.setVapidDetails(contact, pub, priv);
}
configure();

const publicKey = () => keys().pub;

// endpoints aceitos: só HTTPS de serviços de push (ou local, em teste)
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com',
  ...String(process.env.PUSH_ALLOW_HOSTS || '').split(',').map(s => s.trim()).filter(Boolean)];   // (extra só para testes)
function validEndpoint(u) {
  try {
    const url = new URL(u);
    if (url.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.some(h => url.hostname === h || url.hostname.endsWith('.' + h))) return true;
    if (url.protocol === 'https:' && process.env.PUSH_ALLOW_HOSTS && PUSH_HOSTS.includes(url.host)) return true;
    return process.env.PUSH_ALLOW_LOCAL === '1' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  } catch { return false; }
}

function subscribe(userId, sub) {
  const endpoint = String(sub?.endpoint || ''), p256dh = String(sub?.keys?.p256dh || ''), auth = String(sub?.keys?.auth || '');
  if (!validEndpoint(endpoint) || endpoint.length > 1000 || !/^[\w-]{20,200}$/.test(p256dh) || !/^[\w-]{10,100}$/.test(auth))
    throw Object.assign(new Error('Assinatura de notificação inválida.'), { status: 400 });
  db.prepare(`INSERT INTO push_subs (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`).run(endpoint, userId, p256dh, auth);
}
// com userId: o jogador só remove os próprios aparelhos; sem userId: limpeza interna (aparelho que não existe mais)
function unsubscribe(endpoint, userId) {
  if (userId === undefined) return db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(String(endpoint || ''));
  db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(String(endpoint || ''), userId);
}
const isSubscribed = userId => !!db.prepare('SELECT 1 FROM push_subs WHERE user_id = ?').get(userId);

// envia para uma lista de assinaturas; remove as que o serviço diz que não existem mais
async function sendTo(subs, payload, table = 'push_subs') {
  const body = JSON.stringify(payload);
  let ok = 0, gone = 0, failed = 0;
  await Promise.all(subs.map(async s => {
    try {
      // a biblioteca criptografa a mensagem e assina (VAPID); o envio é com fetch (igual no Node e na Cloudflare)
      const d = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 3600, urgency: 'high' });
      const headers = { ...d.headers }; delete headers['Content-Length'];
      const res = await fetch(d.endpoint, { method: d.method, headers, body: d.body, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw Object.assign(new Error(`serviço de push respondeu ${res.status}`), { statusCode: res.status });
      ok++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { db.prepare(`DELETE FROM ${table} WHERE endpoint = ?`).run(s.endpoint); gone++; }
      else { failed++; console.error('push:', e.statusCode || '', e.message); }
    }
  }));
  return { ok, gone, failed };
}
const toUser = (userId, payload) => sendTo(db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(userId), payload);
const toAll = payload => sendTo(db.prepare('SELECT * FROM push_subs').all(), payload);
const count = () => db.prepare('SELECT COUNT(*) c FROM push_subs').get().c;

// ---------- aparelhos do admin (avisos de compras, cadastros, prêmios...) ----------
function adminSubscribe(sub) {
  const endpoint = String(sub?.endpoint || ''), p256dh = String(sub?.keys?.p256dh || ''), auth = String(sub?.keys?.auth || '');
  if (!validEndpoint(endpoint) || endpoint.length > 1000 || !/^[\w-]{20,200}$/.test(p256dh) || !/^[\w-]{10,100}$/.test(auth))
    throw Object.assign(new Error('Assinatura de notificação inválida.'), { status: 400 });
  db.prepare(`INSERT INTO admin_push_subs (endpoint, p256dh, auth) VALUES (?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`).run(endpoint, p256dh, auth);
}
const adminUnsubscribe = endpoint => db.prepare('DELETE FROM admin_push_subs WHERE endpoint = ?').run(String(endpoint || ''));
const adminCount = () => db.prepare('SELECT COUNT(*) c FROM admin_push_subs').get().c;
const toAdmins = payload => sendTo(db.prepare('SELECT * FROM admin_push_subs').all(), payload, 'admin_push_subs');

module.exports = { publicKey, subscribe, unsubscribe, isSubscribed, toUser, toAll, count, adminSubscribe, adminUnsubscribe, adminCount, toAdmins };
