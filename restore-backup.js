// Restaura um backup criptografado (baixado do Cloudflare R2 / S3) para um arquivo .db normal
// Uso: node restore-backup.js diario-segunda.db.gz.enc            (pede a BACKUP_PASSWORD)
//      BACKUP_PASSWORD=... node restore-backup.js arquivo.db.gz.enc saida.db
// Depois: pare o site, troque o arquivo do banco (DB_PATH) pelo restaurado e ligue de novo.
const fs = require('fs');
const zlib = require('zlib');
const readline = require('readline');
const { decrypt } = (() => { process.env.BACKUP_DISABLED = '1'; process.env.DB_PATH = process.env.DB_PATH || ':memory:'; return require('./backup'); })();

(async () => {
  const [input, output = input.replace(/(\.db)?\.gz\.enc$/, '') + '-restaurado.db'] = process.argv.slice(2);
  if (!input || !fs.existsSync(input)) { console.error('Informe o arquivo do backup. Ex.: node restore-backup.js diario-segunda.db.gz.enc'); process.exit(1); }
  let pass = process.env.BACKUP_PASSWORD;
  if (!pass) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    pass = await new Promise(r => rl.question('Senha do backup (BACKUP_PASSWORD): ', a => { rl.close(); r(a); }));
  }
  try {
    const db = zlib.gunzipSync(decrypt(fs.readFileSync(input), pass));
    if (db.subarray(0, 15).toString() !== 'SQLite format 3') throw new Error('O conteúdo não é um banco de dados válido.');
    fs.writeFileSync(output, db);
    console.log(`Pronto! Banco restaurado em: ${output} (${(db.length / 1024).toFixed(0)} KB)`);
  } catch (e) { console.error('Não foi possível restaurar:', e.message); process.exit(1); }
})();
