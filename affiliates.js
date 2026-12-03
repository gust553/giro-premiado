// Programa de afiliados: modo "barra de presentes" (1 a 10) ou modo "% em níveis" (até 6 níveis)
const crypto = require('crypto');
const { db, getSetting, setSetting } = require('./db');
const af = require('./antifraud');

const MAX_LEVELS = 6, BAR_STEPS = 10;

// ---------- configuração ----------
function getConfig() {
  const parse = (k, def) => { try { const v = JSON.parse(getSetting(k, '')); return Array.isArray(v) ? v : def; } catch { return def; } };
  return {
    mode: getSetting('aff_mode', 'off'), // off | bar | percent
    bar: parse('aff_bar', Array(BAR_STEPS).fill(0)).slice(0, BAR_STEPS).map(Number),
    levels: parse('aff_levels', Array(MAX_LEVELS).fill(0)).slice(0, MAX_LEVELS).map(Number),
    reviewSameIp: getSetting('aff_review_ip', '1') === '1',
  };
}

function setConfig(body) {
  const mode = String(body.mode || 'off');
  if (!['off', 'bar', 'percent'].includes(mode)) return { error: 'Modo inválido.' };
  const cur = getConfig(); // o que não vier no pedido continua como está
  const bar = Array.from({ length: BAR_STEPS }, (_, i) => Number((body.bar || cur.bar)[i] || 0));
  const levels = Array.from({ length: MAX_LEVELS }, (_, i) => Number((body.levels || cur.levels)[i] || 0));
  if (bar.some(v => !Number.isInteger(v) || v < 0 || v > 1000)) return { error: 'Os presentes da barra devem ser coins inteiros entre 0 e 1000.' };
  if (levels.some(v => !Number.isFinite(v) || v < 0 || v > 100)) return { error: 'As porcentagens devem ficar entre 0 e 100.' };
  if (mode === 'bar' && !bar.some(v => v > 0)) return { error: 'Defina pelo menos um presente na barra.' };
  if (mode === 'percent' && !levels.some(v => v > 0)) return { error: 'Defina a porcentagem de pelo menos um nível.' };
  setSetting('aff_mode', mode);
  setSetting('aff_bar', JSON.stringify(bar));
  setSetting('aff_levels', JSON.stringify(levels.map(v => Math.round(v * 100) / 100)));
  setSetting('aff_review_ip', body.reviewSameIp === false ? '0' : '1');
  return getConfig();
}

// ---------- códigos de convite ----------
function newRefCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = '';
    for (let i = 0; i < 6; i++) c += A[crypto.randomInt(A.length)];
    if (!db.prepare('SELECT 1 FROM users WHERE ref_code = ?').get(c)) return c;
  }
}
// barra de presentes: marca o convidado que já encheu a casa dele (só acontece na 1ª compra paga).
// Na criação da coluna, os convites que já contavam (regra antiga) ficam marcados, para não pagar duas vezes.
if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'ref_bar_done')) {
  db.exec('ALTER TABLE users ADD COLUMN ref_bar_done INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE users SET ref_bar_done = 1 WHERE ref_status = 'counted'");
}

// contas antigas sem código ganham um
for (const u of db.prepare('SELECT id FROM users WHERE ref_code IS NULL').all())
  db.prepare('UPDATE users SET ref_code = ? WHERE id = ?').run(newRefCode(), u.id);

function findByCode(code) {
  code = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) return null;
  return db.prepare('SELECT id, name, blocked FROM users WHERE ref_code = ?').get(code) || null;
}

// ---------- crédito ----------
function credit(userId, amount, { fromUserId, mode, level }) {
  if (amount <= 0) return;
  const u = db.prepare('SELECT tokens, ref_balance FROM users WHERE id = ?').get(userId);
  let balance = u.ref_balance + amount;
  const whole = Math.floor(balance + 1e-9);
  balance = Math.round((balance - whole) * 10000) / 10000;
  db.prepare('UPDATE users SET tokens = tokens + ?, ref_balance = ?, ref_earned = ref_earned + ? WHERE id = ?')
    .run(whole, balance, amount, userId);
  if (whole > 0) db.prepare('INSERT INTO token_log (user_id, amount, reason) VALUES (?, ?, ?)')
    .run(userId, whole, `afiliados (${mode === 'bar' ? 'barra' : 'nível ' + level})`);
  db.prepare('INSERT INTO ref_rewards (user_id, from_user_id, mode, level, amount) VALUES (?, ?, ?, ?, ?)')
    .run(userId, fromUserId, mode, level, amount);
}

// Convidado validado (conta aprovada e passou no antifraude). Recompensa nenhuma ainda: só depois que ele comprar.
function countReferral(invitee) {
  db.prepare("UPDATE users SET ref_status = 'counted' WHERE id = ?").run(invitee.id);
  tryBar(invitee.id);   // se ele já tinha comprado antes de ser validado, a casa enche agora
}

const hasPaid = id => !!db.prepare("SELECT 1 FROM orders WHERE user_id = ? AND status = 'paid' LIMIT 1").get(id);

// Modo barra: a casa de quem convidou só enche quando o convidado validado faz a 1ª compra paga (uma vez por convidado)
function tryBar(inviteeId) {
  const cfg = getConfig();
  if (cfg.mode !== 'bar') return;
  const u = db.prepare('SELECT id, referred_by, ref_status, ref_bar_done FROM users WHERE id = ?').get(inviteeId);
  if (!u || !u.referred_by || u.ref_status !== 'counted' || u.ref_bar_done || !hasPaid(u.id)) return;
  const ref = db.prepare('SELECT * FROM users WHERE id = ?').get(u.referred_by);
  if (!ref || ref.blocked) return;
  db.prepare('UPDATE users SET ref_bar_done = 1 WHERE id = ?').run(u.id);
  const step = ref.ref_progress + 1;          // 1..10
  const gift = cfg.bar[step - 1] || 0;
  const done = step >= BAR_STEPS;
  db.prepare('UPDATE users SET ref_progress = ?, ref_cycles = ref_cycles + ? WHERE id = ?')
    .run(done ? 0 : step, done ? 1 : 0, ref.id);
  if (gift > 0) credit(ref.id, gift, { fromUserId: u.id, mode: 'bar', level: step });
}

// Compra paga: única coisa que gera recompensa de convite (barra na 1ª compra; % em toda compra)
function onPurchase(userId, coins) {
  tryBar(userId);
  onTokensGranted(userId, coins);
}

// Chamado quando o admin verifica o ID do convidado
function onVerified(userId, req) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u || !u.referred_by || u.ref_status !== 'pending') return null;
  // antifraude: convidado no mesmo aparelho ou rede de quem convidou vai para análise manual
  const sameIp = getConfig().reviewSameIp ? 'OR a.ip = b.ip' : '';
  const shared = db.prepare(`SELECT 1 FROM user_devices a JOIN user_devices b
    ON a.user_id = ? AND b.user_id = ? AND (a.device = b.device ${sameIp}) LIMIT 1`).get(u.id, u.referred_by);
  if (shared) {
    db.prepare("UPDATE users SET ref_status = 'review' WHERE id = ?").run(u.id);
    af.logEvent('referral_review', { req, userId: u.id, detail: `convidado por #${u.referred_by} no mesmo aparelho/rede` });
    return 'review';
  }
  countReferral(u);
  return 'counted';
}

function review(userId, approve, req) {
  const u = db.prepare("SELECT * FROM users WHERE id = ? AND ref_status = 'review'").get(userId);
  if (!u) return false;
  if (approve) countReferral(u);
  else db.prepare("UPDATE users SET ref_status = 'rejected' WHERE id = ?").run(u.id);
  af.logEvent(approve ? 'referral_approved' : 'referral_rejected', { req, userId: u.id });
  return true;
}

// Modo %: quando o convidado compra coins, a rede acima ganha a % de cada nível (coins dados pelo admin não contam)
function onTokensGranted(userId, amount) {
  const cfg = getConfig();
  if (cfg.mode !== 'percent' || amount <= 0) return;
  let child = db.prepare('SELECT id, referred_by, ref_status FROM users WHERE id = ?').get(userId);
  for (let level = 1; level <= MAX_LEVELS; level++) {
    // a corrente só vale enquanto cada convite foi validado
    if (!child?.referred_by || child.ref_status !== 'counted') break;
    const up = db.prepare('SELECT id, referred_by, ref_status, verified, blocked FROM users WHERE id = ?').get(child.referred_by);
    if (!up) break;
    const pct = cfg.levels[level - 1] || 0;
    if (pct > 0 && up.verified && !up.blocked)
      credit(up.id, Math.round(amount * pct) / 100, { fromUserId: userId, mode: 'percent', level });
    child = up;
  }
}

// ---------- visão do jogador ----------
function firstName(n) { const p = n.trim().split(/\s+/); return p[0] + (p.length > 1 ? ' ' + p[p.length - 1][0] + '.' : ''); }

// rede de convites: nível 1 = todos que o jogador convidou; níveis 2 a 6 = convites validados de quem já foi validado
// (é a mesma corrente que rende % ao jogador). Uma consulta só, sem listas enormes de parâmetros.
function network(userId) {
  return db.prepare(`WITH RECURSIVE net(id, lvl) AS (
      SELECT id, 1 FROM users WHERE referred_by = ?
      UNION ALL
      SELECT u.id, n.lvl + 1 FROM net n JOIN users p ON p.id = n.id JOIN users u ON u.referred_by = n.id
      WHERE n.lvl < ${MAX_LEVELS} AND p.ref_status = 'counted' AND u.ref_status = 'counted')
    SELECT n.lvl, u.id, u.name, u.email, u.ref_status, u.created_at,
      (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'paid') AS orders,
      (SELECT COALESCE(SUM(o.amount_cents), 0) FROM orders o WHERE o.user_id = u.id AND o.status = 'paid') AS spent_cents,
      (SELECT COALESCE(SUM(r.amount), 0) FROM ref_rewards r WHERE r.user_id = ? AND r.from_user_id = u.id) AS earned
    FROM net n JOIN users u ON u.id = n.id
    ORDER BY n.lvl, spent_cents DESC, u.id DESC`).all(userId, userId);
}

const LIST_MAX = 100;   // pessoas listadas por nível (os totais contam todas)
const PLAYER_LEVELS = 3; // o jogador vê até o 3º nível; do 4º ao 6º só o admin vê
function userSummary(user) {
  const cfg = getConfig();
  const rows = network(user.id);
  const r2 = v => Math.round(v * 100) / 100;
  const levels = Array.from({ length: PLAYER_LEVELS }, (_, i) => {
    const all = rows.filter(r => r.lvl === i + 1);
    const valid = all.filter(r => r.ref_status === 'counted');
    return {
      level: i + 1,
      pct: cfg.levels[i] || 0,
      people: valid.length,                                   // convites validados (os que rendem)
      total: all.length,                                      // no nível 1 inclui os que ainda estão em análise
      buyers: all.filter(r => r.orders > 0).length,
      spent_cents: all.reduce((t, r) => t + r.spent_cents, 0),
      earned: r2(all.reduce((t, r) => t + r.earned, 0)),
      members: all.slice(0, LIST_MAX).map(r => ({ name: firstName(r.name), status: r.ref_status, created_at: r.created_at,
        orders: r.orders, spent_cents: r.spent_cents, earned: r2(r.earned) })),
    };
  });
  const rewards = db.prepare('SELECT id, mode, level, amount, created_at FROM ref_rewards WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(user.id);
  const d = levels[0];
  return {
    mode: cfg.mode,
    code: user.ref_code,
    bar: cfg.mode === 'bar' ? cfg.bar : null,
    levels: cfg.mode === 'percent' ? cfg.levels.slice(0, PLAYER_LEVELS) : null,
    progress: user.ref_progress,
    cycles: user.ref_cycles,
    balance: user.ref_balance,
    earned: r2(user.ref_earned),
    levelCounts: levels.map(l => l.people),
    network: levels,
    stats: { invited: d.total, counted: d.people, buyers: d.buyers, spent_cents: d.spent_cents,
      networkPeople: levels.reduce((t, l) => t + (l.level === 1 ? l.total : l.people), 0),
      networkBuyers: levels.reduce((t, l) => t + l.buyers, 0),
      networkSpent_cents: levels.reduce((t, l) => t + l.spent_cents, 0) },
    invited: d.members.slice(0, 50).map(m => ({ name: m.name, status: m.status, created_at: m.created_at })),
    rewards,
  };
}

// ---------- visão do admin ----------
// rede completa de um afiliado (6 níveis), com nome e e-mail de cada pessoa e o quanto comprou
function adminNetwork(userId) {
  const u = db.prepare('SELECT id, name, email, ref_code, ref_earned FROM users WHERE id = ?').get(userId);
  if (!u) return null;
  const rows = network(userId), cfg = getConfig();
  return { user: u, levels: Array.from({ length: MAX_LEVELS }, (_, i) => {
    const all = rows.filter(r => r.lvl === i + 1);
    return { level: i + 1, pct: cfg.levels[i] || 0, people: all.filter(r => r.ref_status === 'counted').length, total: all.length,
      buyers: all.filter(r => r.orders > 0).length, spent_cents: all.reduce((t, r) => t + r.spent_cents, 0),
      earned: Math.round(all.reduce((t, r) => t + r.earned, 0) * 100) / 100,
      members: all.slice(0, 300).map(r => ({ name: r.name, email: r.email, status: r.ref_status, orders: r.orders, spent_cents: r.spent_cents })) };
  }) };
}

function adminOverview() {
  return {
    config: getConfig(),
    stats: {
      invited: db.prepare('SELECT COUNT(*) c FROM users WHERE referred_by IS NOT NULL').get().c,
      counted: db.prepare("SELECT COUNT(*) c FROM users WHERE ref_status = 'counted'").get().c,
      review: db.prepare("SELECT COUNT(*) c FROM users WHERE ref_status = 'review'").get().c,
      paid: Math.round(db.prepare('SELECT COALESCE(SUM(amount),0) s FROM ref_rewards').get().s * 100) / 100,
    },
    reviews: db.prepare(`SELECT u.id, u.name, u.email, u.platform_id, u.created_at, r.id AS ref_id, r.name AS ref_name, r.email AS ref_email
      FROM users u JOIN users r ON r.id = u.referred_by WHERE u.ref_status = 'review' ORDER BY u.id DESC`).all(),
    top: db.prepare(`SELECT u.id, u.name, u.email, u.ref_code, u.ref_progress, u.ref_cycles, u.ref_earned,
        (SELECT COUNT(*) FROM users c WHERE c.referred_by = u.id) AS invited,
        (SELECT COUNT(*) FROM users c WHERE c.referred_by = u.id AND c.ref_status = 'counted') AS counted,
        (SELECT COUNT(DISTINCT o.user_id) FROM orders o JOIN users c ON c.id = o.user_id WHERE c.referred_by = u.id AND o.status = 'paid') AS buyers,
        (SELECT COALESCE(SUM(o.amount_cents), 0) FROM orders o JOIN users c ON c.id = o.user_id WHERE c.referred_by = u.id AND o.status = 'paid') AS spent_cents
      FROM users u WHERE EXISTS (SELECT 1 FROM users c WHERE c.referred_by = u.id)
      ORDER BY counted DESC, invited DESC LIMIT 50`).all(),
  };
}

module.exports = { onPurchase, network, adminNetwork, PLAYER_LEVELS, getConfig, setConfig, newRefCode, findByCode, onVerified, onTokensGranted, review, userSummary, adminOverview, firstName, MAX_LEVELS, BAR_STEPS };
