const $ = s => document.querySelector(s);
let prizes = [];

async function api(url, opts = {}) {
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !/\/(login|2fa)$/.test(url)) { showLogin(); throw new Error(data.error); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Erro inesperado.'), { data });
  return data;
}
const esc = s => { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; };
const fmtDate = s => new Date(s.replace(' ', 'T') + 'Z').toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const fmtPhone = p => p.length >= 10 ? `(${p.slice(0, 2)}) ${p.slice(2, -4)}-${p.slice(-4)}` : p;

function showLogin(step = 'password') {
  $('#loginView').classList.remove('hidden'); $('#panel').classList.add('hidden');
  $('#logoutBtn').classList.add('hidden'); $('#logoutAllBtn').classList.add('hidden');
  if (typeof stopActivity === 'function') stopActivity();
  $('#loginForm').classList.toggle('hidden', step !== 'password');
  $('#codeForm').classList.toggle('hidden', step === 'password');
  $('#setupBox').classList.toggle('hidden', step !== 'setup');
  $('#verifyBox2').classList.toggle('hidden', step !== 'verify');
  if (step !== 'password') { $('#codeForm').reset(); setTimeout(() => $('#codeForm').code.focus(), 50); }
}
function showPanel() {
  $('#loginView').classList.add('hidden'); $('#panel').classList.remove('hidden');
  $('#logoutBtn').classList.remove('hidden'); $('#logoutAllBtn').classList.remove('hidden');
  $('#bellBtn').classList.remove('hidden');
  startActivity();
  let dismissed = false; try { dismissed = sessionStorage.getItem('notifyBannerNo') === '1'; } catch {}
  $('#notifyBanner').classList.toggle('hidden', !!myEndpoint() || dismissed);
  if (location.hash.length > 1) { const l = decodeURIComponent(location.hash.slice(1)); history.replaceState(null, '', '/admin'); setTimeout(() => openLink(l), 300); }
}

// ---------- central de atividades ----------
let actLast = 0, actTimer = null, actItems = [], actRead = 0, actFirst = true;
const ago = s => { const m = Math.max(0, Math.round((Date.now() - new Date(s.replace(' ', 'T') + 'Z')) / 60000));
  return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : fmtDate(s); };
function startActivity() { clearInterval(actTimer); actLast = 0; actItems = []; actFirst = true; pollActivity(); actTimer = setInterval(() => { if (document.visibilityState === 'visible' || Date.now() % 30000 < 8000) pollActivity(); }, 8000); }
function stopActivity() { clearInterval(actTimer); $('#bellBtn').classList.add('hidden'); document.title = 'Giro Premiado · Admin'; }
async function pollActivity() {
  let r; try { r = await api('/api/admin/activity' + (actLast ? '?after=' + actLast : '')); } catch { return; }
  actRead = r.readUpTo;
  if (r.items.length) {
    actItems = [...r.items, ...actItems].slice(0, 100);
    actLast = Math.max(actLast, ...r.items.map(i => i.id));
    if (!actFirst) announce(r.items);
  }
  actFirst = false;
  $('#bellCount').textContent = r.unread > 99 ? '99+' : r.unread;
  $('#bellCount').classList.toggle('hidden', !r.unread);
  $('#bellBtn').classList.toggle('has-urgent', actItems.some(i => i.urgent && i.id > actRead));
  document.title = (r.unread ? `(${r.unread}) ` : '') + 'Giro Premiado · Admin';
  if (!$('#actPanel').classList.contains('hidden')) paintActivity();
}
function paintActivity() {
  $('#actList').innerHTML = actItems.map(i => `<li class="act-item${i.id > actRead ? ' unread' : ''}${i.urgent ? ' urgent' : ''}" data-link="${escA(i.link)}" data-id="${i.id}">
      <b>${esc(i.title)}</b>${i.body ? `<span>${esc(i.body)}</span>` : ''}<small>${ago(i.created_at)}</small></li>`).join('')
    || '<li class="act-empty">Nenhuma atividade ainda. Compras, cadastros e prêmios aparecem aqui.</li>';
}
// chegou algo novo com o painel aberto: aviso na tela, som e vibração; atualiza o que estiver aberto
function announce(items) {
  const top = items.find(i => i.urgent) || items[0];
  const t = $('#admToast');
  t.innerHTML = `<b>${esc(top.title)}</b>${top.body ? `<span>${esc(top.body)}</span>` : ''}${items.length > 1 ? `<small>+${items.length - 1} outra(s) atividade(s)</small>` : ''}`;
  t.dataset.link = top.link || ''; t.classList.toggle('urgent', !!top.urgent); t.classList.remove('hidden');
  clearTimeout(t.timer); t.timer = setTimeout(() => t.classList.add('hidden'), top.urgent ? 20000 : 7000);
  chime(!!top.urgent);
  try { navigator.vibrate?.(top.urgent ? [300, 100, 300, 100, 500] : 120); } catch {}
  loadStats();
  const tab = document.querySelector('.admin-tabs button.active')?.dataset.tab, types = new Set(items.map(i => i.type));
  if (tab === 'shop' && [...types].some(x => x.startsWith('order'))) loadShop();
  if (tab === 'users' && types.has('signup')) loadUsers();
  if (tab === 'spins' && types.has('prize_won')) loadSpins();
  if (tab === 'support' && types.has('support')) saRefresh();
}
let actx = null;
addEventListener('pointerdown', () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch {} }, { capture: true });
function chime(urgent) {   // compra: "cha-ching" (3 notas); outros: um toque suave
  if (!actx || actx.state !== 'running') return;
  const notes = urgent ? [1318, 1760, 2637] : [988];
  notes.forEach((f, i) => { const t = actx.currentTime + i * .11, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(urgent ? .35 : .2, t + .01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (urgent ? .5 : .35)); o.connect(g).connect(actx.destination); o.start(t); o.stop(t + .55); });
}
// abre o lugar certo do painel: "shop:CODIGO", "users:email", "spins:CODIGO", "aff", "fraud"...
function openLink(link) {
  if (!link) return;
  const [tab, arg] = link.split(/:(.*)/s);
  if (tab === 'shop' && arg) { $('#orderFilter').value = ''; $('#orderSearch').value = arg; }
  if (tab === 'users') { $('#userSearch').value = arg || ''; us.status = 'all'; us.autoOpen = !!arg; }
  if (tab === 'spins') { $('#spinSearch').value = arg || ''; $('#onlyPending').checked = false; }
  if (tab === 'support') sa.pendingOpen = Number(arg) || null;
  const btn = document.querySelector(`.admin-tabs button[data-tab="${tab}"]`);
  if (btn) { btn.click(); setTimeout(() => document.querySelector(`[data-panel="${tab}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150); }
  closeActivity();
}
function openActivity() { paintActivity(); $('#actPanel').classList.remove('hidden'); }
function closeActivity() { $('#actPanel').classList.add('hidden'); }
async function markAllRead() { try { const r = await api('/api/admin/activity/read', { method: 'POST', body: { upTo: actLast } }); actRead = r.readUpTo; } catch {} pollActivity(); }
$('#bellBtn').onclick = () => $('#actPanel').classList.contains('hidden') ? openActivity() : closeActivity();
$('#actClose').onclick = closeActivity;
$('#actReadAll').onclick = markAllRead;
$('#actList').onclick = e => { const li = e.target.closest('.act-item'); if (!li) return; openLink(li.dataset.link); markAllRead(); };
// notificação tocada com o painel já aberto: o endereço muda só depois do "#", sem recarregar a página
addEventListener('hashchange', () => {
  if (location.hash.length < 2 || $('#panel').classList.contains('hidden')) return;
  const l = decodeURIComponent(location.hash.slice(1)); history.replaceState(null, '', '/admin'); openLink(l);
});
$('#admToast').onclick = () => { $('#admToast').classList.add('hidden'); openLink($('#admToast').dataset.link); markAllRead(); };

// etapa 1: usuário e senha
$('#loginForm').onsubmit = async e => {
  e.preventDefault(); $('#loginMsg').textContent = '';
  try {
    const r = await api('/api/admin/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
    e.target.reset();
    if (r.step === 'setup') { $('#qrImg').src = r.qr; $('#secretText').textContent = r.secret; }
    showLogin(r.step);
  } catch (err) { $('#loginMsg').textContent = err.message; }
};
// etapa 2: código do Google Authenticator
$('#codeForm').onsubmit = async e => {
  e.preventDefault(); $('#loginMsg').textContent = '';
  try {
    await api('/api/admin/2fa', { method: 'POST', body: { code: e.target.code.value.replace(/\s/g, '') } });
    $('#qrImg').removeAttribute('src'); $('#secretText').textContent = '';
    init();
  } catch (err) {
    $('#loginMsg').textContent = err.message;
    if (/expirada|configurado/.test(err.message)) showLogin();
  }
};
$('#backToLogin').onclick = () => { $('#loginMsg').textContent = ''; showLogin(); };
$('#logoutBtn').onclick = async () => { await api('/api/admin/logout', { method: 'POST' }); showLogin(); };
$('#logoutAllBtn').onclick = async () => {
  if (!confirm('Desconectar o painel admin de TODOS os aparelhos (inclusive este)?')) return;
  await api('/api/admin/logout-all', { method: 'POST' }); showLogin();
};

$('#logoutAllBtn2').onclick = () => $('#logoutAllBtn').click();

// celular: as tabelas viram cartões; cada informação ganha o nome da coluna (lido do cabeçalho da tabela)
function labelTables() {
  for (const table of document.querySelectorAll('#panel table')) {
    const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
    if (!heads.length) continue;
    for (const tr of table.querySelectorAll('tbody tr')) {
      let i = 0;
      for (const td of tr.children) { if (!td.hasAttribute('data-label')) td.setAttribute('data-label', td.colSpan > 1 ? '' : heads[i] || ''); i += td.colSpan || 1; }
    }
  }
}
let labelQueued = false;
new MutationObserver(() => { if (!labelQueued) { labelQueued = true; queueMicrotask(() => { labelQueued = false; labelTables(); }); } })
  .observe($('#panel'), { childList: true, subtree: true });

// app instalável do painel (e base para os avisos no celular)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

document.querySelectorAll('.admin-tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.admin-tabs button').forEach(x => x.classList.toggle('active', x === b));
  b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });   // celular: aba escolhida fica visível
  document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== b.dataset.tab));
  if (b.dataset.tab !== 'support' && typeof sa !== 'undefined') clearTimeout(sa.timer);
  ({ support: loadSupport, users: loadUsers, prizes: loadPrizes, spins: loadSpins, redeem: loadRedeem, fraud: loadFraud, aff: loadAff, signup: loadSignup, shop: loadShop, ads: loadAnnouncements, bonus: loadBonus, events: loadEvents })[b.dataset.tab]();
});

async function loadStats() {
  const s = await api('/api/admin/stats');
  $('#stats').innerHTML = [
    ['Usuários', s.users], ['Aguardando aprovação', s.pending], ['Tokens em circulação', s.tokens],
    ['Giros feitos', s.spins], ['Prêmios a entregar', s.toDeliver], ['Alertas (24 h)', s.alerts],
  ].map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('');
  $('#alertBadge').textContent = s.alerts;
  $('#alertBadge').classList.toggle('hidden', !s.alerts);
  paintReviewBadge(s.reviews);
  $('#shopBanner').classList.toggle('hidden', !!s.shopEnabled);
  $('#supportBadge').textContent = s.supportUnread; $('#supportBadge').classList.toggle('hidden', !s.supportUnread);
  $('#ordersBadge').textContent = s.ordersReview;
  $('#ordersBadge').classList.toggle('hidden', !s.ordersReview);
}

// ---------- usuários ----------
// Lista enxuta (busca, filtros, ordem, páginas de 50). "Editar" abre um painel lateral com as abas Dados, Senha, Coins e Conta.
const UF = [['all', 'Todos'], ['pending', 'Pendentes'], ['approved', 'Aprovados'], ['blocked', 'Bloqueados'], ['coins', 'Com coins'], ['linked', 'Contas ligadas'], ['review', 'Convite em análise']];
const us = { status: 'all', offset: 0, list: [], open: null, tab: 'data' };
let searchTimer;
$('#userSearch').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => loadUsers(), 250); };
$('#userSort').onchange = () => loadUsers();
$('#userFilters').onclick = e => { const b = e.target.closest('[data-uf]'); if (!b) return; us.status = b.dataset.uf; loadUsers(); };
$('#usersMore').onclick = () => loadUsers({ more: true });

const initials = n => String(n || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const avaColor = id => `hsl(${(id * 47) % 360} 55% 42%)`;
function lastSeen(s) {
  if (!s) return 'nunca entrou';
  const d = (Date.now() - new Date(s.replace(' ', 'T') + 'Z')) / 1000;
  if (d < 60) return 'agora há pouco';
  if (d < 3600) return `há ${Math.floor(d / 60)} min`;
  if (d < 86400) return `há ${Math.floor(d / 3600)} h`;
  if (d < 86400 * 30) { const n = Math.floor(d / 86400); return `há ${n} ${n === 1 ? 'dia' : 'dias'}`; }
  return fmtDate(s).split(',')[0];
}
const userBadges = u => (u.blocked ? '<span class="badge bad">Bloqueado</span>' : u.verified ? '<span class="badge ok">Aprovado</span>' : '<span class="badge wait">Pendente</span>')
  + (u.linked ? ` <span class="badge risk" title="Divide aparelho ou rede com outras contas">${u.linked} ligada${u.linked > 1 ? 's' : ''}</span>` : '')
  + (u.ref_status === 'review' ? ' <span class="badge wait">convite em análise</span>' : '');

async function loadUsers({ more = false } = {}) {
  const q = $('#userSearch').value.trim();
  us.offset = more ? us.offset + 50 : 0;
  const r = await api(`/api/admin/users/list?q=${encodeURIComponent(q)}&status=${us.status}&sort=${$('#userSort').value}&offset=${us.offset}`);
  us.list = more ? us.list.concat(r.users) : r.users;
  $('#userFilters').innerHTML = UF.filter(([k]) => k === 'all' || k === us.status || r.counts[k]).map(([k, label]) =>
    `<button type="button" class="chip${k === us.status ? ' on' : ''}" data-uf="${k}" role="tab" aria-selected="${k === us.status}">${label} <span>${r.counts[k].toLocaleString('pt-BR')}</span></button>`).join('');
  $('#usersCount').textContent = r.total ? `Mostrando ${us.list.length.toLocaleString('pt-BR')} de ${r.total.toLocaleString('pt-BR')} jogador${r.total > 1 ? 'es' : ''}${q ? ` para "${q}"` : ''}` : '';
  $('#usersBody').innerHTML = us.list.map(u => `<div class="u-row" data-id="${u.id}">
      <div class="u-ava" style="background:${avaColor(u.id)}" aria-hidden="true">${esc(initials(u.name))}</div>
      <div class="u-main">
        <div class="u-name"><b>${esc(u.name)}</b> ${userBadges(u)}</div>
        <div class="u-sub">${esc(u.email)} · ${esc(fmtPhone(u.phone))}${u.platform_id ? ` · ID <code>${esc(u.platform_id)}</code>` : ''}</div>
        <div class="u-meta">#${u.id} · desde ${fmtDate(u.created_at).split(',')[0]} · ${u.last_login_at ? 'último acesso ' + lastSeen(u.last_login_at) : 'nunca entrou'}${u.ref_name ? ` · convidado por ${esc(u.ref_name)}` : ''}</div>
      </div>
      <div class="u-coins"><b>${u.tokens.toLocaleString('pt-BR')}</b><small>coins</small></div>
      <div class="u-actions">
        ${!u.verified && !u.blocked ? '<button class="btn sm primary" data-act="verify" type="button">Aprovar</button>' : ''}
        <button class="btn sm" data-act="edit" type="button">Editar</button>
      </div>
    </div>`).join('') || `<div class="u-empty">${q ? `Nenhum jogador encontrado para "${esc(q)}".` : 'Nenhum jogador neste filtro.'}</div>`;
  $('#usersMore').classList.toggle('hidden', us.list.length >= r.total);
  loadStats();
  // veio de um link (ex.: aviso de cadastro) e achou exatamente um jogador: já abre o painel dele
  if (us.autoOpen) { const id = us.list.length === 1 ? us.list[0].id : null; us.autoOpen = false; if (id) openUser(id); }
}

$('#usersBody').onclick = async e => {
  const row = e.target.closest('.u-row'); if (!row) return;
  const btn = e.target.closest('button[data-act]'), id = Number(row.dataset.id);
  if (btn?.dataset.act === 'verify') {
    btn.disabled = true;
    try {
      const r = await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { verified: true } });
      if (r.referral === 'review') alert('Conta aprovada. O convite desta conta foi para análise (mesmo aparelho ou rede de quem convidou). Veja na aba Afiliados.');
      await loadUsers();
    } catch (err) { alert(err.message); btn.disabled = false; }
    return;
  }
  if (e.target.closest('a, code')) return;
  openUser(id);
};

// ---------- painel do jogador ----------
// senha fácil de ditar (sem 0/O, 1/l): 3 blocos de 4
function newPassword() {
  const A = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint32Array(12));
  return [...r].map(x => A[x % A.length]).join('').replace(/(.{4})(?=.)/g, '$1-');
}
const fmtMoney = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function closeUser() {
  us.open = null; $('#userDrawer').classList.add('hidden'); $('#userDrawerBg').classList.add('hidden'); document.body.classList.remove('drawer-open');
}
$('#userDrawerBg').onclick = closeUser;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && us.open) closeUser(); });

async function openUser(id, tab) {
  let u; try { u = await api(`/api/admin/users/${id}/details`); } catch (err) { return alert(err.message); }
  const first = us.open !== u.id; us.open = u.id; if (tab) us.tab = tab; else if (first) us.tab = 'data';
  const d = $('#userDrawer');
  const T = [['data', 'Dados'], ['pass', 'Senha'], ['coins', 'Coins'], ['acc', 'Conta']];
  d.innerHTML = `
    <header class="dr-head">
      <div class="u-ava big" style="background:${avaColor(u.id)}" aria-hidden="true">${esc(initials(u.name))}</div>
      <div class="dr-title"><h3 id="udName">${esc(u.name)}</h3><div>${userBadges(u)}</div>
        <small class="hint">#${u.id} · ${u.tokens.toLocaleString('pt-BR')} coins · ${u.last_login_at ? 'último acesso ' + lastSeen(u.last_login_at) : 'nunca entrou'}</small></div>
      <button class="btn sm ghost dr-close" type="button" data-dr="close" aria-label="Fechar">✕</button>
    </header>
    <nav class="dr-tabs" role="tablist">${T.map(([k, l]) => `<button type="button" role="tab" data-drtab="${k}" class="${us.tab === k ? 'on' : ''}" aria-selected="${us.tab === k}">${l}</button>`).join('')}</nav>
    <div class="dr-body">
      <form class="dr-pane" data-pane="data" autocomplete="off">
        <label>Nome<input name="name" value="${esc(u.name)}" maxlength="80" required></label>
        <label>E-mail (é o login do jogador)<input name="email" type="email" value="${esc(u.email)}" maxlength="120" required></label>
        <label>Telefone (DDD + número)<input name="phone" value="${esc(u.phone)}" inputmode="tel" required></label>
        <label>ID da plataforma<input name="platform_id" value="${esc(u.platform_id || '')}" placeholder="vazio = sem ID"></label>
        <div class="row"><button class="btn primary">Salvar dados</button><span class="msg" data-msg></span></div>
      </form>
      <form class="dr-pane" data-pane="pass" autocomplete="off">
        ${u.locked ? '<p class="dr-warn">Esta conta está <b>travada</b> por muitas senhas erradas. Trocar a senha destrava na hora.</p>' : ''}
        <p class="hint" style="margin-top:0">Use quando o jogador esquecer a senha. Ele entra com o e-mail <b>${esc(u.email)}</b> e a senha nova.</p>
        <label>Nova senha<div class="row"><input name="password" minlength="8" maxlength="200" placeholder="mínimo 8 caracteres" autocomplete="new-password" required>
          <button type="button" class="btn sm" data-dr="gen">Gerar senha</button></div></label>
        <label class="check"><input type="checkbox" name="logoutAll" checked> Desconectar a conta dos aparelhos onde já está logada (recomendado)</label>
        <div class="row"><button class="btn primary">Trocar senha</button><span class="msg" data-msg></span></div>
        <div class="ue-done hidden" data-dr="done"></div>
      </form>
      <form class="dr-pane" data-pane="coins" autocomplete="off">
        <div class="dr-balance"><span class="hint">Saldo atual</span><b>${u.tokens.toLocaleString('pt-BR')}</b><span class="hint">coins</span></div>
        ${u.verified && !u.blocked ? '' : `<p class="dr-warn">${u.blocked ? 'Conta bloqueada: dá para remover coins, mas não adicionar.' : 'Aprove a conta (aba Conta) antes de adicionar coins.'}</p>`}
        <div class="dr-coins-in">
          <label>Quantidade<input name="amount" type="number" min="1" max="10000" value="1" required></label>
          <label>Motivo (opcional)<input name="reason" maxlength="200" placeholder="Ex.: bônus, correção, compra manual"></label>
        </div>
        <div class="row"><button class="btn primary" data-dir="1" ${u.verified && !u.blocked ? '' : 'disabled'}>+ Adicionar</button><button class="btn" data-dir="-1">− Remover</button><span class="msg" data-msg></span></div>
        <h4>Últimos movimentos feitos pelo admin</h4>
        <ul class="dr-list">${u.coins_log.map(l => `<li><b class="${l.amount > 0 ? 'pos' : 'neg'}">${l.amount > 0 ? '+' : ''}${l.amount}</b> <span>${esc(l.reason || '—')}</span> <small class="hint">${fmtDate(l.created_at)}</small></li>`).join('') || '<li class="hint">Nenhum ainda.</li>'}</ul>
      </form>
      <div class="dr-pane" data-pane="acc">
        <div class="row dr-acc-btns">
          <button class="btn sm ${u.verified ? 'ghost' : 'primary'}" type="button" data-dr="verify">${u.verified ? 'Remover aprovação' : 'Aprovar conta'}</button>
          <button class="btn sm ${u.blocked ? 'ghost' : 'danger'}" type="button" data-dr="block">${u.blocked ? 'Desbloquear' : 'Bloquear conta'}</button>
          <span class="msg" data-msg></span>
        </div>
        <dl class="dr-info">
          <dt>Cadastro</dt><dd>${fmtDate(u.created_at)}</dd>
          <dt>Último acesso</dt><dd>${u.last_login_at ? fmtDate(u.last_login_at) : 'nunca entrou'}</dd>
          <dt>Giros</dt><dd>${u.stats.spins.toLocaleString('pt-BR')} · ${u.stats.wins.toLocaleString('pt-BR')} prêmio(s)${u.stats.pending ? ` · <b>${u.stats.pending} a entregar</b>` : ''}</dd>
          <dt>Compras pagas</dt><dd>${u.stats.paid_orders} · ${fmtMoney(u.stats.paid_cents)}</dd>
          <dt>Convidado por</dt><dd>${u.ref_name ? `${esc(u.ref_name)} (#${u.ref_id})${u.ref_status === 'review' ? ' · em análise' : ''}` : '—'}</dd>
          <dt>Convidou</dt><dd>${u.stats.invited} jogador(es) · código <code>${esc(u.ref_code || '—')}</code></dd>
          <dt>Contas ligadas</dt><dd>${u.linked ? `${u.linked} (mesmo aparelho ou rede) · veja na aba Antifraude` : 'nenhuma'}</dd>
          <dt>IP do cadastro</dt><dd><code>${esc(u.reg_ip || '—')}</code></dd>
          <dt>Último IP</dt><dd><code>${esc(u.last_ip || '—')}</code></dd>
        </dl>
        <h4>Últimos giros</h4>
        <ul class="dr-list">${u.last_spins.map(s => `<li><span>${esc(s.prize_name)}</span> ${s.is_loss ? '' : s.coins ? '<span class="tag ok">no saldo</span>' : s.delivered ? '<span class="tag ok">entregue</span>' : `<span class="tag wait">a entregar · ${esc(s.code)}</span>`} <small class="hint">${fmtDate(s.created_at)}</small></li>`).join('') || '<li class="hint">Nenhum giro ainda.</li>'}</ul>
      </div>
    </div>`;
  d.classList.remove('hidden'); $('#userDrawerBg').classList.remove('hidden'); document.body.classList.add('drawer-open');
  const show = k => { us.tab = k; d.querySelectorAll('[data-drtab]').forEach(b => { b.classList.toggle('on', b.dataset.drtab === k); b.setAttribute('aria-selected', b.dataset.drtab === k); });
    d.querySelectorAll('.dr-pane').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== k)); };
  show(us.tab);
  d.querySelector('.dr-tabs').onclick = e => { const b = e.target.closest('[data-drtab]'); if (b) show(b.dataset.drtab); };
  d.querySelector('[data-dr=close]').onclick = closeUser;
  const pane = k => d.querySelector(`[data-pane="${k}"]`);
  const say = (k, kind, text) => { const m = pane(k).querySelector('[data-msg]'); m.className = 'msg ' + kind; m.textContent = '  ' + text; };
  const refresh = async (k, kind, text) => { await openUser(u.id, k); if (text) say(k, kind, text); loadUsers(); };
  // Dados
  pane('data').onsubmit = async e => {
    e.preventDefault(); const f = e.target, b = f.querySelector('button'); b.disabled = true;
    try {
      const r = await api(`/api/admin/users/${u.id}/profile`, { method: 'PUT', body: { name: f.name.value, email: f.email.value, phone: f.phone.value, platform_id: f.platform_id.value } });
      await refresh('data', 'ok', r.changed.length ? 'Salvo: ' + r.changed.join(', ') : 'Nada mudou.');
    } catch (err) { say('data', 'err', err.message); b.disabled = false; }
  };
  // Senha
  const pf = pane('pass');
  pf.querySelector('[data-dr=gen]').onclick = () => { pf.password.value = newPassword(); pf.password.type = 'text'; };
  pf.onsubmit = async e => {
    e.preventDefault(); const b = pf.querySelector('button.primary'), pass = pf.password.value.trim(); b.disabled = true;
    try {
      const r = await api(`/api/admin/users/${u.id}/profile`, { method: 'PUT', body: { password: pass, logoutAll: pf.logoutAll.checked } });
      await openUser(u.id, 'pass');
      const np = pane('pass'), done = np.querySelector('[data-dr=done]'); done.classList.remove('hidden');
      done.innerHTML = `<b>Senha nova de ${esc(r.user.name)}:</b> <code>${esc(pass)}</code> <button type="button" class="btn sm" data-dr="copy">Copiar</button>
        <p class="hint">Envie para o jogador (login: <b>${esc(r.user.email)}</b>). Ela não aparece de novo depois que você fechar.</p>`;
      done.querySelector('[data-dr=copy]').onclick = async ev => { try { await navigator.clipboard.writeText(pass); ev.target.textContent = 'Copiado!'; } catch { ev.target.textContent = 'Selecione e copie'; } };
      np.querySelector('[data-msg]').className = 'msg ok'; np.querySelector('[data-msg]').textContent = '  Senha trocada' + (pf.logoutAll.checked ? ' e aparelhos desconectados.' : '.');
    } catch (err) { say('pass', 'err', err.message); b.disabled = false; }
  };
  // Coins
  const cf = pane('coins');
  cf.onsubmit = e => e.preventDefault();
  cf.querySelectorAll('[data-dir]').forEach(b => b.onclick = async e => {
    e.preventDefault();
    const n = parseInt(cf.amount.value, 10); if (!(n > 0)) return say('coins', 'err', 'Informe uma quantidade maior que zero.');
    const body = { amount: n * Number(b.dataset.dir), reason: cf.reason.value.trim() || undefined };
    b.disabled = true;
    try {
      let r;
      try { r = await api(`/api/admin/users/${u.id}/tokens`, { method: 'POST', body }); }
      catch (err) {
        if (!err.data?.needsConfirm) throw err;
        if (!confirm(err.message + '\n\nDar os coins mesmo assim?')) { b.disabled = false; return; }
        r = await api(`/api/admin/users/${u.id}/tokens`, { method: 'POST', body: { ...body, force: true } });
      }
      await refresh('coins', 'ok', `${body.amount > 0 ? 'Adicionado' : 'Removido'}. Saldo agora: ${r.tokens.toLocaleString('pt-BR')} coins.`);
    } catch (err) { say('coins', 'err', err.message); b.disabled = false; }
  });
  // Conta
  pane('acc').querySelector('[data-dr=verify]').onclick = async () => {
    if (u.verified && !confirm(`Remover a aprovação de ${u.name}? A conta volta para "Pendente".`)) return;
    try {
      const r = await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { verified: !u.verified } });
      await refresh('acc', 'ok', u.verified ? 'Aprovação removida.' : r.referral === 'review' ? 'Conta aprovada. O convite foi para análise (aba Afiliados).' : 'Conta aprovada.');
    } catch (err) { say('acc', 'err', err.message); }
  };
  pane('acc').querySelector('[data-dr=block]').onclick = async () => {
    if (!u.blocked && !confirm(`Bloquear ${u.name}? A conta não consegue mais girar nem entrar.`)) return;
    try { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { blocked: !u.blocked } }); await refresh('acc', 'ok', u.blocked ? 'Conta desbloqueada.' : 'Conta bloqueada.'); }
    catch (err) { say('acc', 'err', err.message); }
  };
}

// ---------- prêmios ----------
// prévia da roleta: desenhada com o mesmo código da roleta dos jogadores
let pvWheel = null, pvKind = 'normal';
function paintPreview() {
  if (typeof Wheel === 'undefined') return;
  if (!pvWheel) { pvWheel = new Wheel($('#pvWheel')); pvWheel.mode = 'preview'; }   // parada (sem o giro lento)
  const live = prizes.filter(p => p.wheel === pvKind && p.active && p.probability > 0 && (p.quantity === null || p.quantity > 0));
  pvWheel.angle = 0; pvWheel.setVariant(pvKind === 'legendary' ? 'legendary' : 'normal'); pvWheel.setPrizes(live.map(p => ({ id: p.id, name: p.name, color: p.color, is_loss: !!p.is_loss })));
  $('#pvSwitch').textContent = wheelName(pvKind);
}

// ---------- salas ----------
let roomsList = [];
const wheelName = k => k === 'legendary' ? 'Roleta Lendária' : (roomsList.find(r => r.key === k) || { name: 'Roleta normal' }).name;
async function loadRooms() {
  roomsList = await api('/api/admin/rooms');
  $('#roomsBody').innerHTML = roomsList.map((r, i) => {
    const sit = !r.active ? '<span class="badge bad">Desligada</span>'
      : !r.live_prizes ? '<span class="badge wait">Sem prêmios: não aparece</span>' : '<span class="badge ok">Aparece no site</span>';
    return `<tr data-room="${r.key}">
      <td><input name="name" value="${esc(r.name)}" maxlength="30" aria-label="Nome da sala" style="min-width:140px"></td>
      <td><input name="cost" type="number" min="1" max="10000" step="1" value="${r.cost}" aria-label="Custo por giro" style="width:90px"> <small class="hint">coins</small></td>
      <td><input name="color" type="color" value="${esc(r.color)}" aria-label="Cor da sala"></td>
      <td><input name="tag" value="${esc(r.tag)}" maxlength="24" placeholder="Ex.: Maiores prêmios" aria-label="Selo"></td>
      <td>${i === 0 ? '<span class="hint" title="A primeira sala é a roleta de sempre">sempre</span>' : `<label class="check" style="margin:0"><input type="checkbox" name="active" ${r.active ? 'checked' : ''} aria-label="Ligada"></label>`}</td>
      <td>${sit}<br><small class="hint">${r.live_prizes} ${r.live_prizes === 1 ? 'prêmio ativo' : 'prêmios ativos'}</small></td>
      <td><div class="row"><button class="btn sm primary" data-act="save" type="button">Salvar</button><button class="btn sm" data-act="prizes" type="button">Prêmios</button></div></td>
    </tr>`;
  }).join('');
  const opts = roomsList.map(r => `<option value="${r.key}">${esc(r.name)} (${r.cost} ${r.cost === 1 ? 'coin' : 'coins'})</option>`).join('') + '<option value="legendary">Roleta Lendária</option>';
  const sel = $('#prizeWheel'), cur = sel.value; sel.innerHTML = opts; sel.value = cur && [...sel.options].some(o => o.value === cur) ? cur : pvKind;
  paintWheelPick();
}
function paintWheelPick() {
  $('#wheelPick').innerHTML = '<span class="hint">Prêmios da roleta:</span>' + roomsList.concat([{ key: 'legendary', name: 'Roleta Lendária', color: '#8b6cff' }]).map(r =>
    `<button class="btn sm${r.key === pvKind ? ' primary' : ''}" type="button" data-pv="${r.key}"><span class="dot" style="background:${esc(r.color)}"></span>${esc(r.name)}${r.cost ? ` · ${r.cost}` : ''}</button>`).join('');
}
function pickWheel(k) {
  pvKind = k; paintWheelPick();
  if (!$('#prizeForm').id.value) $('#prizeWheel').value = k;   // novo prêmio já vai para a roleta escolhida
  loadPrizes();
}
$('#wheelPick').onclick = e => { const b = e.target.closest('[data-pv]'); if (b) pickWheel(b.dataset.pv); };
$('#roomsBody').onclick = async e => {
  const btn = e.target.closest('button[data-act]'); if (!btn) return;
  const tr = btn.closest('tr'), key = tr.dataset.room;
  if (btn.dataset.act === 'prizes') { pickWheel(key); $('#wheelPick').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  const q = n => tr.querySelector(`[name=${n}]`);
  const body = { name: q('name').value, cost: Number(q('cost').value), color: q('color').value, tag: q('tag').value };
  if (q('active')) body.active = q('active').checked;
  btn.disabled = true;
  try {
    const r = await api('/api/admin/rooms/' + key, { method: 'PUT', body });
    $('#roomsMsg').className = 'msg ok';
    $('#roomsMsg').textContent = `${r.name} salva. ` + (r.visible ? 'Ela aparece para os jogadores.' : r.active ? 'Ela está ligada, mas só aparece quando tiver prêmios ativos.' : 'Ela está desligada e não aparece para os jogadores.');
    await loadRooms(); loadPrizes();
  } catch (err) { $('#roomsMsg').className = 'msg err'; $('#roomsMsg').textContent = err.message; }
  btn.disabled = false;
};

// ---------- calculadora de retorno ----------
const pct = (x, d = 0) => (x * 100).toFixed(d).replace('.', ',') + '%';
async function loadEconomics() {
  const e = econ = await api('/api/admin/prizes/economics?wheel=' + pvKind);
  $('#econPlan').classList.add('hidden');
  $('#econWheel').textContent = `${wheelName(pvKind)} · giro de ${e.coins} ${e.coins === 1 ? 'coin' : 'coins'}`;
  if (!e.prizes.length) { $('#econBody').innerHTML = 'Nenhum prêmio ativo nesta roleta.'; return; }
  if (!e.price_cents) { $('#econBody').innerHTML = 'Defina o <b>preço do coin</b> na aba Loja de coins para ver o retorno.'; return; }
  const level = e.rtp > 1 ? 'bad' : e.rtp > 0.8 ? 'warn' : 'ok';
  const msg = { bad: `<b>Você está perdendo dinheiro:</b> os prêmios valem mais do que o que os jogadores pagam. Em média, você perde ${brl(e.ev_cents - e.price_cents)} a cada giro.`,
    warn: 'Retorno alto: sobra pouco para você (e o custo do Pix, impostos e anúncios ainda sai daí).',
    ok: `Saudável: em média ${brl(e.price_cents - e.ev_cents)} de cada giro fica com você.` }[level];
  $('#econBody').innerHTML = `
    <div class="econ-grid">
      <div><small>Cada giro custa</small><b>${brl(e.price_cents)}</b></div>
      <div><small>Cada giro paga em média</small><b>${brl(e.ev_cents)}</b></div>
      <div class="econ-${level}"><small>Retorno ao jogador</small><b>${pct(e.rtp)}</b></div>
      <div><small>Chance de ganhar algo</small><b>${pct(e.win_chance, 1)}</b></div>
    </div>
    <div class="econ-msg econ-${level}">${msg}</div>
    <p class="hint">A cada <b>1.000 giros</b>: você recebe ${brl(e.price_cents * 1000)} e entrega, em média, ${brl(e.ev_cents * 1000)} em prêmios.
      O preço considera 1 coin a ${brl(e.price_cents / e.coins)}; nos pacotes com desconto o coin sai mais barato, então o retorno real é ainda maior.</p>
    ${e.missing.length ? `<div class="econ-msg econ-warn">Informe o <b>valor</b> de: ${e.missing.map(esc).join(', ')} (clique em Editar). Sem isso a conta fica incompleta.</div>` : ''}`;
}
$('#econPreview').onclick = async () => {
  const box = $('#econPlan');
  try {
    const r = await api('/api/admin/prizes/rebalance', { method: 'POST', body: { wheel: pvKind, rtp: Number($('#econTarget').value) } });
    box.innerHTML = `<p><b>Retorno ${pct(r.before)} → ${pct(r.after)}</b> · chance de ganhar algo passa a ${pct(r.win_chance_after, 1)}</p>
      <div class="table-wrap"><table><thead><tr><th>Prêmio</th><th>Chance hoje</th><th>Nova</th></tr></thead><tbody>
      ${r.changes.map(c => `<tr><td>${esc(c.name)}</td><td>${String(c.from).replace('.', ',')}%</td><td><b>${String(c.to).replace('.', ',')}%</b></td></tr>`).join('')}
      </tbody></table></div>
      <div class="row"><button class="btn primary" id="econApply" type="button">Aplicar estas probabilidades</button><button class="btn ghost" id="econCancel" type="button">Cancelar</button></div>`;
    box.classList.remove('hidden');
    $('#econCancel').onclick = () => box.classList.add('hidden');
    $('#econApply').onclick = async () => {
      try { await api('/api/admin/prizes/rebalance', { method: 'POST', body: { wheel: pvKind, rtp: Number($('#econTarget').value), apply: true } }); box.classList.add('hidden'); loadPrizes(); }
      catch (err) { alert(err.message); }
    };
  } catch (err) { box.innerHTML = `<div class="econ-msg econ-bad">${esc(err.message)}</div>`; box.classList.remove('hidden'); }
};

async function loadPrizes() {
  if (!roomsList.length) await loadRooms().catch(() => {});
  prizes = await api('/api/admin/prizes');
  const live = prizes.filter(p => p.active && p.probability > 0 && (p.quantity === null || p.quantity > 0));
  // cada roleta (normal e Lendária) tem as próprias chances
  const liveTotal = w => live.filter(p => p.wheel === w).reduce((s, p) => s + p.probability, 0);
  const pos = {}, count = w => prizes.filter(p => p.wheel === w).length;
  const all = prizes.filter(p => p.wheel === pvKind);   // só a roleta escolhida (cada roleta tem as próprias chances)
  const inactive = all.filter(p => !p.active).length;
  const shown = all.filter(p => p.active || showInactive);
  $('#prizesBody').innerHTML = shown.map(p => {
    const isLive = live.includes(p), tot = liveTotal(p.wheel);
    const n = pos[p.wheel] = (pos[p.wheel] || 0) + 1;
    const ch = isLive && tot ? p.probability / tot : 0;
    const real = ch ? `${(ch * 100).toFixed(ch < 0.01 ? 3 : 2).replace('.', ',')}%<br><small class="hint">1 a cada ${everyN(ch)} giros</small>` : '—';
    const coinName = !p.coins && !p.is_loss && /\d+\s*coins?\b/i.test(p.name);   // parece prêmio em coins, mas o campo não foi preenchido
    const val = p.is_loss ? '<span class="hint">—</span>' : p.coins ? `<span class="badge ok">+${p.coins} coins</span><br><small class="hint">entra no saldo</small>`
      : coinName ? '<span class="badge wait" title="Edite e preencha &quot;Prêmio em coins&quot; para os coins entrarem no saldo na hora">informe os coins</span>'
      : p.value_cents == null ? '<span class="badge wait">informe</span>' : brl(p.value_cents);
    const status = !p.active ? '<span class="badge bad">Inativo</span>'
      : p.quantity === 0 ? '<span class="badge wait">Esgotado</span>'
      : p.probability <= 0 ? '<span class="badge wait">0% chance</span>' : '<span class="badge ok">Na roleta</span>';
    return `<tr data-id="${p.id}">
      <td><div class="order-cell"><b>${n}º</b><button class="btn sm" data-act="up" ${n === 1 ? 'disabled' : ''} title="Uma fatia antes" aria-label="Subir">↑</button><button class="btn sm" data-act="down" ${n === count(p.wheel) ? 'disabled' : ''} title="Uma fatia depois" aria-label="Descer">↓</button></div></td>
      <td><span class="dot" style="background:${p.color}"></span><b>${esc(p.name)}</b>${p.is_loss ? ' <small class="hint">(não ganhou)</small>' : ''}
        ${p.wheel === 'legendary' ? ' <span class="badge legend">Lendária</span>' : ''}${p.big ? ' <span class="badge wait">BIG WIN</span>' : ''}</td>
      <td>${val}</td>
      <td>${p.quantity === null ? '∞ ilimitado' : p.quantity}</td>
      <td>${inEditor(p) ? `<div class="prob-cell"><input class="prob-in" data-id="${p.id}" type="number" min="0" max="100" step="any" inputmode="decimal" value="${p.probability}" aria-label="Chance de ${esc(p.name)} em %"><span>%</span></div>`
        : `<span class="hint">${p.probability}%</span>`}</td>
      <td class="real-cell">${real}</td>
      <td>${p.won}</td>
      <td>${status}</td>
      <td><div class="row"><button class="btn sm" data-act="edit">Editar</button><button class="btn sm danger" data-act="del">Excluir</button></div></td>
    </tr>`;
  }).join('') || `<tr><td colspan="9" class="hint">${all.length ? 'Todos os prêmios desta roleta estão inativos.' : `Nenhum prêmio na ${esc(wheelName(pvKind))} ainda. Cadastre no formulário acima (em "Em qual roleta", escolha ${esc(wheelName(pvKind))}).`}</td></tr>`;
  $('#inactiveToggle').classList.toggle('hidden', !inactive);
  $('#inactiveToggle').textContent = showInactive ? `Esconder inativos (${inactive})` : `Mostrar inativos (${inactive})`;
  paintPreview(); await loadEconomics().catch(() => {});
  paintChances();
  return;

}

// ---------- editor de chances: a soma dos prêmios que podem sair dá 100%, então o número digitado é a chance real ----------
let showInactive = false, econ = null;
const inEditor = p => p.active && (p.quantity === null || p.quantity > 0);   // ativos e com estoque (os que podem sair)
const fmtPct = x => String(+x.toFixed(3)).replace('.', ',') + '%';
function chanceRows() { return [...document.querySelectorAll('.prob-in')].map(i => ({ id: Number(i.dataset.id), el: i, v: Math.max(0, Number(String(i.value).replace(',', '.')) || 0) })); }
function prizeValue(p) {
  if (p.is_loss) return 0;
  if (p.coins) return econ && econ.coins ? p.coins * econ.price_cents / econ.coins : null;
  return p.value_cents;
}
function paintChances() {
  const rows = chanceRows(), bar = $('#probTotal');
  if (!rows.length) { bar.innerHTML = ''; return; }
  const sum = rows.reduce((s, r) => s + r.v, 0), exact = Math.abs(sum - 100) < 0.0005;
  const dirty = rows.some(r => Math.abs(r.v - (prizes.find(p => p.id === r.id)?.probability ?? 0)) > 1e-9);
  rows.forEach(r => {
    const ch = sum ? r.v / sum : 0, cell = r.el.closest('tr').querySelector('.real-cell');
    cell.innerHTML = ch ? `${fmtPct(ch * 100)}<br><small class="hint">1 a cada ${everyN(ch)} giros</small>` : '—';
    r.el.classList.toggle('changed', Math.abs(r.v - (prizes.find(p => p.id === r.id)?.probability ?? 0)) > 1e-9);
  });
  // retorno ao vivo (com os valores dos prêmios e o preço do giro)
  let ev = 0, missing = false, win = 0;
  rows.forEach(r => { const p = prizes.find(x => x.id === r.id), v = prizeValue(p), ch = sum ? r.v / sum : 0;
    if (!p.is_loss) win += ch; if (v == null && !p.is_loss) missing = true; else ev += ch * (v || 0); });
  const price = econ?.price_cents || 0, rtp = price ? ev / price : null;
  const level = rtp == null ? '' : rtp > 1 ? 'bad' : rtp > 0.8 ? 'warn' : 'ok';
  bar.innerHTML = `<div class="chance-bar ${exact ? 'ok' : 'off'}">
      <div class="cb-sum"><small>Soma das chances</small><b>${fmtPct(sum)}</b>
        <span>${exact ? '✓ certo: cada número é a chance real' : sum < 100 ? `faltam ${fmtPct(100 - sum)} para 100%` : `passou ${fmtPct(sum - 100)} de 100%`}</span></div>
      <div><small>Chance de ganhar algo</small><b>${fmtPct(win * 100)}</b></div>
      <div class="${level ? 'econ-' + level : ''}"><small>Retorno ao jogador</small><b>${rtp == null ? '—' : pct(rtp)}</b>${missing ? '<span>falta o valor de algum prêmio</span>' : ''}</div>
    </div>
    <div class="row chance-actions">
      <button class="btn sm" type="button" id="chFill" ${exact ? 'disabled' : ''} title="Os prêmios ficam como estão e os &quot;Não foi dessa vez&quot; completam até 100%">Completar com "Não foi dessa vez"</button>
      <button class="btn sm" type="button" id="chScale" ${exact || !sum ? 'disabled' : ''} title="Todas as chances mudam na mesma proporção até somar 100%">Ajustar tudo para 100%</button>
      <button class="btn sm ghost" type="button" id="chUndo" ${dirty ? '' : 'disabled'}>Desfazer</button>
      <button class="btn sm primary" type="button" id="chSave" ${dirty && exact ? '' : 'disabled'}>Salvar chances</button>
    </div>
    <div id="chMsg" class="msg"></div>
    <p class="hint">Digite as chances direto na coluna <b>Chance (%)</b>. Elas só podem ser salvas quando somarem 100%. Prêmios esgotados ou inativos ficam fora da conta.</p>`;
}
const round3 = x => Math.round(x * 1000) / 1000;
// deixa a soma exatamente em 100,000% (a sobra de arredondamento vai para a maior chance da lista)
function fix100(vals, pick) {
  const units = vals.map(v => Math.max(0, Math.round(v * 1000))); const diff = 100000 - units.reduce((a, b) => a + b, 0);
  const idx = (pick && pick.length ? pick : units.map((_, i) => i)).reduce((best, i) => units[i] > units[best] ? i : best, (pick && pick[0]) ?? 0);
  units[idx] = Math.max(0, units[idx] + diff); return units.map(u => u / 1000);
}
$('#probTotal').addEventListener('click', async e => {
  const rows = chanceRows(); if (!rows.length) return;
  const isLoss = r => !!prizes.find(p => p.id === r.id)?.is_loss;
  if (e.target.id === 'chFill') {
    const wins = rows.filter(r => !isLoss(r)).reduce((s, r) => s + r.v, 0), losses = rows.filter(isLoss);
    if (!losses.length) return chMsg('err', 'Esta roleta não tem nenhum "Não foi dessa vez" ativo para completar.');
    if (wins > 100) return chMsg('err', `Só os prêmios já somam ${fmtPct(wins)}. Diminua as chances deles ou use "Ajustar tudo para 100%".`);
    const L = losses.reduce((s, r) => s + r.v, 0), rest = 100 - wins;
    const vals = rows.map(r => isLoss(r) ? (L ? rest * r.v / L : rest / losses.length) : r.v);
    const fixed = fix100(vals, rows.map((r, i) => isLoss(r) ? i : -1).filter(i => i >= 0));
    rows.forEach((r, i) => { r.el.value = round3(fixed[i]); }); paintChances();
  } else if (e.target.id === 'chScale') {
    const sum = rows.reduce((s, r) => s + r.v, 0);
    const fixed = fix100(rows.map(r => r.v * 100 / sum)); rows.forEach((r, i) => { r.el.value = round3(fixed[i]); }); paintChances();
  } else if (e.target.id === 'chUndo') {
    rows.forEach(r => { r.el.value = prizes.find(p => p.id === r.id).probability; }); paintChances();
  } else if (e.target.id === 'chSave') {
    e.target.disabled = true;
    try {
      await api('/api/admin/prizes/chances', { method: 'PUT', body: { wheel: pvKind, items: rows.map(r => ({ id: r.id, probability: round3(r.v) })) } });
      await loadPrizes(); chMsg('ok', 'Chances salvas! A roleta já está usando os novos números.');
    } catch (err) { chMsg('err', err.message); e.target.disabled = false; }
  }
});
// 1 a cada N giros: com uma casa quando é pouco (8% = 1 a cada 12,5)
function everyN(ch) { const n = 1 / ch; return n < 100 ? (Math.round(n * 10 + 1e-9) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : Math.round(n).toLocaleString('pt-BR'); }
function chMsg(kind, text) { const m = $('#chMsg'); if (m) { m.className = 'msg ' + kind; m.textContent = text; } }
$('#prizesBody').addEventListener('input', e => { if (e.target.classList.contains('prob-in')) paintChances(); });
$('#inactiveToggle').onclick = () => { showInactive = !showInactive; loadPrizes(); };

function resetPrizeForm() {
  const f = $('#prizeForm'); f.reset(); f.id.value = ''; f.active.checked = true; $('#prizeWheel').value = pvKind;
  $('#prizeFormTitle').textContent = 'Novo prêmio';
}
$('#prizeCancel').onclick = resetPrizeForm;

$('#prizeForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  const body = { name: f.name.value, quantity: f.quantity.value, probability: f.probability.value,
                 color: f.color.value, is_loss: f.is_loss.checked, active: f.active.checked, wheel: f.wheel.value, big: f.big.checked, value: f.value.value, coins: f.coins.value };
  try {
    await api(f.id.value ? `/api/admin/prizes/${f.id.value}` : '/api/admin/prizes', { method: f.id.value ? 'PUT' : 'POST', body });
    $('#prizeMsg').className = 'msg ok'; $('#prizeMsg').textContent = 'Prêmio salvo!';
    resetPrizeForm(); loadPrizes();
  } catch (err) { $('#prizeMsg').className = 'msg err'; $('#prizeMsg').textContent = err.message; }
};

$('#prizesBody').onclick = async e => {
  const btn = e.target.closest('button[data-act]'); if (!btn) return;
  const p = prizes.find(x => x.id == btn.closest('tr').dataset.id);
  if (btn.dataset.act === 'up' || btn.dataset.act === 'down') {
    btn.disabled = true;
    try { await api(`/api/admin/prizes/${p.id}/move`, { method: 'POST', body: { dir: btn.dataset.act === 'up' ? -1 : 1 } }); } catch (err) { alert(err.message); }
    return loadPrizes();
  }
  if (btn.dataset.act === 'edit') {
    const f = $('#prizeForm');
    f.id.value = p.id; f.name.value = p.name; f.quantity.value = p.quantity ?? ''; f.probability.value = p.probability;
    f.color.value = p.color; f.is_loss.checked = !!p.is_loss; f.active.checked = !!p.active;
    f.wheel.value = p.wheel || 'normal'; f.big.checked = !!p.big;
    f.value.value = p.value_cents == null || p.coins ? '' : String(p.value_cents / 100).replace('.', ',');
    f.coins.value = p.coins || '';
    $('#prizeFormTitle').textContent = 'Editar prêmio'; f.scrollIntoView({ behavior: 'smooth' });
  } else if (confirm(p.won
      ? `Excluir "${p.name}" de vez?\n\nEle já saiu ${p.won} ${p.won === 1 ? 'vez' : 'vezes'}. Esses giros continuam no histórico e nas entregas com o nome do prêmio.`
      : `Excluir "${p.name}" de vez?`)) {
    try { await api(`/api/admin/prizes/${p.id}`, { method: 'DELETE' }); }
    catch (err) { alert(err.message); }
    loadPrizes();
  }
};

// ---------- giros ----------
$('#onlyPending').onchange = loadSpins;
let spinTimer;
$('#spinSearch').oninput = () => { clearTimeout(spinTimer); spinTimer = setTimeout(loadSpins, 250); };
async function loadSpins() {
  const qs = new URLSearchParams({ q: $('#spinSearch').value.trim() });
  if ($('#onlyPending').checked) qs.set('pending', '1');
  const spins = await api('/api/admin/spins?' + qs);
  $('#spinsBody').innerHTML = spins.map(s => `<tr data-id="${s.id}">
    <td>${s.is_loss ? '<span class="hint">—</span>' : `<code><b>${esc(s.code)}</b></code>`}</td>
    <td>${fmtDate(s.created_at)}</td>
    <td>${esc(s.name)}${s.blocked ? ' <span class="badge bad">Bloqueado</span>' : ''}</td>
    <td>${esc(s.email)}<br><small class="hint">${esc(fmtPhone(s.phone))}</small></td>
    <td>${s.platform_id ? `<code>${esc(s.platform_id)}</code>` : '<span class="hint">—</span>'}</td>
    <td>${s.is_loss ? '<span class="hint">' + esc(s.prize_name) + '</span>' : '<b>' + esc(s.prize_name) + '</b>'}${s.room_name ? `<br><small class="hint">${esc(s.room_name)}</small>` : ''}</td>
    <td>${s.is_loss ? '—' : `<button class="btn sm ${s.delivered ? 'ghost' : 'primary'}" data-delivered="${s.delivered ? 0 : 1}">${s.delivered ? 'Entregue' : 'Marcar entregue'}</button>`}</td>
  </tr>`).join('') || '<tr><td colspan="7" class="hint">Nenhum giro encontrado.</td></tr>';
  loadStats();
}
$('#spinsBody').onclick = async e => {
  const btn = e.target.closest('button[data-delivered]'); if (!btn) return;
  await api(`/api/admin/spins/${btn.closest('tr').dataset.id}`, { method: 'PATCH', body: { delivered: btn.dataset.delivered === '1' } });
  loadSpins();
};

// ---------- resgate ----------
const REDEEM_HELP = {
  whatsapp: { label: 'Link ou número do WhatsApp', ph: 'https://wa.me/5511999999999',
    hint: 'Cole o link wa.me ou só o número com DDI + DDD (ex.: 5511999999999). A mensagem com o prêmio, código e ID do jogador já vai preenchida.' },
  telegram: { label: 'Link ou usuário do Telegram', ph: 'https://t.me/seuusuario',
    hint: 'Cole o link t.me/... ou o @usuario. Ao clicar, a mensagem com o prêmio e o código é copiada para o jogador colar no chat.' },
};
function paintRedeemField() {
  const ch = $('#redeemChannel').value, h = REDEEM_HELP[ch];
  $('#redeemLinkBox').classList.toggle('hidden', !h);
  $('#redeemLink').required = !!h;
  if (h) { $('#redeemLinkLabel').textContent = h.label; $('#redeemLink').placeholder = h.ph; $('#redeemLinkHint').textContent = h.hint; }
}
$('#redeemChannel').onchange = () => { $('#redeemLink').value = ''; paintRedeemField(); };

function paintRedeemPreview(cfg) {
  const box = $('#redeemPreview');
  box.classList.toggle('hidden', cfg.redeem_channel === 'none');
  if (cfg.redeem_channel !== 'none')
    box.innerHTML = `Ativo: <span class="badge ok">${cfg.redeem_channel === 'whatsapp' ? 'WhatsApp' : 'Telegram'}</span>
      <a href="${esc(cfg.redeem_link)}" target="_blank" rel="noopener">${esc(cfg.redeem_link)}</a>`;
}

async function loadRedeem() {
  const cfg = await api('/api/admin/settings');
  $('#redeemChannel').value = cfg.redeem_channel;
  paintRedeemField();
  $('#redeemLink').value = cfg.redeem_link;
  paintRedeemPreview(cfg);
}

$('#redeemForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const cfg = await api('/api/admin/settings', { method: 'PUT', body: { redeem_channel: $('#redeemChannel').value, redeem_link: $('#redeemLink').value } });
    $('#redeemLink').value = cfg.redeem_link;
    $('#redeemMsg').className = 'msg ok'; $('#redeemMsg').textContent = 'Salvo! Os próximos ganhadores serão direcionados para cá.';
    paintRedeemPreview(cfg);
  } catch (err) { $('#redeemMsg').className = 'msg err'; $('#redeemMsg').textContent = err.message; }
};

// ---------- antifraude ----------
const EVENT_NAMES = {
  register_blocked: ['Cadastro bloqueado', 'bad'], login_failed: ['Senha errada', 'wait'],
  account_locked: ['Conta travada', 'bad'], duplicate_platform_id: ['ID da plataforma repetido', 'bad'],
  rate_limited: ['⏱Excesso de tentativas', 'wait'], admin_login_failed: ['Senha do admin errada', 'bad'],
  admin_2fa_failed: ['Código 2FA do admin errado', 'bad'], admin_2fa_enabled: ['2FA do admin ativado', 'ok'],
  welcome_bonus: ['Bônus de boas-vindas pago', 'ok'], legend_start: ['Roleta Lendária no ar', 'ok'], push_broadcast: ['Notificação enviada', 'ok'], gift_claimed: ['Caixa de presente aberta', 'ok'],
  purchase_paid: ['Compra paga', 'ok'], purchase_rejected: ['Compra recusada', 'bad'], purchase_mismatch: ['Pagamento não confere', 'bad'],
  mp_webhook_invalid: ['Aviso falso do Mercado Pago', 'bad'],
  admin_2fa_reset: ['2FA do admin resetado', 'wait'], admin_backup: ['Backup feito/baixado', 'ok'], admin_logout_all: ['Admin saiu de todos', 'ok'],
  user_edited_by_admin: ['Dados do jogador alterados pelo admin', 'wait'],
  referral_review: ['Convite suspeito (em análise)', 'wait'], referral_approved: ['Convite aprovado', 'ok'],
  referral_rejected: ['Convite recusado', 'bad'],
  code_invalid: ['Código de coins errado', 'wait'],
  prizes_rebalanced: ['Probabilidades ajustadas', 'ok'],
  prize_deleted: ['Prêmio excluído', 'wait'],
  prizes_chances: ['Chances da roleta salvas', 'ok'],
  room_changed: ['Sala alterada', 'ok'],
  auto_approval_held: ['Conta suspeita: aprovação automática segurada', 'wait'],
  user_blocked: ['Usuário bloqueado', 'wait'], user_unblocked: ['Usuário desbloqueado', 'ok'],
};
const REASONS = { honeypot: 'robô (campo armadilha)', too_fast: 'robô (preencheu rápido demais)', disposable_email: 'e-mail temporário',
  device_limit: 'limite de contas no aparelho', ip_limit: 'limite de cadastros na rede' };

async function loadFraud() {
  const { groups, events, config } = await api('/api/admin/fraud');
  $('#groups').innerHTML = groups.length ? groups.map(g => `<div class="group">
      <div class="group-head">${g.type === 'device'
        ? '<span class="badge bad">Mesmo aparelho</span>' : '<span class="badge wait">Mesma rede</span>'}
        <code class="hint">${esc(g.type === 'ip' ? g.value : g.value.slice(0, 8) + '…')}</code>
        <span class="hint">${g.users.length} contas</span></div>
      <div class="table-wrap"><table><tbody>${g.users.map(u => `<tr data-id="${u.id}" data-blocked="${u.blocked}">
        <td><b>${esc(u.name)}</b><br><small class="hint">${esc(u.email)}</small></td>
        <td>${u.platform_id ? `<code>${esc(u.platform_id)}</code>` : '<span class="hint">—</span>'}</td>
        <td>${u.blocked ? '<span class="badge bad">Bloqueado</span>' : u.verified ? '<span class="badge ok">Aprovado</span>' : '<span class="badge wait">Pendente</span>'}</td>
        <td>${u.tokens}</td>
        <td><button class="btn sm ${u.blocked ? 'ghost' : 'danger'}" data-block>${u.blocked ? 'Desbloquear' : 'Bloquear'}</button></td>
      </tr>`).join('')}</tbody></table></div></div>`).join('')
    : '<p class="hint">Nenhuma conta suspeita encontrada.</p>';

  $('#protections').innerHTML = [
    `Máximo de <b>${config.maxAccountsPerDevice}</b> conta(s) por aparelho`,
    `Máximo de <b>${config.maxAccountsPerIp24h}</b> cadastros por rede a cada 24 h`,
    'E-mail, telefone e ID da plataforma (quando pedido) não podem se repetir',
    'E-mails temporários bloqueados',
    'Armadilha anti-robô no cadastro',
    `Conta travada por ${config.loginLockMinutes} min após ${config.loginMaxFails} senhas erradas`,
    `Intervalo mínimo de ${config.spinCooldownMs / 1000}s entre giros`,
    'Coins só para contas aprovadas; aviso antes de dar coins a contas ligadas',
    'Código de resgate aleatório e único por prêmio (não dá para adivinhar ou reaproveitar)',
    'Sorteio feito no servidor; painel admin protegido com Google Authenticator',
  ].map(t => `<li>${t}</li>`).join('');

  $('#eventsBody').innerHTML = events.map(ev => {
    const [label, cls] = EVENT_NAMES[ev.type] || [ev.type, 'wait'];
    let detail = ev.detail || '';
    const reason = detail.split(' · ')[0];
    if (REASONS[reason]) detail = REASONS[reason] + detail.slice(reason.length);
    return `<tr><td>${fmtDate(ev.created_at)}</td><td><span class="badge ${cls}">${label}</span></td>
      <td>${ev.name ? esc(ev.name) + '<br><small class="hint">' + esc(ev.email) + '</small>' : '—'}</td>
      <td><code class="hint">${esc(ev.ip || '—')}</code></td><td class="hint">${esc(detail)}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="hint">Nenhum evento ainda.</td></tr>';
  loadStats();
}
$('#groups').onclick = async e => {
  const btn = e.target.closest('button[data-block]'); if (!btn) return;
  const tr = btn.closest('tr');
  await api(`/api/admin/users/${tr.dataset.id}`, { method: 'PATCH', body: { blocked: tr.dataset.blocked !== '1' } });
  loadFraud();
};

// ---------- afiliados ----------
for (let i = 0; i < 10; i++) $('#barInputs').insertAdjacentHTML('beforeend',
  `<label class="cfg-cell"><span>Casa ${i + 1}</span><input type="number" min="0" max="1000" step="1" data-bar="${i}"></label>`);
for (let i = 0; i < 6; i++) $('#lvlInputs').insertAdjacentHTML('beforeend',
  `<label class="cfg-cell"><span>Nível ${i + 1}</span><input type="number" min="0" max="100" step="0.01" data-lvl="${i}"></label>`);

function paintAffMode() {
  const mode = $('#affForm').querySelector('[name=mode]:checked')?.value || 'off';
  $('#barCfg').classList.toggle('hidden', mode !== 'bar');
  $('#lvlCfg').classList.toggle('hidden', mode !== 'percent');
  const lv = [...document.querySelectorAll('[data-lvl]')].map(i => Number(i.value || 0));
  $('#lvlExample').innerHTML = 'Exemplo: se você der <b>100 coins</b> a alguém, a rede acima ganha: ' +
    lv.map((p, i) => p ? `nível ${i + 1} → ${String(p).replace('.', ',')}` : '').filter(Boolean).join(' · ') +
    '. Frações vão acumulando até virar 1 giro.';
}
$('#affForm').addEventListener('input', paintAffMode);

async function loadAff() {
  const d = await api('/api/admin/affiliates');
  const f = $('#affForm');
  f.querySelector(`[name=mode][value=${d.config.mode}]`).checked = true;
  f.reviewSameIp.checked = d.config.reviewSameIp;
  d.config.bar.forEach((v, i) => document.querySelector(`[data-bar="${i}"]`).value = v);
  d.config.levels.forEach((v, i) => document.querySelector(`[data-lvl="${i}"]`).value = v);
  paintAffMode();
  $('#affStats').innerHTML = [['Convidados', d.stats.invited], ['Convites aprovados', d.stats.counted],
    ['Em análise', d.stats.review], ['Giros pagos a afiliados', String(d.stats.paid).replace('.', ',')]]
    .map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('');
  $('#reviewBody').innerHTML = d.reviews.map(r => `<tr data-id="${r.id}">
      <td><b>${esc(r.name)}</b><br><small class="hint">${esc(r.email)}</small></td>
      <td>${r.platform_id ? `<code>${esc(r.platform_id)}</code>` : '<span class="hint">—</span>'}</td>
      <td>${esc(r.ref_name)}<br><small class="hint">${esc(r.ref_email)}</small></td>
      <td><div class="row"><button class="btn sm primary" data-approve="1">Aprovar</button><button class="btn sm danger" data-approve="0">Recusar</button></div></td>
    </tr>`).join('') || '<tr><td colspan="4" class="hint">Nenhum convite em análise.</td></tr>';
  $('#topBody').innerHTML = d.top.map(t => `<tr data-id="${t.id}">
      <td><b>${esc(t.name)}</b><br><small class="hint">${esc(t.email)}</small></td>
      <td><code>${esc(t.ref_code)}</code></td><td>${t.invited}</td><td>${t.counted}</td>
      <td>${t.buyers}</td><td>${brl(t.spent_cents)}</td>
      <td>${t.ref_progress}/10${t.ref_cycles ? ` · ${t.ref_cycles}` : ''}</td>
      <td>${String(Math.round(t.ref_earned * 100) / 100).replace('.', ',')}</td>
      <td><button class="btn sm" data-net="${t.id}">Ver rede</button></td></tr>`).join('')
    || '<tr><td colspan="9" class="hint">Ninguém convidou ainda.</td></tr>';
  paintReviewBadge(d.stats.review);
}
function paintReviewBadge(n) { $('#reviewBadge').textContent = n; $('#reviewBadge').classList.toggle('hidden', !n); }

$('#affForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  const body = {
    mode: f.querySelector('[name=mode]:checked')?.value || 'off',
    reviewSameIp: f.reviewSameIp.checked,
    bar: [...document.querySelectorAll('[data-bar]')].map(i => Number(i.value || 0)),
    levels: [...document.querySelectorAll('[data-lvl]')].map(i => Number(i.value || 0)),
  };
  try {
    await api('/api/admin/affiliates/config', { method: 'PUT', body });
    $('#affMsg').className = 'msg ok'; $('#affMsg').textContent = '  Salvo!';
    loadAff();
  } catch (err) { $('#affMsg').className = 'msg err'; $('#affMsg').textContent = '  ' + err.message; }
};
// rede de um afiliado: os 6 níveis, quem comprou e quanto
$('#topBody').onclick = async e => {
  const btn = e.target.closest('[data-net]'); if (!btn) return;
  const tr = btn.closest('tr'), open = tr.nextElementSibling?.classList.contains('net-row');
  document.querySelectorAll('#topBody .net-row').forEach(r => r.remove());
  if (open) return;
  btn.disabled = true;
  try {
    const d = await api(`/api/admin/affiliates/${btn.dataset.net}/network`);
    const ST = { pending: 'aguardando', counted: 'aprovado', review: 'em análise', rejected: 'recusado' };
    const html = d.levels.map(l => `<details class="net-level" ${l.level === 1 ? 'open' : ''}><summary><b>Nível ${l.level}</b>${l.pct ? ` (${String(l.pct).replace('.', ',')}%)` : ''} ·
        ${l.level === 1 ? l.total : l.people} pessoa(s) · ${l.buyers} comprou/compraram · ${brl(l.spent_cents)} · ${String(l.earned).replace('.', ',')} coin(s) para o afiliado</summary>
        <ul class="net-list">${l.members.map(m => `<li><span><b>${esc(m.name)}</b> <small class="hint">${esc(m.email)}${l.level === 1 ? ' · ' + (ST[m.status] || '') : ''}</small></span>
          <span>${m.orders ? `<b>${brl(m.spent_cents)}</b> <small class="hint">${m.orders} compra(s)</small>` : '<small class="hint">não comprou</small>'}</span></li>`).join('') || '<li class="hint">Ninguém neste nível.</li>'}</ul></details>`).join('');
    tr.insertAdjacentHTML('afterend', `<tr class="net-row"><td colspan="9"><div class="net-box">${html}</div></td></tr>`);
  } catch (err) { alert(err.message); }
  btn.disabled = false;
};
$('#reviewBody').onclick = async e => {
  const btn = e.target.closest('button[data-approve]'); if (!btn) return;
  await api(`/api/admin/affiliates/${btn.closest('tr').dataset.id}/review`, { method: 'POST', body: { approve: btn.dataset.approve === '1' } });
  loadAff();
};

// ---------- cadastro ----------
async function loadSignup() {
  const cfg = await api('/api/admin/settings');
  $('#pidToggle').checked = cfg.require_platform_id;
  $('#approvalToggle').checked = cfg.require_approval;
  $('#winnersToggle').checked = cfg.show_winners;
  loadBackupStatus(); loadNotify();
}
// ---------- avisos no celular do admin ----------
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const myEndpoint = () => { try { return localStorage.getItem('adminPush') || ''; } catch { return ''; } };
async function loadNotify() {
  const d = await api('/api/admin/notify');
  const here = !!myEndpoint();
  $('#notifyStatus').innerHTML = (here ? '<span class="badge ok">Ativo neste aparelho</span> ' : '<span class="badge wait">Desligado neste aparelho</span> ')
    + `<b>${d.devices}</b> aparelho(s) recebendo os avisos.`;
  $('#notifyOn').classList.toggle('hidden', here); $('#notifyOff').classList.toggle('hidden', !here);
  $('#iosInstallHint').classList.toggle('hidden', !(isIOS && !standalone));
  $('#notifyTypes').innerHTML = Object.entries(d.types).map(([k, t]) => `<label class="check"><input type="checkbox" data-ntype="${k}" ${d.prefs[k] ? 'checked' : ''} ${t.always ? 'disabled' : ''}> ${esc(t.label)}${t.always ? ' <small class="hint">(sempre)</small>' : ''}</label>`).join('');
}
$('#notifyBannerBtn').onclick = () => { $('#notifyBanner').classList.add('hidden'); openLink('signup'); setTimeout(() => $('#notifyStatus').scrollIntoView({ behavior: 'smooth', block: 'center' }), 400); };
$('#notifyBannerNo').onclick = () => { $('#notifyBanner').classList.add('hidden'); try { sessionStorage.setItem('notifyBannerNo', '1'); } catch {} };
$('#notifyTypes').onchange = async e => {
  const k = e.target.dataset.ntype; if (!k) return;
  try { await api('/api/admin/notify', { method: 'PUT', body: { [k]: e.target.checked } }); } catch (err) { e.target.checked = !e.target.checked; alert(err.message); }
};
$('#notifyOn').onclick = async () => {
  const msg = $('#notifyMsg'); msg.className = 'msg'; msg.textContent = 'Ativando...';
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
      throw new Error(isIOS && !standalone ? 'No iPhone, instale o painel na Tela de Início e abra por lá (veja a dica acima).' : 'Este navegador não aceita notificações. Use o Chrome (Android/computador) ou o Safari com o painel instalado (iPhone).');
    if (await Notification.requestPermission() !== 'granted') throw new Error('Permissão negada. Libere as notificações deste site nas configurações do navegador.');
    const { key } = await api('/api/admin/notify');
    const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
    const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - key.length % 4) % 4));
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) });
    await api('/api/admin/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
    try { localStorage.setItem('adminPush', sub.endpoint); } catch {}
    msg.className = 'msg ok'; msg.textContent = 'Pronto! Este aparelho vai receber os avisos. Toque em "Enviar aviso de teste" para conferir.';
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
  loadNotify();
};
$('#notifyOff').onclick = async () => {
  await api('/api/admin/push/unsubscribe', { method: 'POST', body: { endpoint: myEndpoint() } }).catch(() => {});
  try { localStorage.removeItem('adminPush'); } catch {}
  $('#notifyMsg').className = 'msg'; $('#notifyMsg').textContent = 'Avisos desligados neste aparelho.'; loadNotify();
};
$('#notifyTest').onclick = async () => {
  try { const r = await api('/api/admin/push/test', { method: 'POST' });
    $('#notifyMsg').className = r.ok ? 'msg ok' : 'msg err';
    $('#notifyMsg').textContent = r.ok ? `Aviso de teste enviado para ${r.ok} aparelho(s).` : 'Nenhum aparelho ativo ainda: toque em "Ativar avisos neste aparelho".';
  } catch (err) { $('#notifyMsg').className = 'msg err'; $('#notifyMsg').textContent = err.message; }
};

async function loadBackupStatus() {
  const s = await api('/api/admin/backup/status');
  const last = s.last ? `Último backup: <b>${fmtDate(s.last.at.slice(0, 19).replace('T', ' '))}</b> (${(s.last.size / 1024).toFixed(0)} KB)` : 'Nenhum backup ainda (o primeiro sai 1 minuto depois de o site ligar).';
  const ext = !s.offsiteConfigured
    ? '<span class="badge wait">Cópia externa desligada</span> Configure o armazenamento externo (veja o guia no README) para não depender só do servidor.'
    : s.last?.offsite === 'enviado' ? `<span class="badge ok">Cópia externa OK</span> enviada criptografada para ${esc(s.offsiteHost)}`
    : `<span class="badge bad">Cópia externa com problema</span> ${esc(s.last?.offsite || 'aguardando o primeiro envio')}`;
  const extra = s.platform === 'cloudflare'
    ? '<span class="badge ok">Recuperação de 30 dias</span> a Cloudflare permite voltar o banco a qualquer momento dos últimos 30 dias.'
    : `${s.local.length} cópia(s) guardada(s) no servidor.`;
  $('#backupStatus').innerHTML = `${last}<br>${ext}<br>${extra}`;
}
$('#backupRun').onclick = async () => {
  $('#backupRun').disabled = true; $('#backupMsg').className = 'msg'; $('#backupMsg').textContent = 'Fazendo backup...';
  try {
    const r = await api('/api/admin/backup/run', { method: 'POST' });
    $('#backupMsg').className = 'msg ok'; $('#backupMsg').textContent = `Backup feito (${(r.size / 1024).toFixed(0)} KB). Cópia externa: ${r.offsite}.`;
    loadBackupStatus();
  } catch (err) { $('#backupMsg').className = 'msg err'; $('#backupMsg').textContent = err.message; }
  $('#backupRun').disabled = false;
};
$('#approvalToggle').onchange = async e => {
  try {
    const r = await api('/api/admin/settings/signup', { method: 'PUT', body: { require_approval: e.target.checked } });
    $('#signupMsg').className = 'msg ok';
    $('#signupMsg').textContent = r.require_approval ? 'Contas novas agora ficam pendentes até você aprovar.'
      : 'Contas novas agora entram aprovadas automaticamente.' + (r.pending ? ` ${r.pending === 1 ? 'A conta que já estava pendente continua' : `As ${r.pending} contas que já estavam pendentes continuam`} aguardando você na aba Usuários.` : '');
    loadStats();
  } catch (err) { $('#signupMsg').className = 'msg err'; $('#signupMsg').textContent = err.message; e.target.checked = !e.target.checked; }
};
$('#winnersToggle').onchange = async e => {
  try {
    const r = await api('/api/admin/settings/winners', { method: 'PUT', body: { show_winners: e.target.checked } });
    $('#winnersMsg').className = 'msg ok';
    $('#winnersMsg').textContent = r.show_winners ? 'O letreiro AO VIVO voltou a aparecer no site.' : 'O letreiro AO VIVO foi escondido do site.';
  } catch (err) { $('#winnersMsg').className = 'msg err'; $('#winnersMsg').textContent = err.message; e.target.checked = !e.target.checked; }
};
$('#pidToggle').onchange = async e => {
  try {
    const r = await api('/api/admin/settings/signup', { method: 'PUT', body: { require_platform_id: e.target.checked } });
    $('#signupMsg').className = 'msg ok';
    $('#signupMsg').textContent = r.require_platform_id ? 'O ID da plataforma agora é pedido no cadastro.' : 'O campo ID da plataforma foi removido do cadastro.';
  } catch (err) { $('#signupMsg').className = 'msg err'; $('#signupMsg').textContent = err.message; e.target.checked = !e.target.checked; }
};

// ---------- loja ----------
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ORDER_ST = { pending: ['Aguardando pagamento', 'wait'], claimed: ['Jogador diz que pagou', 'risk'], paid: ['Pago', 'ok'],
  rejected: ['Recusado', 'bad'], canceled: ['Cancelado', 'wait'], expired: ['Expirado', 'wait'] };
let packages = [];

async function loadShop() {
  const d = await api('/api/admin/shop');
  const st = d.stats;
  $('#shopStats').innerHTML = [['Para conferir', st.review], ['Vendas hoje', brl(st.todayCents)], ['Vendas no mês', brl(st.monthCents)],
    ['Pedidos pagos', st.paidCount], ['Coins vendidos', st.tokensSold]].map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('');
  packages = d.packages;
  $('#pkgBody').innerHTML = packages.map(p => `<tr data-id="${p.id}">
      <td><b>${p.tokens}</b> coins ${p.highlight ? '<span class="badge wait">mais vendido</span>' : ''} ${p.best ? '<span class="badge ok">melhor valor</span>' : ''} ${p.label ? `<span class="badge ok">${esc(p.label)}</span>` : ''}</td>
      <td class="hint">${p.full_cents ? `<s>${brl(p.full_cents)}</s>` : '—'}</td>
      <td><b>${brl(p.price_cents)}</b>${p.auto_price ? '' : ' <span class="badge wait">fixo</span>'}</td><td>${brl(p.price_cents / p.tokens)}</td>
      <td>${p.off_pct ? `<span class="badge ok">-${p.off_pct}% · economiza ${brl(p.save_cents)}</span>` : p.full_cents && p.full_cents < p.price_cents ? '<span class="badge bad">acima do preço normal</span>' : '<span class="hint">sem desconto</span>'}</td>
      <td>${p.active ? '<span class="badge ok">Na loja</span>' : '<span class="badge bad">Inativo</span>'}</td>
      <td><div class="row"><button class="btn sm" data-pkg="edit">Editar</button><button class="btn sm danger" data-pkg="del">Excluir</button></div></td>
    </tr>`).join('') || '<tr><td colspan="7" class="hint">Nenhum pacote. Sugestão: 10 coins (sem desconto), 50 coins (20%) e 120 coins (35%).</td></tr>';

  const c = d.config, f = $('#shopForm');
  const t = $('#tokenForm');
  t.tokenPrice.value = c.tokenPriceCents ? (c.tokenPriceCents / 100).toFixed(2).replace('.', ',') : '';
  currentUnit = c.tokenPriceCents;
  t.customEnabled.checked = c.customEnabled; t.customMin.value = c.customMin; t.customMax.value = c.customMax;
  paintTokenExample();
  f.enabled.checked = c.enabled;
  f.querySelector(`[name=method][value=${c.method}]`).checked = true;
  f.pixKeyType.value = c.pixKeyType; f.pixKey.value = c.pixKey; f.pixName.value = c.pixName; f.pixCity.value = c.pixCity;
  const hook = (c.publicUrl || location.origin).replace(/\/$/, '') + '/api/webhooks/mercadopago';
  $('#mpCfg').innerHTML = c.mpConfigured
    ? `<p>Mercado Pago conectado.${c.publicUrl ? '' : ' <b>Falta PUBLIC_URL</b>: sem ela os coins ainda caem (o site confere o pagamento enquanto o jogador está na tela), mas o aviso automático não chega.'}</p>
       <p class="hint">URL de notificação (webhook): <code>${esc(hook)}</code>${c.mpWebhookSecret ? ' · assinatura secreta configurada ' : ' · configure também <code>MP_WEBHOOK_SECRET</code>'}</p>`
    : `<p><b>Para ligar o Mercado Pago:</b></p>
       <ol class="hint steps">
         <li>Crie uma conta em <b>mercadopago.com.br</b> e uma aplicação em <b>Seu negócio → Configurações → Credenciais</b>.</li>
         <li>Copie o <b>Access Token de produção</b> e adicione no Render, em <b>Environment</b>, como <code>MP_ACCESS_TOKEN</code>.</li>
         <li>Adicione também <code>PUBLIC_URL</code> com o endereço do site (ex.: https://giro-premiado.onrender.com).</li>
         <li>Em <b>Webhooks</b> no Mercado Pago, cadastre a URL <code>${esc(hook)}</code> com o evento <b>Pagamentos</b>, e copie a assinatura secreta para <code>MP_WEBHOOK_SECRET</code>.</li>
       </ol>
       <p class="hint">Por segurança, a chave do Mercado Pago fica só no servidor e nunca aparece neste painel.</p>`;
  paintShopMethod();
  loadOrders();
}
function paintShopMethod() {
  const m = $('#shopForm').querySelector('[name=method]:checked')?.value;
  $('#manualCfg').classList.toggle('hidden', m !== 'manual');
  $('#mpCfg').classList.toggle('hidden', m !== 'mercadopago');
}
$('#shopForm').addEventListener('change', paintShopMethod);

$('#shopForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  const body = { enabled: f.enabled.checked, method: f.querySelector('[name=method]:checked')?.value,
    pixKeyType: f.pixKeyType.value, pixKey: f.pixKey.value, pixName: f.pixName.value, pixCity: f.pixCity.value };
  try {
    await api('/api/admin/shop/config', { method: 'PUT', body });
    $('#shopMsg').className = 'msg ok'; $('#shopMsg').textContent = '  Salvo!';
    loadShop(); loadStats();
  } catch (err) { $('#shopMsg').className = 'msg err'; $('#shopMsg').textContent = '  ' + err.message; }
};

function resetPkgForm() { const f = $('#pkgForm'); f.reset(); f.id.value = ''; f.active.checked = true; }
$('#pkgCancel').onclick = resetPkgForm;
$('#pkgForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  const body = { tokens: f.tokens.value, discount: f.discount.value, price: f.price.value, label: f.label.value, highlight: f.highlight.checked, active: f.active.checked };
  try {
    await api(f.id.value ? `/api/admin/shop/packages/${f.id.value}` : '/api/admin/shop/packages', { method: f.id.value ? 'PUT' : 'POST', body });
    $('#pkgMsg').className = 'msg ok'; $('#pkgMsg').textContent = 'Pacote salvo!';
    resetPkgForm(); loadShop();
  } catch (err) { $('#pkgMsg').className = 'msg err'; $('#pkgMsg').textContent = err.message; }
};
$('#pkgBody').onclick = async e => {
  const b = e.target.closest('[data-pkg]'); if (!b) return;
  const p = packages.find(x => x.id == b.closest('tr').dataset.id);
  if (b.dataset.pkg === 'edit') {
    const f = $('#pkgForm');
    f.id.value = p.id; f.tokens.value = p.tokens; f.price.value = (p.price_cents / 100).toFixed(2).replace('.', ',');
    f.price.value = p.auto_price ? '' : f.price.value;
    f.discount.value = p.auto_price && p.discount_pct ? String(p.discount_pct).replace('.', ',') : '';
    paintPkgPreview();
    f.label.value = p.label || ''; f.highlight.checked = !!p.highlight; f.active.checked = !!p.active;
    f.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else if (confirm(`Excluir o pacote de ${p.tokens} tokens?`)) {
    await api(`/api/admin/shop/packages/${p.id}`, { method: 'DELETE' }); loadShop();
  }
};

// prévia do pacote enquanto digita (mesma regra do servidor: desconto e final ,90)
let currentUnit = 0;
function paintPkgPreview() {
  const f = $('#pkgForm'), n = parseInt(f.tokens.value, 10), d = Number(String(f.discount.value).replace(',', '.')) || 0;
  if (!currentUnit || !(n > 0) || f.price.value.trim()) return;
  const full = n * currentUnit; let price = Math.round(full * (1 - d / 100));
  if (d > 0 && price >= 500 && price % 100 === 0) price -= 10;
  $('#pkgPreview').innerHTML = d > 0
    ? `Na loja: <b>${n} coins</b> · de <s>${brl(full)}</s> por <b>${brl(price)}</b> · economiza ${brl(full - price)} (≈ +${Math.floor((full - price) / currentUnit)} coins grátis)`
    : `Na loja: <b>${n} coins por ${brl(full)}</b> (preço normal, sem desconto)`;
}
$('#pkgForm').addEventListener('input', paintPkgPreview);

// valor do token
function priceToCents(v) { const n = Number(String(v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? Math.round(n * 100) : 0; }
function paintTokenExample() {
  const t = $('#tokenForm'), unit = priceToCents(t.tokenPrice.value);
  $('#tokenExample').innerHTML = unit
    ? `Com 1 coin = <b>${brl(unit)}</b>: 10 coins = ${brl(unit * 10)} · 50 coins = ${brl(unit * 50)} · 100 coins = ${brl(unit * 100)}.` +
      (t.customEnabled.checked ? ` Na compra livre, o jogador paga de ${brl(unit * (+t.customMin.value || 0))} a ${brl(unit * (+t.customMax.value || 0))}.` : '')
    : 'Defina o preço do coin para usar preço automático nos pacotes e liberar a compra de quantidade livre.';
}
$('#tokenForm').addEventListener('input', paintTokenExample);
$('#tokenForm').onsubmit = async e => {
  e.preventDefault();
  const t = e.target;
  try {
    await api('/api/admin/shop/config', { method: 'PUT', body: { tokenPrice: t.tokenPrice.value, customEnabled: t.customEnabled.checked,
      customMin: t.customMin.value, customMax: t.customMax.value } });
    $('#tokenMsg').className = 'msg ok'; $('#tokenMsg').textContent = '  Salvo! Os pacotes automáticos já usam o novo preço.';
    loadShop();
  } catch (err) { $('#tokenMsg').className = 'msg err'; $('#tokenMsg').textContent = '  ' + err.message; }
};

let orderTimer;
$('#orderFilter').onchange = loadOrders;
$('#orderSearch').oninput = () => { clearTimeout(orderTimer); orderTimer = setTimeout(loadOrders, 250); };
async function loadOrders() {
  const qs = new URLSearchParams({ filter: $('#orderFilter').value, q: $('#orderSearch').value.trim() });
  const orders = await api('/api/admin/shop/orders?' + qs);
  $('#ordersBody').innerHTML = orders.map(o => {
    const [label, cls] = ORDER_ST[o.status] || [o.status, 'wait'];
    const open = o.status === 'pending' || o.status === 'claimed';
    return `<tr data-id="${o.id}" data-code="${esc(o.code)}" data-amount="${o.amount_cents}" data-tokens="${o.tokens}" data-name="${esc(o.name)}">
      <td><code><b>${esc(o.code)}</b></code><br><small class="hint">${fmtDate(o.created_at)} · ${o.method === 'mercadopago' ? 'Mercado Pago' : 'Pix manual'}</small></td>
      <td>${esc(o.name)}<br><small class="hint">${esc(o.email)}</small></td>
      <td>${o.tokens}</td><td><b>${brl(o.amount_cents)}</b></td>
      <td><span class="badge ${cls}">${label}</span>${o.paid_at ? `<br><small class="hint">${fmtDate(o.paid_at)}</small>` : ''}</td>
      <td>${open ? `<div class="row">
        ${o.method === 'mercadopago' ? '<button class="btn sm" data-ord="sync">Consultar</button>' : ''}
        <button class="btn sm primary" data-ord="approve">Aprovar</button>
        <button class="btn sm danger" data-ord="reject">Recusar</button></div>` : ''}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" class="hint">Nenhum pedido aqui.</td></tr>';
}
$('#ordersBody').onclick = async e => {
  const b = e.target.closest('[data-ord]'); if (!b) return;
  const tr = b.closest('tr'), id = tr.dataset.id;
  try {
    if (b.dataset.ord === 'approve') {
      if (!confirm(`Confirma que recebeu ${brl(Number(tr.dataset.amount))} de ${tr.dataset.name} (pedido ${tr.dataset.code})?\n\n${tr.dataset.tokens} tokens serão liberados agora.`)) return;
      await api(`/api/admin/shop/orders/${id}/approve`, { method: 'POST' });
    } else if (b.dataset.ord === 'reject') {
      if (!confirm(`Recusar o pedido ${tr.dataset.code}?`)) return;
      await api(`/api/admin/shop/orders/${id}/reject`, { method: 'POST' });
    } else {
      const r = await api(`/api/admin/shop/orders/${id}/sync`, { method: 'POST' });
      alert('Situação no Mercado Pago: ' + (ORDER_ST[r.status]?.[0] || r.status));
    }
    loadShop(); loadStats();
  } catch (err) { alert(err.message); }
};

$('#shopBannerBtn').onclick = () => document.querySelector('[data-tab=shop]').click();

// ---------- anúncios (popup) ----------
const escA = v => esc(v).replace(/"/g, '&quot;'); // seguro dentro de atributos
const BLOCK_NAMES = { title: 'Título', text: 'Texto', image: 'Imagem', audio: 'Áudio', video: 'Vídeo', button: 'Botão', divider: 'Divisória' };
const NEW_BLOCK = {
  title: () => ({ type: 'title', text: '', size: 'lg', align: 'center', gold: false }),
  text: () => ({ type: 'text', text: '', align: 'center' }),
  image: () => ({ type: 'image', media: '', link: '', caption: '' }),
  audio: () => ({ type: 'audio', media: '', loop: false, caption: '' }),
  video: () => ({ type: 'video', media: '', loop: false, caption: '' }),
  button: () => ({ type: 'button', label: '', action: 'url', url: '', style: 'gold' }),
  divider: () => ({ type: 'divider' }),
};
let annItems = [], annEdit = null;

async function loadAnnouncements() {
  annItems = await api('/api/admin/announcements');
  $('#annList').innerHTML = annItems.map((a, i) => `<tr data-id="${a.id}">
      <td><span class="ann-list-name">${esc(a.name)}</span><br><small class="hint">${a.blocks.length} bloco(s) · editado ${fmtDate(a.updated_at)}</small></td>
      <td><button class="btn sm ${a.active ? 'primary' : 'ghost'}" data-ann="toggle">${a.active ? 'Ativo' : 'Desligado'}</button></td>
      <td>${a.audience === 'all' ? 'Todos' : 'Logados'}</td>
      <td>${a.frequency === 'once' ? 'Uma vez' : 'Todo login/recarga'}</td>
      <td><div class="row"><button class="btn sm" data-ann="up" ${i ? '' : 'disabled'}>↑</button><button class="btn sm" data-ann="down" ${i < annItems.length - 1 ? '' : 'disabled'}>↓</button></div></td>
      <td><div class="row"><button class="btn sm" data-ann="edit">Editar</button><button class="btn sm danger" data-ann="del">Excluir</button></div></td>
    </tr>`).join('') || '<tr><td colspan="6" class="hint">Nenhum anúncio ainda. Clique em "Novo anúncio".</td></tr>';
}

$('#annList').onclick = async e => {
  const b = e.target.closest('[data-ann]'); if (!b) return;
  const id = Number(b.closest('tr').dataset.id), a = annItems.find(x => x.id === id), act = b.dataset.ann;
  try {
    if (act === 'edit') return openAnnEditor(a);
    if (act === 'del') { if (!confirm(`Excluir o anúncio "${a.name}"?`)) return; await api(`/api/admin/announcements/${id}`, { method: 'DELETE' }); if (annEdit?.id === id) closeAnnEditor(); }
    if (act === 'toggle') await api(`/api/admin/announcements/${id}`, { method: 'PATCH', body: { active: !a.active } });
    if (act === 'up' || act === 'down') await api(`/api/admin/announcements/${id}`, { method: 'PATCH', body: { move: act === 'up' ? -1 : 1 } });
    loadAnnouncements();
  } catch (err) { alert(err.message); }
};

function openAnnEditor(a) {
  annEdit = a ? JSON.parse(JSON.stringify(a))
    : { id: null, name: '', active: true, audience: 'logged', frequency: 'always', autoplay: false,
        blocks: [NEW_BLOCK.title(), NEW_BLOCK.text()] };
  $('#annEditorTitle').textContent = a ? `Editar: ${a.name}` : 'Novo anúncio';
  $('#aName').value = annEdit.name; $('#aAudience').value = annEdit.audience; $('#aFrequency').value = annEdit.frequency;
  $('#aActive').checked = annEdit.active; $('#aAutoplay').checked = annEdit.autoplay;
  $('#annMsg').textContent = '';
  $('#annEditor').classList.remove('hidden');
  paintBlocks();
  $('#annEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function closeAnnEditor() { annEdit = null; $('#annEditor').classList.add('hidden'); }
$('#annNew').onclick = () => openAnnEditor(null);
$('#annCancel').onclick = closeAnnEditor;

const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
function blockFields(b) {
  const alignSel = `<div><label>Alinhamento</label><select data-f="align">${opt('center', b.align, 'Centralizado')}${opt('left', b.align, 'À esquerda')}</select></div>`;
  switch (b.type) {
    case 'title': return `<label>Texto do título</label><input data-f="text" maxlength="140" value="${escA(b.text)}">
      <div class="grid-form"><div><label>Tamanho</label><select data-f="size">${opt('md', b.size, 'Médio')}${opt('lg', b.size, 'Grande')}${opt('xl', b.size, 'Enorme')}</select></div>${alignSel}
      <div><label class="check" style="margin-top:28px"><input type="checkbox" data-f="gold" ${b.gold ? 'checked' : ''}> Dourado</label></div></div>`;
    case 'text': return `<label>Texto (pule uma linha para criar parágrafos)</label><textarea data-f="text" maxlength="4000">${esc(b.text)}</textarea>
      <div class="grid-form">${alignSel}</div>`;
    case 'image': case 'audio': case 'video': {
      const accept = b.type === 'image' ? 'image/jpeg,image/png,image/gif,image/webp' : b.type === 'audio' ? 'audio/*' : 'video/mp4,video/webm';
      const src = b.media ? `/media/${b.media}` : '';
      const prev = !src ? '<span class="hint">Nenhum arquivo enviado</span>'
        : b.type === 'image' ? `<img src="${src}" alt="">` : b.type === 'audio' ? `<audio controls src="${src}"></audio>` : `<video src="${src}" muted></video>`;
      const lim = b.type === 'image' ? 'até 4 MB · JPG, PNG, GIF ou WEBP' : b.type === 'audio' ? 'até 10 MB · MP3, M4A, OGG ou WAV' : 'até 25 MB · MP4 ou WEBM';
      return `<label>Arquivo (${lim})</label><input type="file" data-upload accept="${accept}">
        <div class="blk-media">${prev}<span class="hint" data-status></span></div>
        <div class="grid-form">
          ${b.type === 'image' ? `<div><label>Link ao tocar na imagem (opcional)</label><input data-f="link" placeholder="https://" value="${escA(b.link || '')}"></div>`
            : `<div><label class="check" style="margin-top:28px"><input type="checkbox" data-f="loop" ${b.loop ? 'checked' : ''}> Repetir sem parar</label></div>`}
          <div><label>Legenda (opcional)</label><input data-f="caption" maxlength="200" value="${escA(b.caption || '')}"></div>
        </div>`;
    }
    case 'button': return `<div class="grid-form">
        <div><label>Texto do botão</label><input data-f="label" maxlength="50" value="${escA(b.label)}" placeholder="Ex.: Quero aproveitar"></div>
        <div><label>Ao tocar</label><select data-f="action">${opt('url', b.action, 'Abrir um link')}${opt('shop', b.action, 'Abrir a loja de coins')}${opt('close', b.action, 'Fechar o anúncio')}</select></div>
        <div><label>Cor</label><select data-f="style">${opt('gold', b.style, 'Dourado')}${opt('whatsapp', b.style, 'Verde (WhatsApp)')}${opt('telegram', b.style, 'Azul (Telegram)')}${opt('ghost', b.style, 'Discreto')}</select></div>
      </div>${b.action === 'url' ? `<label>Link</label><input data-f="url" placeholder="https://wa.me/55... ou https://..." value="${escA(b.url || '')}">` : ''}`;
    case 'divider': return '<p class="hint" style="margin:6px 0 0">Uma linha para separar partes do anúncio.</p>';
  }
}

function paintBlocks() {
  const n = annEdit.blocks.length;
  $('#blkList').innerHTML = annEdit.blocks.map((b, i) => `<div class="blk" data-i="${i}">
      <div class="blk-head"><b>${BLOCK_NAMES[b.type]}</b>
        <div class="blk-tools"><button data-mv="-1" ${i ? '' : 'disabled'} title="Subir">↑</button><button data-mv="1" ${i < n - 1 ? '' : 'disabled'} title="Descer">↓</button><button data-rm title="Remover">✕</button></div></div>
      ${blockFields(b)}
    </div>`).join('') || '<p class="hint">Adicione blocos com os botões abaixo.</p>';
  paintAnnPreview();
}
function paintAnnPreview() {
  renderAnnouncement($('#annPreview'), annEdit.blocks.filter(b => !['image', 'audio', 'video'].includes(b.type) || b.media), { onAction: () => {} });
  if (!annEdit.blocks.length) $('#annPreview').innerHTML = '<p class="hint" style="text-align:center">O anúncio aparece aqui.</p>';
}

// edição dos campos: atualiza o estado e a prévia (sem redesenhar o formulário, para não perder o foco)
$('#blkList').addEventListener('input', e => {
  const f = e.target.dataset.f; if (!f) return;
  const b = annEdit.blocks[Number(e.target.closest('.blk').dataset.i)];
  b[f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (f === 'action') return paintBlocks(); // mostra/esconde o campo de link
  paintAnnPreview();
});
$('#blkList').addEventListener('change', async e => {
  if (!e.target.matches('[data-upload]')) return;
  const file = e.target.files[0]; if (!file) return;
  const box = e.target.closest('.blk'), b = annEdit.blocks[Number(box.dataset.i)], st = box.querySelector('[data-status]');
  st.textContent = 'Enviando...';
  try {
    const res = await fetch('/api/admin/media', { method: 'POST', headers: { 'X-Upload': '1', 'Content-Type': file.type || 'application/octet-stream' }, body: file });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Falha no envio.');
    if (data.kind !== b.type) throw new Error(`Esse arquivo é ${data.kind === 'image' ? 'uma imagem' : data.kind === 'audio' ? 'um áudio' : 'um vídeo'}. Use o bloco certo.`);
    b.media = data.id;
    paintBlocks();
  } catch (err) { st.textContent = err.message; st.style.color = 'var(--bad)'; e.target.value = ''; }
});
$('#blkList').addEventListener('click', e => {
  const box = e.target.closest('.blk'); if (!box) return;
  const i = Number(box.dataset.i), list = annEdit.blocks;
  if (e.target.closest('[data-rm]')) { list.splice(i, 1); paintBlocks(); }
  const mv = e.target.closest('[data-mv]');
  if (mv) { const j = i + Number(mv.dataset.mv); [list[i], list[j]] = [list[j], list[i]]; paintBlocks(); }
});
document.querySelectorAll('[data-add]').forEach(btn => btn.onclick = () => {
  annEdit.blocks.push(NEW_BLOCK[btn.dataset.add]()); paintBlocks();
  $('#blkList').lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

$('#annSave').onclick = async () => {
  const body = { name: $('#aName').value, audience: $('#aAudience').value, frequency: $('#aFrequency').value,
    active: $('#aActive').checked, autoplay: $('#aAutoplay').checked, blocks: annEdit.blocks };
  try {
    const saved = await api(annEdit.id ? `/api/admin/announcements/${annEdit.id}` : '/api/admin/announcements', { method: annEdit.id ? 'PUT' : 'POST', body });
    annEdit.id = saved.id;
    $('#annEditorTitle').textContent = `Editar: ${saved.name}`;
    $('#annMsg').className = 'msg ok'; $('#annMsg').textContent = saved.active ? 'Salvo! O anúncio já está aparecendo.' : 'Salvo (desligado).';
    loadAnnouncements();
  } catch (err) { $('#annMsg').className = 'msg err'; $('#annMsg').textContent = err.message; }
};

// ---------- bônus ----------
const GIFT_FIELDS = ['giftMin', 'giftMax', 'giftChance', 'giftEveryMin', 'giftPerDay', 'giftBudget', 'giftExpireMin'];
// ---------- códigos de coins ----------
async function loadCodes() {
  const list = await api('/api/admin/codes');
  $('#codesBody').innerHTML = list.map(c => {
    const full = c.uses >= c.max_uses;
    const st = !c.active ? '<span class="badge bad">Desativado</span>' : c.expired ? '<span class="badge wait">Vencido</span>'
      : full ? '<span class="badge wait">Esgotado</span>' : '<span class="badge ok">Ativo</span>';
    return `<tr data-id="${c.id}" data-code="${escA(c.code)}" data-active="${c.active}">
      <td><code><b>${esc(c.code)}</b></code></td><td><b>${c.coins}</b></td>
      <td>${c.uses} / ${c.max_uses}${c.uses ? ` <button class="link-btn inline" data-code-act="who" type="button">quem coletou</button>` : ''}</td>
      <td>${c.expires_at ? 'até ' + fmtDate(c.expires_at) : 'sem validade'}</td><td>${st}</td>
      <td><div class="row"><button class="btn sm" data-code-act="copy" type="button">Copiar</button>
        <button class="btn sm" data-code-act="toggle" type="button">${c.active ? 'Desativar' : 'Ativar'}</button>
        <button class="btn sm danger" data-code-act="del" type="button">Excluir</button></div></td></tr>`;
  }).join('') || '<tr><td colspan="6" class="hint">Nenhum código ainda.</td></tr>';
}
$('#codeForm2').onsubmit = async e => {
  e.preventDefault(); const f = e.target, msg = $('#codeMsg');
  try {
    const c = await api('/api/admin/codes', { method: 'POST', body: { code: f.code.value, coins: Number(f.coins.value), maxUses: Number(f.maxUses.value), days: f.days.value } });
    msg.className = 'msg ok'; msg.textContent = `Código ${c.code} criado: ${c.coins} coins para até ${c.max_uses} jogador(es).`; f.reset(); loadCodes();
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
};
$('#codesBody').onclick = async e => {
  const b = e.target.closest('[data-code-act]'); if (!b) return;
  const tr = b.closest('tr'), id = tr.dataset.id, code = tr.dataset.code, act = b.dataset.codeAct;
  try {
    if (act === 'copy') { try { await navigator.clipboard.writeText(code); } catch {} b.textContent = 'Copiado!'; setTimeout(() => b.textContent = 'Copiar', 1500); return; }
    if (act === 'who') { const u = await api(`/api/admin/codes/${id}/users`); return alert(`Quem coletou ${code}:\n\n` + u.map(x => `• ${x.name} (${x.email}) · ${fmtDate(x.created_at)}`).join('\n')); }
    if (act === 'toggle') await api(`/api/admin/codes/${id}`, { method: 'PATCH', body: { active: tr.dataset.active !== '1' } });
    if (act === 'del') { if (!confirm(`Excluir o código ${code}?`)) return; const r = await api(`/api/admin/codes/${id}`, { method: 'DELETE' }); if (r.deactivated) alert('Esse código já foi coletado, então ele foi só desativado (o histórico fica guardado).'); }
    loadCodes();
  } catch (err) { alert(err.message); }
};

async function loadBonus() {
  loadCodes();
  const d = await api('/api/admin/bonus'), c = d.config, f = $('#bonusForm'), st = d.stats;
  f.welcomeAmount.value = c.welcomeAmount; f.welcomeMode.value = c.welcomeMode; f.giftEnabled.checked = c.giftEnabled;
  GIFT_FIELDS.forEach(k => f[k].value = c[k]);
  paintGiftEstimate();
  $('#bonusStats').innerHTML = [['Caixas hoje', st.giftsToday], ['Abertas hoje', st.claimedToday], ['Coins em caixas hoje', st.coinsToday],
    ['Orçamento restante hoje', st.budgetLeft], ['Boas-vindas pagos (coins)', st.welcomeGiven], ['Boas-vindas aguardando aprovação', st.welcomePending]]
    .map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('');
  const ST = { pending: ['esperando abrir', 'wait'], claimed: ['aberta', 'ok'], expired: ['expirou', 'bad'] };
  $('#giftRecent').innerHTML = d.recent.map(g => { const [t, c2] = ST[g.status] || [g.status, 'wait'];
    return `<tr><td>${fmtDate(g.created_at)}</td><td>${esc(g.name)}<br><small class="hint">${esc(g.email)}</small></td><td><b>${g.amount}</b></td><td><span class="badge ${c2}">${t}</span></td></tr>`; }).join('')
    || '<tr><td colspan="4" class="hint">Nenhuma caixa ainda.</td></tr>';
}
// estimativa para ajudar a calibrar
function paintGiftEstimate() {
  const f = $('#bonusForm'), v = k => Number(f[k].value) || 0;
  const avg = (v('giftMin') + v('giftMax')) / 2, perHour = 60 / Math.max(5, v('giftEveryMin')) * v('giftChance') / 100;
  $('#giftEstimate').innerHTML = `Na média, um jogador ativo ganha uma caixa a cada <b>${perHour ? (60 / perHour).toFixed(0) : '—'} minutos</b> de site aberto ` +
    `(até ${v('giftPerDay')} por dia), com <b>${avg.toFixed(1).replace('.0', '').replace('.', ',')} coins</b> em média. ` +
    `No total, as caixas nunca passam de <b>${v('giftBudget')} coins por dia</b>.`;
}
$('#bonusForm').addEventListener('input', paintGiftEstimate);
$('#bonusForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, body = { welcomeAmount: f.welcomeAmount.value, welcomeMode: f.welcomeMode.value, giftEnabled: f.giftEnabled.checked };
  GIFT_FIELDS.forEach(k => body[k] = f[k].value);
  try { await api('/api/admin/bonus', { method: 'PUT', body }); $('#bonusMsg').className = 'msg ok'; $('#bonusMsg').textContent = '  Salvo!'; loadBonus(); }
  catch (err) { $('#bonusMsg').className = 'msg err'; $('#bonusMsg').textContent = '  ' + err.message; }
};

// ---------- eventos: Roleta Lendária, tema e notificações ----------
const THEME_NAMES = { natal: 'Natal', anonovo: 'Ano Novo', carnaval: 'Carnaval', halloween: 'Halloween' };
let legendTimer;
async function loadEvents() {
  const d = await api('/api/admin/events'), L = d.legend, f = $('#legendForm');
  ['duration', 'cost', 'autoChance', 'autoCooldownH'].forEach(k => f[k].value = L[k]);
  f.autoEnabled.checked = L.autoEnabled;
  $('#legendMinutes').value = L.duration;
  paintLegendEstimate();
  clearInterval(legendTimer);
  const paint = () => {
    const left = L.until ? Math.max(0, Math.round((new Date(L.until) - Date.now()) / 1000)) : 0;
    $('#legendStatus').innerHTML = left
      ? `<span class="badge legend">No ar · termina em ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</span>`
      : `<span class="badge wait">Fora do ar</span> <small class="hint">${L.prizes} prêmio(s) na Lendária</small>`;
    $('#legendStop').disabled = !left;
    if (L.until && !left) loadEvents();
  };
  paint(); legendTimer = setInterval(paint, 1000);
  $('#themeMode').value = d.theme.mode;
  $('#themeInfo').innerHTML = `Tema ativo agora: <b>${d.theme.active ? THEME_NAMES[d.theme.active] : 'nenhum'}</b>` +
    (d.theme.mode === 'auto' ? '' : ` · pela data seria: ${d.theme.auto ? THEME_NAMES[d.theme.auto] : 'nenhum'}`);
  $('#pushInfo').innerHTML = `<b>${d.push.subscribers}</b> aparelho(s) com notificações ativas. Os jogadores ativam pelo menu do site (no iPhone, só com o app instalado).`;
}
function paintLegendEstimate() {
  const f = $('#legendForm');
  if (!f.autoEnabled.checked) return ($('#legendEstimate').textContent = 'Desligado: a Lendária só aparece quando você clicar em "Ativar agora".');
  const ch = Number(f.autoChance.value) || 0, cd = Number(f.autoCooldownH.value) || 1;
  const avgWait = ch ? 100 / ch : Infinity;
  $('#legendEstimate').textContent = `Em média, aparece a cada ~${Math.round(cd + avgWait)} horas (nunca antes de ${cd} h desde a última).`;
}
$('#legendForm').addEventListener('input', paintLegendEstimate);
$('#legendForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  const legend = { duration: f.duration.value, cost: f.cost.value, autoEnabled: f.autoEnabled.checked, autoChance: f.autoChance.value, autoCooldownH: f.autoCooldownH.value };
  try { await api('/api/admin/events', { method: 'PUT', body: { legend } }); $('#legendCfgMsg').className = 'msg ok'; $('#legendCfgMsg').textContent = '  Salvo!'; loadEvents(); }
  catch (err) { $('#legendCfgMsg').className = 'msg err'; $('#legendCfgMsg').textContent = '  ' + err.message; }
};
$('#legendStart').onclick = async () => {
  try {
    await api('/api/admin/legend/start', { method: 'POST', body: { minutes: $('#legendMinutes').value.trim() === '' ? undefined : Number($('#legendMinutes').value) } });   // vazio = duração padrão
    $('#legendMsg').className = 'msg ok'; $('#legendMsg').textContent = '  A Roleta Lendária está no ar!'; loadEvents();
  } catch (err) { $('#legendMsg').className = 'msg err'; $('#legendMsg').textContent = '  ' + err.message; }
};
$('#legendStop').onclick = async () => {
  if (!confirm('Encerrar a Roleta Lendária agora?')) return;
  await api('/api/admin/legend/stop', { method: 'POST' }); $('#legendMsg').textContent = ''; loadEvents();
};
$('#themeMode').onchange = async e => {
  try { await api('/api/admin/events', { method: 'PUT', body: { theme: e.target.value } }); $('#themeMsg').className = 'msg ok'; $('#themeMsg').textContent = 'Tema salvo!'; loadEvents(); }
  catch (err) { $('#themeMsg').className = 'msg err'; $('#themeMsg').textContent = err.message; }
};
$('#pushForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  if (!confirm('Enviar esta notificação para todos os aparelhos inscritos?')) return;
  try {
    const r = await api('/api/admin/push/send', { method: 'POST', body: { title: f.title.value, body: f.body.value } });
    $('#pushMsg').className = 'msg ok'; $('#pushMsg').textContent = `  Enviada para ${r.ok} aparelho(s).` + (r.failed ? ` ${r.failed} falharam.` : '');
    f.reset(); loadEvents();
  } catch (err) { $('#pushMsg').className = 'msg err'; $('#pushMsg').textContent = '  ' + err.message; }
};

async function init() {
  try { await loadUsers(); showPanel(); } catch { showLogin(); }
}
init();

// ---------- suporte ----------
var sa = { cur: null, last: 0, timer: null, list: [], pendingOpen: null, cfg: null };
const SA_QUICK = ['Olá! Já vou verificar para você 🙂', 'Pode me passar o e-mail da sua conta?', 'Pode me mandar o comprovante do Pix?', 'Seu prêmio já foi enviado! 🎉', 'Prontinho, resolvido! Precisando, é só chamar.'];
const saTime = s => new Date(s.replace(' ', 'T') + 'Z').toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
async function loadSupport() {
  $('#saQuick').innerHTML = SA_QUICK.map(t => `<button type="button">${esc(t)}</button>`).join('');
  loadSupportCfg();
  await saLoadList();
  if (sa.pendingOpen) { const id = sa.pendingOpen; sa.pendingOpen = null; saOpen(id); }
  saSchedule();
}
function saSchedule() {
  clearTimeout(sa.timer);
  sa.timer = setTimeout(async () => {
    if (document.querySelector('.admin-tabs button.active')?.dataset.tab !== 'support' || $('#panel').classList.contains('hidden')) return;
    if (document.visibilityState === 'visible') await saRefresh();
    saSchedule();
  }, 5000);
}
async function saRefresh() { await saLoadList(); if (sa.cur) await saFetch(); }
async function saLoadList() {
  try {
    sa.list = await api(`/api/admin/support?status=${$('#saStatus').value}&q=${encodeURIComponent($('#saSearch').value.trim())}`);
    $('#saList').innerHTML = sa.list.map(t => `<li class="sa-item${t.admin_unread ? ' unread' : ''}${t.id === sa.cur ? ' active' : ''}" data-id="${t.id}">
        <b>${esc(t.name)}${t.user_id ? '' : '<i class="sa-tag">visitante</i>'}${t.status === 'closed' ? '<i class="sa-tag">encerrada</i>' : ''}</b><small>${ago(t.last_at)}</small>
        <span>${t.last_from === 'admin' ? 'Você: ' : ''}${esc(t.last_preview)}</span></li>`).join('')
      || `<li class="sa-empty">${$('#saStatus').value === 'open' ? 'Nenhuma conversa aberta. 🎉' : 'Nenhuma conversa encontrada.'}</li>`;
  } catch (e) { $('#saList').innerHTML = `<li class="sa-empty">${esc(e.message)}</li>`; }
}
function saPaintThread(t) {
  $('#saName').textContent = t.name;
  const info = t.user_id ? [t.email, t.phone && fmtPhone(t.phone), t.platform_id && 'ID ' + t.platform_id, `${t.tokens} coins`, t.blocked ? '🚫 bloqueado' : ''].filter(Boolean)
    : ['Visitante sem conta', t.contact];
  $('#saInfo').textContent = info.join(' · ');
  $('#saUser').classList.toggle('hidden', !t.user_id); $('#saUser').dataset.email = t.email || '';
  $('#saToggle').textContent = t.status === 'closed' ? 'Reabrir' : 'Encerrar'; $('#saToggle').dataset.status = t.status;
}
function saAppend(msgs, reset) {
  const box = $('#saMsgs'), atEnd = reset || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const html = msgs.map(m => `<div class="sa-b ${m.from}">${esc(m.body)}<small>${m.from === 'admin' ? 'Você · ' : ''}${saTime(m.at)}</small></div>`).join('');
  if (reset) box.innerHTML = html; else box.insertAdjacentHTML('beforeend', html);
  if (msgs.length) sa.last = msgs[msgs.length - 1].id;
  if (atEnd) box.scrollTop = box.scrollHeight;
}
async function saOpen(id) {
  sa.cur = id; sa.last = 0;
  $('#saNone').classList.add('hidden'); $('#saOpen').classList.remove('hidden'); $('#saWrap').classList.add('chatting');
  $('#saMsgs').innerHTML = '<p class="hint">Carregando...</p>'; $('#saMsg').textContent = '';
  document.querySelectorAll('.sa-item').forEach(li => li.classList.toggle('active', Number(li.dataset.id) === id));
  try {
    const r = await api('/api/admin/support/' + id);
    if (sa.cur !== id) return;
    saPaintThread(r.thread); saAppend(r.messages, true);
    document.querySelector(`.sa-item[data-id="${id}"]`)?.classList.remove('unread');
    loadStats();
    if (matchMedia('(pointer: fine)').matches) $('#saBody').focus();
  } catch (e) { $('#saMsgs').innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}
async function saFetch() {
  const id = sa.cur;
  try { const r = await api(`/api/admin/support/${id}?after=${sa.last}`); if (sa.cur !== id) return; saPaintThread(r.thread); if (r.messages.length) { saAppend(r.messages); loadStats(); } } catch {}
}
$('#saList').onclick = e => { const li = e.target.closest('.sa-item'); if (li) saOpen(Number(li.dataset.id)); };
$('#saStatus').onchange = saLoadList;
let saSearchT; $('#saSearch').oninput = () => { clearTimeout(saSearchT); saSearchT = setTimeout(saLoadList, 300); };
$('#saBack').onclick = () => { sa.cur = null; $('#saWrap').classList.remove('chatting'); $('#saOpen').classList.add('hidden'); $('#saNone').classList.remove('hidden'); saLoadList(); };
$('#saQuick').onclick = e => { const b = e.target.closest('button'); if (!b) return; const t = $('#saBody'); t.value = (t.value.trim() ? t.value.trim() + ' ' : '') + b.textContent; t.focus(); };
$('#saBody').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#saForm').requestSubmit(); } };
$('#saForm').onsubmit = async e => {
  e.preventDefault();
  const body = $('#saBody').value.trim(); if (!body || !sa.cur) return;
  $('#saSend').disabled = true; $('#saMsg').textContent = '';
  try {
    const r = await api(`/api/admin/support/${sa.cur}/messages`, { method: 'POST', body: { body } });
    $('#saBody').value = '';
    saPaintThread(r.thread); saAppend(r.messages.filter(m => m.id > sa.last)); saLoadList();
  } catch (err) { $('#saMsg').className = 'msg err'; $('#saMsg').textContent = err.message; }
  finally { $('#saSend').disabled = false; }
};
$('#saToggle').onclick = async () => {
  const status = $('#saToggle').dataset.status === 'closed' ? 'open' : 'closed';
  try { await api('/api/admin/support/' + sa.cur, { method: 'PATCH', body: { status } }); $('#saToggle').dataset.status = status; $('#saToggle').textContent = status === 'closed' ? 'Reabrir' : 'Encerrar'; saLoadList(); }
  catch (err) { $('#saMsg').className = 'msg err'; $('#saMsg').textContent = err.message; }
};
$('#saUser').onclick = () => openLink('users:' + $('#saUser').dataset.email);

// botão do site: configurações + prévia
const SA_DEF = { enabled: true, side: 'right', x: 22, y: 22, size: 60, title: 'Suporte', greeting: 'Olá! 👋 Como podemos te ajudar? Responderemos por aqui mesmo.' };
function saCfgFill(c) {
  const f = $('#saCfgForm');
  f.enabled.checked = c.enabled; f.side.value = c.side; f.x.value = c.x; f.y.value = c.y; f.size.value = c.size; f.title.value = c.title; f.greeting.value = c.greeting;
  saPreview();
}
function saPreview() {
  const f = $('#saCfgForm'), k = 224 / 390;   // a prévia é um celular de 390 px de largura reduzido
  f.querySelectorAll('[data-out]').forEach(b => b.textContent = f[b.dataset.out].value);
  const fab = $('#saPhoneFab'), sz = f.size.value * k;
  Object.assign(fab.style, { width: sz + 'px', height: sz + 'px', bottom: f.y.value * k + 'px', left: f.side.value === 'left' ? f.x.value * k + 'px' : 'auto', right: f.side.value === 'left' ? 'auto' : f.x.value * k + 'px' });
  $('#saPhone').classList.toggle('off', !f.enabled.checked);
}
async function loadSupportCfg() { try { sa.cfg = await api('/api/admin/support-config'); saCfgFill(sa.cfg); } catch {} }
$('#saCfgForm').oninput = saPreview;
$('#saCfgReset').onclick = () => saCfgFill({ ...SA_DEF, enabled: $('#saCfgForm').enabled.checked });
$('#saCfgForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, body = { enabled: f.enabled.checked, side: f.side.value, x: +f.x.value, y: +f.y.value, size: +f.size.value, title: f.title.value, greeting: f.greeting.value };
  try { sa.cfg = await api('/api/admin/support-config', { method: 'PUT', body }); saCfgFill(sa.cfg); $('#saCfgMsg').className = 'msg ok'; $('#saCfgMsg').textContent = 'Salvo! O botão já aparece assim no site.'; }
  catch (err) { $('#saCfgMsg').className = 'msg err'; $('#saCfgMsg').textContent = err.message; }
};

// ---------- versão nova do painel ----------
// Se o painel ficou aberto durante uma atualização, avisa para recarregar (evita usar uma tela antiga).
(() => {
  const mine = (document.querySelector('script[src*="admin.js"]')?.getAttribute('src') || '').split('v=')[1];
  if (!mine) return;
  let shown = false, last = 0;
  async function check() {
    if (shown || document.hidden || Date.now() - last < 60000) return; last = Date.now();
    try {
      const html = await (await fetch('/admin', { cache: 'no-store' })).text();
      const now = (html.match(/admin\.js\?v=([\w-]+)/) || [])[1];
      if (!now || now === mine) return;
      shown = true;
      const bar = document.createElement('div'); bar.className = 'update-bar'; bar.id = 'updateBar';
      bar.innerHTML = '<span>Saiu uma versão nova do painel.</span> <button class="btn sm primary" type="button">Recarregar</button>';
      bar.querySelector('button').onclick = () => location.reload();
      document.body.appendChild(bar);
    } catch {}
  }
  document.addEventListener('visibilitychange', check); addEventListener('focus', check); setInterval(check, 5 * 60000);
})();
