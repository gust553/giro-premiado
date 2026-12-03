// Banco de dados SQLite. Funciona em dois lugares:
// - Node (Railway, Render, VPS, computador): arquivo em disco com node:sqlite
// - Cloudflare: SQLite embutido do Durable Object (o cloudflare/worker.js define globalThis.__giroDurable antes de carregar)
// As duas versões têm a mesma interface: db.prepare(sql).get/all/run(...), db.exec(sql) e tx(fn).
const ON_CLOUDFLARE = !!globalThis.__giroDurable;
let db, txImpl;

if (ON_CLOUDFLARE) {
  // (busca o banco a cada uso: a Cloudflare pode recriar o Durable Object reaproveitando este mesmo código já carregado)
  const D = () => globalThis.__giroDurable;
  const sql = { exec: (...a) => D().sql.exec(...a) };
  // parâmetros: Buffer/Uint8Array vira ArrayBuffer (formato que o Durable Object aceita para BLOB)
  const conv = args => args.map(v => v instanceof Uint8Array ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v === undefined ? null : v);
  const exec1 = (q, args) => sql.exec(q, ...conv(args));
  db = {
    prepare(q) {
      return {
        get: (...a) => exec1(q, a).toArray()[0],
        all: (...a) => exec1(q, a).toArray(),
        run: (...a) => {
          exec1(q, a);
          const r = sql.exec('SELECT changes() AS c, last_insert_rowid() AS id').one();
          return { changes: r.c, lastInsertRowid: r.id };
        },
      };
    },
    exec(q) { sql.exec(q); },
  };
  txImpl = fn => D().storage.transactionSync(fn);   // BEGIN/COMMIT não são permitidos no Durable Object
} else {
  const { DatabaseSync } = require('node:sqlite');
  const path = require('path');
  const fs = require('fs');
  // usa o arquivo antigo (roleta.db) se ele já existir, para não perder dados
  const legacy = path.join(__dirname, 'roleta.db');
  db = new DatabaseSync(process.env.DB_PATH || (fs.existsSync(legacy) ? legacy : path.join(__dirname, 'giro.db')));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  txImpl = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  };
}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  platform_id TEXT,                         -- opcional (ativado/desativado no admin)
  verified INTEGER NOT NULL DEFAULT 0,      -- 1 = ID da plataforma conferido, pode receber tokens
  blocked INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS prizes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#f59e0b',
  quantity INTEGER,                          -- NULL = ilimitado
  probability REAL NOT NULL DEFAULT 0,       -- peso em %
  is_loss INTEGER NOT NULL DEFAULT 0,        -- 1 = "Não foi dessa vez"
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS spins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  prize_id INTEGER REFERENCES prizes(id),
  prize_name TEXT NOT NULL,
  is_loss INTEGER NOT NULL DEFAULT 0,
  delivered INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS token_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

const CREATE_EXTRA = `
CREATE TABLE IF NOT EXISTS user_devices (
  user_id INTEGER NOT NULL REFERENCES users(id),
  device TEXT NOT NULL,
  ip TEXT NOT NULL,
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, device, ip)
);
CREATE INDEX IF NOT EXISTS idx_ud_device ON user_devices(device);
CREATE INDEX IF NOT EXISTS idx_ud_ip ON user_devices(ip);

CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  user_id INTEGER,
  ip TEXT,
  device TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ev_created ON security_events(created_at);
`;
db.exec(CREATE_EXTRA);

// Migrações simples: adiciona colunas novas em bancos já existentes
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('users', 'reg_ip', 'TEXT');
addColumn('users', 'reg_device', 'TEXT');
addColumn('users', 'last_ip', 'TEXT');
addColumn('users', 'last_login_at', 'TEXT');
addColumn('users', 'failed_logins', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'locked_until', 'TEXT');
addColumn('spins', 'code', 'TEXT');
// afiliados
addColumn('users', 'ref_code', 'TEXT');
// e-mail canônico (sem "+apelido" e, no Gmail, sem pontos) para impedir várias contas com o mesmo e-mail
addColumn('users', 'email_canon', 'TEXT');
for (const u of db.prepare('SELECT id, email FROM users WHERE email_canon IS NULL').all()) {
  let [local, domain] = u.email.toLowerCase().split('@'); local = local.split('+')[0];
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  db.prepare('UPDATE users SET email_canon = ? WHERE id = ?').run(local + '@' + domain, u.id);
}
db.exec('CREATE INDEX IF NOT EXISTS idx_users_email_canon ON users(email_canon)');
addColumn('users', 'referred_by', 'INTEGER');
addColumn('users', 'ref_status', 'TEXT');               // pending | counted | review | rejected
addColumn('users', 'ref_progress', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'ref_cycles', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'ref_balance', 'REAL NOT NULL DEFAULT 0');  // fração de token acumulada (modo %)
addColumn('users', 'ref_earned', 'REAL NOT NULL DEFAULT 0');   // total ganho com convites
addColumn('users', 'sv', 'INTEGER NOT NULL DEFAULT 0');           // versão da sessão: muda quando o admin troca a senha (desconecta os aparelhos)
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_ref_code ON users(ref_code);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by);
CREATE TABLE IF NOT EXISTS ref_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  from_user_id INTEGER REFERENCES users(id),
  mode TEXT NOT NULL,          -- bar | percent
  level INTEGER,               -- passo da barra (1-10) ou nível (1-6)
  amount REAL NOT NULL,        -- tokens
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_rr_user ON ref_rewards(user_id);
`);
addColumn('spins', 'ip', 'TEXT');
addColumn('spins', 'device', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_spins_code ON spins(code)');
// Bancos antigos: platform_id era obrigatório (NOT NULL UNIQUE). Recria a tabela com o campo opcional.
const pidCol = db.prepare('PRAGMA table_info(users)').all().find(c => c.name === 'platform_id');
if (pidCol && pidCol.notnull && !ON_CLOUDFLARE) {   // (bancos antigos só existem na versão Node)
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
  const newSql = sql.replace(/platform_id\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i, 'platform_id TEXT').replace(/CREATE TABLE "?users"?/i, 'CREATE TABLE users_new');
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name).join(', ');
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN');
  try {
    db.exec(newSql);
    db.exec(`INSERT INTO users_new (${cols}) SELECT ${cols} FROM users`);
    db.exec('DROP TABLE users');
    db.exec('ALTER TABLE users_new RENAME TO users');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  db.exec('PRAGMA foreign_keys = ON');
  console.log('Banco atualizado: ID da plataforma agora é opcional.');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by)');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_ref_code ON users(ref_code)');

for (const sql of ['CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone)',
                   'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_pid_nocase ON users(platform_id COLLATE NOCASE)']) {
  try { db.exec(sql); } catch (e) { console.warn('Aviso: já existem cadastros duplicados, índice não criado:', e.message); }
}

function tx(fn) { return txImpl(fn); }

function getSetting(key, def = null) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : def;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

module.exports = { db, tx, getSetting, setSetting, ON_CLOUDFLARE };
