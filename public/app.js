const $ = s => document.querySelector(s);
let me = null;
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

function esc(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }
function fmtDate(s) { return new Date(s.replace(' ', 'T') + 'Z').toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); }
function ago(s) {
  const m = Math.round((Date.now() - new Date(s.replace(' ', 'T') + 'Z')) / 60000);
  if (m < 1) return 'agora'; if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60); return h < 24 ? `há ${h} h` : `há ${Math.round(h / 24)} d`;
}

// ---------- som ----------
function paintMute() { $('#muteBtn').textContent = Sfx.muted ? '🔇' : '🔊'; }
$('#muteBtn').onclick = () => {
  Sfx.muted = !Sfx.muted; Sfx.init();
  try { localStorage.setItem('muted', Sfx.muted ? '1' : '0'); } catch {}
  paintMute();
};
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

$('#logoutBtn').onclick = async () => { await api('/api/logout', { method: 'POST' }); me = null; show(); };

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

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.add('hidden'), 5000);
}

const STATUS = { pending: '⏳ aguardando aprovação', counted: '✅ valeu!', review: '🔎 em análise', rejected: '❌ não aprovado' };

async function loadAffiliate() {
  let a;
  try { a = await api('/api/affiliate'); } catch { return; }
  $('#affCard').classList.toggle('hidden', a.mode === 'off');
  if (a.mode === 'off') return;

  const link = `${location.origin}/?ref=${a.code}`;
  $('#affLink').value = link;
  $('#affShare').href = 'https://wa.me/?text=' + encodeURIComponent(`🎡 Vem jogar no Giro Premiado comigo e concorrer a prêmios! Cadastre-se pelo meu link: ${link}`);

  $('#affBar').classList.toggle('hidden', a.mode !== 'bar');
  $('#affLevels').classList.toggle('hidden', a.mode !== 'percent');
  if (a.mode === 'bar') {
    $('#affLead').textContent = 'Cada amigo convidado e aprovado enche 1 casa da barra. Chegou num 🎁? Você ganha giros na hora! Ao completar 10, a barra recomeça.';
    $('#barCount').textContent = a.progress;
    $('#barCycles').textContent = a.cycles ? `🏅 ${a.cycles} barra(s) completa(s)` : '';
    $('#giftBar').innerHTML = a.bar.map((g, i) => {
      const cls = i < a.progress ? 'done' : i === a.progress ? 'next' : '';
      return `<div class="gift-step ${cls}" title="Convite ${i + 1}${g ? ` · ${g} giro(s)` : ''}">${g ? '🎁' : (i < a.progress ? '✓' : '')}${g ? `<small>+${g}</small>` : ''}</div>`;
    }).join('');
    const nextGift = a.bar.findIndex((g, i) => i >= a.progress && g > 0);
    $('#barNext').textContent = nextGift >= 0
      ? `Faltam ${nextGift - a.progress + 1} convite(s) para ganhar +${a.bar[nextGift]} giro(s)!`
      : 'Complete a barra para recomeçar e ganhar de novo!';
  } else {
    $('#affLead').textContent = 'Ganhe uma parte dos giros que seus convidados recebem — e também dos convidados deles, até 6 níveis!';
    $('#levelsBody').innerHTML = a.levels.map((p, i) => p > 0 ? `<tr><td>${i + 1}º</td><td>${String(p).replace('.', ',')}%</td><td>${a.levelCounts[i]}</td></tr>` : '').join('');
  }
  $('#affEarned').innerHTML = `Você já ganhou <b>${String(a.earned).replace('.', ',')}</b> giro(s) com convites` +
    (a.balance > 0 ? ` <span class="hint">(+${a.balance.toFixed(2).replace('.', ',')} acumulando)</span>` : '');
  $('#invCount').textContent = a.invited.length;
  $('#invList').innerHTML = a.invited.map(i => `<li><span>${esc(i.name)}</span><small>${STATUS[i.status] || ''}</small></li>`).join('')
    || '<li><small>Ninguém ainda. Mande seu link!</small></li>';

  // avisa quando chegou recompensa nova
  const key = 'rr_seen_' + me.id, raw = store.get(key), seen = Number(raw || 0), top = a.rewards[0]?.id || 0;
  if (raw !== null && top > seen) {
    const total = a.rewards.filter(r => r.id > seen).reduce((t, r) => t + r.amount, 0);
    toast(`🎉 Você ganhou +${String(Math.round(total * 100) / 100).replace('.', ',')} giro(s) com seus convites!`);
    Sfx.win(); confetti(2500);
  }
  store.set(key, String(top));
}

$('#affCopy').onclick = async () => {
  try { await navigator.clipboard.writeText($('#affLink').value); } catch { $('#affLink').select(); document.execCommand('copy'); }
  $('#affCopy').textContent = 'Copiado!'; setTimeout(() => $('#affCopy').textContent = 'Copiar', 1500);
};

// ---------- dados ----------
async function load() {
  try {
    const data = await api('/api/me');
    me = data.user;
    renderHistory(data.spins);
  } catch { me = null; }
  if (me) loadAffiliate();
  const prizes = await api('/api/wheel').catch(() => []);
  if (!wheel.spinning) wheel.setPrizes(prizes);
  mini.setPrizes(prizes);
  renderPrizeChips(prizes);
  show();
}

async function loadWinners() {
  const list = await api('/api/winners').catch(() => []);
  $('#ticker').classList.toggle('hidden', !list.length);
  if (!list.length) return;
  const items = list.map(w => `<span class="tick-item">🎉 <b>${esc(w.name)}</b> ganhou <em>${esc(w.prize)}</em> <small>${ago(w.created_at)}</small></span>`).join('');
  $('#tickerTrack').innerHTML = items + items; // duplicado para rolar sem emenda
  $('#tickerTrack').style.animationDuration = Math.max(20, list.length * 6) + 's';
}

function show() {
  $('#authView').classList.toggle('hidden', !!me);
  $('#gameView').classList.toggle('hidden', !me);
  $('#userBar').classList.toggle('hidden', !me);
  if (!me) return;
  $('#tokenCount').textContent = me.tokens;
  $('#tokenChip').textContent = me.tokens;
  $('#verifyBox').classList.toggle('hidden', me.verified);
  const can = !wheel.spinning && me.tokens > 0 && wheel.prizes.length > 0;
  $('#spinBtn').disabled = !can;
  $('#hubBtn').disabled = !can;
  $('#spinBtn').classList.toggle('ready', can);
  $('#wheelWrap').classList.toggle('ready', can);
  $('#spinSub').textContent = me.tokens > 0 ? `usa 1 token · você tem ${me.tokens}` : 'sem tokens';
  $('#tokenHint').textContent = me.tokens > 0 ? 'Cada giro usa 1 token. Boa sorte! 🍀'
    : 'Seus tokens acabaram. Participe das brincadeiras da plataforma para ganhar mais giros!';
  if (!wheel.spinning) $('#spinMsg').textContent = me.tokens < 1 ? '🔒 Sem tokens no momento — aguarde o organizador liberar mais giros.' : '';
}

function renderPrizeChips(prizes) {
  const real = prizes.filter(p => !p.is_loss);
  $('#prizeChips').innerHTML = real.length
    ? real.map(p => `<span class="prize-chip" style="--c:${p.color}">🎁 ${esc(p.name)}</span>`).join('')
    : '<span class="hint">Nenhum prêmio no momento.</span>';
}

function ctaLabel(r) { return r.channel === 'telegram' ? '✈️ Resgatar pelo Telegram' : '💬 Resgatar pelo WhatsApp'; }

function renderHistory(spins) {
  $('#history').innerHTML = spins.length ? spins.map(s => `<li>
      <div><span>${s.is_loss ? '😕' : '🎁'} ${esc(s.prize_name)}</span>
        <small>${fmtDate(s.created_at)}${!s.is_loss ? ` · ${esc(s.code)} · ${s.delivered ? '✅ entregue' : '⏳ a resgatar'}` : ''}</small></div>
      ${s.redeem ? `<a class="btn sm ${s.redeem.channel}" href="${esc(s.redeem.url)}" target="_blank" rel="noopener" data-msg="${esc(s.redeem.message)}" data-ch="${s.redeem.channel}">Resgatar</a>` : ''}
    </li>`).join('') : '<li><small>Nenhum giro ainda. Sua sorte começa aqui!</small></li>';
}

// No Telegram não dá pra preencher a mensagem pelo link: copiamos para a área de transferência
async function copyMsg(msg) { try { await navigator.clipboard.writeText(msg); return true; } catch { return false; } }
$('#history').addEventListener('click', e => {
  const a = e.target.closest('a[data-msg]');
  if (a && a.dataset.ch === 'telegram') copyMsg(a.dataset.msg);
});

// ---------- giro ----------
async function spin() {
  if (wheel.spinning || !me || me.tokens < 1) return;
  Sfx.init(); Sfx.start();
  $('#spinBtn').disabled = true; $('#hubBtn').disabled = true;
  $('#spinBtn').classList.remove('ready'); $('#wheelWrap').classList.remove('ready');
  $('#spinMsg').textContent = '';
  document.body.classList.add('is-spinning');
  try {
    const r = await api('/api/spin', { method: 'POST' });
    me.tokens = r.tokens; $('#tokenCount').textContent = r.tokens; $('#tokenChip').textContent = r.tokens;
    wheel.setPrizes(r.wheel);
    $('#spinMsg').textContent = '🍀 Boa sorte...';
    await wheel.spinTo(r.wheel.findIndex(p => p.id === r.prize.id));
    document.body.classList.remove('is-spinning');
    showResult(r);
  } catch (err) {
    document.body.classList.remove('is-spinning');
    wheel.mode = 'idle';
    $('#spinMsg').textContent = err.message;
    if (err.status === 401) me = null;
    await load();
  }
}

function showResult(r) {
  const won = !r.prize.is_loss;
  wheel.mode = won ? 'win' : 'lose';
  lastRedeem = r.redeem;
  const card = $('#resultCard');
  card.className = 'result-card ' + (won ? 'win' : 'lose');
  $('#resIcon').textContent = won ? '🏆' : '😅';
  $('#resKicker').textContent = won ? 'PARABÉNS! VOCÊ GANHOU' : 'NÃO FOI DESSA VEZ';
  $('#resTitle').textContent = won ? r.prize.name : 'Quase lá!';
  $('#resText').textContent = won
    ? (r.redeem ? 'Clique no botão abaixo e fale com a gente para resgatar seu prêmio.' : 'O organizador vai entrar em contato para a entrega do seu prêmio.')
    : (r.tokens > 0 ? `Você ainda tem ${r.tokens} ${r.tokens === 1 ? 'giro' : 'giros'}. A sorte pode estar no próximo!` : 'Participe das brincadeiras da plataforma para ganhar mais giros.');

  $('#resCode').classList.toggle('hidden', !won);
  if (won) $('#resCode').innerHTML = `Código do resgate: <b>${esc(r.code)}</b>`;

  const cta = $('#resCta');
  cta.classList.toggle('hidden', !(won && r.redeem));
  $('#resCtaNote').classList.add('hidden');
  if (won && r.redeem) {
    cta.href = r.redeem.url;
    cta.textContent = ctaLabel(r.redeem);
    cta.className = 'btn cta block ' + r.redeem.channel;
  }
  $('#resAgain').classList.toggle('hidden', r.tokens < 1);
  $('#resAgain').className = 'btn block ' + (won ? 'ghost' : 'primary');
  $('#resAgain').textContent = `🎰 Girar de novo (${r.tokens})`;
  $('#resultModal').classList.remove('hidden');

  if (won) { Sfx.win(); confetti(); setTimeout(() => confetti(3000), 1200); }
  else Sfx.lose();
}

$('#resCta').onclick = async () => {
  if (lastRedeem?.channel === 'telegram' && await copyMsg(lastRedeem.message)) {
    $('#resCtaNote').textContent = '📋 Mensagem copiada! Cole no chat do Telegram e envie.';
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
  if (document.visibilityState !== 'visible' || wheel.spinning || !$('#resultModal').classList.contains('hidden')) return;
  if (me) load();
  loadWinners();
}, 15000);

// mostra o campo "ID da plataforma" só quando ativado no admin
async function loadConfig() {
  try {
    const c = await api('/api/config');
    $('#pidField').classList.toggle('hidden', !c.platformId);
    $('#registerForm').platform_id.required = c.platformId;
  } catch {}
}

loadConfig();
load().then(captureRef);
loadWinners();
