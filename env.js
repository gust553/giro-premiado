// Carrega variáveis do arquivo .env (sem dependências externas)
const fs = require('fs');
const path = require('path');

// (na Cloudflare as variáveis vêm do painel/wrangler, não de arquivo)
const file = globalThis.__giroDurable ? null : path.join(__dirname, '.env');
if (file && fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
