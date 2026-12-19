// Salas: roletas com custos diferentes por giro (quanto maior o custo, melhores os prêmios).
// A sala "normal" é a roleta de sempre (a Roleta Lendária continua substituindo só ela quando está no ar).
// As outras salas começam desligadas: o admin cadastra os prêmios de cada uma e liga quando estiver pronta.
// Os prêmios ficam na tabela prizes, com prizes.wheel = chave da sala.
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS rooms (
  key TEXT PRIMARY KEY,                   -- normal | sala2 | sala3 | sala4 | sala5 (fixo)
  name TEXT NOT NULL,
  cost INTEGER NOT NULL,                  -- coins por giro
  color TEXT NOT NULL,                    -- cor principal da sala
  tag TEXT NOT NULL DEFAULT '',           -- selo opcional no cartão ("Para começar", "Maiores prêmios")
  active INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
`);
{
  const cols = db.prepare('PRAGMA table_info(spins)').all().map(c => c.name);
  if (!cols.includes('room')) db.exec('ALTER TABLE spins ADD COLUMN room TEXT');   // NULL = giros de antes das salas (sala normal)
}

const DEFAULTS = [
  { key: 'normal', name: 'Sala Bronze', cost: 1, color: '#d08a4c', tag: 'Para começar', active: 1 },
  { key: 'sala2', name: 'Sala Prata', cost: 10, color: '#c7d0dc', tag: '', active: 0 },
  { key: 'sala3', name: 'Sala Ouro', cost: 30, color: '#f2c46d', tag: '', active: 0 },
  { key: 'sala4', name: 'Sala Diamante', cost: 50, color: '#5ad7ff', tag: '', active: 0 },
  { key: 'sala5', name: 'Sala VIP', cost: 100, color: '#b18cff', tag: 'Maiores prêmios', active: 0 },
];
DEFAULTS.forEach((r, i) => db.prepare('INSERT OR IGNORE INTO rooms (key, name, cost, color, tag, active, sort) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .run(r.key, r.name, r.cost, r.color, r.tag, r.active, i + 1));

const KEYS = DEFAULTS.map(r => r.key);
const isRoom = k => KEYS.includes(k);
const fail = (status, message) => Object.assign(new Error(message), { status });
const shape = r => r && ({ key: r.key, name: r.name, cost: r.cost, color: r.color, tag: r.tag, active: !!r.active, sort: r.sort });

function list() { return db.prepare('SELECT * FROM rooms ORDER BY sort, cost').all().map(shape); }
function get(key) { return shape(db.prepare('SELECT * FROM rooms WHERE key = ?').get(key)); }

// atualiza uma sala (o que não vier fica como está). A sala normal não pode ser desligada (é a roleta de sempre).
function update(key, b = {}) {
  const cur = get(key);
  if (!cur) throw fail(404, 'Sala não encontrada.');
  const name = b.name === undefined ? cur.name : String(b.name).trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 30) throw fail(400, 'Nome da sala: de 2 a 30 letras.');
  const cost = b.cost === undefined ? cur.cost : Number(b.cost);
  if (!Number.isInteger(cost) || cost < 1 || cost > 10000) throw fail(400, 'Custo por giro: um número inteiro de 1 a 10.000 coins.');
  const color = b.color === undefined ? cur.color : String(b.color);
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw fail(400, 'Cor inválida.');
  const tag = b.tag === undefined ? cur.tag : String(b.tag).trim().slice(0, 24);
  const active = key === 'normal' ? true : b.active === undefined ? cur.active : !!b.active;
  db.prepare('UPDATE rooms SET name = ?, cost = ?, color = ?, tag = ?, active = ? WHERE key = ?').run(name, cost, color, tag, active ? 1 : 0, key);
  return get(key);
}

module.exports = { list, get, update, isRoom, KEYS };
