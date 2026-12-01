// Giro Premiado na Cloudflare
// - Páginas, scripts, fontes e ícones: entregues direto pela Cloudflare (pasta public/)
// - API, mídia dos anúncios e /healthz: um único Durable Object ("principal") roda o mesmo servidor da versão Node,
//   com o banco SQLite dele (permanente, com 30 dias de recuperação).
import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import boot from './boot.js';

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
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; " +
    "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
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
    // tudo que é dinâmico vai para o servidor do site (Durable Object)
    if (p.startsWith('/api/') || p.startsWith('/media/') || p === '/healthz') {
      return env.GIRO.get(env.GIRO.idFromName('principal')).fetch(request);
    }
    // páginas: CSS/JS ganham a "impressão digital" da versão publicada (o celular guarda e só baixa de novo quando muda)
    if (p === '/' || p === '/admin') {
      const res = await env.ASSETS.fetch(new Request(new URL(p, url), request));
      if (!res.ok) return withHeaders(res);
      const v = (env.CF_VERSION_METADATA?.id || 'dev').slice(0, 10);
      const html = (await res.text()).replace(/(src|href)="(\/[\w.-]+\.(?:js|css|svg))"/g, (m, a, u) => u === '/sw.js' ? m : `${a}="${u}?v=${v}"`);
      return withHeaders(new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }), { 'Cache-Control': 'no-cache' });
    }
    const res = await env.ASSETS.fetch(request);
    if (url.searchParams.has('v') && res.ok) return withHeaders(res, { 'Cache-Control': 'public, max-age=31536000, immutable' });
    if (/^\/(fonts|icons)\//.test(p) && res.ok) return withHeaders(res, { 'Cache-Control': 'public, max-age=2592000' });
    return withHeaders(res, res.ok ? { 'Cache-Control': 'no-cache' } : {});
  },
};
