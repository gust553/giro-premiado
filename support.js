// Suporte pelo próprio site: o jogador (ou visitante) conversa com a equipe pelo botão flutuante
// e o admin responde pela aba "Suporte" do painel.
const crypto = require('crypto');
const { db, tx, getSetting, setSetting } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS support_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,                          -- jogador logado (ou NULL para visitante)
  guest_key TEXT,                           -- visitante: impressão (hash) do cookie "sup"
  name TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',         -- visitante: e-mail ou WhatsApp informado
  status TEXT NOT NULL DEFAULT 'open',      -- open | closed
  admin_unread INTEGER NOT NULL DEFAULT 0,  -- mensagens do jogador que o admin ainda não leu
  user_unread INTEGER NOT NULL DEFAULT 0,   -- respostas que o jogador ainda não leu
  last_preview TEXT NOT NULL DEFAULT '',
  last_from TEXT NOT NULL DEFAULT 'user',
  last_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS support_threads_user ON support_threads(user_id);
CREATE INDEX IF NOT EXISTS support_threads_guest ON support_threads(guest_key);
CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  sender TEXT NOT NULL,                     -- user | admin
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS support_messages_thread ON support_messages(thread_id, id);
`);

const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX_BODY = 1000;

// ---------- botão do site (ajustável no admin) ----------
const DEFAULTS = { enabled: true, side: 'right', x: 22, y: 22, size: 60, title: 'Suporte', greeting: 'Olá! 👋 Como podemos te ajudar? Responderemos por aqui mesmo.' };
const int = (v, min, max, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const text = (v, max, def) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max); return s || def; };
function config() {
  let c = {}; try { c = JSON.parse(getSetting('support_widget', '{}')) || {}; } catch {}
  return {
    enabled: c.enabled === undefined ? DEFAULTS.enabled : !!c.enabled,
    side: c.side === 'left' ? 'left' : 'right',
    x: int(c.x, 0, 400, DEFAULTS.x), y: int(c.y, 0, 600, DEFAULTS.y), size: int(c.size, 40, 110, DEFAULTS.size),
    title: text(c.title, 40, DEFAULTS.title), greeting: text(c.greeting, 300, DEFAULTS.greeting),
  };
}
function setConfig(body = {}) {
  const cur = config();
  const next = {
    enabled: 'enabled' in body ? !!body.enabled : cur.enabled,
    side: 'side' in body ? (body.side === 'left' ? 'left' : 'right') : cur.side,
    x: 'x' in body ? int(body.x, 0, 400, cur.x) : cur.x,
    y: 'y' in body ? int(body.y, 0, 600, cur.y) : cur.y,
    size: 'size' in body ? int(body.size, 40, 110, cur.size) : cur.size,
    title: 'title' in body ? text(body.title, 40, DEFAULTS.title) : cur.title,
    greeting: 'greeting' in body ? text(body.greeting, 300, DEFAULTS.greeting) : cur.greeting,
  };
  setSetting('support_widget', JSON.stringify(next));
  return config();
}

// ---------- quem está falando ----------
// viewer = { userId } (jogador logado) ou { guestKey } (visitante com cookie) ou {} (visitante sem conversa)
const hashKey = k => crypto.createHash('sha256').update('sup:' + k).digest('hex');
const newGuestToken = () => crypto.randomBytes(24).toString('base64url');
function findThread(v) {
  if (v.userId) return db.prepare('SELECT * FROM support_threads WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(v.userId);
  if (v.guestKey) return db.prepare('SELECT * FROM support_threads WHERE guest_key = ? AND user_id IS NULL ORDER BY id DESC LIMIT 1').get(v.guestKey);
  return null;
}
const pubMsg = m => ({ id: m.id, from: m.sender, body: m.body, at: m.created_at });

// conversa do jogador/visitante. seen=true: ele está com o chat aberto (zera as não lidas)
function viewerState(v, { after = 0, seen = false } = {}) {
  const t = findThread(v);
  if (!t) return { thread: null, messages: [], unread: 0 };
  if (seen && t.user_unread) db.prepare('UPDATE support_threads SET user_unread = 0 WHERE id = ?').run(t.id);
  const messages = db.prepare('SELECT * FROM support_messages WHERE thread_id = ? AND id > ? ORDER BY id LIMIT 300').all(t.id, Math.max(0, Number(after) || 0)).map(pubMsg);
  return { thread: { id: t.id, status: t.status, name: t.name }, messages, unread: seen ? 0 : t.user_unread };
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
function cleanBody(b) {
  const s = String(b ?? '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!s) throw fail(400, 'Escreva sua mensagem.');
  if (s.length > MAX_BODY) throw fail(400, `A mensagem pode ter até ${MAX_BODY} caracteres.`);
  return s;
}
const preview = s => s.replace(/\s+/g, ' ').slice(0, 120);

// jogador/visitante envia mensagem. Retorna { state, guestToken? } (guestToken: cookie novo do visitante)
function userSend(v, { body, name, contact } = {}, userRow = null) {
  const msg = cleanBody(body);
  let t = findThread(v), guestToken = null, firstUnread = false;
  tx(() => {
    if (!t) {
      let nm, ct = '';
      if (v.userId) nm = userRow?.name || 'Jogador';
      else {
        nm = String(name ?? '').replace(/\s+/g, ' ').trim();
        ct = String(contact ?? '').trim();
        if (nm.length < 2 || nm.length > 60) throw fail(400, 'Informe seu nome.');
        const digits = ct.replace(/\D/g, '');
        if (!(EMAIL.test(ct) && ct.length <= 120) && !(digits.length >= 10 && digits.length <= 13 && ct.length <= 30))
          throw fail(400, 'Informe um e-mail ou WhatsApp com DDD para te encontrarmos.');
        if (!v.guestKey) { guestToken = newGuestToken(); v = { guestKey: hashKey(guestToken) }; }
      }
      const r = db.prepare('INSERT INTO support_threads (user_id, guest_key, name, contact) VALUES (?, ?, ?, ?)')
        .run(v.userId || null, v.userId ? null : v.guestKey, nm, ct);
      t = db.prepare('SELECT * FROM support_threads WHERE id = ?').get(Number(r.lastInsertRowid));
    }
    // limite contra abuso: no máximo 15 mensagens em 10 minutos por conversa
    const recent = db.prepare("SELECT COUNT(*) c FROM support_messages WHERE thread_id = ? AND sender = 'user' AND created_at > datetime('now', '-10 minutes')").get(t.id).c;
    if (recent >= 15) throw fail(429, 'Você enviou muitas mensagens seguidas. Aguarde nossa resposta 🙂');
    db.prepare("INSERT INTO support_messages (thread_id, sender, body) VALUES (?, 'user', ?)").run(t.id, msg);
    firstUnread = !t.admin_unread || t.status === 'closed';
    db.prepare(`UPDATE support_threads SET status = 'open', admin_unread = admin_unread + 1, last_preview = ?, last_from = 'user',
      last_at = datetime('now') WHERE id = ?`).run(preview(msg), t.id);
  });
  // aviso no painel/celular do admin (uma vez por "rodada" de mensagens, para não lotar de notificações)
  if (firstUnread) require('./activity').add('support', { title: `Suporte: ${t.name}`, body: preview(msg), link: 'support:' + t.id });
  return { state: viewerState(guestToken ? { guestKey: hashKey(guestToken) } : v, { seen: true }), guestToken };
}

// ---------- admin ----------
function adminList({ status = 'open', q = '' } = {}) {
  const where = [], args = [];
  if (status === 'open' || status === 'closed') { where.push('t.status = ?'); args.push(status); }
  const s = String(q || '').trim().toLowerCase().slice(0, 80);
  if (s) { where.push('(lower(COALESCE(u.name, t.name)) LIKE ? OR lower(t.contact) LIKE ? OR lower(COALESCE(u.email, \'\')) LIKE ? OR lower(COALESCE(u.phone, \'\')) LIKE ?)'); args.push(...Array(4).fill(`%${s}%`)); }
  return db.prepare(`SELECT t.id, t.user_id, COALESCE(u.name, t.name) AS name, t.contact, t.status, t.admin_unread, t.last_preview, t.last_from, t.last_at, t.created_at,
      u.email, u.phone FROM support_threads t LEFT JOIN users u ON u.id = t.user_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (t.admin_unread > 0) DESC, t.last_at DESC, t.id DESC LIMIT 200`).all(...args);
}
function adminThread(id, after = 0) {
  const t = db.prepare(`SELECT t.*, COALESCE(u.name, t.name) AS name, u.email, u.phone, u.tokens, u.platform_id, u.blocked FROM support_threads t
    LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ?`).get(id);
  if (!t) throw fail(404, 'Conversa não encontrada.');
  if (t.admin_unread) db.prepare('UPDATE support_threads SET admin_unread = 0 WHERE id = ?').run(id);
  const messages = db.prepare('SELECT * FROM support_messages WHERE thread_id = ? AND id > ? ORDER BY id LIMIT 500').all(id, Math.max(0, Number(after) || 0)).map(pubMsg);
  delete t.guest_key;
  return { thread: { ...t, admin_unread: 0 }, messages };
}
function adminSend(id, body) {
  const msg = cleanBody(body);
  const t = db.prepare('SELECT * FROM support_threads WHERE id = ?').get(id);
  if (!t) throw fail(404, 'Conversa não encontrada.');
  tx(() => {
    db.prepare("INSERT INTO support_messages (thread_id, sender, body) VALUES (?, 'admin', ?)").run(id, msg);
    db.prepare(`UPDATE support_threads SET status = 'open', user_unread = user_unread + 1, admin_unread = 0, last_preview = ?, last_from = 'admin',
      last_at = datetime('now') WHERE id = ?`).run(preview(msg), id);
  });
  // notificação no celular do jogador (se ele ativou as notificações)
  if (t.user_id) setImmediate(() => require('./push').toUser(t.user_id, { title: 'O suporte respondeu 💬', body: preview(msg), url: '/?suporte=1', tag: 'support' })
    .catch(e => console.error('push do suporte:', e.message)));
  return adminThread(id);
}
function adminSetStatus(id, status) {
  if (status !== 'open' && status !== 'closed') throw fail(400, 'Situação inválida.');
  const r = db.prepare('UPDATE support_threads SET status = ? WHERE id = ?').run(status, id);
  if (!r.changes) throw fail(404, 'Conversa não encontrada.');
  return { ok: true, status };
}
const unreadCount = () => db.prepare('SELECT COUNT(*) c FROM support_threads WHERE admin_unread > 0').get().c;

module.exports = { config, setConfig, hashKey, viewerState, userSend, adminList, adminThread, adminSend, adminSetStatus, unreadCount, MAX_BODY };
