const CACHE_NAME = 'rest-tracker-v3';
const SCOPE_PATH = new URL('./', self.registration.scope).pathname.replace(/\/$/, '');

const APP_SHELL_URLS = [
  `${SCOPE_PATH}/`,
  `${SCOPE_PATH}/index.html`,
  `${SCOPE_PATH}/manifest.json`,
  `${SCOPE_PATH}/favicon.ico`,
  `${SCOPE_PATH}/favicon.svg`,
  `${SCOPE_PATH}/icon-192x192.png`,
  `${SCOPE_PATH}/icon-512x512.png`
];

const isStaticAssetRequest = (url) => {
  return (
    url.pathname.includes('/static/') ||
    /\.(?:js|css|png|jpg|jpeg|svg|ico|woff2?|ttf|json)$/i.test(url.pathname) ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com')
  );
};

// Установка Service Worker
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        APP_SHELL_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
        )
      )
    )
  );
  self.skipWaiting();
});

// Активация Service Worker и удаление устаревших кэшей
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
          return undefined;
        })
      )
    ).then(() => self.clients.claim())
  );
});

// Стратегия кэширования:
// - Навигационные запросы (HTML): Network-First с fallback на кэш (для SPA-маршрутов и офлайн)
// - Статические ресурсы (/static/js, /static/css, иконки, шрифты): Cache-First с дозаписью в кэш
self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  if (
    !request.url.startsWith('http') ||
    request.url.includes('webpack') ||
    request.url.includes('hot-update') ||
    request.url.includes('/ws')
  ) {
    return;
  }

  const requestUrl = new URL(request.url);
  const isDev = requestUrl.hostname === 'localhost' || requestUrl.hostname === '127.0.0.1';
  if (isDev && requestUrl.pathname.includes('/static/')) {
    return;
  }

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const responseToCache = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(`${SCOPE_PATH}/index.html`, responseToCache);
            });
          }
          return response;
        })
        .catch(() =>
          caches.match(`${SCOPE_PATH}/index.html`).then((cached) =>
            cached ||
            caches.match(`${SCOPE_PATH}/`).then((rootCached) =>
              rootCached ||
              new Response('Приложение недоступно офлайн', {
                status: 503,
                statusText: 'Service Unavailable',
                headers: new Headers({ 'Content-Type': 'text/html; charset=utf-8' })
              })
            )
          )
        )
    );
    return;
  }

  if (isStaticAssetRequest(requestUrl)) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }

        return fetch(request).then((networkResponse) => {
          const isCacheable =
            networkResponse &&
            (networkResponse.status === 200 || networkResponse.type === 'opaque');

          if (isCacheable) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, responseToCache);
            });
          }

          return networkResponse;
        });
      })
    );
  }
});

// Обработка сообщений от клиента
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  if (event.data && event.data.type === 'GET_VERSION' && event.ports?.[0]) {
    event.ports[0].postMessage({ version: CACHE_NAME });
  }
});

// Синхронизация в фоне
self.addEventListener('sync', (event) => {
  if (event.tag === 'background-sync') {
    event.waitUntil(Promise.resolve());
  }
});

// Push уведомления
self.addEventListener('push', (event) => {
  const options = {
    body: event.data ? event.data.text() : 'Новое уведомление от Трекера отдыха',
    icon: `${SCOPE_PATH}/icon-192x192.png`,
    badge: `${SCOPE_PATH}/icon-192x192.png`,
    vibrate: [100, 50, 100],
    data: {
      dateOfArrival: Date.now(),
      primaryKey: 1
    },
    actions: [
      {
        action: 'explore',
        title: 'Открыть приложение',
        icon: `${SCOPE_PATH}/icon-192x192.png`
      },
      {
        action: 'close',
        title: 'Закрыть',
        icon: `${SCOPE_PATH}/icon-192x192.png`
      }
    ]
  };

  event.waitUntil(self.registration.showNotification('Трекер отдыха', options));
});

// Обработка кликов по уведомлениям
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'explore' || !event.action) {
    event.waitUntil(clients.openWindow(`${SCOPE_PATH}/`));
  }
});
