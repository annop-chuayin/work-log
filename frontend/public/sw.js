const CACHE_NAME = 'worklog-hub-v8';
const PENDING_NOTIF_CACHE = 'worklog-hub-pending-notif';
const PENDING_NOTIF_PATH = '/__worklog_pending_notification__';
const NOTIF_CHANNEL_NAME = 'worklog-notif-channel';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== PENDING_NOTIF_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      try {
        payload = { notification: { title: 'Worklog Hub', body: event.data.text() } };
      } catch {
        payload = {};
      }
    }
  }

  // Always show a visible notification on push to prevent iOS WebKit's 3-strikes revocation
  const title = payload.notification?.title || payload.data?.title || 'Worklog Hub';
  const body = payload.notification?.body || payload.data?.body || 'มีการแจ้งเตือนใหม่';
  const targetUrl = payload.data?.url || payload.fcmOptions?.link || './';

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        icon: './icons/icon-192.png',
        badge: './icons/favicon-32.png',
        tag: payload.data?.notification_id ? `worklog-${payload.data.notification_id}` : undefined,
        data: { ...(payload.data || {}), url: targetUrl },
      }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
          client.postMessage({
            type: 'FCM_PUSH_RECEIVED',
            notificationId: payload.data?.notification_id || null,
          });
        }
      }),
    ])
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED' });
      }
    })
  );
});

async function storePendingNotificationTap(notificationId) {
  if (!notificationId) return;
  try {
    const cache = await caches.open(PENDING_NOTIF_CACHE);
    const reqUrl = new URL(PENDING_NOTIF_PATH, self.location.origin).href;
    await cache.put(
      reqUrl,
      new Response(JSON.stringify({ notificationId: String(notificationId), ts: Date.now() }), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
  } catch {
    // Ignore cache storage errors
  }
}

function broadcastOpenNotification(notificationId, targetUrl) {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(NOTIF_CHANNEL_NAME);
      ch.postMessage({
        type: 'OPEN_NOTIFICATION',
        notificationId,
        url: targetUrl,
      });
      ch.close();
    }
  } catch {
    // Ignore BroadcastChannel errors
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification.data?.url || './';
  const targetUrlObj = new URL(rawUrl, self.registration.scope);
  const notificationId =
    event.notification.data?.notification_id ||
    targetUrlObj.searchParams.get('notification') ||
    null;
  const targetUrl = targetUrlObj.href;

  // Start persisting immediately in parallel (do not block user-activation window on iOS)
  const persistPromise = storePendingNotificationTap(notificationId);

  const openOrFocusPromise = self.clients
    .matchAll({
      type: 'window',
      includeUncontrolled: true,
    })
    .then(async (clientList) => {
      const sameOriginClients = clientList.filter((client) => {
        try {
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return true;
        }
      });

      const targetClient =
        sameOriginClients.find((c) => c.focused) ||
        sameOriginClients.find((c) => c.visibilityState === 'visible') ||
        sameOriginClients[0];

      if (targetClient) {
        // Send message via both postMessage and BroadcastChannel before & after focus for iOS PWA wake-up reliability
        try {
          targetClient.postMessage({
            type: 'OPEN_NOTIFICATION',
            notificationId,
            url: targetUrl,
          });
        } catch {}
        broadcastOpenNotification(notificationId, targetUrl);

        if ('focus' in targetClient) {
          await targetClient.focus().catch(() => {});
        }

        try {
          targetClient.postMessage({
            type: 'OPEN_NOTIFICATION',
            notificationId,
            url: targetUrl,
          });
        } catch {}
        broadcastOpenNotification(notificationId, targetUrl);
        return targetClient;
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    });

  event.waitUntil(Promise.all([persistPromise, openOrFocusPromise]));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Navigation requests: network-first with fallback to cached shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Static assets: cache-first, then network
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
    )
  );
});
