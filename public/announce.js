// Desenha um anúncio a partir dos blocos (usado no site e na prévia do admin)
// Todo texto entra como texto puro (nunca como HTML).
function renderAnnouncement(root, blocks, { onAction } = {}) {
  root.innerHTML = '';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  for (const b of blocks || []) {
    let node;
    switch (b.type) {
      case 'title':
        node = el('h2', `ann-title ann-${b.size || 'lg'} ${b.gold ? 'gold-text' : ''}`, b.text);
        node.style.textAlign = b.align || 'center';
        break;
      case 'text':
        node = el('div', 'ann-text');
        node.style.textAlign = b.align || 'center';
        String(b.text || '').split(/\n{2,}/).forEach(par => {
          const p = el('p');
          par.split('\n').forEach((line, i) => { if (i) p.appendChild(document.createElement('br')); p.appendChild(document.createTextNode(line)); });
          node.appendChild(p);
        });
        break;
      case 'image': {
        const img = el('img', 'ann-img'); img.alt = b.caption || ''; img.loading = 'lazy';
        img.src = b.media ? `/media/${b.media}` : (b.preview || '');
        if (b.link) { node = el('a', 'ann-media-link'); node.href = b.link; node.target = '_blank'; node.rel = 'noopener'; node.appendChild(img); }
        else node = img;
        break;
      }
      case 'audio': case 'video': {
        const m = el(b.type, `ann-${b.type}`);
        m.controls = true; m.preload = 'metadata'; m.loop = !!b.loop;
        if (b.type === 'video') { m.playsInline = true; m.setAttribute('playsinline', ''); }
        m.src = b.media ? `/media/${b.media}` : (b.preview || '');
        node = el('div', `ann-${b.type}-wrap`); node.appendChild(m);
        break;
      }
      case 'button': {
        node = el(b.action === 'url' ? 'a' : 'button', `btn block lg ann-btn ${b.style === 'ghost' ? 'ghost' : b.style === 'whatsapp' ? 'whatsapp' : b.style === 'telegram' ? 'telegram' : 'primary'}`, b.label);
        if (b.action === 'url') { node.href = b.url || '#'; node.target = '_blank'; node.rel = 'noopener'; }
        else { node.type = 'button'; node.onclick = () => onAction && onAction(b.action); }
        break;
      }
      case 'divider': node = el('hr', 'ann-divider'); break;
      default: continue;
    }
    if (b.caption && (b.type === 'image' || b.type === 'audio' || b.type === 'video')) {
      const wrap = el('figure', 'ann-figure'); wrap.appendChild(node); wrap.appendChild(el('figcaption', '', b.caption)); node = wrap;
    }
    root.appendChild(node);
  }
}

// para todos os áudios/vídeos de um anúncio
function stopAnnouncementMedia(root) {
  root.querySelectorAll('audio, video').forEach(m => { try { m.pause(); } catch {} });
}
