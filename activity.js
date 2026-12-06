// Central de atividades do admin: tudo de novo que acontece no site vira um aviso no painel
// e (se o admin ativou) uma notificação no celular dele. A compra "Já paguei" é a mais urgente.
const { db, getSetting, setSetting } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS admin_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,                                 -- aba do painel (ex.: "shop:GPABC123" abre o pedido)
  urgent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS admin_push_subs (  -- celulares/computadores do admin que recebem as notificações
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// tipos de aviso (o admin escolhe quais chegam no celular; "Pix para conferir" sempre chega)
const TYPES = {
  order_claimed: { label: 'Cliente pagou (Pix para conferir)', always: true },
  order_paid: { label: 'Pagamento confirmado pelo Mercado Pago' },
  order_new: { label: 'Novo pedido de coins (Pix gerado)' },
  prize_won: { label: 'Prêmio ganho na roleta (para entregar)' },
  signup: { label: 'Novo cadastro' },
  referral: { label: 'Convite suspeito em análise' },
  security: { label: 'Alertas de segurança' },
  code_redeemed: { label: 'Código de coins coletado' },
  support: { label: 'Nova mensagem no suporte' },
};

function prefs() {
  let p = {}; try { p = JSON.parse(getSetting('admin_notify', '{}')) || {}; } catch {}
  return Object.fromEntries(Object.keys(TYPES).map(t => [t, TYPES[t].always ? true : p[t] !== false]));
}
function setPrefs(body) {
  const cur = prefs();
  for (const t of Object.keys(TYPES)) if (!TYPES[t].always && body && t in body) cur[t] = !!body[t];
  setSetting('admin_notify', JSON.stringify(cur));
  return prefs();
}

const brl = v => 'R$ ' + Number(v).toFixed(2).replace('.', ',');
const userName = id => (id && db.prepare('SELECT name FROM users WHERE id = ?').get(id)?.name) || 'Alguém';

function add(type, { title, body = '', link = '', urgent = false }) {
  const r = db.prepare('INSERT INTO admin_activity (type, title, body, link, urgent) VALUES (?, ?, ?, ?, ?)')
    .run(type, String(title).slice(0, 120), String(body).slice(0, 300), link, urgent ? 1 : 0);
  const id = Number(r.lastInsertRowid);
  db.prepare('DELETE FROM admin_activity WHERE id <= ?').run(id - 1000);   // guarda as 1000 mais recentes
  if (prefs()[type]) {
    const payload = { title, body, url: '/admin' + (link ? '#' + link : ''), tag: `adm-${type}-${id}`, urgent };
    setImmediate(() => require('./push').toAdmins(payload).catch(e => console.error('aviso do admin:', e.message)));
  }
  return id;
}

// eventos que o servidor já registra (antifraud.logEvent) viram avisos
function fromEvent(type, userId, detail) {
  const d = String(detail || ''), parts = d.split(' · ');
  const order = code => db.prepare('SELECT o.*, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.code = ?').get(code);
  switch (type) {
    case 'purchase_claimed': {
      const o = order(parts[0]); if (!o) return;
      return add('order_claimed', { urgent: true, link: 'shop:' + o.code,
        title: `💰 Pix para conferir: ${brl(o.amount_cents / 100)}`,
        body: `${o.name} disse que pagou ${o.tokens} coins (pedido ${o.code}). Confira no banco e libere.` });
    }
    case 'purchase_created': {
      const o = order(parts[0]); if (!o) return;
      return add('order_new', { link: 'shop:' + o.code, title: `🛒 Novo pedido: ${brl(o.amount_cents / 100)}`,
        body: `${o.name} gerou um Pix de ${o.tokens} coins (${o.method === 'mercadopago' ? 'Mercado Pago' : 'Pix manual'}).` });
    }
    case 'purchase_paid': {
      if (/aprovado pelo admin/.test(d)) return;   // foi o próprio admin que liberou
      const o = order(parts[0]); if (!o) return;
      return add('order_paid', { link: 'shop:' + o.code, title: `✅ Pagamento confirmado: ${brl(o.amount_cents / 100)}`,
        body: `${o.name} recebeu ${o.tokens} coins automaticamente (pedido ${o.code}).` });
    }
    case 'purchase_mismatch':
      return add('security', { urgent: true, link: 'shop', title: '⚠️ Pagamento com valor diferente', body: `${userName(userId)}: ${d}` });
    case 'register':
      // (espera o cadastro terminar para saber se a conta já entrou aprovada)
      return setImmediate(() => {
        const u = db.prepare('SELECT name, email, verified FROM users WHERE id = ?').get(userId); if (!u) return;
        add('signup', { link: 'users:' + u.email, title: `👤 Novo cadastro: ${u.name}`,
          body: u.verified ? `${u.email} · conta já aprovada` : `${u.email} · aguardando sua aprovação` });
      });
    case 'auto_approval_held':
      return add('signup', { link: 'users', title: `⏸️ Conta segurada para análise: ${userName(userId)}`, body: 'Criada no mesmo aparelho ou rede de outra conta recente.' });
    case 'referral_review':
      return add('referral', { link: 'aff', title: `🔍 Convite em análise: ${userName(userId)}`, body: d });
    case 'admin_login_failed':
    case 'admin_2fa_failed':
      return add('security', { link: 'fraud', title: type === 'admin_login_failed' ? '🔐 Senha do admin errada' : '🔐 Código 2FA do admin errado', body: 'Tentativa de acesso ao painel. Se não foi você, troque a senha.' });
    case 'account_locked':
      return add('security', { link: 'fraud', title: `🔒 Conta travada: ${userName(userId)}`, body: d });
    case 'mp_webhook_invalid':
      return add('security', { link: 'fraud', title: '⚠️ Aviso falso do Mercado Pago bloqueado', body: 'Alguém tentou simular um pagamento.' });
  }
}

const readUpTo = () => Number(getSetting('admin_activity_read', '0'));
function list(after = 0) {
  const items = after
    ? db.prepare('SELECT * FROM admin_activity WHERE id > ? ORDER BY id DESC LIMIT 100').all(after)
    : db.prepare('SELECT * FROM admin_activity ORDER BY id DESC LIMIT 60').all();
  return { items, unread: db.prepare('SELECT COUNT(*) c FROM admin_activity WHERE id > ?').get(readUpTo()).c, readUpTo: readUpTo() };
}
function markRead(upTo) {
  const max = db.prepare('SELECT COALESCE(MAX(id), 0) m FROM admin_activity').get().m;
  setSetting('admin_activity_read', String(Math.min(max, Math.max(readUpTo(), Number(upTo) || max))));
  return list(Number.MAX_SAFE_INTEGER);
}

module.exports = { TYPES, prefs, setPrefs, add, fromEvent, list, markRead };
