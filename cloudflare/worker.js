// Giro Premiado na Cloudflare
// - Páginas, scripts, fontes e ícones: embutidos no próprio Worker (pasta public/, veja build-static.js)
// - API, mídia dos anúncios e /healthz: um único Durable Object ("principal") roda o mesmo servidor da versão Node,
//   com o banco SQLite dele (permanente, com 30 dias de recuperação).
import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import boot from './boot.js';
import { FILES } from './static-files.js';

const PORT = 8080;          // na Cloudflare a "porta" é só um nome interno para achar o servidor
let listening = false;

export class GiroPremiado extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.giro = boot(ctx, env);
    if (!listening) { this.giro.app.listen(PORT); listening = true; }
    // tarefas periódicas: Roleta Lendária automática, limpeza do antifraude e backup diário
    ctx.blockConcurrencyWhile(async () => {
      if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + 60_000);
    });
  }
  fetch(request) { return handleAsNodeRequest(PORT, request); }
  async alarm() {
    try { await this.giro.tick(); }
    catch (e) { console.error('tarefa periódica falhou:', e.message); }
    finally { await this.ctx.storage.setAlarm(Date.now() + 5 * 60_000); }
  }
}

// cabeçalhos de segurança (os mesmos da versão Node)
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // (cloudflareinsights: contador de visitas gratuito da Cloudflare, o Web Analytics do domínio)
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
    "script-src 'self' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};
const withHeaders = (res, extra = {}) => {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY, ...extra })) r.headers.set(k, v);
  return r;
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url), p = url.pathname;
    // um endereço só: www.dominio e *.workers.dev vão para o endereço principal (PUBLIC_URL)
    const main = env.PUBLIC_URL ? new URL(env.PUBLIC_URL) : null;
    if (main && url.hostname !== main.hostname && (url.hostname === 'www.' + main.hostname || url.hostname.endsWith('.workers.dev'))) {
      return Response.redirect(main.origin + p + url.search, 308);
    }
    // tudo que é dinâmico vai para o servidor do site (Durable Object)
    if (p.startsWith('/api/') || p.startsWith('/media/') || p === '/healthz') {
      return env.GIRO.get(env.GIRO.idFromName('principal')).fetch(request);
    }
    // páginas e arquivos do site (embutidos no Worker)
    if (request.method !== 'GET' && request.method !== 'HEAD') return withHeaders(new Response('Método não permitido', { status: 405 }));
    const name = p === '/' ? '/index.html' : p === '/admin' ? '/admin.html' : p;
    const f = FILES[name];
    if (!f || p === '/index.html' || p === '/admin.html') return withHeaders(new Response('Página não encontrada', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
    if (name.endsWith('.html')) {
      // CSS/JS ganham a "impressão digital" da versão publicada (o celular guarda e só baixa de novo quando muda)
      const v = (env.CF_VERSION_METADATA?.id || 'dev').slice(0, 10);
      const html = new TextDecoder().decode(f.body).replace(/(src|href)="(\/[\w.-]+\.(?:js|css|svg))"/g, (m, a, u) => u === '/sw.js' ? m : `${a}="${u}?v=${v}"`);
      return withHeaders(new Response(request.method === 'HEAD' ? null : html, { headers: { 'Content-Type': f.type } }), { 'Cache-Control': 'no-cache' });
    }
    // só manda guardar por 1 ano se a versão pedida for exatamente esta (na troca de versão, uma página antiga pode pedir
    // um arquivo que já mudou: ele vai, mas sem ficar guardado no aparelho com o nome errado)
    const v = (env.CF_VERSION_METADATA?.id || 'dev').slice(0, 10), asked = url.searchParams.get('v');
    const cache = asked ? (asked === v ? 'public, max-age=31536000, immutable' : 'no-store') : /^\/(fonts|icons)\//.test(p) ? 'public, max-age=2592000' : 'no-cache';
    if (request.headers.get('If-None-Match') === f.etag) return withHeaders(new Response(null, { status: 304, headers: { ETag: f.etag } }), { 'Cache-Control': cache });
    return withHeaders(new Response(request.method === 'HEAD' ? null : f.body, { headers: { 'Content-Type': f.type, ETag: f.etag } }), { 'Cache-Control': cache });
  },
};
