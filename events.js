// Eventos: Roleta Lendária (aparece por tempo limitado) e temas sazonais (Natal, Ano Novo, Carnaval, Halloween)
const crypto = require('crypto');
const { db, getSetting, setSetting } = require('./db');

// "R$ 1.500,00 no Pix" → 150000 centavos; sem "R$" no nome → null (o admin informa o valor)
function valueFromName(name) {
  const m = /R\$\s*([\d.]+(?:,\d{1,2})?)/i.exec(String(name || ''));
  if (!m) return null;
  const v = Math.round(Number(m[1].replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
  return Number.isFinite(v) && v > 0 ? v : null;
}

// prêmios: em qual roleta aparecem e se disparam o "BIG WIN"
{
  const cols = db.prepare('PRAGMA table_info(prizes)').all().map(c => c.name);
  if (!cols.includes('wheel')) db.exec("ALTER TABLE prizes ADD COLUMN wheel TEXT NOT NULL DEFAULT 'normal'"); // normal | legendary
  if (!cols.includes('big')) db.exec('ALTER TABLE prizes ADD COLUMN big INTEGER NOT NULL DEFAULT 0');           // 1 = comemoração BIG WIN
  // ordem das fatias na roleta (sentido horário a partir do ponteiro); bancos antigos mantêm a ordem de cadastro
  if (!cols.includes('sort')) { db.exec('ALTER TABLE prizes ADD COLUMN sort INTEGER NOT NULL DEFAULT 0'); db.exec('UPDATE prizes SET sort = id'); }
  // quanto o prêmio custa para você (para a calculadora de retorno). Prêmios em Pix já vêm do nome ("R$ 500 no PIX")
  if (!cols.includes('value_cents')) {
    db.exec('ALTER TABLE prizes ADD COLUMN value_cents INTEGER');
    for (const p of db.prepare('SELECT id, name, is_loss FROM prizes').all()) {
      const v = p.is_loss ? 0 : valueFromName(p.name);
      if (v !== null) db.prepare('UPDATE prizes SET value_cents = ? WHERE id = ?').run(v, p.id);
    }
  }
  // prêmio em coins: entra no saldo do jogador na hora (0 = prêmio comum, entregue pelo admin)
  if (!cols.includes('coins')) db.exec('ALTER TABLE prizes ADD COLUMN coins INTEGER NOT NULL DEFAULT 0');
  const scols = db.prepare('PRAGMA table_info(spins)').all().map(c => c.name);
  if (!scols.includes('coins')) db.exec('ALTER TABLE spins ADD COLUMN coins INTEGER NOT NULL DEFAULT 0');      // coins creditados no giro
  if (!scols.includes('legendary')) db.exec('ALTER TABLE spins ADD COLUMN legendary INTEGER NOT NULL DEFAULT 0');
}

const fail = (status, message) => Object.assign(new Error(message), { status });
const int = (k, d) => Number(getSetting(k, String(d)));
const parseDate = s => (s ? new Date(s) : null);

// ---------- Roleta Lendária ----------
function legendConfig() {
  return {
    duration: int('legend_duration_min', 15),        // quanto tempo fica no ar
    cost: int('legend_cost', 1),                     // coins por giro na lendária
    autoEnabled: getSetting('legend_auto', '0') === '1',
    autoChance: int('legend_auto_chance', 10),       // % de chance a cada hora
    autoCooldownH: int('legend_auto_cooldown_h', 6), // intervalo mínimo entre aparições automáticas
  };
}
function setLegendConfig(b) {
  const cur = legendConfig();
  const n = (v, d, min, max, name) => {
    if (v === undefined || v === '') return d;
    const x = Number(v);
    if (!Number.isInteger(x) || x < min || x > max) throw fail(400, `${name}: use um número inteiro entre ${min} e ${max}.`);
    return x;
  };
  const c = {
    duration: n(b.duration, cur.duration, 1, 1440, 'Duração'),
    cost: n(b.cost, cur.cost, 1, 1000, 'Custo por giro'),
    autoEnabled: b.autoEnabled === undefined ? cur.autoEnabled : !!b.autoEnabled,
    autoChance: n(b.autoChance, cur.autoChance, 1, 100, 'Chance por hora'),
    autoCooldownH: n(b.autoCooldownH, cur.autoCooldownH, 1, 720, 'Intervalo mínimo'),
  };
  setSetting('legend_duration_min', String(c.duration)); setSetting('legend_cost', String(c.cost));
  setSetting('legend_auto', c.autoEnabled ? '1' : '0'); setSetting('legend_auto_chance', String(c.autoChance));
  setSetting('legend_auto_cooldown_h', String(c.autoCooldownH));
  return legendConfig();
}

function legendaryPrizes() {
  return db.prepare(`SELECT id FROM prizes WHERE wheel = 'legendary' AND active = 1 AND probability > 0 AND (quantity IS NULL OR quantity > 0)`).all();
}

// fim do evento atual (ISO) ou null
function legendUntil() {
  const until = parseDate(getSetting('legend_until', ''));
  return until && until > new Date() ? until : null;
}

let onStart = () => {}; // avisos (notificação no celular) quando a lendária aparece
function setOnStart(fn) { onStart = fn; }

function startLegend(minutes, origin) {
  if (!legendaryPrizes().length) throw fail(400, 'Cadastre pelo menos um prêmio ativo na Roleta Lendária antes de ativá-la.');
  const until = new Date(Date.now() + (minutes || legendConfig().duration) * 60_000);
  setSetting('legend_until', until.toISOString());
  setSetting('legend_last_start', new Date().toISOString());
  db.prepare("INSERT INTO security_events (type, detail) VALUES ('legend_start', ?)").run(`${origin} · até ${until.toISOString()}`);
  try { onStart(until); } catch (e) { console.error('aviso da lendária:', e.message); }
  return until;
}
function stopLegend() { setSetting('legend_until', ''); }

// sorteio automático: roda a cada 5 minutos (chance por hora dividida em 12 tentativas)
function autoTick() {
  const c = legendConfig();
  if (!c.autoEnabled || legendUntil() || !legendaryPrizes().length) return;
  const last = parseDate(getSetting('legend_last_start', ''));
  if (last && Date.now() - last.getTime() < c.autoCooldownH * 3600_000) return;
  if (crypto.randomInt(1_000_000) < (c.autoChance / 100 / 12) * 1_000_000) startLegend(c.duration, 'automático');
}
// (na Cloudflare quem chama o autoTick é o alarme do Durable Object, a cada 5 minutos)
if (!globalThis.__giroDurable) setInterval(autoTick, 5 * 60_000).unref();

// ---------- temas sazonais ----------
// Páscoa (algoritmo de Meeus/Jones/Butcher) para achar o Carnaval (47 dias antes)
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(y, month - 1, day);
}
const THEMES = ['natal', 'anonovo', 'carnaval', 'halloween'];
// tema automático pela data no horário de Brasília (UTC−3)
function autoTheme(now = new Date()) {
  const br = new Date(now.getTime() - 3 * 3600_000);
  const y = br.getUTCFullYear(), m = br.getUTCMonth() + 1, d = br.getUTCDate();
  const today = Date.UTC(y, m - 1, d);
  const tuesday = easter(y) - 47 * 86400_000;                       // terça de Carnaval
  if (today >= tuesday - 4 * 86400_000 && today <= tuesday + 86400_000) return 'carnaval'; // sexta até quarta de cinzas
  if (m === 12 && d <= 26) return 'natal';
  if ((m === 12 && d >= 27) || (m === 1 && d <= 2)) return 'anonovo';
  if (m === 10 && d >= 24) return 'halloween';
  return null;
}
function themeConfig() {
  const mode = getSetting('theme_mode', 'auto'); // auto | off | natal | anonovo | carnaval | halloween
  return { mode, active: mode === 'auto' ? autoTheme() : THEMES.includes(mode) ? mode : null, auto: autoTheme() };
}
function setTheme(mode) {
  if (!['auto', 'off', ...THEMES].includes(mode)) throw fail(400, 'Tema inválido.');
  setSetting('theme_mode', mode);
  return themeConfig();
}

module.exports = { valueFromName, legendConfig, setLegendConfig, legendUntil, startLegend, stopLegend, legendaryPrizes, setOnStart, autoTick,
  themeConfig, setTheme, autoTheme, easter };
