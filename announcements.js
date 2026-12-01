// Anúncios (popup): blocos de título, texto, imagem, áudio, vídeo e botão, com mídia guardada no banco
const crypto = require('crypto');
const { db, tx } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  blocks TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 0,
  audience TEXT NOT NULL DEFAULT 'logged',   -- logged | all
  frequency TEXT NOT NULL DEFAULT 'always',  -- always (todo login/recarga) | once (uma vez por jogador)
  autoplay INTEGER NOT NULL DEFAULT 0,       -- tenta tocar o primeiro áudio/vídeo sozinho
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  kind TEXT NOT NULL,                        -- image | audio | video
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- arquivos grandes ficam em pedaços de 2 MB (o banco da Cloudflare aceita no máximo 8 MB por registro)
CREATE TABLE IF NOT EXISTS media_chunks (
  media_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (media_id, n)
);
`);
const CHUNK = 2 * 1024 * 1024;

const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------- mídia ----------
const LIMITS = { image: 4, audio: 10, video: 25 }; // MB

// identifica o tipo real pelo conteúdo do arquivo (não confia no nome nem no tipo informado)
function sniff(buf) {
  const h = (i, n) => buf.subarray(i, i + n).toString('latin1');
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && h(1, 3) === 'PNG') return { mime: 'image/png', kind: 'image' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', kind: 'image' };
  if (h(0, 4) === 'GIF8') return { mime: 'image/gif', kind: 'image' };
  if (h(0, 4) === 'RIFF' && h(8, 4) === 'WEBP') return { mime: 'image/webp', kind: 'image' };
  if (h(0, 4) === 'RIFF' && h(8, 4) === 'WAVE') return { mime: 'audio/wav', kind: 'audio' };
  if (h(0, 4) === 'OggS') return { mime: 'audio/ogg', kind: 'audio' };
  if (h(0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return { mime: 'audio/mpeg', kind: 'audio' };
  if (h(4, 4) === 'ftyp') {
    const brand = h(8, 4);
    if (/^(M4A |M4B )/.test(brand)) return { mime: 'audio/mp4', kind: 'audio' };
    return { mime: 'video/mp4', kind: 'video' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { mime: 'video/webm', kind: 'video' };
  return null;
}

function saveMedia(buf) {
  if (!buf || !buf.length) throw fail(400, 'Arquivo vazio.');
  const t = sniff(buf);
  if (!t) throw fail(415, 'Formato não aceito. Use imagem (JPG, PNG, GIF, WEBP), áudio (MP3, M4A, OGG, WAV) ou vídeo (MP4, WEBM).');
  if (buf.length > LIMITS[t.kind] * 1024 * 1024) throw fail(413, `Arquivo grande demais: ${t.kind === 'image' ? 'imagens' : t.kind === 'audio' ? 'áudios' : 'vídeos'} podem ter até ${LIMITS[t.kind]} MB.`);
  const id = crypto.randomBytes(12).toString('base64url');
  tx(() => {
    if (buf.length <= CHUNK) db.prepare('INSERT INTO media (id, mime, kind, size, data) VALUES (?, ?, ?, ?, ?)').run(id, t.mime, t.kind, buf.length, buf);
    else {
      db.prepare('INSERT INTO media (id, mime, kind, size, data) VALUES (?, ?, ?, ?, ?)').run(id, t.mime, t.kind, buf.length, Buffer.alloc(0));
      for (let n = 0, o = 0; o < buf.length; n++, o += CHUNK)
        db.prepare('INSERT INTO media_chunks (media_id, n, data) VALUES (?, ?, ?)').run(id, n, buf.subarray(o, o + CHUNK));
    }
  });
  return { id, kind: t.kind, mime: t.mime, size: buf.length, url: `/media/${id}` };
}

// entrega a mídia com suporte a "Range" (necessário para vídeo/áudio no iPhone)
function serveMedia(req, res) {
  const m = db.prepare('SELECT id, mime, size, data FROM media WHERE id = ?').get(String(req.params.id));
  if (!m) return res.status(404).end();
  let data = Buffer.from(m.data);
  if (data.length !== m.size)   // guardado em pedaços
    data = Buffer.concat(db.prepare('SELECT data FROM media_chunks WHERE media_id = ? ORDER BY n').all(m.id).map(c => Buffer.from(c.data)));
  res.set({ 'Content-Type': m.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable' });
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.get('range') || '');
  if (range) {
    let start = range[1] === '' ? m.size - Number(range[2]) : Number(range[1]);
    let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : m.size - 1;
    if (start < 0 || start >= m.size || end < start) { res.set('Content-Range', `bytes */${m.size}`); return res.status(416).end(); }
    end = Math.min(end, m.size - 1);
    res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${m.size}`, 'Content-Length': end - start + 1 });
    return res.end(data.subarray(start, end + 1));
  }
  res.set('Content-Length', m.size).end(data);
}

// apaga mídias que nenhum anúncio usa mais (com folga de 1 hora para uploads em edição)
function cleanupMedia() {
  const used = new Set();
  for (const a of db.prepare('SELECT blocks FROM announcements').all())
    for (const b of JSON.parse(a.blocks)) if (b.media) used.add(b.media);
  for (const m of db.prepare("SELECT id FROM media WHERE created_at < datetime('now', '-1 hour')").all())
    if (!used.has(m.id)) { db.prepare('DELETE FROM media WHERE id = ?').run(m.id); db.prepare('DELETE FROM media_chunks WHERE media_id = ?').run(m.id); }
}

// ---------- anúncios ----------
const str = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').slice(0, max);

function cleanBlocks(list) {
  if (!Array.isArray(list)) throw fail(400, 'Conteúdo inválido.');
  if (list.length > 25) throw fail(400, 'Máximo de 25 blocos por anúncio.');
  return list.map((b, i) => {
    const where = `Bloco ${i + 1}`;
    const align = ['left', 'center'].includes(b.align) ? b.align : 'center';
    switch (b.type) {
      case 'title': {
        const text = str(b.text, 140).trim();
        if (!text) throw fail(400, `${where}: escreva o título.`);
        return { type: 'title', text, align, size: ['md', 'lg', 'xl'].includes(b.size) ? b.size : 'lg', gold: !!b.gold };
      }
      case 'text': {
        const text = str(b.text, 4000).trim();
        if (!text) throw fail(400, `${where}: escreva o texto.`);
        return { type: 'text', text, align };
      }
      case 'image': case 'audio': case 'video': {
        const m = b.media && db.prepare('SELECT kind FROM media WHERE id = ?').get(String(b.media));
        if (!m) throw fail(400, `${where}: envie o arquivo.`);
        if (m.kind !== b.type) throw fail(400, `${where}: o arquivo enviado não é ${b.type === 'image' ? 'uma imagem' : b.type === 'audio' ? 'um áudio' : 'um vídeo'}.`);
        const out = { type: b.type, media: String(b.media) };
        if (b.type === 'image') out.link = cleanLink(b.link, where, true);
        if (b.type !== 'image') out.loop = !!b.loop;
        if (b.caption) out.caption = str(b.caption, 200).trim();
        return out;
      }
      case 'button': {
        const label = str(b.label, 50).trim();
        if (!label) throw fail(400, `${where}: escreva o texto do botão.`);
        const action = ['url', 'shop', 'close'].includes(b.action) ? b.action : 'url';
        const style = ['gold', 'whatsapp', 'telegram', 'ghost'].includes(b.style) ? b.style : 'gold';
        return { type: 'button', label, action, style, url: action === 'url' ? cleanLink(b.url, where, false) : '' };
      }
      case 'divider': return { type: 'divider' };
      default: throw fail(400, `${where}: tipo de bloco desconhecido.`);
    }
  });
}

function cleanLink(v, where, optional) {
  const s = String(v || '').trim();
  if (!s) { if (optional) return ''; throw fail(400, `${where}: informe o link.`); }
  if (!/^https?:\/\/[^\s]+$/i.test(s) || s.length > 500) throw fail(400, `${where}: link inválido (comece com https://).`);
  return s;
}

function save(id, body) {
  const name = str(body.name, 80).trim();
  if (!name) throw fail(400, 'Dê um nome ao anúncio (só você vê).');
  const blocks = cleanBlocks(body.blocks);
  if (!blocks.length) throw fail(400, 'Adicione pelo menos um bloco ao anúncio.');
  const audience = body.audience === 'all' ? 'all' : 'logged';
  const frequency = body.frequency === 'once' ? 'once' : 'always';
  const vals = [name, JSON.stringify(blocks), body.active ? 1 : 0, audience, frequency, body.autoplay ? 1 : 0];
  let annId = id;
  if (id) {
    const r = db.prepare(`UPDATE announcements SET name=?, blocks=?, active=?, audience=?, frequency=?, autoplay=?, version=version+1, updated_at=datetime('now') WHERE id=?`).run(...vals, id);
    if (!r.changes) throw fail(404, 'Anúncio não encontrado.');
  } else {
    const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 s FROM announcements').get().s;
    annId = Number(db.prepare('INSERT INTO announcements (name, blocks, active, audience, frequency, autoplay, sort) VALUES (?, ?, ?, ?, ?, ?, ?)').run(...vals, sort).lastInsertRowid);
  }
  cleanupMedia();
  return get(annId);
}

function parse(a) { return a && { ...a, active: !!a.active, autoplay: !!a.autoplay, blocks: JSON.parse(a.blocks) }; }
const get = id => parse(db.prepare('SELECT * FROM announcements WHERE id = ?').get(id));
const list = () => db.prepare('SELECT * FROM announcements ORDER BY sort, id').all().map(parse);

function remove(id) { db.prepare('DELETE FROM announcements WHERE id = ?').run(id); cleanupMedia(); }
function setActive(id, active) { db.prepare("UPDATE announcements SET active = ?, updated_at = datetime('now') WHERE id = ?").run(active ? 1 : 0, id); }
function move(id, dir) {
  const all = db.prepare('SELECT id FROM announcements ORDER BY sort, id').all().map(r => r.id);
  const i = all.indexOf(id), j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= all.length) return;
  [all[i], all[j]] = [all[j], all[i]];
  all.forEach((aid, k) => db.prepare('UPDATE announcements SET sort = ? WHERE id = ?').run(k + 1, aid));
}

// o que o jogador recebe (só anúncios ativos e para o público certo)
function forViewer(logged) {
  return list().filter(a => a.active && (a.audience === 'all' || logged))
    .map(a => ({ id: a.id, version: a.version, frequency: a.frequency, autoplay: a.autoplay, blocks: a.blocks }));
}

module.exports = { saveMedia, serveMedia, save, get, list, remove, setActive, move, forViewer, LIMITS };
