// Gera o "Pix copia e cola" (BR Code / EMV) com valor e identificador, no padrão do Banco Central
function crc16(str) {
  let crc = 0xffff;
  for (const byte of Buffer.from(str, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const field = (id, value) => id + String(Buffer.byteLength(value, 'utf8')).padStart(2, '0') + value;
const plain = (s, max) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9 ]/g, '').trim().toUpperCase().slice(0, max);

// Normaliza a chave conforme o tipo escolhido no admin. Retorna { key } ou { error }.
function normalizeKey(type, raw) {
  const v = String(raw || '').trim();
  const digits = v.replace(/\D/g, '');
  switch (type) {
    case 'cpf': return digits.length === 11 ? { key: digits } : { error: 'CPF deve ter 11 números.' };
    case 'cnpj': return digits.length === 14 ? { key: digits } : { error: 'CNPJ deve ter 14 números.' };
    case 'phone': {
      let d = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
      return /^[1-9]{2}9?\d{8}$/.test(d) ? { key: '+55' + d } : { error: 'Telefone inválido. Use DDD + número.' };
    }
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 77 ? { key: v.toLowerCase() } : { error: 'E-mail inválido.' };
    case 'random': return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? { key: v.toLowerCase() } : { error: 'Chave aleatória inválida (formato 123e4567-e89b-...).' };
    default: return { error: 'Escolha o tipo da chave Pix.' };
  }
}

function payload({ key, name, city, amountCents, txid }) {
  const account = field('00', 'br.gov.bcb.pix') + field('01', key);
  const tx = plain(txid, 25).replace(/ /g, '') || '***';
  let p = field('00', '01') +
    field('26', account) +
    field('52', '0000') +
    field('53', '986') +
    (amountCents ? field('54', (amountCents / 100).toFixed(2)) : '') +
    field('58', 'BR') +
    field('59', plain(name, 25) || 'RECEBEDOR') +
    field('60', plain(city, 15) || 'BRASIL') +
    field('62', field('05', tx)) +
    '6304';
  return p + crc16(p);
}

module.exports = { payload, normalizeKey, crc16 };
