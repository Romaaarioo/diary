// Service Worker: «Дневник» — сборка db002
// Сеть прежде всего: свежие файлы при онлайне (обновления PWA
// приходят сами), кэш — офлайн-страховка.
const CACHE = 'diary-db002';
const ASSETS = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './icon-180.png', './icon-192.png', './icon-512.png',
  './js/utils.js', './js/db.js', './js/store.js', './js/media.js',
  './js/sync.js', './js/ui.js', './js/lock.js', './js/editor.js',
  './js/views.js', './js/reminder.js', './js/pwa.js', './js/app.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', e => {
  if (e.data && e.data.cmd === 'skip-wait') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // GitHub API — всегда сеть
  if (url.hostname === 'api.github.com') return;
  if (e.request.method !== 'GET') return;
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() =>
      caches.match(e.request, { ignoreSearch: true })
        .then(hit => hit || caches.match('./index.html'))
    )
  );
});

// клик по push-уведомлению → открыть приложение
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) if ('focus' in c) return c.focus();
      return self.clients.openWindow('./');
    })
  );
});

// iOS иногда присылает show-событие для установленных приложений
self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = {}; }
  e.waitUntil(self.registration.showNotification(data.title || 'Дневник', {
    body: data.body || 'Пора записать день',
    icon: './icon-192.png',
    badge: './icon-192.png',
    data: { url: './' }
  }));
});
