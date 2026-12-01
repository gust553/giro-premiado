// Limite de gastos definido pelo próprio jogador (por dia e por mês, em reais).
// Diminuir vale na hora; aumentar ou remover só vale depois de 24 horas.
const { db } = require('./db');

{
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  const add = (c, def) => { if (!cols.includes(c)) db.exec(`ALTER TABLE users ADD COLUMN ${c} ${def}`); };
  add('limit_day', 'INTEGER');            // centavos; NULL = sem limite
  add('limit_month', 'INTEGER');
  add('limit_next_day', 'INTEGER');       // mudança agendada (-1 = remover)
  add('limit_next_month', 'INTEGER');
  add('limit_next_at', 'TEXT');           // quando a mudança agendada passa a valer
}

const WAIT_HOURS = 24;
const fail = (status, message) => Object.assign(new Error(message), { status });
const brl = c => (c / 100).toFixed(2).replace('.', ',');

// aplica mudanças agendadas que já venceram
function refresh(userId) {
  const u = db.prepare('SELECT limit_next_day, limit_next_month, limit_next_at FROM users WHERE id = ?').get(userId);
  if (!u?.limit_next_at || new Date(u.limit_next_at) > new Date()) return;
  const sets = [];
  if (u.limit_next_day !== null) sets.push(`limit_day = ${u.limit_next_day === -1 ? 'NULL' : Number(u.limit_next_day)}`);
  if (u.limit_next_month !== null) sets.push(`limit_month = ${u.limit_next_month === -1 ? 'NULL' : Number(u.limit_next_month)}`);
  sets.push('limit_next_day = NULL', 'limit_next_month = NULL', 'limit_next_at = NULL');
  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(userId);
}

// quanto já foi gasto hoje / neste mês (horário de Brasília); pedidos em aberto também contam
function spent(userId) {
  const base = `SELECT COALESCE(SUM(amount_cents), 0) s FROM orders WHERE user_id = ? AND status IN ('paid', 'pending', 'claimed') AND `;
  return {
    day: db.prepare(base + `date(created_at, '-3 hours') = date('now', '-3 hours')`).get(userId).s,
    month: db.prepare(base + `strftime('%Y-%m', created_at, '-3 hours') = strftime('%Y-%m', 'now', '-3 hours')`).get(userId).s,
  };
}

function status(userId) {
  refresh(userId);
  const u = db.prepare('SELECT limit_day, limit_month, limit_next_day, limit_next_month, limit_next_at FROM users WHERE id = ?').get(userId);
  return {
    day: u.limit_day, month: u.limit_month, spent: spent(userId),
    next: u.limit_next_at ? { day: u.limit_next_day, month: u.limit_next_month, at: u.limit_next_at } : null,
  };
}

// valor em reais vindo do formulário → centavos (vazio = sem limite)
function parseLimit(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  if (/[^\d\s.,R$]/i.test(String(v))) throw fail(400, 'Limite inválido: digite só o valor em reais (ex.: 50 ou 50,00).');
  const n = Math.round(Number(String(v).replace(/[^\d,.]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
  if (!Number.isInteger(n) || n < 100 || n > 100_000_00) throw fail(400, 'Limite inválido: use um valor entre R$ 1,00 e R$ 100.000,00, ou deixe em branco para sem limite.');
  return n;
}

function setLimits(userId, body) {
  refresh(userId);
  const want = { day: parseLimit(body.day), month: parseLimit(body.month) };
  if (want.day && want.month && want.day > want.month) throw fail(400, 'O limite diário não pode ser maior que o mensal.');
  const u = db.prepare('SELECT limit_day, limit_month FROM users WHERE id = ?').get(userId);
  const now = {}, later = {};
  for (const k of ['day', 'month']) {
    const cur = u[`limit_${k}`], nw = want[k];
    if (nw === cur) continue;
    const stricter = nw !== null && (cur === null || nw < cur);   // ficou mais restrito → vale na hora
    if (stricter) now[k] = nw; else later[k] = nw === null ? -1 : nw;
  }
  if (Object.keys(now).length)
    db.prepare(`UPDATE users SET ${Object.keys(now).map(k => `limit_${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(now), userId);
  if (Object.keys(later).length) {
    const at = new Date(Date.now() + WAIT_HOURS * 3600_000).toISOString();
    db.prepare('UPDATE users SET limit_next_day = ?, limit_next_month = ?, limit_next_at = ? WHERE id = ?')
      .run(later.day ?? null, later.month ?? null, at, userId);
  } else if (Object.keys(now).length) {
    // um novo limite mais restrito cancela aumentos agendados do mesmo tipo
    db.prepare('UPDATE users SET limit_next_day = CASE WHEN ? THEN NULL ELSE limit_next_day END, limit_next_month = CASE WHEN ? THEN NULL ELSE limit_next_month END WHERE id = ?')
      .run(now.day !== undefined ? 1 : 0, now.month !== undefined ? 1 : 0, userId);
    db.prepare('UPDATE users SET limit_next_at = NULL WHERE id = ? AND limit_next_day IS NULL AND limit_next_month IS NULL').run(userId);
  }
  return { ...status(userId), applied: Object.keys(now), scheduled: Object.keys(later) };
}

// chamado antes de criar um pedido
function check(userId, amount) {
  const s = status(userId);
  if (s.day !== null && s.spent.day + amount > s.day)
    throw fail(403, `Essa compra passa do seu limite diário de R$ ${brl(s.day)} (você já usou R$ ${brl(s.spent.day)} hoje). Você pode ajustar o limite no menu.`);
  if (s.month !== null && s.spent.month + amount > s.month)
    throw fail(403, `Essa compra passa do seu limite mensal de R$ ${brl(s.month)} (você já usou R$ ${brl(s.spent.month)} este mês). Você pode ajustar o limite no menu.`);
}

module.exports = { status, setLimits, check, WAIT_HOURS };
