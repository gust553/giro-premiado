// Gera cloudflare/static-files.js: embute a pasta public/ (páginas, scripts, fontes, ícones) dentro do Worker.
// Roda sozinho antes de "wrangler dev" e "wrangler deploy" (veja "build" no wrangler.jsonc).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.wav': 'audio/wav' };

const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full);
    else if (TYPES[path.extname(name).toLowerCase()]) files.push(full);
  }
})(ROOT);

const entries = [];
files.forEach(full => {
  const rel = '/' + path.relative(ROOT, full).split(path.sep).join('/');
  const data = fs.readFileSync(full);
  const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 16);
  entries.push(`  ${JSON.stringify(rel)}: { b64: ${JSON.stringify(data.toString('base64'))}, type: ${JSON.stringify(TYPES[path.extname(full).toLowerCase()])}, etag: '"${hash}"' },`);
});
const out = `// GERADO por cloudflare/build-static.js: não edite à mão.\nconst RAW = {\n${entries.join('\n')}\n};\n` +
  `// decodifica uma vez (quando o Worker liga)\nexport const FILES = Object.fromEntries(Object.entries(RAW).map(([k, v]) => [k, { body: Uint8Array.from(atob(v.b64), c => c.charCodeAt(0)), type: v.type, etag: v.etag }]));\n`;
fs.writeFileSync(path.join(__dirname, 'static-files.js'), out);
console.log(`site embutido no Worker: ${files.length} arquivos`);
