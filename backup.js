// Backup automático do banco de dados
// - Todo dia: cópia completa em BACKUP_DIR (padrão: pasta "backups" ao lado do banco), guarda as 7 mais novas.
// - Fora do servidor (opcional, recomendado): envia a cópia comprimida e CRIPTOGRAFADA para um armazenamento
//   compatível com S3 (Cloudflare R2, Backblaze B2, AWS S3...). Assim, mesmo se a hospedagem sumir, nada se perde.
//   Variáveis: BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY, BACKUP_S3_SECRET_KEY,
//              BACKUP_S3_REGION (padrão "auto") e BACKUP_PASSWORD (obrigatória para enviar: só quem tem a senha abre o arquivo).
//   No armazenamento ficam: 7 arquivos diários (um por dia da semana, sobrescritos) + 1 por mês.
// Na Cloudflare: não há disco; a cópia diária (arquivo SQL comprimido e criptografado) vai para o R2 ligado ao site
//   (binding BACKUPS + BACKUP_PASSWORD), e a própria Cloudflare ainda guarda 30 dias de "voltar no tempo" do banco.
// Restaurar: node restore-backup.js <arquivo>   (veja o README)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { db, getSetting, setSetting, ON_CLOUDFLARE } = require('./db');
const r2 = () => globalThis.__giroDurable?.env?.BACKUPS || null;   // armazenamento R2 ligado ao site (só na Cloudflare)

const KEEP_LOCAL = 7;
const DAY = 24 * 3600_000;
const dbFile = () => db.prepare('PRAGMA database_list').get().file;
const backupDir = () => process.env.BACKUP_DIR || path.join(path.dirname(dbFile() || path.join(__dirname, 'x')), 'backups');

function s3Config() {
  const e = process.env;
  if (!e.BACKUP_S3_ENDPOINT || !e.BACKUP_S3_BUCKET || !e.BACKUP_S3_ACCESS_KEY || !e.BACKUP_S3_SECRET_KEY) return null;
  return { endpoint: e.BACKUP_S3_ENDPOINT.replace(/\/$/, ''), bucket: e.BACKUP_S3_BUCKET, accessKey: e.BACKUP_S3_ACCESS_KEY,
    secretKey: e.BACKUP_S3_SECRET_KEY, region: e.BACKUP_S3_REGION || 'auto' };
}

// ---------- criptografia (AES-256-GCM, chave derivada da senha com scrypt) ----------
const MAGIC = Buffer.from('GIROBK1');
function encrypt(buf, password) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}
function decrypt(buf, password) {
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Este arquivo não é um backup criptografado do Giro Premiado.');
  let o = MAGIC.length; const salt = buf.subarray(o, o += 16), iv = buf.subarray(o, o += 12), tag = buf.subarray(o, o += 16);
  const key = crypto.scryptSync(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
  try { return Buffer.concat([d.update(buf.subarray(o)), d.final()]); }
  catch { throw new Error('Senha errada ou arquivo danificado.'); }
}

// ---------- envio para armazenamento S3 (assinatura AWS Signature V4, sem bibliotecas extras) ----------
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function s3Sign(cfg, key, body, amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')) {
  const url = new URL(`${cfg.endpoint}/${enc(cfg.bucket)}/${key.split('/').map(enc).join('/')}`);
  const date = amzDate.slice(0, 8);
  const payload = sha256(body);
  const headers = { host: url.host, 'x-amz-content-sha256': payload, 'x-amz-date': amzDate };
  const signed = Object.keys(headers).sort();
  const canonical = ['PUT', url.pathname, '', ...signed.map(h => `${h}:${headers[h]}`), '', signed.join(';'), payload].join('\n');
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const kSign = ['s3', 'aws4_request'].reduce(hmac, hmac(hmac('AWS4' + cfg.secretKey, date), cfg.region));
  const sig = crypto.createHmac('sha256', kSign).update(toSign).digest('hex');
  return { url, headers: { 'x-amz-content-sha256': payload, 'x-amz-date': amzDate,
    authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}` } };
}
async function s3Put(cfg, key, body) {
  const { url, headers } = s3Sign(cfg, key, body);
  const res = await fetch(url, { method: 'PUT', body, headers });
  if (!res.ok) {
    const t = await res.text(), code = (t.match(/<Code>([^<]+)/) || [])[1];
    const hint = { NoSuchBucket: 'o bucket não existe (confira BACKUP_S3_BUCKET)', SignatureDoesNotMatch: 'chave secreta errada (confira BACKUP_S3_SECRET_KEY)',
      InvalidAccessKeyId: 'chave de acesso errada (confira BACKUP_S3_ACCESS_KEY)', AccessDenied: 'a chave não tem permissão de escrita no bucket' }[code];
    throw new Error(`armazenamento respondeu ${res.status}${code ? ' (' + (hint || code) + ')' : ''}`);
  }
}

// ---------- cópia em SQL (funciona nas duas versões; usada na Cloudflare) ----------
// Gera os comandos que recriam o banco inteiro. O restore-backup.js transforma de volta num arquivo .db.
function lit(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return `X'${Buffer.from(v instanceof ArrayBuffer ? v : v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)).toString('hex')}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
}
function dumpSql() {
  const out = ['-- Giro Premiado: cópia completa do banco', 'PRAGMA foreign_keys=OFF;', 'BEGIN TRANSACTION;'];
  const objs = db.prepare(`SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).all();
  for (const t of objs.filter(o => o.type === 'table')) {
    out.push(t.sql + ';');
    for (const row of db.prepare(`SELECT * FROM "${t.name}"`).all()) {
      const cols = Object.keys(row);
      out.push(`INSERT INTO "${t.name}" (${cols.map(c => `"${c}"`).join(', ')}) VALUES (${cols.map(c => lit(row[c])).join(', ')});`);
    }
  }
  try { for (const q of db.prepare('SELECT name, seq FROM sqlite_sequence').all()) out.push(`INSERT INTO sqlite_sequence (name, seq) VALUES (${lit(q.name)}, ${q.seq});`); } catch {}
  for (const o of objs.filter(o => o.type !== 'table')) out.push(o.sql + ';');
  out.push('COMMIT;');
  return out.join('\n') + '\n';
}

// ---------- rotina ----------
let running = null;
const DAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
async function runBackupCloudflare(reason) {
  const sqlText = Buffer.from(dumpSql());
  const result = { at: new Date().toISOString(), file: 'banco.sql', size: sqlText.length, reason, offsite: 'desligado' };
  if (r2() && !process.env.BACKUP_PASSWORD) result.offsite = 'falta BACKUP_PASSWORD (nada foi enviado)';
  else if (r2()) {
    try {
      const data = encrypt(zlib.gzipSync(sqlText), process.env.BACKUP_PASSWORD);
      await r2().put(`giro-premiado/diario-${DAYS[new Date().getUTCDay()]}.sql.gz.enc`, data);
      await r2().put(`giro-premiado/mensal-${result.at.slice(0, 7)}.sql.gz.enc`, data);
      result.offsite = 'enviado';
    } catch (e) { result.offsite = 'erro: ' + e.message; console.error('Backup externo falhou:', e.message); }
  }
  setSetting('backup_last', JSON.stringify(result));
  return result;
}
async function runBackup(reason = 'automático') {
  if (running) return running;
  if (ON_CLOUDFLARE) { running = runBackupCloudflare(reason); try { return await running; } finally { running = null; } }
  running = (async () => {
    const dir = backupDir(); fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');   // até os segundos
    let file = path.join(dir, `giro-${stamp}.db`);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `giro-${stamp}-${n}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);               // cópia consistente, mesmo com o site no ar
    // guarda só as 7 mais novas
    const old = fs.readdirSync(dir).filter(f => /^giro-.*\.db$/.test(f)).sort().reverse().slice(KEEP_LOCAL);
    old.forEach(f => fs.unlinkSync(path.join(dir, f)));
    const result = { at: new Date().toISOString(), file: path.basename(file), size: fs.statSync(file).size, reason, offsite: 'desligado' };
    const cfg = s3Config();
    if (cfg && !process.env.BACKUP_PASSWORD) result.offsite = 'falta BACKUP_PASSWORD (nada foi enviado)';
    else if (cfg) {
      try {
        const data = encrypt(zlib.gzipSync(fs.readFileSync(file)), process.env.BACKUP_PASSWORD);
        await s3Put(cfg, `giro-premiado/diario-${DAYS[new Date().getUTCDay()]}.db.gz.enc`, data);
        await s3Put(cfg, `giro-premiado/mensal-${result.at.slice(0, 7)}.db.gz.enc`, data);
        result.offsite = 'enviado';
      } catch (e) { result.offsite = 'erro: ' + e.message; console.error('Backup externo falhou:', e.message); }
    }
    setSetting('backup_last', JSON.stringify(result));
    return result;
  })();
  try { return await running; } finally { running = null; }
}

function status() {
  let last = null; try { last = JSON.parse(getSetting('backup_last', 'null')); } catch {}
  if (ON_CLOUDFLARE) return { platform: 'cloudflare', last, local: [], offsiteConfigured: !!r2() && !!process.env.BACKUP_PASSWORD, offsiteHost: 'Cloudflare R2' };
  let local = [];
  try { local = fs.readdirSync(backupDir()).filter(f => /^giro-.*\.db$/.test(f)).sort().reverse(); } catch {}
  const cfg = s3Config();
  return { last, local, offsiteConfigured: !!cfg && !!process.env.BACKUP_PASSWORD, offsiteHost: cfg ? new URL(cfg.endpoint).host : null };
}

// faz backup se o último tem mais de 24 h (Node: confere a cada hora; Cloudflare: o alarme chama dailyTick)
function dailyTick() {
  const last = status().last;
  if (!last || Date.now() - new Date(last.at).getTime() > DAY - 60_000) return runBackup().catch(e => console.error('Backup falhou:', e.message));
}
function start() {
  if (process.env.BACKUP_DISABLED === '1') return;
  const tick = dailyTick;
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 3600_000).unref();
}

module.exports = { runBackup, status, start, dailyTick, dumpSql, encrypt, decrypt, s3Put, s3Sign, backupDir };
