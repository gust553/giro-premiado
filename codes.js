// Códigos de resgate de coins: o admin cria (ex.: NATAL10), escolhe quantos coins dá e quantos jogadores podem coletar.
// Cada jogador coleta cada código uma vez só. Só contas aprovadas e não bloqueadas.
const crypto = require('crypto');
const { db, tx } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS redeem_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  coins INTEGER NOT NULL,
  max_uses INTEGER NOT NULL,                -- quantos jogadores podem coletar
  uses INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,                          -- NULL = sem validade
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS redeem_code_uses (
  code_id INTEGER NOT NULL REFERENCES redeem_codes(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  coins INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (code_id, user_id)
);
`);

const fail = (status, message) => Object.assign(new Error(message), { status });
const clean = c => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let c = ''; for (let i = 0; i < 8; i++) c += A[crypto.randomInt(A.length)];
    if (!db.prepare('SELECT 1 FROM redeem_codes WHERE code = ?').get(c)) return c;
  }
}

function list() {
  return db.prepare(`SELECT c.*, CASE WHEN c.expires_at IS NOT NULL AND c.expires_at <= datetime('now') THEN 1 ELSE 0 END AS expired
    FROM redeem_codes c ORDER BY c.id DESC LIMIT 200`).all();
}

function create(b) {
  const code = clean(b.code) || newCode();
  if (!/^[A-Z0-9_-]{4,20}$/.test(code)) throw fail(400, 'Código inválido: use de 4 a 20 letras e números (sem espaços).');
  const coins = Number(b.coins), maxUses = Number(b.maxUses);
  if (!Number.isInteger(coins) || coins < 1 || coins > 10000) throw fail(400, 'Coins: use um número inteiro de 1 a 10.000.');
  if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000) throw fail(400, 'Quantidade de jogadores: use um número inteiro de 1 a 100.000.');
  let expires = null;
  if (b.days !== undefined && b.days !== null && String(b.days).trim() !== '') {
    const d = Number(b.days);
    if (!Number.isInteger(d) || d < 1 || d > 365) throw fail(400, 'Validade: de 1 a 365 dias (ou deixe em branco para não vencer).');
    expires = db.prepare("SELECT datetime('now', ?) e").get(`+${d} days`).e;
  }
  if (db.prepare('SELECT 1 FROM redeem_codes WHERE code = ?').get(code)) throw fail(409, `Já existe um código "${code}".`);
  db.prepare('INSERT INTO redeem_codes (code, coins, max_uses, expires_at) VALUES (?, ?, ?, ?)').run(code, coins, maxUses, expires);
  return db.prepare('SELECT * FROM redeem_codes WHERE code = ?').get(code);
}

function setActive(id, active) { return !!db.prepare('UPDATE redeem_codes SET active = ? WHERE id = ?').run(active ? 1 : 0, id).changes; }

// código já coletado: só desativa (mantém o histórico); nunca usado: apaga
function remove(id) {
  const c = db.prepare('SELECT uses FROM redeem_codes WHERE id = ?').get(id);
  if (!c) return { ok: false };
  if (c.uses > 0) { setActive(id, false); return { ok: true, deactivated: true }; }
  db.prepare('DELETE FROM redeem_codes WHERE id = ?').run(id);
  return { ok: true };
}

function usersOf(id) {
  return db.prepare(`SELECT u.name, u.email, r.coins, r.created_at FROM redeem_code_uses r JOIN users u ON u.id = r.user_id
    WHERE r.code_id = ? ORDER BY r.created_at DESC LIMIT 500`).all(id);
}

function redeem(user, raw) {
  const code = clean(raw);
  if (!/^[A-Z0-9_-]{4,20}$/.test(code)) throw fail(400, 'Digite o código como recebeu (só letras e números).');
  return tx(() => {
    const u = db.prepare('SELECT verified, blocked FROM users WHERE id = ?').get(user.id);
    if (u.blocked) throw fail(403, 'Sua conta está bloqueada.');
    if (!u.verified) throw fail(403, 'Sua conta ainda está em análise. Assim que for aprovada, você poderá coletar códigos.');
    const c = db.prepare('SELECT * FROM redeem_codes WHERE code = ?').get(code);
    if (!c || !c.active) throw fail(404, 'Código inválido ou desativado. Confira se digitou certo.');
    if (c.expires_at && db.prepare('SELECT ? <= datetime(\'now\') e').get(c.expires_at).e) throw fail(410, 'Este código já venceu.');
    if (db.prepare('SELECT 1 FROM redeem_code_uses WHERE code_id = ? AND user_id = ?').get(c.id, user.id)) throw fail(409, 'Você já coletou este código.');
    // só passa se ainda houver vaga (cliques simultâneos não estouram o limite)
    if (!db.prepare('UPDATE redeem_codes SET uses = uses + 1 WHERE id = ? AND uses < max_uses').run(c.id).changes)
      throw fail(410, 'Este código já foi coletado por todos os jogadores possíveis.');
    db.prepare('INSERT INTO redeem_code_uses (code_id, user_id, coins) VALUES (?, ?, ?)').run(c.id, user.id, c.coins);
    db.prepare('UPDATE users SET tokens = tokens + ? WHERE id = ?').run(c.coins, user.id);
    db.prepare('INSERT INTO token_log (user_id, amount, reason) VALUES (?, ?, ?)').run(user.id, c.coins, `código ${c.code}`);
    const tokens = db.prepare('SELECT tokens FROM users WHERE id = ?').get(user.id).tokens;
    return { coins: c.coins, tokens, code: c.code, uses: c.uses + 1, max: c.max_uses };
  });
}

module.exports = { list, create, setActive, remove, usersOf, redeem };
