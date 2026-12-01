// Service worker do Giro Premiado: permite instalar como app, funciona sem internet (tela básica)
// e recebe as notificações. A página sempre vem da rede primeiro (nunca prende o site numa versão antiga);
// CSS/JS com impressão digital (?v=...) nunca mudam, então saem direto do aparelho (abre na hora).
const CACHE = 'giro-v6';
const SHELL = ['/', '/icons/icon-192.png', '/fonts/sora-latin-wght-normal.woff2', '/fonts/inter-latin-wght-normal.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  // API, mídia, admin e outros sites: sempre direto na rede
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || url.pathname.startsWith('/admin')) return;
  const save = res => {
    // arquivo versionado só é guardado se o servidor confirmar que é daquela versão (cabeçalho "immutable")
    if (res.ok && res.type === 'basic' && (!url.search || /immutable/.test(res.headers.get('cache-control') || ''))) {
      const copy = res.clone();
      caches.open(CACHE).then(async c => {
        // guarda só a versão atual de cada arquivo (apaga as antigas do mesmo arquivo)
        if (url.search) for (const k of await c.keys()) { const u = new URL(k.url); if (u.pathname === url.pathname && u.search !== url.search) c.delete(k); }
        c.put(req, copy);
      });
    }
    return res;
  };
  if (url.searchParams.has('v')) {   // arquivo versionado: do aparelho primeiro
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(save)));
    return;
  }
  e.respondWith(
    fetch(req).then(save).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('/') : Response.error())))
  );
});

// notificações
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Giro Premiado', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Giro Premiado', {
    body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: d.tag || undefined,
    data: { url: d.url || '/' }, vibrate: d.urgent ? [400, 120, 400, 120, 700] : [120, 60, 120],
    requireInteraction: !!d.urgent, renotify: !!d.tag,   // compra para conferir: fica na tela até o admin tocar
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || '/', location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(location.origin)) {
      if (c.focus) c.focus().catch(() => {});
      return c.navigate ? c.navigate(target).catch(() => {}) : null;
    }
    return self.clients.openWindow(target);
  }));
});
