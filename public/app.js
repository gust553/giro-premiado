const $ = s => document.querySelector(s);
let me = null, affData = null;
let shopOn = false;
let welcomeCfg = null;
let lastRedeem = null;

const wheel = new Wheel($('#wheel'), {
  onTick() {
    Sfx.tick();
    const p = $('#pointer');
    p.classList.remove('kick'); void p.offsetWidth; p.classList.add('kick');
  },
});
const mini = new Wheel($('#miniWheel'));

async function api(url, opts = {}) {
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Erro inesperado.'), { status: res.status });
  return data;
}

const ic = (name, cls = 'i') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
function esc(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }
function fmtDate(s) { return new Date(s.replace(' ', 'T') + 'Z').toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
function ago(s) {
  const m = Math.round((Date.now() - new Date(s.replace(' ', 'T') + 'Z')) / 60000);
  if (m < 1) return 'agora'; if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60); return h < 24 ? `há ${h} h` : `há ${Math.round(h / 24)} d`;
}

// ---------- som ----------
function paintMute() { $('#muteBtn').innerHTML = ic(Sfx.muted ? 'mute' : 'sound'); $('#muteBtn').title = Sfx.muted ? 'Ativar som' : 'Desativar som'; }
function toggleMute() {
  Sfx.muted = !Sfx.muted; Sfx.init();
  try { localStorage.setItem('muted', Sfx.muted ? '1' : '0'); } catch {}
  paintMute(); paintMenu(); Music.refresh();   // o botão do topo silencia tudo (efeitos e música)
}
$('#muteBtn').onclick = toggleMute;
paintMute();

// ---------- auth ----------
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('active', x === b));
  $('#loginForm').classList.toggle('hidden', b.dataset.tab !== 'login');
  $('#registerForm').classList.toggle('hidden', b.dataset.tab !== 'register');
  $('#authMsg').textContent = '';
});

function bindForm(form, url) {
  form.onsubmit = async e => {
    e.preventDefault();
    Sfx.init();
    const btn = form.querySelector('button'); btn.disabled = true;
    $('#authMsg').className = 'msg err'; $('#authMsg').textContent = '';
    try {
      const body = Object.fromEntries(new FormData(form));
      if (form.id === 'registerForm') body.ref = getRef();
      await api(url, { method: 'POST', body });
      form.reset();
      if (form.ts) form.ts.value = '';
      if (form.id === 'registerForm') { store.del('ref'); refMemory = null; }
      await load();
      showAnnouncements();
      setTimeout(checkGift, 4000);
      setTimeout(maybeNudge, 9000);
      paintMenu();
    } catch (err) { $('#authMsg').textContent = err.message; }
    btn.disabled = false;
  };
}
bindForm($('#loginForm'), '/api/login');
bindForm($('#registerForm'), '/api/register');
// marca quando o formulário de cadastro começou a ser usado (robôs preenchem em milissegundos)
const stampForm = () => { if (!$('#registerForm').ts.value) $('#registerForm').ts.value = Date.now(); };
$('#registerForm').addEventListener('focusin', stampForm);
document.querySelector('[data-tab=register]').addEventListener('click', stampForm);

// ---------- código de coins ----------
$('#mCode').onclick = () => {
  toggleMenu(false);
  $('#codeAsk').classList.remove('hidden'); $('#codeDone').classList.add('hidden');
  $('#codeRedeemForm').reset(); $('#codeRedeemMsg').textContent = ''; $('#codeRedeemMsg').className = 'msg';
  $('#codeModal').classList.remove('hidden'); setTimeout(() => $('#codeInput').focus(), 50);
};
$('#codeClose').onclick = () => $('#codeModal').classList.add('hidden');
$('#codeRedeemForm').onsubmit = async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button'); btn.disabled = true;
  try {
    const r = await api('/api/codes/redeem', { method: 'POST', body: { code: $('#codeInput').value } });
    $('#codeAsk').classList.add('hidden'); $('#codeDone').classList.remove('hidden');
    $('#codeDoneTitle').textContent = `+${r.coins} ${r.coins === 1 ? 'coin' : 'coins'}!`;
    Sfx.init(); Sfx.win(); confetti(3000);
    me.tokens = r.tokens; show();
  } catch (err) { $('#codeRedeemMsg').className = 'msg err'; $('#codeRedeemMsg').textContent = err.message; }
  btn.disabled = false;
};
$('#codeSpin').onclick = () => { $('#codeModal').classList.add('hidden'); spin(); };
$('#mLogout').onclick = () => { toggleMenu(false); $('#logoutBtn').click(); };   // no celular o "Sair" fica no menu
$('#logoutBtn').onclick = async () => { await api('/api/logout', { method: 'POST' }); me = null; affData = null; giftNow = null; paintGift(); $('#invModal').classList.add('hidden'); show(); paintMenu(); };

// ---------- convite (afiliados) ----------
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
let refMemory = null;
function getRef() { return refMemory || store.get('ref') || ''; }

async function captureRef() {
  const params = new URLSearchParams(location.search);
  const code = (params.get('ref') || '').toUpperCase();
  if (code) {
    refMemory = code; store.set('ref', code);
    params.delete('ref');
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
  }
  const ref = getRef();
  if (!ref) return;
  try {
    const r = await api('/api/ref/' + encodeURIComponent(ref));
    $('#refName').textContent = r.name;
    $('#refBanner').classList.remove('hidden');
    if (!me && code) document.querySelector('[data-tab=register]').click(); // veio pelo link: abre o cadastro
  } catch { store.del('ref'); refMemory = null; }
}

function toast(msg, icon = 'sparkles') {
  const t = $('#toast'); t.innerHTML = ic(icon) + `<span>${esc(msg)}</span>`; t.classList.remove('hidden');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.add('hidden'), 5000);
}

const STATUS = { pending: ['aguardando aprovação', 'wait'], counted: ['aprovado', 'ok'], review: ['em análise', 'info'], rejected: ['não aprovado', 'bad'] };

async function loadAffiliate() {
  let a;
  try { a = await api('/api/affiliate'); } catch { return; }
  affData = a;
  $('#affCard').classList.toggle('hidden', a.mode === 'off');
  if (a.mode === 'off') { if (!$('#invModal').classList.contains('hidden')) paintInvites(); return; }

  const link = `${location.origin}/?ref=${a.code}`;
  $('#affLink').value = link;
  $('#affShare').href = 'https://wa.me/?text=' + encodeURIComponent(`Vem jogar no Giro Premiado comigo e concorrer a prêmios! Cadastre-se pelo meu link: ${link}`);

  $('#affBar').classList.toggle('hidden', a.mode !== 'bar');
  $('#affLevels').classList.toggle('hidden', a.mode !== 'percent');
  if (a.mode === 'bar') {
    $('#affLead').textContent = 'Cada amigo convidado preenche uma casa da barra quando faz a primeira compra. Nas casas com presente, você ganha coins na hora. Ao completar 10, a barra recomeça.';
    $('#barCount').textContent = a.progress;
    $('#barCycles').textContent = a.cycles ? `${a.cycles} ${a.cycles === 1 ? 'barra completa' : 'barras completas'}` : '';
    $('#giftBar').innerHTML = a.bar.map((g, i) => {
      const cls = i < a.progress ? 'done' : i === a.progress ? 'next' : '';
      return `<div class="gift-step ${cls} ${g ? 'has' : ''}" title="Convite ${i + 1}${g ? ` · ${g} coin(s)` : ''}">${g ? ic('gift') : (i < a.progress ? ic('check') : '')}${g ? `<small>+${g}</small>` : ''}</div>`;
    }).join('');
    const nextGift = a.bar.findIndex((g, i) => i >= a.progress && g > 0);
    $('#barNext').textContent = nextGift >= 0
      ? `Faltam ${nextGift - a.progress + 1} convidado(s) fazerem a primeira compra para você ganhar +${a.bar[nextGift]} coin(s).`
      : 'Complete a barra para recomeçar e ganhar de novo!';
  } else {
    $('#affLead').textContent = 'Ganhe uma parte dos coins que seus convidados compram, e também dos convidados deles, até o 3º nível.';
    $('#levelsBody').innerHTML = a.levels.map((p, i) => `<tr><td>${i + 1}º</td><td>${p > 0 ? String(p).replace('.', ',') + '%' : '—'}</td><td>${a.levelCounts[i]}</td></tr>`).join('');
  }
  if (!$('#invModal').classList.contains('hidden')) paintInvites();
  $('#affEarned').innerHTML = `Você já ganhou <b>${String(a.earned).replace('.', ',')}</b> coin(s) com convites` +
    (a.balance > 0 ? ` <span class="small">(+${a.balance.toFixed(2).replace('.', ',')} acumulando)</span>` : '');
  $('#invCount').textContent = a.invited.length;
  $('#invList').innerHTML = a.invited.map(i => { const [t, c] = STATUS[i.status] || ['', 'muted'];
      return `<li><span class="title">${esc(i.name)}</span><span class="tag ${c}">${t}</span></li>`; }).join('')
    || '<li class="empty">Ninguém ainda. Envie seu link!</li>';

  // avisa quando chegou recompensa nova
  const key = 'rr_seen_' + me.id, raw = store.get(key), seen = Number(raw || 0), top = a.rewards[0]?.id || 0;
  if (raw !== null && top > seen) {
    const total = a.rewards.filter(r => r.id > seen).reduce((t, r) => t + r.amount, 0);
    toast(`Você ganhou +${String(Math.round(total * 100) / 100).replace('.', ',')} coin(s) com seus convites!`, 'gift');
    Sfx.win(); confetti(2500);
  }
  store.set(key, String(top));
}

// copiar que funciona também em navegadores de dentro de apps (Instagram, Facebook) e no iPhone
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  ta.remove(); return ok;
}
async function copyLink(input, btn, msgEl) {
  const ok = await copyText(input.value);
  if (ok) { btn.textContent = 'Copiado!'; setTimeout(() => btn.textContent = 'Copiar', 1500); toast('Link copiado! Agora é só colar e enviar.', 'check'); }
  else { input.focus(); input.setSelectionRange(0, input.value.length); if (msgEl) msgEl.textContent = 'Seu navegador não deixou copiar sozinho: segure o dedo no link e toque em Copiar.'; }
  return ok;
}
$('#affCopy').onclick = () => copyLink($('#affLink'), $('#affCopy'));

// ---------- meus convites (janela completa) ----------
const inviteLink = a => `${location.origin}/?ref=${a.code}`;
const inviteMsg = link => `Vem jogar no Giro Premiado comigo e concorrer a prêmios! Cadastre-se pelo meu link: ${link}`;
function paintInvites() {
  const a = affData; if (!a) return;
  const link = inviteLink(a), st = a.stats, pct = p => String(p).replace('.', ',') + '%', n = v => String(v).replace('.', ',');
  $('#invLink').value = link;
  $('#invWa').href = 'https://wa.me/?text=' + encodeURIComponent(inviteMsg(link));
  $('#invShare').classList.toggle('hidden', !navigator.share);
  $('#invLead').textContent = a.mode === 'percent'
    ? 'Ganhe uma parte dos coins que seus convidados compram, e também dos convidados deles, até o 3º nível.'
    : a.mode === 'bar' ? 'Cada amigo convidado preenche uma casa da sua barra de presentes quando faz a primeira compra.' : 'Envie seu link: quem se cadastrar por ele fica registrado como seu convidado. As recompensas por convite estão pausadas no momento.';
  $('#invCopyMsg').textContent = '';
  $('#invStats').innerHTML = [
    ['Convidados', st.invited], ['Aprovados', st.counted], ['Compraram', st.buyers], ['Total comprado', brl(st.spent_cents)],
    ...(a.mode === 'percent' ? [['Pessoas na rede', st.networkPeople], ['Compraram na rede', st.networkBuyers], ['Comprado na rede', brl(st.networkSpent_cents)]] : []),
    ['Seus ganhos', `${n(a.earned)} coin(s)`],
  ].map(([k, v]) => `<div class="inv-stat"><small>${k}</small><b>${v}</b></div>`).join('');
  $('#invLevelsWrap').classList.toggle('hidden', a.mode !== 'percent');
  if (a.mode === 'percent') $('#invLevels').innerHTML = a.network.map(l => `<tr>
      <td>${l.level}º</td><td>${l.pct > 0 ? pct(l.pct) : '—'}</td><td>${l.level === 1 ? l.total : l.people}</td><td>${l.buyers}</td>
      <td>${brl(l.spent_cents)}</td><td>${n(l.earned)}</td></tr>`).join('');
  const opened = new Set([...document.querySelectorAll('#invPeople details')].filter(d => d.open).map(d => d.dataset.level));
  const first = !document.querySelector('#invPeople details');
  const levels = a.mode === 'percent' ? a.network : a.network.slice(0, 1);
  $('#invPeople').innerHTML = levels.map(l => {
    const shown = l.members.length, all = l.level === 1 ? l.total : l.people;
    const body = l.members.map(m => { const [t, c] = STATUS[m.status] || ['', 'muted'];
      return `<li><span class="title">${esc(m.name)} ${l.level === 1 ? `<span class="tag ${c}">${t}</span>` : ''}</span>
        <span class="inv-buy">${m.orders ? `<b>${brl(m.spent_cents)}</b><small>${m.orders} ${m.orders === 1 ? 'compra' : 'compras'}${m.earned ? ` · você ganhou ${n(m.earned)}` : ''}</small>` : '<small class="muted">ainda não comprou</small>'}</span></li>`; }).join('')
      || `<li class="empty">${l.level === 1 ? 'Ninguém ainda. Envie seu link!' : 'Ninguém neste nível ainda.'}</li>`;
    return `<details class="disclosure inv-level" data-level="${l.level}" ${(first ? l.level === 1 : opened.has(String(l.level))) ? 'open' : ''}>
      <summary>${levels.length > 1 ? `${l.level}º nível · ` : ''}${all} ${all === 1 ? 'pessoa' : 'pessoas'} · ${l.buyers} ${l.buyers === 1 ? 'comprou' : 'compraram'} · ${brl(l.spent_cents)}</summary>
      <ul class="list">${body}</ul>${all > shown ? `<p class="muted small">Mostrando as ${shown} que mais compraram.</p>` : ''}</details>`;
  }).join('');
}
async function openInvites() {
  toggleMenu(false);
  $('#invModal').classList.remove('hidden');
  if (affData) paintInvites();
  await loadAffiliate();
  if (!affData) { $('#invModal').classList.add('hidden'); toast('Não foi possível carregar seus convites. Tente de novo.', 'info'); return; }
  paintInvites();
}
$('#mInvite').onclick = openInvites;
$('#mSupport').onclick = () => { toggleMenu(false); Support.open(); };
$('#affMore').onclick = openInvites;
$('#invClose').onclick = () => $('#invModal').classList.add('hidden');
$('#invModal').addEventListener('click', e => { if (e.target.id === 'invModal') $('#invModal').classList.add('hidden'); });
$('#invCopy').onclick = () => copyLink($('#invLink'), $('#invCopy'), $('#invCopyMsg'));
$('#invShare').onclick = () => navigator.share({ title: 'Giro Premiado', text: inviteMsg($('#invLink').value) }).catch(() => {});

// ---------- dados ----------
async function load() {
  try {
    const data = await api('/api/me');
    me = data.user;
    me.welcome = data.welcome;
    renderHistory(data.spins);
  } catch { me = null; }
  if (me) loadAffiliate();
  await Rooms.load();
  const prizes = legendActive() ? eventState.legendary.prizes : Rooms.prizes() || await api('/api/wheel').catch(() => []);
  // (só troca as fatias com a roleta parada e sem resultado na tela: um prêmio que esgotou não some de baixo do ponteiro)
  if (!wheel.spinning && wheel.mode === 'idle' && !Auto.on) wheel.setPrizes(prizes);
  mini.setPrizes(prizes);
  renderPrizeChips(prizes);
  show();
}

async function loadWinners() {
  const list = await api('/api/winners').catch(() => []);
  $('#ticker').classList.toggle('hidden', !list.length);
  if (!list.length) return;
  const items = list.map(w => `<span class="tick-item">${ic('trophy')}<b>${esc(w.name)}</b> ganhou <em>${esc(w.prize)}</em><small>· ${ago(w.created_at)}</small></span>`).join('');
  $('#tickerTrack').innerHTML = items + items; // duplicado para rolar sem emenda
  $('#tickerTrack').style.animationDuration = Math.max(20, list.length * 6) + 's';
}

function show() {
  $('#authView').classList.toggle('hidden', !!me);
  $('#gameView').classList.toggle('hidden', !me || Rooms.showLobby());
  $('#lobbyView').classList.toggle('hidden', !me || !Rooms.showLobby());
  $('#userBar').classList.toggle('hidden', !me);
  $('#logoutBtn').classList.toggle('hidden', !me);
  $('#mLogout').classList.toggle('hidden', !me);
  $('#mCode').classList.toggle('hidden', !me);
  $('#mInvite').classList.toggle('hidden', !me);
  Support?.check();
  $('#legendGo').textContent = me ? 'Girar na Lendária' : 'Entrar para girar';
  document.body.classList.toggle('logged', !!me);
  if (!me) return;
  $('#tokenCount').textContent = me.tokens;
  $('#tokenChip').textContent = me.tokens;
  $('#verifyBox').classList.toggle('hidden', me.verified);
  Rooms.paint();
  const cost = spinCost();
  const busy = wheel.spinning || Auto.on;
  const can = !busy && me.tokens >= cost && wheel.prizes.length > 0;
  // vários de uma vez / automático (com coins de menos, o botão fica apagado e explica quanto precisa)
  document.querySelectorAll('[data-multi]').forEach(b => { b.disabled = busy || !wheel.prizes.length; b.classList.toggle('dim', me.tokens < Number(b.dataset.multi) * cost); });
  $('#autoBtn').disabled = busy || !wheel.prizes.length;
  $('#spinBtn').disabled = !can;
  $('#hubBtn').disabled = !can;
  $('#spinBtn').classList.toggle('ready', can);
  $('#wheelWrap').classList.toggle('ready', can);
  $('#spinSub').textContent = me.tokens >= cost ? `cada giro custa ${cost} ${cost === 1 ? 'coin' : 'coins'} · você tem ${me.tokens}` : 'sem coins suficientes';
  $('#tokenHint').textContent = me.tokens > 0 ? `Cada giro ${Rooms.multi() ? 'nesta sala' : 'da roleta'} custa ${cost} ${cost === 1 ? 'coin' : 'coins'}. Boa sorte!`
    : shopOn ? 'Seus coins acabaram. Compre mais e continue concorrendo.' : 'Seus coins acabaram. Participe das brincadeiras da plataforma para ganhar mais.';
  if (!wheel.spinning) $('#spinMsg').textContent = '';
  // loja: botão "+" ao lado do saldo, e o botão de girar vira "comprar" quando acabam os tokens
  $('#buyBtn').classList.toggle('hidden', !shopOn);
  $('#balanceBtn').classList.toggle('shop-on', shopOn);
  $('#verifyShop').classList.toggle('hidden', !shopOn);
  paintWelcomeStatus();
  $('#buyBtn2').classList.toggle('hidden', !shopOn);
  const buyMode = shopOn && me.tokens < cost && !wheel.spinning;
  $('#spinLabel').textContent = buyMode ? 'COMPRAR COINS' : legendActive() ? 'GIRAR NA LENDÁRIA' : 'GIRAR AGORA';
  if (buyMode) {
    $('#spinBtn').disabled = false;
    $('#spinBtn').classList.add('ready');
    $('#spinSub').textContent = 'pague com Pix';
  }
}

function renderPrizeChips(prizes) {
  const real = prizes.filter(p => !p.is_loss);
  $('#prizeChips').innerHTML = real.length
    ? real.map(p => `<div class="prize-row" style="--c:${p.color}"><span class="swatch"></span><span>${esc(p.name)}</span>${ic('gift')}</div>`).join('')
    : '<p class="muted small">Nenhum prêmio no momento.</p>';
}

function ctaLabel(r) { return r.channel === 'telegram' ? ic('send') + ' Resgatar pelo Telegram' : ic('chat') + ' Resgatar pelo WhatsApp'; }

function renderHistory(spins) {
  $('#history').innerHTML = spins.length ? spins.map(s => `<li>
      <div class="row-main"><span class="dot-ic ${s.is_loss ? 'lose' : 'win'}">${ic(s.is_loss ? 'frown' : 'trophy')}</span>
        <div><span class="title">${esc(s.prize_name)}</span>
        <small>${fmtDate(s.created_at)}${!s.is_loss && s.code ? ` · ${esc(s.code)}` : ''}</small></div></div>
      ${s.redeem ? `<a class="btn sm ${s.redeem.channel}" href="${esc(s.redeem.url)}" target="_blank" rel="noopener" data-msg="${esc(s.redeem.message)}" data-ch="${s.redeem.channel}">Resgatar</a>`
        : s.coins ? `<span class="tag ok">+${s.coins} no saldo</span>` : !s.is_loss ? `<span class="tag ${s.delivered ? 'ok' : 'wait'}">${s.delivered ? 'entregue' : 'a resgatar'}</span>` : ''}
    </li>`).join('') : '<li class="empty">Nenhum giro ainda. Sua sorte começa aqui.</li>';
}

// No Telegram não dá pra preencher a mensagem pelo link: copiamos para a área de transferência
async function copyMsg(msg) { try { await navigator.clipboard.writeText(msg); return true; } catch { return false; } }
$('#history').addEventListener('click', e => {
  const a = e.target.closest('a[data-msg]');
  if (a && a.dataset.ch === 'telegram') copyMsg(a.dataset.msg);
});

// ---------- giro ----------
// ---------- giro (normal, múltiplo e automático usam a mesma animação) ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
function beginSpinUI() {
  Sfx.init(); Sfx.start(); Music.duck(.45, .3);
  $('#spinBtn').disabled = true; $('#hubBtn').disabled = true;
  $('#spinBtn').classList.remove('ready'); $('#wheelWrap').classList.remove('ready');
  document.querySelectorAll('[data-multi], #autoBtn').forEach(b => b.disabled = true);
  $('#spinMsg').textContent = '';
  document.body.classList.add('is-spinning');
  if (Rooms.multi()) Rooms.paint();   // não troca de sala no meio do giro
}
function endSpinUI() { document.body.classList.remove('is-spinning'); if (Rooms.multi()) Rooms.paint(); }
function setTokens(n) {
  me.tokens = n; $('#tokenCount').textContent = n; $('#tokenChip').textContent = n;
  const c = spinCost(); $('#spinSub').textContent = n >= c ? `cada giro custa ${c} ${c === 1 ? 'coin' : 'coins'} · você tem ${n}` : 'sem coins suficientes';
}
// normal: 10 s com suspense (coração no ritmo da roleta); rápido (giro automático): 2,5 s
async function playSpin(list, legendary, prizeId, fast = false) {
  wheel.setVariant(legendary ? 'legendary' : 'normal');   // o servidor decide qual roleta girou
  wheel.setPrizes(list);
  const idx = list.findIndex(p => p.id === prizeId);
  if (fast) return wheel.spinTo(idx, 2500, null, 4);
  let suspense = false; const SPIN_MS = 10000;
  await wheel.spinTo(idx, SPIN_MS, t => {
    if (!suspense) { suspense = true; Suspense.start(SPIN_MS); }   // começa junto com o giro
    Suspense.progress = t;
  });
  Suspense.stop(true);   // última batida no instante em que a roleta para
}
async function spinFailed(err) {
  Suspense.stop(); Music.duck(1, 1); endSpinUI();
  wheel.mode = 'idle';
  $('#spinMsg').textContent = err.message;
  if (err.status === 401) me = null;
  await load();
}

async function spin() {
  if (me && me.tokens < spinCost() && shopOn && !wheel.spinning) return openShop();
  if (wheel.spinning || Auto.on || !me || me.tokens < spinCost()) return;
  beginSpinUI();
  try {
    const r = await api('/api/spin', { method: 'POST', body: { room: Rooms.cur } });
    setTokens(r.tokens);
    $('#spinMsg').textContent = 'Boa sorte...';
    await playSpin(r.wheel, r.legendary, r.prize.id);
    endSpinUI();
    if (r.prize.big) { wheel.mode = 'win'; Music.duck(0, .15); await BigWin.show(r.prize.name); }
    showResult(r);
    setTimeout(() => Music.duck(1, 2.5), 1800);   // volta aos poucos depois do som do resultado
  } catch (err) { await spinFailed(err); }
}

// giro múltiplo: x5 / x10 / x50 num toque; a roleta para no melhor prêmio e aparece o resumo
let lastMulti = 0;
async function spinMulti(n) {
  if (wheel.spinning || Auto.on || !me) return;
  if (me.tokens < n * spinCost()) {
    if (shopOn) { toast(`Para ${n} giros você precisa de ${n * spinCost()} coins.`, 'info'); return openShop(); }
    return toast(`Para ${n} giros você precisa de ${n * spinCost()} coins.`, 'info');
  }
  lastMulti = n;
  beginSpinUI();
  try {
    const r = await api('/api/spin/multi', { method: 'POST', body: { count: n, room: Rooms.cur } });
    setTokens(r.tokens);
    $('#spinMsg').textContent = `Girando ${r.count} vezes... boa sorte!`;
    const best = r.results.find(x => x.prize.big) || r.results.find(x => !x.prize.is_loss) || r.results[0];
    await playSpin(r.wheel, r.legendary, best.prize.id);
    endSpinUI();
    wheel.mode = best.prize.is_loss ? 'lose' : 'win';
    if (best.prize.big) { Music.duck(0, .15); await BigWin.show(best.prize.name); }
    showSummary(r.results, { title: `Resultado de ${r.count} giros`, again: n });
    setTimeout(() => Music.duck(1, 2.5), 1800);
  } catch (err) { await spinFailed(err); }
}

// resumo (giro múltiplo e giro automático)
function showSummary(results, { title, again = 0, note = '' }) {
  const won = results.filter(x => !x.prize.is_loss), lost = results.length - won.length;
  $('#multiTitle').textContent = title;
  $('#multiSub').textContent = won.length ? `Você ganhou ${won.length} ${won.length === 1 ? 'prêmio' : 'prêmios'}!` : 'Não foi dessa vez... a sorte pode estar no próximo!';
  $('#multiList').innerHTML = won.map(w => `<li class="mw${w.prize.big ? ' big' : ''}">
      <span class="mw-name">${ic('trophy')}<span><b>${esc(w.prize.name)}</b><small>${w.prize.coins ? `+${w.prize.coins} ${w.prize.coins === 1 ? 'coin' : 'coins'} já no seu saldo` : `Código do resgate <b>${esc(w.code)}</b>`}</small></span></span>
      ${w.redeem ? `<a class="btn sm cta ${w.redeem.channel}" href="${esc(w.redeem.url).replace(/"/g, '&quot;')}" target="_blank" rel="noopener" data-ch="${w.redeem.channel}" data-msg="${esc(w.redeem.message).replace(/"/g, '&quot;')}">Resgatar</a>` : ''}
    </li>`).join('') + (lost ? `<li class="mw lost"><span class="mw-name">${ic('frown')}<span><b>${lost}× Não foi dessa vez</b></span></span></li>` : '');
  $('#multiNote').textContent = note || (won.length ? 'Os prêmios também ficam no seu histórico, com o botão de resgate.' : '');
  const cost = again * spinCost(), can = again && me.tokens >= cost;
  $('#multiAgain').classList.toggle('hidden', !can);
  $('#multiAgain').textContent = `Girar x${again} de novo · ${cost} coins`;
  $('#multiAgain').dataset.n = again;
  $('#multiModal').classList.remove('hidden');
  if (won.length) { Sfx.win(); confetti(); } else Sfx.lose();
}
function closeSummary() { $('#multiModal').classList.add('hidden'); wheel.mode = 'idle'; load(); loadWinners(); }
$('#multiClose').onclick = $('#multiDone').onclick = closeSummary;
$('#multiAgain').onclick = () => { const n = Number($('#multiAgain').dataset.n); closeSummary(); spinMulti(n); };
$('#multiList').addEventListener('click', e => { const a = e.target.closest('a[data-msg]'); if (a && a.dataset.ch === 'telegram') copyMsg(a.dataset.msg); });
document.querySelectorAll('[data-multi]').forEach(b => b.onclick = () => spinMulti(Number(b.dataset.multi)));

// giro automático: gira sozinho (modo rápido) até completar, acabar os coins, sair um prêmio (se escolhido) ou o jogador parar
const Auto = { on: false, total: 0, done: 0, stopOnWin: true, results: [], pick: 25 };
function paintAutoModal() {
  document.querySelectorAll('[data-auto]').forEach(b => b.classList.toggle('active', Number(b.dataset.auto) === Auto.pick));
  const max = Math.floor(me.tokens / spinCost());
  $('#autoCost').textContent = `Cada giro custa ${spinCost()} ${spinCost() === 1 ? 'coin' : 'coins'}. Você tem ${me.tokens}: dá para ${max} ${max === 1 ? 'giro' : 'giros'}` + (Auto.pick > max ? ` (o automático para quando os coins acabarem).` : '.');
}
$('#autoBtn').onclick = () => {
  if (!me || wheel.spinning || Auto.on) return;
  if (me.tokens < spinCost()) return shopOn ? openShop() : toast('Você não tem coins para girar.', 'info');
  paintAutoModal(); $('#autoModal').classList.remove('hidden');
};
$('#autoClose').onclick = () => $('#autoModal').classList.add('hidden');
$('#autoCounts').onclick = e => { const b = e.target.closest('[data-auto]'); if (!b) return; Auto.pick = Number(b.dataset.auto); paintAutoModal(); };
$('#autoGo').onclick = () => { $('#autoModal').classList.add('hidden'); startAuto(Auto.pick, $('#autoStopWin').checked); };
$('#autoStop').onclick = () => { Auto.on = false; $('#autoStop').disabled = true; $('#autoStop').textContent = 'Parando...'; };
function paintAutoBar() {
  $('#autoCount').textContent = `${Auto.done} de ${Auto.total}`;
  $('#autoFill').style.width = (Auto.total ? Auto.done / Auto.total * 100 : 0) + '%';
}
async function startAuto(total, stopOnWin) {
  if (Auto.on || wheel.spinning) return;
  Object.assign(Auto, { on: true, total, done: 0, stopOnWin, results: [] });
  $('#autoStop').disabled = false; $('#autoStop').textContent = 'Parar';
  $('#autoBar').classList.remove('hidden'); $('#spinExtras').classList.add('hidden'); paintAutoBar();
  beginSpinUI();
  let why = '';
  while (Auto.on && Auto.done < Auto.total) {
    if (document.visibilityState === 'hidden') { why = 'Pausamos o giro automático porque você saiu da página.'; break; }
    if (me.tokens < spinCost()) { why = 'Seus coins acabaram.'; break; }
    let r;
    try { r = await api('/api/spin', { method: 'POST', body: { room: Rooms.cur } }); }
    catch (err) {
      const w = /Aguarde (\d+)s/.exec(err.message);
      if (err.status === 429 && w) { await sleep(Number(w[1]) * 1000 + 200); continue; }   // intervalo mínimo entre giros
      why = err.message; break;
    }
    setTokens(r.tokens);
    await playSpin(r.wheel, r.legendary, r.prize.id, true);
    Auto.done++; Auto.results.push(r); paintAutoBar();
    if (!r.prize.is_loss) {
      wheel.mode = 'win';
      if (r.prize.big) { Music.duck(0, .15); await BigWin.show(r.prize.name); Music.duck(.45, .5); }
      else { Sfx.win(); confetti(1500); toast(`Você ganhou ${r.prize.name}!`, 'trophy'); }
      if (Auto.stopOnWin) { why = 'Paramos porque você ganhou um prêmio.'; break; }
      await sleep(900);
    } else { wheel.mode = 'lose'; await sleep(350); }
    wheel.mode = 'spinning';
  }
  if (!why && !Auto.on) why = 'Você parou o giro automático.';
  Auto.on = false;
  $('#autoBar').classList.add('hidden'); $('#spinExtras').classList.remove('hidden');
  endSpinUI();
  setTimeout(() => Music.duck(1, 2.5), 1500);
  if (Auto.results.length) showSummary(Auto.results, { title: `Giro automático: ${Auto.results.length} ${Auto.results.length === 1 ? 'giro' : 'giros'}`, note: why });
  else { $('#spinMsg').textContent = why; load(); }
}

function showResult(r) {
  const won = !r.prize.is_loss;
  wheel.mode = won ? 'win' : 'lose';
  lastRedeem = r.redeem;
  const card = $('#resultCard');
  card.className = 'result-card ' + (won ? 'win' : 'lose');
  $('#resIcon').innerHTML = ic(won ? 'trophy' : 'frown');
  $('#resKicker').textContent = won ? 'PARABÉNS, VOCÊ GANHOU' : 'NÃO FOI DESSA VEZ';
  $('#resTitle').textContent = won ? r.prize.name : 'Quase lá!';
  const coins = won && r.prize.coins;   // prêmio em coins: já entrou no saldo
  $('#resText').textContent = won
    ? (coins ? `Os ${coins} ${coins === 1 ? 'coin já está' : 'coins já estão'} no seu saldo. Agora você tem ${r.tokens}.`
      : r.redeem ? 'Clique no botão abaixo e fale com a gente para resgatar seu prêmio.' : 'O organizador vai entrar em contato para a entrega do seu prêmio.')
    : (r.tokens > 0 ? `Você ainda tem ${r.tokens} ${r.tokens === 1 ? 'coin' : 'coins'}. A sorte pode estar no próximo giro!` : shopOn ? 'Compre mais coins e tente de novo.' : 'Participe das brincadeiras da plataforma para ganhar mais coins.');

  $('#resCode').classList.toggle('hidden', !won || !r.code);
  if (won && r.code) $('#resCode').innerHTML = `Código do resgate <b>${esc(r.code)}</b>`;

  const cta = $('#resCta');
  cta.classList.toggle('hidden', !(won && r.redeem));
  $('#resCtaNote').classList.add('hidden');
  if (won && r.redeem) {
    cta.href = r.redeem.url;
    cta.innerHTML = ctaLabel(r.redeem);
    cta.className = 'btn cta block lg ' + r.redeem.channel;
  }
  $('#resAgain').classList.toggle('hidden', r.tokens < spinCost());
  $('#resAgain').className = 'btn block ' + (won ? 'ghost' : 'primary');
  $('#resAgain').textContent = `Girar de novo · ${r.tokens} ${r.tokens === 1 ? 'coin' : 'coins'}`;
  $('#resultModal').classList.remove('hidden');

  if (won) { Sfx.win(); confetti(); setTimeout(() => confetti(3000), 1200); }
  else Sfx.lose();
}

$('#resCta').onclick = async () => {
  if (lastRedeem?.channel === 'telegram' && await copyMsg(lastRedeem.message)) {
    $('#resCtaNote').textContent = 'Mensagem copiada. Cole no chat do Telegram e envie.';
    $('#resCtaNote').classList.remove('hidden');
  }
};

function closeResult() { $('#resultModal').classList.add('hidden'); wheel.mode = 'idle'; load(); loadWinners(); }
$('#resClose').onclick = closeResult;
$('#resAgain').onclick = async () => { closeResult(); await load(); spin(); };

$('#spinBtn').onclick = spin;
$('#hubBtn').onclick = spin;
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && me && !$('#gameView').classList.contains('hidden') && $('#resultModal').classList.contains('hidden')
      && !['INPUT', 'BUTTON', 'A'].includes(document.activeElement.tagName)) { e.preventDefault(); spin(); }
});

// atualiza tokens e ganhadores periodicamente (quando o admin adiciona tokens)
setInterval(() => {
  if (document.visibilityState !== 'visible' || wheel.spinning || Auto.on || !$('#bigWin').classList.contains('hidden') || !$('#resultModal').classList.contains('hidden') || !$('#multiModal').classList.contains('hidden')) return;
  if (me) { load(); loadConfig(); }
  loadWinners();
}, 15000);

// ---------- loja de tokens ----------
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ORDER_STATUS = { pending: ['aguardando pagamento', 'wait'], claimed: ['conferindo', 'info'], paid: ['pago', 'ok'], rejected: ['não confirmado', 'bad'], canceled: ['cancelado', 'muted'], expired: ['expirado', 'muted'] };
let shopData = null, currentOrder = null, pollTimer = null;

function shopView(v) { ['shopList', 'shopPay', 'shopDone'].forEach(id => $('#' + id).classList.toggle('hidden', id !== v)); }

async function openShop() {
  Sfx.init();
  try { shopData = await api('/api/shop'); } catch (err) { return toast(err.message); }
  if (!shopData.enabled) { shopOn = false; show(); return toast('A loja está fechada no momento.', 'info'); }
  const unit = shopData.tokenPriceCents;
  // âncora: o preço normal fica sempre visível como referência
  $('#anchorRef').innerHTML = unit ? `${ic('coin', 'coin')} Preço normal: <b>1 coin = ${brl(unit)}</b>` : '';
  $('#pkgGrid').innerHTML = shopData.packages.map(p => {
    const disc = p.save_cents > 0;
    const badge = p.highlight ? '<span class="pkg-badge">MAIS VENDIDO</span>'
      : p.best ? '<span class="pkg-badge best">MELHOR VALOR</span>'
      : p.label ? `<span class="pkg-badge soft">${esc(p.label.toUpperCase())}</span>` : '';
    return `<button class="pkg ${p.highlight ? 'hot' : ''} ${p.best ? 'best' : ''}" data-id="${p.id}">
      ${badge}
      ${disc ? `<span class="pkg-off">-${p.off_pct}%</span>` : ''}
      <span class="pkg-left">${ic('coin', 'coin-lg')}
      <span class="pkg-qty"><b class="pkg-tokens">${p.tokens}</b><span class="pkg-unit">${p.tokens === 1 ? 'coin' : 'coins'}</span></span></span>
      <span class="pkg-right">
      <span class="pkg-prices">
        ${disc ? `<small class="pkg-old">De ${brl(p.full_cents)}</small>` : '<small class="pkg-old none">Preço normal</small>'}
        <span class="pkg-price">${disc ? '<small>por</small> ' : ''}${brl(p.price_cents)}</span>
      </span>
      ${disc ? `<span class="pkg-save">Você economiza ${brl(p.save_cents)}</span>` : `<span class="pkg-each">${brl(p.price_cents / p.tokens)} por coin</span>`}
      ${p.free_coins > 0 ? `<span class="pkg-free">≈ +${p.free_coins} coins grátis</span>` : ''}
      ${disc ? `<span class="pkg-each">${brl(p.price_cents / p.tokens)} por coin <s>${brl(unit)}</s></span>` : ''}
      </span>
    </button>`;
  }).join('') || '<p class="muted center">Nenhum pacote disponível agora.</p>';
  // compra de quantidade livre, pelo valor do token
  const c = shopData.custom;
  $('#customBuy').classList.toggle('hidden', !c);
  if (c) {
    $('#unitPrice').textContent = `preço normal · 1 coin = ${brl(unit)}`;
    $('#customRange').textContent = `De ${c.min} a ${c.max} coins.`;
    const q = $('#customQty'); q.min = c.min; q.max = c.max;
    if (!q.value) q.value = c.min;
    paintCustom();
  }
  renderShopOrders();
  shopView('shopList');
  $('#shopModal').classList.remove('hidden');
}

function renderShopOrders() {
  const list = shopData?.orders || [];
  $('#shopOrdersBox').classList.toggle('hidden', !list.length);
  // pedido em aberto aparece já de cara, para o jogador retomar o pagamento
  $('#shopOrdersBox').open = list.some(o => ['pending', 'claimed'].includes(o.status));
  $('#shopOrders').innerHTML = list.map(o => { const [t, c] = ORDER_STATUS[o.status] || [o.status, 'muted'];
    return `<li><div class="row-main">${ic('coin', 'coin')}<div><span class="title">${o.tokens} coins · ${brl(o.amount_cents)}</span>
      <small>${fmtDate(o.created_at)}</small></div></div>
      ${['pending', 'claimed'].includes(o.status) ? `<button class="btn sm primary" data-open="${o.code}">Ver Pix</button>` : `<span class="tag ${c}">${t}</span>`}</li>`; }).join('');
}

function showOrder(o) {
  currentOrder = o;
  if (o.status === 'paid') return orderPaid(o);
  shopView('shopPay');
  $('#payAmount').textContent = brl(o.amount_cents);
  $('#payTokens').textContent = ` · ${o.tokens} coins`;
  if (o.qr) $('#payQr').src = o.qr;
  $('#payCode').value = o.pix_code || '';
  $('#payRef').textContent = o.code;
  const manual = o.method === 'manual';
  $('#payStep3').innerHTML = manual
    ? 'Depois de pagar, toque em <b>Já paguei</b>. Seus coins são liberados assim que o pagamento for conferido.'
    : 'Pronto! Os coins caem sozinhos em alguns segundos, pode deixar esta tela aberta.';
  $('#payClaim').classList.toggle('hidden', !(manual && o.status === 'pending'));
  $('#payCancel').classList.toggle('hidden', o.status !== 'pending');   // só antes de avisar que pagou
  const msg = { pending: manual ? '' : '<span class="spinner"></span> Aguardando pagamento...',
    claimed: '<span class="spinner"></span> Recebemos seu aviso! Estamos conferindo o pagamento.',
    expired: 'Este Pix expirou. Volte e gere um novo.', rejected: 'Pagamento não confirmado. Se você pagou, fale com o suporte.', canceled: 'Pedido cancelado.' };
  $('#payStatus').innerHTML = msg[o.status] || '';
  startPolling();
}

function startPolling() {
  clearInterval(pollTimer);
  if (!currentOrder || !['pending', 'claimed'].includes(currentOrder.status)) return;
  const every = currentOrder.method === 'mercadopago' ? 4000 : 10000;
  pollTimer = setInterval(async () => {
    if ($('#shopModal').classList.contains('hidden') || document.visibilityState !== 'visible') return;
    try {
      const o = await api('/api/shop/orders/' + currentOrder.code);
      if (o.status !== currentOrder.status) showOrder(o);
    } catch {}
  }, every);
}

function orderPaid(o) {
  clearInterval(pollTimer);
  shopView('shopDone');
  $('#doneTitle').textContent = `+${o.tokens} coins!`;
  Sfx.win(); confetti();
  load();
}

$('#pkgGrid').onclick = async e => {
  const btn = e.target.closest('.pkg'); if (!btn) return;
  btn.disabled = true;
  try { showOrder(await api('/api/shop/orders', { method: 'POST', body: { package_id: Number(btn.dataset.id) } })); }
  catch (err) { toast(err.message); }
  btn.disabled = false;
};
function customQty() {
  const c = shopData?.custom, n = parseInt($('#customQty').value, 10);
  return c && Number.isInteger(n) ? Math.min(c.max, Math.max(c.min, n)) : null;
}
function paintCustom() {
  const n = parseInt($('#customQty').value, 10), c = shopData.custom;
  const ok = Number.isInteger(n) && n >= c.min && n <= c.max;
  const total = ok ? n * shopData.tokenPriceCents : 0;
  $('#customTotal').textContent = ok ? brl(total) : '';
  $('#customGo').disabled = !ok;
  // ancoragem: se um pacote dá mais coins pelo mesmo preço ou menos, sugere o pacote
  const better = ok && shopData.packages
    .filter(p => p.tokens >= n && p.price_cents <= total)
    .sort((a, b) => b.tokens - a.tokens || a.price_cents - b.price_cents)[0];
  const up = $('#upsell');
  up.classList.toggle('hidden', !better);
  if (better) {
    const extra = better.tokens - n, diff = total - better.price_cents;
    up.dataset.id = better.id;
    const html = `${ic('sparkles')}<span>Melhor negócio: leve <b>${better.tokens} coins por ${brl(better.price_cents)}</b>` +
      (extra > 0 ? ` (+${extra} coins` + (diff > 0 ? ` e ${brl(diff)} a menos)` : ')') : diff > 0 ? ` (${brl(diff)} a menos)` : '') + '</span>';
    // só redesenha se mudou (redesenhar durante o clique faria o navegador perder o clique)
    if (up.dataset.html !== html) { up.dataset.html = html; up.innerHTML = html; }
  }
}
$('#upsell').onmousedown = e => e.preventDefault(); // não tira o foco do campo
$('#upsell').onclick = () => document.querySelector(`.pkg[data-id="${$('#upsell').dataset.id}"]`)?.click();
$('#customQty').oninput = paintCustom;
$('#customQty').onblur = () => { const n = customQty(); if (n) $('#customQty').value = n; paintCustom(); };
document.querySelectorAll('.qty-btn').forEach(b => b.onclick = () => {
  const n = (parseInt($('#customQty').value, 10) || 0) + Number(b.dataset.step) * (shopData.custom.max >= 50 ? 5 : 1);
  $('#customQty').value = Math.min(shopData.custom.max, Math.max(shopData.custom.min, n)); paintCustom();
});
$('#customGo').onclick = async () => {
  const n = customQty(); if (!n) return;
  $('#customGo').disabled = true;
  try { showOrder(await api('/api/shop/orders', { method: 'POST', body: { quantity: n } })); }
  catch (err) { toast(err.message); }
  $('#customGo').disabled = false;
};

$('#shopOrders').onclick = async e => {
  const b = e.target.closest('[data-open]'); if (!b) return;
  try { showOrder(await api('/api/shop/orders/' + b.dataset.open)); } catch (err) { toast(err.message); }
};
$('#payCopy').onclick = async () => {
  try { await navigator.clipboard.writeText($('#payCode').value); } catch { $('#payCode').select(); document.execCommand('copy'); }
  $('#payCopy').textContent = 'Copiado!'; setTimeout(() => $('#payCopy').textContent = 'Copiar', 1500);
};
$('#payClaim').onclick = async () => {
  await api(`/api/shop/orders/${currentOrder.code}/claim`, { method: 'POST' }).catch(() => {});
  showOrder({ ...currentOrder, status: 'claimed' });
};
$('#payBack').onclick = () => { clearInterval(pollTimer); openShop(); };
$('#payCancel').onclick = async () => {
  if (!confirm('Cancelar este pedido? Se você já pagou, não cancele: toque em "Já paguei".')) return;
  try { await api(`/api/shop/orders/${currentOrder.code}/cancel`, { method: 'POST' }); clearInterval(pollTimer); toast('Pedido cancelado.', 'info'); openShop(); }
  catch (err) { toast(err.message); }
};
function closeShop() { clearInterval(pollTimer); $('#shopModal').classList.add('hidden'); load(); }
$('#shopClose').onclick = closeShop;
$('#doneSpin').onclick = async () => { clearInterval(pollTimer); $('#shopModal').classList.add('hidden'); await load(); spin(); };
// clicar no saldo abre a loja
$('#balanceBtn').onclick = () => shopOn ? openShop() : toast('A compra de coins ainda não está disponível.', 'info');
$('#buyBtn2').onclick = openShop;

// ---------- anúncios (popup do admin) ----------
// Aparecem ao abrir/recarregar a página e logo depois do login.
let annQueue = [], annIndex = 0;
async function showAnnouncements() {
  let list;
  try { list = await api('/api/announcements'); } catch { return; }
  // "uma vez por jogador": lembra neste navegador qual versão já foi vista
  annQueue = list.filter(a => a.frequency !== 'once' || !store.get(`ann_${a.id}_v${a.version}`));
  annIndex = 0;
  if (annQueue.length) paintAnnouncement();
}
function paintAnnouncement() {
  const a = annQueue[annIndex], body = $('#annBody');
  stopAnnouncementMedia(body);
  renderAnnouncement(body, a.blocks, { onAction: annAction });
  if (a.frequency === 'once') store.set(`ann_${a.id}_v${a.version}`, '1');
  const many = annQueue.length > 1;
  $('#annFoot').classList.toggle('hidden', !many);
  $('#annCount').textContent = many ? `${annIndex + 1} de ${annQueue.length}` : '';
  $('#annNext').textContent = annIndex < annQueue.length - 1 ? 'Próximo' : 'Fechar';
  $('#annModal').classList.remove('hidden');
  body.parentElement.scrollTop = 0;
  if (a.autoplay) {
    const m = body.querySelector('audio, video');
    // o navegador pode bloquear som automático antes de qualquer toque; aí o jogador toca no play
    if (m) m.play().catch(() => m.classList.add('ann-needs-tap'));
  }
}
function annNext() {
  if (annIndex < annQueue.length - 1) { annIndex++; paintAnnouncement(); }
  else closeAnnouncements();
}
function closeAnnouncements() { stopAnnouncementMedia($('#annBody')); $('#annModal').classList.add('hidden'); }
function annAction(action) {
  if (action === 'close') return annNext();
  if (action === 'shop') {
    closeAnnouncements();
    if (!me) return toast('Entre na sua conta para comprar coins.', 'info');
    return shopOn ? openShop() : toast('A compra de coins ainda não está disponível.', 'info');
  }
}
$('#annNext').onclick = annNext;
$('#annClose').onclick = closeAnnouncements;

// ---------- bônus de boas-vindas ----------
function paintWelcomeOffer() {
  const w = welcomeCfg;
  $('#welcomePill').classList.toggle('hidden', !w);
  $('#welcomeNote').classList.toggle('hidden', !w);
  if (!w) return;
  $('#welcomeAmt').textContent = `${w.amount} coins`;
  $('#welcomeNoteText').innerHTML = `Crie sua conta e ganhe <b>${w.amount} coins</b> de bônus` + (w.onApproval ? ' assim que ela for aprovada.' : '!');
}
function paintWelcomeStatus() {
  const w = me?.welcome;
  $('#verifyBonus').classList.toggle('hidden', !(w && w.status === 'pending'));
  if (w && w.status === 'pending') $('#verifyBonus').textContent = ` Seu bônus de ${w.amount} coins será liberado na aprovação.`;
  // comemora uma vez quando o bônus é creditado
  const key = 'welcome_seen_' + me?.id;
  if (w && w.status === 'given' && !store.get(key)) {
    store.set(key, '1');
    setTimeout(() => { toast(`Bônus de boas-vindas: +${w.amount} coins na sua conta!`, 'gift'); Sfx.win(); confetti(3000); }, 600);
  }
}

// ---------- caixa de presente ----------
let giftNow = null, giftTimerId = null;
async function checkGift() {
  if (!me || document.visibilityState !== 'visible' || !$('#giftModal').classList.contains('hidden')) return;
  try {
    const r = await api('/api/gift');
    giftNow = r.gift;
  } catch { giftNow = null; }
  paintGift();
}
function paintGift() {
  const show = !!giftNow && !!me;
  const el = $('#giftFloat');
  if (show && el.classList.contains('hidden')) { el.classList.remove('hidden'); Sfx.init(); Sfx.start(); }
  if (!show) el.classList.add('hidden');
  clearInterval(giftTimerId);
  if (!show) return;
  const end = new Date(giftNow.expires_at.replace(' ', 'T') + 'Z').getTime();
  const tick = () => {
    const s = Math.max(0, Math.round((end - Date.now()) / 1000));
    $('#giftTimer').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (!s) { giftNow = null; paintGift(); }
  };
  tick(); giftTimerId = setInterval(tick, 1000);
}
async function openGift() {
  if (!giftNow) return;
  const id = giftNow.id;
  giftNow = null; paintGift();
  const big = $('#giftBig');
  big.classList.remove('open'); big.classList.add('shake');
  $('#giftReveal').classList.add('hidden'); $('#giftCoins').innerHTML = '';
  $('#giftModal').classList.remove('hidden');
  Sfx.init(); Sfx.start();
  let r;
  try { [r] = await Promise.all([api(`/api/gift/${id}/claim`, { method: 'POST' }), new Promise(ok => setTimeout(ok, 1100))]); }
  catch (err) { $('#giftModal').classList.add('hidden'); return toast(err.message, 'info'); }
  big.classList.remove('shake'); big.classList.add('open');
  // coins saltando da caixa
  $('#giftCoins').innerHTML = Array.from({ length: 14 }, (_, i) => {
    const x = Math.round((Math.random() - .5) * 320), y = -Math.round(120 + Math.random() * 160), d = (i * 0.03).toFixed(2);
    return `<svg class="gift-coin" style="--x:${x}px;--y:${y}px;animation-delay:${d}s"><use href="#i-coin"/></svg>`;
  }).join('');
  Sfx.win(); confetti(3500);
  setTimeout(() => {
    $('#giftAmount').textContent = `+${r.amount} ${r.amount === 1 ? 'coin' : 'coins'}!`;
    $('#giftReveal').classList.remove('hidden');
  }, 650);
  me.tokens = r.tokens; show();
}
$('#giftFloat').onclick = openGift;
$('#giftClose').onclick = () => $('#giftModal').classList.add('hidden');
$('#giftDone').onclick = () => { $('#giftModal').classList.add('hidden'); spin(); };
// procura caixa ao entrar e de tempos em tempos (o servidor decide se aparece)
setInterval(checkGift, 120000);

// ---------- suspense no fim do giro ----------
// começa na metade do giro e vai até o resultado: tom tenso crescendo + coração acelerando (~65 → ~170 bpm)
const Suspense = {
  timer: null, drone: null, progress: 0, active: false,
  start(ms) {
    this.active = true; this.progress = 0;
    document.body.classList.add('suspense');
    Music.duck(.06, .8);                       // a música quase some para o coração aparecer
    this.drone = Sfx.suspense(ms / 1000);
    // batida no ritmo da roleta: a velocidade dela é (1 − t)², então o intervalo vai de 0,28 s (girando rápido)
    // até 1,25 s (quase parando); cada batida fica mais pesada conforme ela freia
    const beat = () => {
      const t = Math.min(1, this.progress);
      Sfx.heartbeat(t);
      this.timer = setTimeout(beat, Math.min(1250, 280 / Math.max(0.05, 1 - t)));
    };
    beat();
  },
  stop(final = false) {
    clearTimeout(this.timer); this.timer = null;
    if (final && this.active) Sfx.heartbeat(1);   // a última batida, junto com a parada
    this.active = false;
    this.drone?.stop(); this.drone = null;
    document.body.classList.remove('suspense');
  },
};

// ---------- Roleta Lendária ----------
let eventState = { legendary: null }, legendTimerId = null;
// a Roleta Lendária substitui só a sala normal (a roleta de sempre)
const legendActive = () => !!eventState.legendary && Rooms.cur === 'normal';
const spinCost = () => (legendActive() ? eventState.legendary.cost : Rooms.cost());

// ---------- Salas: roletas com custos diferentes (a tela de escolha aparece quando há mais de uma) ----------
var Rooms = {
  list: [], cur: 'normal', chosen: false, tabsKey: '', titleHTML: null,
  multi() { return this.list.length > 1; },
  room() { return this.list.find(r => r.key === this.cur) || null; },
  cost() { return this.room()?.cost || 1; },
  prizes() { return this.room()?.prizes || null; },
  showLobby() { return this.multi() && !this.chosen; },
  busy() { return wheel.spinning || Auto.on || document.body.classList.contains('is-spinning'); },
  async load() {
    const list = await api('/api/rooms').catch(() => null);
    if (!list) return;
    this.list = list;
    if (!this.room() && !this.busy()) this.cur = 'normal';   // a sala foi desligada: volta para a roleta de sempre
  },
  enter(key) {
    if (this.busy() || !this.list.some(r => r.key === key)) return;
    const changed = key !== this.cur;
    this.cur = key; this.chosen = true;
    if (changed) { wheel.mode = 'idle'; wheel.setVariant(legendActive() ? 'legendary' : 'normal'); }
    show(); load(); scrollTo({ top: 0, behavior: 'smooth' });
  },
  back() { if (this.busy()) return; this.chosen = false; show(); load(); scrollTo({ top: 0 }); },   // (load: saldo e salas atualizados)
  label(r) { return `${r.cost} ${r.cost === 1 ? 'coin' : 'coins'}`; },
  // cartão da sala normal durante a Roleta Lendária
  view(r) { return r.key === 'normal' && eventState.legendary ? { ...r, cost: eventState.legendary.cost, tag: 'Roleta Lendária no ar', prizes: eventState.legendary.prizes } : r; },
  paint() {
    const multi = this.multi(), room = this.room();
    document.body.classList.toggle('rooms-on', multi);
    $('#roomBar').classList.toggle('hidden', !multi);
    $('#roomBadge').classList.toggle('hidden', !multi);
    $('#stageEyebrow').classList.toggle('hidden', multi);
    $('#nextRoom').classList.toggle('hidden', !multi);
    if (this.titleHTML === null) this.titleHTML = $('#stageTitle').innerHTML;
    if (!multi || !room) { $('#stageTitle').innerHTML = this.titleHTML; $('#prizeChipsTitle').textContent = 'Prêmios em jogo'; return; }
    document.body.style.setProperty('--rc', room.color);
    const busy = this.busy();
    const key = this.list.map(r => r.key + r.name + r.cost + r.color).join('|');
    if (key !== this.tabsKey) {
      this.tabsKey = key;
      $('#roomTabs').innerHTML = this.list.map(r => `<button class="room-tab" type="button" role="tab" data-room="${r.key}" style="--c:${r.color}"><i></i>${esc(r.name.replace(/^Sala\s+/i, ''))} <b>${r.cost}</b></button>`).join('');
    }
    document.querySelectorAll('.room-tab').forEach(t => { const on = t.dataset.room === this.cur; t.classList.toggle('on', on); t.setAttribute('aria-selected', on); t.disabled = busy && !on; });
    $('#roomBack').disabled = busy;
    const v = this.view(room);
    $('#roomBadge span').textContent = `${room.name} · ${this.label(v)}`;
    $('#stageTitle').innerHTML = legendActive() ? this.titleHTML
      : room.top ? `Nesta sala o prêmio máximo é <span class="rc-text">${esc(room.top)}</span>` : esc(room.name);
    $('#prizeChipsTitle').textContent = legendActive() ? 'Prêmios da Roleta Lendária' : `Prêmios da ${room.name}`;
    const i = this.list.indexOf(room), next = this.list[i + 1], prev = this.list[i - 1];
    const nr = next || prev;
    $('#nextRoom').classList.toggle('hidden', !nr);
    if (nr) {
      $('#nextRoom').style.setProperty('--nc', nr.color);
      $('#nextRoom').innerHTML = next
        ? `<div class="card-label">Próxima sala</div><p>Na <b>${esc(next.name)}</b> (${this.label(next)} por giro) ${next.top ? `o prêmio máximo é <b class="big">${esc(next.top)}</b>.` : 'os prêmios são maiores.'}</p><button class="btn block sm" type="button" data-room="${next.key}" ${busy ? 'disabled' : ''}>Ir para a ${esc(next.name)} →</button>`
        : `<div class="card-label">Você está na sala mais alta</div><p>Quer girar gastando menos? A <b>${esc(prev.name)}</b> custa ${this.label(prev)} por giro.</p><button class="btn block sm" type="button" data-room="${prev.key}" ${busy ? 'disabled' : ''}>← Ir para a ${esc(prev.name)}</button>`;
    }
    this.paintLobby();
  },
  paintLobby() {
    const tokens = me ? me.tokens : 0;
    $('#roomCards').innerHTML = this.list.map(r0 => {
      const r = this.view(r0), ps = r.prizes.length ? r.prizes : [{ color: r.color }];
      const seg = ps.map((p, i) => `${/^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#444'} ${i / ps.length * 100}% ${(i + 1) / ps.length * 100}%`).join(',');
      const short = tokens < r.cost;
      return `<button class="room${short ? ' locked' : ''}" type="button" data-room="${r.key}" style="--c:${r.color};--seg:${seg}">
        ${r.tag ? `<span class="room-tag">${esc(r.tag)}</span>` : ''}
        <span class="room-disc" aria-hidden="true"></span>
        <span class="room-name"><i></i>${esc(r.name)}</span>
        <span class="room-cost"><svg aria-hidden="true"><use href="#i-coin"/></svg><b>${r.cost}</b>${r.cost === 1 ? 'coin' : 'coins'} por giro</span>
        ${r0.top ? `<span class="room-top"><small>Prêmio máximo</small><b>${esc(r0.top)}</b></span>` : ''}
        ${r0.highlights.length ? `<span class="room-chips">${r0.highlights.map(h => `<span>${esc(h)}</span>`).join('')}</span>` : ''}
        <span class="room-go">${short ? `Faltam ${r.cost - tokens} coins` : 'Entrar na sala →'}</span>
      </button>`;
    }).join('');
  },
};
document.addEventListener('click', e => {
  const b = e.target.closest('#roomCards [data-room], #roomTabs [data-room], #nextRoom [data-room]');
  if (b && !b.disabled) Rooms.enter(b.dataset.room);
});
$('#roomBack').onclick = () => Rooms.back();

async function loadEvent() {
  let ev;
  try { ev = await api('/api/event'); } catch { return; }
  const was = eventState.legendary?.until, now = ev.legendary?.until;
  eventState = ev;
  if (was !== now) applyLegend();
  if (ev.theme !== undefined) Season.apply(ev.theme, [wheel, mini]);
}
function applyLegend() {
  const L = eventState.legendary;
  document.body.classList.toggle('legend-on', !!L);
  $('#legendBanner').classList.toggle('hidden', !L);
  mini.setVariant(L ? 'legendary' : 'normal');
  if (!wheel.spinning) wheel.setVariant(L && Rooms.cur === 'normal' ? 'legendary' : 'normal');
  clearInterval(legendTimerId);
  if (L) {
    const end = new Date(L.until).getTime();
    $('#legendSub').textContent = ` · prêmios maiores · ${L.cost} ${L.cost === 1 ? 'coin' : 'coins'} por giro`;
    const tick = () => {
      const s = Math.max(0, Math.round((end - Date.now()) / 1000));
      const txt = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      $('#legendTime').textContent = txt; $('#legendModalTime').textContent = txt;
      if (!s) { eventState.legendary = null; applyLegend(); }
    };
    tick(); legendTimerId = setInterval(tick, 1000);
    // alerta grande uma vez por evento
    const key = 'legend_seen_' + L.until;
    if (!store.get(key) && document.querySelectorAll('.modal:not(.hidden)').length === 0) {
      store.set(key, '1');
      $('#legendPrizes').innerHTML = L.prizes.filter(p => !p.is_loss).slice(0, 6)
        .map(p => `<span class="legend-prize" style="--c:${p.color}">${esc(p.name)}</span>`).join('');
      $('#legendGo').textContent = me ? 'Girar na Lendária' : 'Entrar para girar';
      $('#legendModal').classList.remove('hidden');
      Sfx.init(); Sfx.legend();
    }
  }
  if (me) show();                 // botão e custo mudam na hora
  if (!wheel.spinning) load();    // e os prêmios da roleta em seguida
}
$('#legendGo').onclick = () => {
  $('#legendModal').classList.add('hidden');
  if (me && Rooms.multi()) Rooms.enter('normal');
  if (me) { $('#wheelWrap').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  else document.querySelector('.auth-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
};
$('#legendClose').onclick = () => $('#legendModal').classList.add('hidden');
$('#legendBanner').onclick = () => (me && Rooms.multi() && Rooms.enter('normal'), me ? $('#wheelWrap') : document.querySelector('.auth-card'))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
setInterval(() => { if (document.visibilityState === 'visible') loadEvent(); }, 20000);

// ---------- menu do jogador ----------
function paintMenu() {
  $('#mInstall').classList.toggle('hidden', !Pwa.canInstall());
  $('#mPush').classList.toggle('hidden', !me || !(PushClient.supported() || PushClient.needsInstall()));
  $('#mVibrate').classList.toggle('hidden', !Haptics.supported);
  $('#mLimits').classList.toggle('hidden', !me);
  $('#mSoundSw').classList.toggle('on', !Sfx.muted);
  $('#mMusicSw').classList.toggle('on', Music.on && !Sfx.muted);
  $('#mVibrateSw').classList.toggle('on', Haptics.enabled);
  $('#menuDot').classList.toggle('hidden', !Pwa.canInstall());
  if (me && PushClient.supported()) PushClient.current().then(sub => {
    $('#mPushLabel').textContent = sub ? 'Notificações ativas' : 'Ativar notificações';
    $('#mPushSub').textContent = sub ? 'Toque para desativar' : 'Avisos da Roleta Lendária, bônus e compras';
    $('#mPush').dataset.on = sub ? '1' : '';
  }).catch(() => {});
}
function toggleMenu(open) {
  const show = open ?? $('#menuPanel').classList.contains('hidden');
  $('#menuPanel').classList.toggle('hidden', !show);
  $('#menuBtn').setAttribute('aria-expanded', String(show));
  if (show) paintMenu();
}
$('#menuBtn').onclick = e => { e.stopPropagation(); toggleMenu(); };
document.addEventListener('click', e => { if (!e.target.closest('.menu-wrap')) toggleMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') toggleMenu(false); });
document.addEventListener('pwa-change', paintMenu);

async function installApp() {
  toggleMenu(false);
  const r = await Pwa.install();
  if (r === 'ios') $('#iosModal').classList.remove('hidden');
  else if (r === 'installed') toast('App instalado! Procure o Giro Premiado na sua tela inicial.', 'download');
  paintMenu();
}
$('#mInstall').onclick = installApp;
$('#iosClose').onclick = $('#iosOk').onclick = () => $('#iosModal').classList.add('hidden');

async function togglePush() {
  toggleMenu(false);
  try {
    if ($('#mPush').dataset.on) { await PushClient.disable(); toast('Notificações desativadas.', 'bell'); }
    else { await PushClient.enable(); toast('Pronto! Você será avisado da Roleta Lendária, bônus e compras.', 'bell'); }
  } catch (err) { toast(err.message, 'info'); }
  paintMenu();
}
$('#mPush').onclick = togglePush;
$('#mSound').onclick = toggleMute;
$('#mMusic').onclick = () => {
  if (Sfx.muted) { toggleMute(); if (!Music.on) Music.toggle(); }   // som estava todo desligado: liga com a música
  else Music.toggle();
  paintMenu();
};
$('#mVibrate').onclick = () => {
  Haptics.enabled = !Haptics.enabled;
  try { localStorage.setItem('vibrate', Haptics.enabled ? '1' : '0'); } catch {}
  if (Haptics.enabled) Haptics.buzz([40]);
  paintMenu();
};

// ---------- limite de gastos ----------
const reais = c => (c / 100).toFixed(2).replace('.', ',');
async function openLimits() {
  toggleMenu(false);
  let st;
  try { st = await api('/api/limits'); } catch (err) { return toast(err.message, 'info'); }
  paintLimits(st);
  $('#limitsMsg').textContent = '';
  $('#limitsModal').classList.remove('hidden');
}
function paintLimits(st) {
  $('#limDay').value = st.day ? reais(st.day) : '';
  $('#limMonth').value = st.month ? reais(st.month) : '';
  const row = (label, used, lim) => {
    const pct = lim ? Math.min(100, Math.round(used / lim * 100)) : 0;
    return `<div class="lu-row"><div class="lu-top"><span>${label}</span><span><b>R$ ${reais(used)}</b>${lim ? ` de R$ ${reais(lim)}` : ' · sem limite'}</span></div>
      ${lim ? `<div class="lu-bar"><i style="width:${pct}%" class="${pct >= 90 ? 'hot' : ''}"></i></div>` : ''}</div>`;
  };
  $('#limitUsage').innerHTML = row('Gasto hoje', st.spent.day, st.day) + row('Gasto este mês', st.spent.month, st.month);
  const n = st.next;
  $('#limitNext').classList.toggle('hidden', !n);
  if (n) {
    const when = new Date(n.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    const fmt = v => (v === -1 ? 'sem limite' : `R$ ${reais(v)}`);
    const parts = [n.day !== null && `diário → ${fmt(n.day)}`, n.month !== null && `mensal → ${fmt(n.month)}`].filter(Boolean).join(' · ');
    $('#limitNext').innerHTML = `${ic('clock')}<span>Mudança agendada: ${parts}. Vale a partir de <b>${when}</b>.</span>`;
  }
}
$('#mLimits').onclick = openLimits;
$('#limitsClose').onclick = () => $('#limitsModal').classList.add('hidden');
$('#limitsForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const st = await api('/api/limits', { method: 'PUT', body: { day: $('#limDay').value, month: $('#limMonth').value } });
    paintLimits(st);
    $('#limitsMsg').className = 'msg ok';
    $('#limitsMsg').textContent = st.scheduled.length && !st.applied.length ? 'Combinado: o aumento vale daqui a 24 horas.'
      : st.scheduled.length ? 'Salvo! O que ficou mais restrito já vale; o aumento vale daqui a 24 horas.'
      : st.applied.length ? 'Salvo! O novo limite já está valendo.' : 'Nada mudou.';
  } catch (err) { $('#limitsMsg').className = 'msg err'; $('#limitsMsg').textContent = err.message; }
};

// ---------- convites discretos: instalar o app e ativar notificações (uma vez por aparelho) ----------
function maybeNudge() {
  if (!me || document.querySelectorAll('.modal:not(.hidden)').length) return;
  const mobile = matchMedia('(max-width: 820px)').matches;
  let n = null;
  if (PushClient.supported() && Notification.permission === 'default' && !store.get('nudge_push'))
    n = { key: 'nudge_push', icon: 'bell', title: 'Quer ser avisado?', text: 'Receba um alerta quando a Roleta Lendária aparecer.', yes: 'Ativar', go: togglePush };
  else if (mobile && Pwa.canInstall() && !store.get('nudge_install'))
    n = { key: 'nudge_install', icon: 'download', title: 'Instale o Giro Premiado', text: 'Abra direto da tela inicial, em tela cheia.', yes: 'Instalar', go: installApp };
  if (!n) return;
  store.set(n.key, '1');
  $('#nudgeIcon').innerHTML = `<use href="#i-${n.icon}"/>`;
  $('#nudgeTitle').textContent = n.title; $('#nudgeText').textContent = n.text; $('#nudgeYes').textContent = n.yes;
  $('#nudgeYes').onclick = () => { $('#nudge').classList.add('hidden'); n.go(); };
  $('#nudge').classList.remove('hidden');
}
$('#nudgeNo').onclick = () => $('#nudge').classList.add('hidden');

// mostra o campo "ID da plataforma" só quando ativado no admin
async function loadConfig() {
  try {
    const c = await api('/api/config');
    $('#pidField').classList.toggle('hidden', !c.platformId);
    shopOn = !!c.shop;
    welcomeCfg = c.welcome;
    paintWelcomeOffer();
    Season.apply(c.theme, [wheel, mini]);
    Support?.setup(c.support);
    if (me) show();
    $('#registerForm').platform_id.required = c.platformId;
  } catch {}
}

loadConfig();
loadEvent().then(load).then(captureRef).then(showAnnouncements).then(() => { setTimeout(checkGift, 4000); setTimeout(maybeNudge, 9000); paintMenu(); });
loadWinners();

// ---------- suporte pelo site ----------
// botão flutuante (lado/distância/tamanho vêm do admin) e conversa com a equipe; visitante informa nome e contato
var Support = (() => {
  let cfg = null, isOpen = false, thread = null, msgs = [], last = 0, who = null, timer = null, busy = false, unread = 0;
  const fab = $('#supFab'), panel = $('#supPanel');
  const identity = () => (me ? 'u' + me.id : 'g');
  const time = at => { const d = new Date(String(at).replace(' ', 'T') + 'Z'); return isNaN(d) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
  function place() {
    if (!cfg) return;
    const gift = !$('#giftFloat').classList.contains('hidden') && cfg.side === 'right';   // o presente fica no canto direito: sobe o botão
    const y = cfg.y + (gift ? 110 : 0);
    fab.style.setProperty('--sup-x', cfg.x + 'px'); fab.style.setProperty('--sup-y', y + 'px'); fab.style.setProperty('--sup-size', cfg.size + 'px');
    fab.classList.toggle('left', cfg.side === 'left'); fab.classList.toggle('right', cfg.side !== 'left');
    panel.style.setProperty('--sup-px', Math.max(12, cfg.x) + 'px'); panel.style.setProperty('--sup-py', (y + cfg.size + 14) + 'px');
    panel.classList.toggle('left', cfg.side === 'left'); panel.classList.toggle('right', cfg.side !== 'left');
  }
  function paintBadge() { $('#supBadge').textContent = unread > 9 ? '9+' : unread; $('#supBadge').classList.toggle('hidden', !unread || isOpen); }
  function paint() {
    const box = $('#supMsgs'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const greet = `<div class="sup-b admin">${esc(cfg.greeting)}</div>`;
    box.innerHTML = greet + msgs.map(m => `<div class="sup-b ${m.from}${m.pending ? ' pending' : ''}">${esc(m.body)}<small>${m.pending ? 'enviando…' : time(m.at)}</small></div>`).join('')
      + (thread?.status === 'closed' ? '<p class="sup-note">Atendimento encerrado. Precisa de mais alguma coisa? É só escrever 🙂</p>' : '')
      + (msgs.length && msgs[msgs.length - 1].from === 'user' && !msgs[msgs.length - 1].pending ? '<p class="sup-note">Recebemos sua mensagem. Responderemos por aqui mesmo.</p>' : '');
    if (atEnd || !box.dataset.ready) { box.scrollTop = box.scrollHeight; box.dataset.ready = '1'; }
    $('#supGuest').classList.toggle('hidden', !!me || !!thread);
  }
  async function poll() {
    if (!cfg?.enabled || busy) return;
    const id = identity();
    if (id !== who) { who = id; thread = null; msgs = []; last = 0; unread = 0; $('#supMsgs').dataset.ready = ''; }
    try {
      const r = await api(`/api/support?after=${last}${isOpen ? '&seen=1' : ''}`);
      if (who !== id) return;
      thread = r.thread;
      for (const m of r.messages) if (!msgs.some(x => x.id === m.id)) msgs.push(m);
      if (r.messages.length) last = r.messages[r.messages.length - 1].id;
      const before = unread; unread = isOpen ? 0 : r.unread;
      if (unread > before && !isOpen) { try { Sfx.init(); Sfx.tick?.(); } catch {} }
      paintBadge(); if (isOpen) paint();
    } catch {}
  }
  function schedule() {
    clearTimeout(timer);
    if (!cfg?.enabled) return;
    // conversa aberta: confere a cada 4 s; fechada: a cada 25 s (só para o aviso de resposta nova)
    timer = setTimeout(() => { if (document.visibilityState === 'visible' && (isOpen || thread || me)) poll().finally(schedule); else schedule(); }, isOpen ? 4000 : 25000);
  }
  function open() {
    if (!cfg?.enabled) return toast('O suporte está indisponível no momento.', 'info');
    isOpen = true; panel.classList.remove('hidden'); fab.classList.add('is-open'); fab.setAttribute('aria-expanded', 'true');
    $('#supTitle').textContent = cfg.title; paint(); paintBadge(); poll(); schedule();
    setTimeout(() => (!me && !thread ? $('#supForm').name : $('#supBody')).focus({ preventScroll: true }), 50);
  }
  function close() { isOpen = false; panel.classList.add('hidden'); fab.classList.remove('is-open'); fab.setAttribute('aria-expanded', 'false'); paintBadge(); schedule(); }
  async function send(e) {
    e.preventDefault();
    const f = $('#supForm'), body = f.body.value.trim(), err = $('#supErr');
    err.classList.add('hidden');
    if (!body) return f.body.focus();
    const payload = { body };
    if (!me && !thread) { payload.name = f.name.value.trim(); payload.contact = f.contact.value.trim(); }
    const temp = { id: 'p' + Date.now(), from: 'user', body, pending: true }; msgs.push(temp);
    f.body.value = ''; autosize(); paint(); $('#supMsgs').scrollTop = 1e9;
    busy = true; f.querySelector('.sup-send').disabled = true;
    try {
      const r = await api('/api/support/messages', { method: 'POST', body: payload });
      msgs = msgs.filter(m => m !== temp);
      thread = r.thread; for (const m of r.messages) if (!msgs.some(x => x.id === m.id)) msgs.push(m);
      if (r.messages.length) last = Math.max(last, r.messages[r.messages.length - 1].id);
      who = identity();
    } catch (er) {
      msgs = msgs.filter(m => m !== temp); f.body.value = body; autosize();
      err.textContent = er.message; err.classList.remove('hidden');
    } finally { busy = false; f.querySelector('.sup-send').disabled = false; paint(); $('#supMsgs').scrollTop = 1e9; }
  }
  function autosize() { const t = $('#supBody'); t.style.height = 'auto'; t.style.height = Math.min(120, t.scrollHeight + 2) + 'px'; }
  fab.onclick = () => (isOpen ? close() : open());
  $('#supClose').onclick = close;
  $('#supForm').onsubmit = send;
  $('#supBody').addEventListener('input', autosize);
  $('#supBody').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); $('#supForm').requestSubmit(); } });
  addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen) close(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && cfg?.enabled) poll(); });
  new MutationObserver(place).observe($('#giftFloat'), { attributes: true, attributeFilter: ['class'] });
  return {
    setup(c) {
      cfg = c || null;
      const on = !!cfg?.enabled;
      fab.classList.toggle('hidden', !on); $('#mSupport').classList.toggle('hidden', !on);
      if (!on) { close(); clearTimeout(timer); return; }
      place(); poll(); schedule();
      const q = new URLSearchParams(location.search);
      if (q.has('suporte')) { q.delete('suporte'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '')); open(); }
    },
    check() { if (cfg?.enabled && identity() !== who) { poll(); schedule(); } },
    open,
  };
})();
