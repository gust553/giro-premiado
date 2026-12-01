// Liga o Giro Premiado dentro do Durable Object da Cloudflare.
// Os módulos do site (server.js, db.js...) são os mesmos da versão Node: aqui só dizemos a eles onde está o banco.
let loaded = null;

module.exports = function boot(ctx, env) {
  // o db.js usa este banco (SQLite do Durable Object) no lugar do arquivo em disco
  globalThis.__giroDurable = { sql: ctx.storage.sql, storage: ctx.storage, env };
  // variáveis e segredos (wrangler secret put ...) como process.env, igual à versão Node
  for (const [k, v] of Object.entries(env)) if (typeof v === 'string' && process.env[k] === undefined) process.env[k] = v;
  // (o modo "produção" é definido pelo próprio wrangler ao publicar)
  if (process.env.RESET_2FA === 'sim') resetAdmin2fa();

  if (!loaded) {
    const { app } = require('../server');
    const events = require('../events'), af = require('../antifraud'), backup = require('../backup');
    loaded = {
      app,
      // tarefas periódicas (o alarme do Durable Object chama a cada 5 minutos)
      async tick() { events.autoTick(); af.cleanupBuckets(); await backup.dailyTick(); },
    };
  }
  return loaded;
};

// Perdeu o celular do Google Authenticator? Defina o segredo RESET_2FA=sim, publique, entre no /admin
// (vai pedir para configurar de novo) e depois APAGUE o RESET_2FA.
function resetAdmin2fa() {
  const sql = globalThis.__giroDurable.sql;
  try {
    const had = sql.exec("SELECT value FROM settings WHERE key = 'admin_totp_secret'").toArray().length;
    if (!had) return;
    sql.exec("DELETE FROM settings WHERE key IN ('admin_totp_secret', 'admin_totp_last')");
    sql.exec("INSERT INTO settings (key, value) VALUES ('admin_sv', CAST(strftime('%s','now') AS TEXT)) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    console.warn('2FA do admin resetado (RESET_2FA=sim). Configure de novo no /admin e apague o RESET_2FA.');
  } catch (e) { console.error('reset do 2FA:', e.message); }
}
