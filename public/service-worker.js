const CACHE_NAME = 'rest-tracker-v4';
const NOTIFICATION_DB_NAME = 'rest-tracker-notifications-db';
const NOTIFICATION_DB_VERSION = 1;
const NOTIFICATION_STORE_NAME = 'state';

function getBasePath() {
  try {
    return new URL('./', self.registration.scope).pathname.replace(/\/$/, '');
  } catch (e) {
    return '';
  }
}

const SCOPE_PATH = getBasePath();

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

function pad2(value) {
  return value < 10 ? '0' + value : String(value);
}

function formatLocalDateKey(date) {
  var d = date || new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function openNotificationDB() {
  return new Promise(function(resolve, reject) {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    var request = indexedDB.open(NOTIFICATION_DB_NAME, NOTIFICATION_DB_VERSION);
    request.onupgradeneeded = function() {
      var db = request.result;
      if (!db.objectStoreNames.contains(NOTIFICATION_STORE_NAME)) {
        db.createObjectStore(NOTIFICATION_STORE_NAME);
      }
    };
    request.onsuccess = function() {
      resolve(request.result);
    };
    request.onerror = function() {
      reject(request.error || new Error('IndexedDB open error'));
    };
  });
}

function idbGet(key) {
  return openNotificationDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      var tx = db.transaction(NOTIFICATION_STORE_NAME, 'readonly');
      var store = tx.objectStore(NOTIFICATION_STORE_NAME);
      var req = store.get(key);
      req.onsuccess = function() {
        resolve(req.result !== undefined ? req.result : null);
      };
      req.onerror = function() {
        reject(req.error || new Error('IndexedDB read error'));
      };
      tx.oncomplete = function() {
        db.close();
      };
    });
  });
}

function idbSet(key, value) {
  return openNotificationDB().then(function(db) {
    return new Promise(function(resolve, reject) {
      var tx = db.transaction(NOTIFICATION_STORE_NAME, 'readwrite');
      var store = tx.objectStore(NOTIFICATION_STORE_NAME);
      store.put(value, key);
      tx.oncomplete = function() {
        db.close();
        resolve();
      };
      tx.onerror = function() {
        db.close();
        reject(tx.error || new Error('IndexedDB write error'));
      };
    });
  });
}

function isActivityCompletedOnDate(activity, dateKey) {
  if (!activity || !Array.isArray(activity.completedDatesISO)) return false;
  for (var i = 0; i < activity.completedDatesISO.length; i++) {
    var parsed = new Date(activity.completedDatesISO[i]);
    if (!isNaN(parsed.getTime()) && formatLocalDateKey(parsed) === dateKey) {
      return true;
    }
  }
  return false;
}

function isActivityDueToday(activity, now, startOfToday) {
  var rec = activity.recurrence;
  if (!rec) return false;
  var interval = rec.interval && rec.interval >= 1 ? rec.interval : 1;

  if (rec.frequency === 'daily') {
    if (interval === 1) return true;
    var created = new Date(activity.createdAtISO);
    if (isNaN(created.getTime())) return true;
    var startOfCreated = new Date(created.getFullYear(), created.getMonth(), created.getDate());
    var diffDays = Math.round(
      (startOfToday.getTime() - startOfCreated.getTime()) / (24 * 60 * 60 * 1000)
    );
    return diffDays >= 0 && diffDays % interval === 0;
  }

  if (rec.frequency === 'weekly') {
    var days = rec.daysOfWeek;
    if (!days || days.length === 0) return true;
    return days.indexOf(now.getDay()) !== -1;
  }

  if (rec.frequency === 'monthly') {
    var createdDate = new Date(activity.createdAtISO);
    if (!isNaN(createdDate.getTime())) {
      return createdDate.getDate() === now.getDate();
    }
    return now.getDate() === 1;
  }

  return false;
}

function pickReminderActivity(activities, now) {
  var current = now || new Date();
  var todayKey = formatLocalDateKey(current);
  var startOfToday = new Date(current.getFullYear(), current.getMonth(), current.getDate());

  var activeNotExpired = [];
  for (var i = 0; i < activities.length; i++) {
    var activity = activities[i];
    if (!activity || !activity.isActive) continue;
    if (activity.recurrence && activity.recurrence.endDateISO) {
      var endDate = new Date(activity.recurrence.endDateISO);
      if (!isNaN(endDate.getTime()) && endDate < startOfToday) {
        continue;
      }
    }
    activeNotExpired.push(activity);
  }

  var dueToday = [];
  var otherActive = [];
  for (var j = 0; j < activeNotExpired.length; j++) {
    var item = activeNotExpired[j];
    if (isActivityCompletedOnDate(item, todayKey)) {
      continue;
    }
    if (isActivityDueToday(item, current, startOfToday)) {
      dueToday.push(item);
    } else {
      otherActive.push(item);
    }
  }

  var pool = dueToday.length > 0 ? dueToday : otherActive;
  var daySeed = current.getFullYear() * 366 + current.getMonth() * 31 + current.getDate();
  var chosen = pool.length > 0 ? pool[daySeed % pool.length] : null;

  return {
    chosen: chosen,
    dueCount: dueToday.length,
    allCompletedToday: activeNotExpired.length > 0 && dueToday.length === 0 && otherActive.length === 0,
    totalActive: activeNotExpired.length
  };
}

function buildReminderPayload(snapshot, now) {
  if (!snapshot) {
    return {
      title: 'Время отдыха! 🌿',
      body: 'Не забудьте запланировать короткую паузу для отдыха сегодня',
      activityId: null
    };
  }

  var picked = pickReminderActivity(snapshot.activities || [], now || new Date());

  if (picked.chosen) {
    var durationPart = picked.chosen.duration ? ' (' + picked.chosen.duration + ' мин)' : '';
    var extraDuePart = picked.dueCount > 1 ? ' • Ещё на сегодня: ' + (picked.dueCount - 1) : '';
    return {
      title: 'Время отдыха! 🌿',
      body: 'Рекомендуемая активность: «' + picked.chosen.name + '»' + durationPart + extraDuePart,
      activityId: picked.chosen.id
    };
  }

  if (picked.allCompletedToday && picked.totalActive > 0) {
    return {
      title: 'Отличный ритм отдыха! ✨',
      body: 'Все запланированные активности на сегодня выполнены — сделайте приятную паузу.',
      activityId: null
    };
  }

  return {
    title: 'Время отдыха! 🌿',
    body: 'Не забудьте запланировать короткую паузу для отдыха сегодня',
    activityId: null
  };
}

function urlBase64ToUint8Array(base64String) {
  var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  var rawData = self.atob(base64);
  var outputArray = new Uint8Array(rawData.length);
  for (var i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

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

  if (event.data && event.data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: CACHE_NAME });
  }
});

// Синхронизация в фоне
self.addEventListener('sync', (event) => {
  if (event.tag === 'background-sync') {
    event.waitUntil(Promise.resolve());
  }
});

// Фоновые Web Push уведомления со сборкой текста локально из IndexedDB
self.addEventListener('push', function(event) {
  event.waitUntil((async function() {
    var basePath = getBasePath();
    var appUrl = (basePath || '') + '/';
    var iconUrl = basePath + '/icon-192x192.png';
    var isTest = false;
    var incomingPayload = null;

    if (event.data) {
      try {
        incomingPayload = event.data.json();
      } catch (jsonErr) {
        try {
          var rawText = event.data.text();
          incomingPayload = rawText ? { body: rawText } : null;
        } catch (textErr) {
          incomingPayload = null;
        }
      }
    }

    if (incomingPayload && incomingPayload.type === 'test-push') {
      isTest = true;
    }

    var title = 'Время отдыха! 🌿';
    var body = 'Не забудьте запланировать короткую паузу для отдыха сегодня';
    var activityId = null;

    try {
      var snapshot = await idbGet('snapshot');
      var built = buildReminderPayload(snapshot, new Date());
      title = built.title;
      body = built.body;
      activityId = built.activityId;

      if (incomingPayload && typeof incomingPayload.title === 'string' && incomingPayload.title.trim()) {
        title = incomingPayload.title;
      }
      if (incomingPayload && typeof incomingPayload.body === 'string' && incomingPayload.body.trim()) {
        body = incomingPayload.body;
      }

      if (isTest) {
        title = 'Тест фонового Push ✅';
        body = 'Фоновый Push доставлен! ' + built.body;
      } else {
        await idbSet('deliveryLog', {
          lastDeliveredDate: formatLocalDateKey(new Date()),
          lastDeliveredAt: Date.now(),
          lastSource: 'web-push',
          lastActivityId: activityId
        });
      }
    } catch (err) {
      console.warn('Service Worker: Ошибка сборки push-уведомления из IndexedDB:', err);
      if (isTest) {
        title = 'Тест фонового Push ✅';
        body = 'Фоновый Push доставлен через сервис уведомлений!';
      }
    }

    // Обязательный показ уведомления (требование APNs на iOS 16.4+)
    await self.registration.showNotification(title, {
      body: body,
      icon: iconUrl,
      badge: iconUrl,
      tag: isTest ? 'test-push' : 'daily-reminder',
      renotify: isTest,
      vibrate: [100, 50, 100],
      data: {
        url: appUrl,
        dateOfArrival: Date.now(),
        activityId: activityId,
        isTest: isTest
      },
      actions: [
        {
          action: 'open',
          title: 'Открыть приложение',
          icon: iconUrl
        },
        {
          action: 'close',
          title: 'Закрыть',
          icon: iconUrl
        }
      ]
    });
  })());
});

// Автоматическое продление подписки при ротации токенов браузером/ОС
self.addEventListener('pushsubscriptionchange', function(event) {
  event.waitUntil((async function() {
    try {
      var pushMeta = await idbGet('pushMeta');
      if (!pushMeta || !pushMeta.relayUrl || !pushMeta.vapidPublicKey) {
        return;
      }

      var newSubscription = event.newSubscription;
      if (!newSubscription) {
        var keyBytes = urlBase64ToUint8Array(pushMeta.vapidPublicKey);
        newSubscription = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes.buffer
        });
      }

      var subJson = typeof newSubscription.toJSON === 'function'
        ? newSubscription.toJSON()
        : {
            endpoint: newSubscription.endpoint,
            expirationTime: newSubscription.expirationTime || null
          };

      await fetch(pushMeta.relayUrl.replace(/\/+$/, '') + '/api/subscriptions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subscription: subJson,
          reminderTime: pushMeta.reminderTime || '09:00',
          timezone: pushMeta.timezone || 'UTC',
          daysOfWeek: Array.isArray(pushMeta.reminderDays)
            ? pushMeta.reminderDays
            : [0, 1, 2, 3, 4, 5, 6],
          enabled: pushMeta.enabled !== false
        })
      });
    } catch (err) {
      console.warn('Service Worker: Ошибка при pushsubscriptionchange:', err);
    }
  })());
});

// Обработка кликов по уведомлению и его кнопкам
self.addEventListener('notificationclick', function(event) {
  event.notification.close();

  if (event.action === 'close' || event.action === 'dismiss') {
    return;
  }

  var basePath = getBasePath();
  var appOriginPrefix = self.location.origin + basePath + '/';
  var targetUrl =
    (event.notification.data && event.notification.data.url) || ((basePath || '') + '/');

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client.url && client.url.indexOf(appOriginPrefix) === 0 && 'focus' in client) {
          return client.focus();
        }
      }

      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
