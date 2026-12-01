// Restaura um backup para um arquivo .db normal (SQLite)
// Aceita:
//   - cópia criptografada do armazenamento externo: diario-segunda.db.gz.enc (versão Node) ou diario-segunda.sql.gz.enc (Cloudflare)
//   - cópia baixada pelo painel na versão Cloudflare: giro-premiado-backup-....sql
// Uso: node restore-backup.js diario-segunda.sql.gz.enc            (pede a BACKUP_PASSWORD)
//      BACKUP_PASSWORD=... node restore-backup.js arquivo.enc saida.db
// Depois: pare o site, troque o arquivo do banco (DB_PATH) pelo restaurado e ligue de novo.
// (Na Cloudflare, para voltar o banco no tempo dentro dos últimos 30 dias, veja o README: "Recuperação de 30 dias".)
const fs = require('fs');
const zlib = require('zlib');
const readline = require('readline');
const { DatabaseSync } = require('node:sqlite');
const { decrypt } = (() => { process.env.BACKUP_DISABLED = '1'; process.env.DB_PATH = ':memory:'; return require('./backup'); })();

(async () => {
  const [input, outArg] = process.argv.slice(2);
  if (!input || !fs.existsSync(input)) { console.error('Informe o arquivo do backup. Ex.: node restore-backup.js diario-segunda.sql.gz.enc'); process.exit(1); }
  const output = outArg || input.replace(/(\.db|\.sql)?(\.gz\.enc)?$/, '') + '-restaurado.db';
  if (fs.existsSync(output)) { console.error(`O arquivo ${output} já existe. Escolha outro nome de saída.`); process.exit(1); }
  try {
    let content = fs.readFileSync(input);
    if (content.subarray(0, 7).toString() === 'GIROBK1') {   // criptografado (pelo conteúdo, não pelo nome do arquivo)
      let pass = process.env.BACKUP_PASSWORD;
      if (!pass) {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        pass = await new Promise(r => rl.question('Senha do backup (BACKUP_PASSWORD): ', a => { rl.close(); r(a); }));
      }
      content = zlib.gunzipSync(decrypt(content, pass));
    }
    if (content.subarray(0, 15).toString() === 'SQLite format 3') fs.writeFileSync(output, content);
    else if (/^(--|PRAGMA|BEGIN)/.test(content.subarray(0, 40).toString())) {
      const db = new DatabaseSync(output);
      db.exec(content.toString());
      const users = db.prepare("SELECT COUNT(*) c FROM users").get().c;
      db.close();
      console.log(`(cópia em SQL convertida: ${users} jogador(es))`);
    } else throw new Error('O conteúdo não é um backup válido do Giro Premiado.');
    console.log(`Pronto! Banco restaurado em: ${output} (${(fs.statSync(output).size / 1024).toFixed(0)} KB)`);
  } catch (e) { try { fs.unlinkSync(output); } catch {} console.error('Não foi possível restaurar:', e.message); process.exit(1); }
})();
