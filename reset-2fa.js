// Uso: npm run reset-2fa
// Remove o Google Authenticator do admin (ex.: perdeu o celular) e derruba todas as sessões de admin.
// No próximo login com usuário e senha, um novo QR Code será mostrado para cadastrar de novo.
require('./env');
const { db, getSetting, setSetting } = require('./db');
db.prepare("DELETE FROM settings WHERE key IN ('admin_totp_secret', 'admin_totp_last')").run();
setSetting('admin_sv', String(Number(getSetting('admin_sv', '1')) + 1));
db.prepare("INSERT INTO security_events (type, detail) VALUES ('admin_2fa_reset', 'pelo terminal do servidor')").run();
console.log('Autenticador do admin removido. Faça login em /admin para cadastrar um novo.');
