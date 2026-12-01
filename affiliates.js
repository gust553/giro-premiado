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
  if (bar.some(v => !Number.isInteger(v) || v < 0 || v > 1000)) return { error: 'Os presentes da barra devem ser tokens inteiros entre 0 e 1000.' };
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

// Convidado validado: avança a barra de quem convidou (modo barra)
function countReferral(invitee) {
  db.prepare("UPDATE users SET ref_status = 'counted' WHERE id = ?").run(invitee.id);
  const cfg = getConfig();
  if (cfg.mode !== 'bar') return;
  const ref = db.prepare('SELECT * FROM users WHERE id = ?').get(invitee.referred_by);
  if (!ref || ref.blocked) return;
  const step = ref.ref_progress + 1;          // 1..10
  const gift = cfg.bar[step - 1] || 0;
  const done = step >= BAR_STEPS;
  db.prepare('UPDATE users SET ref_progress = ?, ref_cycles = ref_cycles + ? WHERE id = ?')
    .run(done ? 0 : step, done ? 1 : 0, ref.id);
  if (gift > 0) credit(ref.id, gift, { fromUserId: invitee.id, mode: 'bar', level: step });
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

// Modo %: quando o admin dá tokens a alguém, a rede acima ganha a % de cada nível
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

function userSummary(user) {
  const cfg = getConfig();
  const direct = db.prepare('SELECT name, ref_status, created_at FROM users WHERE referred_by = ? ORDER BY id DESC LIMIT 50').all(user.id);
  // quantas pessoas em cada nível da rede (só convites validados)
  const levelCounts = [];
  let ids = [user.id];
  for (let l = 1; l <= MAX_LEVELS && ids.length; l++) {
    const rows = db.prepare(`SELECT id FROM users WHERE ref_status = 'counted' AND referred_by IN (${ids.map(() => '?').join(',')})`).all(...ids);
    levelCounts.push(rows.length);
    ids = rows.map(r => r.id);
  }
  while (levelCounts.length < MAX_LEVELS) levelCounts.push(0);
  const rewards = db.prepare('SELECT id, mode, level, amount, created_at FROM ref_rewards WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(user.id);
  return {
    mode: cfg.mode,
    code: user.ref_code,
    bar: cfg.mode === 'bar' ? cfg.bar : null,
    levels: cfg.mode === 'percent' ? cfg.levels : null,
    progress: user.ref_progress,
    cycles: user.ref_cycles,
    balance: user.ref_balance,
    earned: Math.round(user.ref_earned * 100) / 100,
    levelCounts,
    invited: direct.map(d => ({ name: firstName(d.name), status: d.ref_status, created_at: d.created_at })),
    rewards,
  };
}

// ---------- visão do admin ----------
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
        (SELECT COUNT(*) FROM users c WHERE c.referred_by = u.id AND c.ref_status = 'counted') AS counted
      FROM users u WHERE EXISTS (SELECT 1 FROM users c WHERE c.referred_by = u.id)
      ORDER BY counted DESC, invited DESC LIMIT 50`).all(),
  };
}

module.exports = { getConfig, setConfig, newRefCode, findByCode, onVerified, onTokensGranted, review, userSummary, adminOverview, firstName, MAX_LEVELS, BAR_STEPS };
