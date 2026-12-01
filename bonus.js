// Bônus: coins de boas-vindas no cadastro e caixas de presente que aparecem aleatoriamente
const crypto = require('crypto');
const { db, tx, getSetting, setSetting } = require('./db');
const af = require('./antifraud');

db.exec(`
CREATE TABLE IF NOT EXISTS gifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | claimed | expired
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  claimed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_gifts_user ON gifts(user_id, created_at);
`);
{
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!cols.includes('welcome_bonus')) db.exec('ALTER TABLE users ADD COLUMN welcome_bonus INTEGER NOT NULL DEFAULT 0');        // valor prometido no cadastro
  if (!cols.includes('welcome_given')) db.exec('ALTER TABLE users ADD COLUMN welcome_given INTEGER NOT NULL DEFAULT 0');        // 1 = já creditado
  if (!cols.includes('gift_last_roll')) db.exec('ALTER TABLE users ADD COLUMN gift_last_roll TEXT');                            // última tentativa de sorteio de caixa
}

const fail = (status, message) => Object.assign(new Error(message), { status });
const int = (k, d) => Number(getSetting(k, String(d)));

// ---------- configuração ----------
function getConfig() {
  return {
    welcomeAmount: int('welcome_amount', 0),                       // 0 = desligado
    welcomeMode: getSetting('welcome_mode', 'on_approval'),        // on_approval | immediate
    giftEnabled: getSetting('gift_enabled', '0') === '1',
    giftMin: int('gift_min', 1),
    giftMax: int('gift_max', 5),
    giftChance: int('gift_chance', 20),                            // % de chance a cada sorteio
    giftEveryMin: int('gift_every_min', 30),                       // intervalo entre sorteios por jogador (minutos)
    giftPerDay: int('gift_per_day', 3),                            // máximo de caixas por jogador por dia
    giftBudget: int('gift_budget', 500),                           // máximo de coins em caixas por dia (todos os jogadores)
    giftExpireMin: int('gift_expire_min', 10),                     // caixa não aberta some depois disso
  };
}

function setConfig(b) {
  const cur = getConfig();
  const n = (v, d, min, max, name) => {
    if (v === undefined || v === '') return d;
    const x = Number(v);
    if (!Number.isInteger(x) || x < min || x > max) throw fail(400, `${name}: use um número inteiro entre ${min} e ${max}.`);
    return x;
  };
  const c = {
    welcomeAmount: n(b.welcomeAmount, cur.welcomeAmount, 0, 10000, 'Bônus de boas-vindas'),
    welcomeMode: b.welcomeMode === 'immediate' ? 'immediate' : b.welcomeMode === 'on_approval' ? 'on_approval' : cur.welcomeMode,
    giftEnabled: b.giftEnabled === undefined ? cur.giftEnabled : !!b.giftEnabled,
    giftMin: n(b.giftMin, cur.giftMin, 1, 10000, 'Mínimo por caixa'),
    giftMax: n(b.giftMax, cur.giftMax, 1, 10000, 'Máximo por caixa'),
    giftChance: n(b.giftChance, cur.giftChance, 1, 100, 'Chance'),
    giftEveryMin: n(b.giftEveryMin, cur.giftEveryMin, 5, 10080, 'Intervalo'),
    giftPerDay: n(b.giftPerDay, cur.giftPerDay, 1, 100, 'Caixas por jogador por dia'),
    giftBudget: n(b.giftBudget, cur.giftBudget, 1, 1000000, 'Orçamento diário'),
    giftExpireMin: n(b.giftExpireMin, cur.giftExpireMin, 1, 1440, 'Validade da caixa'),
  };
  if (c.giftMax < c.giftMin) throw fail(400, 'O máximo por caixa não pode ser menor que o mínimo.');
  const keys = { welcomeAmount: 'welcome_amount', welcomeMode: 'welcome_mode', giftMin: 'gift_min', giftMax: 'gift_max', giftChance: 'gift_chance',
    giftEveryMin: 'gift_every_min', giftPerDay: 'gift_per_day', giftBudget: 'gift_budget', giftExpireMin: 'gift_expire_min' };
  for (const [k, s] of Object.entries(keys)) setSetting(s, String(c[k]));
  setSetting('gift_enabled', c.giftEnabled ? '1' : '0');
  return getConfig();
}

function credit(userId, amount, reason) {
  db.prepare('UPDATE users SET tokens = tokens + ? WHERE id = ?').run(amount, userId);
  db.prepare('INSERT INTO token_log (user_id, amount, reason) VALUES (?, ?, ?)').run(userId, amount, reason);
}

// ---------- bônus de boas-vindas ----------
// chamado logo depois do cadastro: guarda o valor prometido e, se for "na hora", já credita
function onRegister(userId, req) {
  const c = getConfig();
  if (!c.welcomeAmount) return;
  db.prepare('UPDATE users SET welcome_bonus = ? WHERE id = ?').run(c.welcomeAmount, userId);
  if (c.welcomeMode === 'immediate') giveWelcome(userId, req);
}
// chamado quando o admin aprova a conta
function onApproved(userId, req) {
  const u = db.prepare('SELECT welcome_bonus, welcome_given FROM users WHERE id = ?').get(userId);
  if (u && u.welcome_bonus > 0 && !u.welcome_given) giveWelcome(userId, req);
}
function giveWelcome(userId, req) {
  const u = db.prepare('SELECT welcome_bonus, welcome_given, blocked FROM users WHERE id = ?').get(userId);
  if (!u || u.welcome_given || !u.welcome_bonus || u.blocked) return;
  db.prepare('UPDATE users SET welcome_given = 1 WHERE id = ?').run(userId);
  credit(userId, u.welcome_bonus, 'bônus de boas-vindas');
  af.logEvent('welcome_bonus', { req, userId, detail: `${u.welcome_bonus} coins` });
  setImmediate(() => require('./push').toUser(userId, { title: 'Seu bônus chegou!', body: `+${u.welcome_bonus} coins de boas-vindas na sua conta.`, url: '/', tag: 'welcome' }).catch(() => {}));
}
function welcomeStatus(user) {
  if (!user.welcome_bonus) return null;
  return { amount: user.welcome_bonus, status: user.welcome_given ? 'given' : 'pending' };
}

// ---------- caixas de presente ----------
const today = "date('now')";
function expireOld() { db.prepare("UPDATE gifts SET status = 'expired' WHERE status = 'pending' AND expires_at <= datetime('now')").run(); }

// O jogador pergunta "tem caixa para mim?". O servidor decide (no máximo uma tentativa por intervalo).
function check(user, req) {
  const c = getConfig();
  expireOld();
  const pending = db.prepare("SELECT id, expires_at FROM gifts WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(user.id);
  if (pending) return { gift: { id: pending.id, expires_at: pending.expires_at } };
  if (!c.giftEnabled || !user.verified || user.blocked) return { gift: null };

  return tx(() => {
    const u = db.prepare('SELECT gift_last_roll FROM users WHERE id = ?').get(user.id);
    const last = u.gift_last_roll ? new Date(u.gift_last_roll.replace(' ', 'T') + 'Z').getTime() : 0;
    if (Date.now() - last < c.giftEveryMin * 60_000) return { gift: null };   // ainda não é hora de sortear de novo
    db.prepare("UPDATE users SET gift_last_roll = datetime('now') WHERE id = ?").run(user.id);

    const mine = db.prepare(`SELECT COUNT(*) c FROM gifts WHERE user_id = ? AND created_at >= ${today}`).get(user.id).c;
    if (mine >= c.giftPerDay) return { gift: null };
    if (crypto.randomInt(100) >= c.giftChance) return { gift: null };

    const spent = db.prepare(`SELECT COALESCE(SUM(amount), 0) s FROM gifts WHERE status != 'expired' AND created_at >= ${today}`).get().s;
    const room = c.giftBudget - spent;
    if (room < c.giftMin) return { gift: null };                               // orçamento do dia acabou
    const amount = Math.min(crypto.randomInt(c.giftMin, c.giftMax + 1), room);
    const r = db.prepare(`INSERT INTO gifts (user_id, amount, expires_at) VALUES (?, ?, datetime('now', ?))`)
      .run(user.id, amount, `+${c.giftExpireMin} minutes`);
    const g = db.prepare('SELECT id, expires_at FROM gifts WHERE id = ?').get(Number(r.lastInsertRowid));
    return { gift: g };
  });
}

function claim(user, giftId, req) {
  return tx(() => {
    const g = db.prepare('SELECT * FROM gifts WHERE id = ? AND user_id = ?').get(giftId, user.id);
    if (!g) throw fail(404, 'Caixa não encontrada.');
    if (g.status === 'claimed') throw fail(409, 'Essa caixa já foi aberta.');
    if (g.status === 'expired' || new Date(g.expires_at.replace(' ', 'T') + 'Z') <= new Date()) {
      db.prepare("UPDATE gifts SET status = 'expired' WHERE id = ?").run(g.id);
      throw fail(410, 'Essa caixa expirou. Fique de olho na próxima!');
    }
    const u = db.prepare('SELECT blocked FROM users WHERE id = ?').get(user.id);
    if (u.blocked) throw fail(403, 'Sua conta está bloqueada.');
    db.prepare("UPDATE gifts SET status = 'claimed', claimed_at = datetime('now') WHERE id = ?").run(g.id);
    credit(user.id, g.amount, 'caixa de presente');
    af.logEvent('gift_claimed', { req, userId: user.id, detail: `${g.amount} coins` });
    return { amount: g.amount, tokens: db.prepare('SELECT tokens FROM users WHERE id = ?').get(user.id).tokens };
  });
}

function adminOverview() {
  expireOld();
  const one = sql => db.prepare(sql).get();
  return {
    config: getConfig(),
    stats: {
      giftsToday: one(`SELECT COUNT(*) c FROM gifts WHERE created_at >= ${today}`).c,
      claimedToday: one(`SELECT COUNT(*) c FROM gifts WHERE status = 'claimed' AND created_at >= ${today}`).c,
      coinsToday: one(`SELECT COALESCE(SUM(amount),0) s FROM gifts WHERE status = 'claimed' AND created_at >= ${today}`).s,
      budgetLeft: Math.max(0, getConfig().giftBudget - one(`SELECT COALESCE(SUM(amount),0) s FROM gifts WHERE status != 'expired' AND created_at >= ${today}`).s),
      welcomeGiven: one('SELECT COALESCE(SUM(welcome_bonus),0) s FROM users WHERE welcome_given = 1').s,
      welcomePending: one('SELECT COUNT(*) c FROM users WHERE welcome_bonus > 0 AND welcome_given = 0').c,
    },
    recent: db.prepare(`SELECT g.id, g.amount, g.status, g.created_at, g.claimed_at, u.name, u.email
      FROM gifts g JOIN users u ON u.id = g.user_id ORDER BY g.id DESC LIMIT 40`).all(),
  };
}

module.exports = { getConfig, setConfig, onRegister, onApproved, welcomeStatus, check, claim, adminOverview };
