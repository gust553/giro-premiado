// Backup automático do banco de dados
// - Todo dia: cópia completa em BACKUP_DIR (padrão: pasta "backups" ao lado do banco), guarda as 7 mais novas.
// - Fora do servidor (opcional, recomendado): envia a cópia comprimida e CRIPTOGRAFADA para um armazenamento
//   compatível com S3 (Cloudflare R2, Backblaze B2, AWS S3...). Assim, mesmo se a hospedagem sumir, nada se perde.
//   Variáveis: BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY, BACKUP_S3_SECRET_KEY,
//              BACKUP_S3_REGION (padrão "auto") e BACKUP_PASSWORD (obrigatória para enviar: só quem tem a senha abre o arquivo).
//   No armazenamento ficam: 7 arquivos diários (um por dia da semana, sobrescritos) + 1 por mês.
// Restaurar: node restore-backup.js <arquivo>   (veja o README)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { db, getSetting, setSetting } = require('./db');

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

// ---------- rotina ----------
let running = null;
async function runBackup(reason = 'automático') {
  if (running) return running;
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
        const days = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
        await s3Put(cfg, `giro-premiado/diario-${days[new Date().getUTCDay()]}.db.gz.enc`, data);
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
  let local = [];
  try { local = fs.readdirSync(backupDir()).filter(f => /^giro-.*\.db$/.test(f)).sort().reverse(); } catch {}
  const cfg = s3Config();
  return { last, local, offsiteConfigured: !!cfg && !!process.env.BACKUP_PASSWORD, offsiteHost: cfg ? new URL(cfg.endpoint).host : null };
}

// confere a cada hora; faz backup se o último tem mais de 24 h (e 1 minuto depois de ligar, se precisar)
function start() {
  if (process.env.BACKUP_DISABLED === '1') return;
  const tick = () => {
    const last = status().last;
    if (!last || Date.now() - new Date(last.at).getTime() > DAY - 60_000) runBackup().catch(e => console.error('Backup falhou:', e.message));
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 3600_000).unref();
}

module.exports = { runBackup, status, start, encrypt, decrypt, s3Put, s3Sign, backupDir };
