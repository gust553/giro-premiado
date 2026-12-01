// Integração Pix com o Mercado Pago (API de pagamentos)
// Variáveis: MP_ACCESS_TOKEN (obrigatória), MP_WEBHOOK_SECRET (recomendada), PUBLIC_URL (para o aviso automático)
const crypto = require('crypto');

const API = process.env.MP_API_BASE || 'https://api.mercadopago.com';
const token = () => process.env.MP_ACCESS_TOKEN || '';
const configured = () => !!token();

async function call(method, pathname, body, idempotencyKey) {
  const res = await fetch(API + pathname, {
    method,
    headers: {
      Authorization: `Bearer ${token()}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.message || data.error || `HTTP ${res.status}`;
    throw Object.assign(new Error(`Mercado Pago: ${msg}`), { status: res.status, data });
  }
  return data;
}

// Cria a cobrança Pix. Retorna { id, qr, qrBase64, expiresAt }.
async function createPix({ order, email, description, expiresMinutes = 30 }) {
  const expires = new Date(Date.now() + expiresMinutes * 60_000);
  const body = {
    transaction_amount: order.amount_cents / 100,
    description,
    payment_method_id: 'pix',
    external_reference: order.code,
    date_of_expiration: expires.toISOString().replace('Z', '-00:00'),
    payer: { email },
  };
  const base = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
  if (/^https:\/\//.test(base)) body.notification_url = `${base}/api/webhooks/mercadopago`;
  const p = await call('POST', '/v1/payments', body, `order-${order.code}`);
  const td = p.point_of_interaction?.transaction_data || {};
  return { id: String(p.id), status: p.status, qr: td.qr_code || '', qrBase64: td.qr_code_base64 || '', expiresAt: expires.toISOString() };
}

const getPayment = id => call('GET', `/v1/payments/${encodeURIComponent(id)}`);

// Confere a assinatura do aviso (webhook). Sem MP_WEBHOOK_SECRET, aceita, porque
// o pagamento é sempre reconsultado na API antes de liberar qualquer token.
function validSignature(req) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return true;
  const sig = String(req.get('x-signature') || '');
  const parts = Object.fromEntries(sig.split(',').map(p => p.trim().split('=').map(s => s.trim())));
  if (!parts.ts || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.ts) / (parts.ts.length > 10 ? 1000 : 1)) > 600) return false; // aviso velho
  let dataId = String(req.query['data.id'] || req.body?.data?.id || '');
  if (/^[a-z0-9]+$/i.test(dataId)) dataId = dataId.toLowerCase();
  const requestId = req.get('x-request-id');
  const manifest = (dataId ? `id:${dataId};` : '') + (requestId ? `request-id:${requestId};` : '') + `ts:${parts.ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  return expected.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}

module.exports = { configured, createPix, getPayment, validSignature };
