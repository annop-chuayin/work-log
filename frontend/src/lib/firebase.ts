import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { api } from '../api/client';

interface LoadedFcmRuntime {
  configured: boolean;
  app: FirebaseApp | null;
  vapidKey: string;
}

let cachedRuntimePromise: Promise<LoadedFcmRuntime> | null = null;
let lastTokenSyncAt = 0;
const TOKEN_SYNC_COOLDOWN_MS = 5 * 60 * 1000;

async function loadFirebaseRuntime(): Promise<LoadedFcmRuntime> {
  if (!cachedRuntimePromise) {
    cachedRuntimePromise = (async () => {
      try {
        const res = await api.getFcmWebConfig();
        if (!res.configured || !res.firebase_config || !res.vapid_public_key) {
          cachedRuntimePromise = null;
          return { configured: false, app: null, vapidKey: '' };
        }
        const app = getApps().length > 0 ? getApp() : initializeApp(res.firebase_config);
        return { configured: true, app, vapidKey: res.vapid_public_key };
      } catch {
        cachedRuntimePromise = null;
        return { configured: false, app: null, vapidKey: '' };
      }
    })();
  }
  return cachedRuntimePromise;
}

export function isDesktopBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  const isAndroid = /Android/i.test(ua);
  return !isIos && !isAndroid;
}

export function isIosBrowserWithoutPwa(): boolean {
  const ua = window.navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

export function detectDeviceLabel(): string {
  const ua = window.navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone PWA';
  if (/iPad/i.test(ua)) return 'iPad PWA';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'macOS Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'Web Browser';
}

export async function requestAndRegisterFcmToken(): Promise<{ ok: boolean; message: string }> {
  if (isIosBrowserWithoutPwa()) {
    return {
      ok: false,
      message: 'บน iPhone กรุณาติดตั้งแอปผ่าน Safari → Share → Add to Home Screen แล้วเปิดจากไอคอนบนหน้าจอโฮมก่อนเปิดแจ้งเตือนครับ',
    };
  }

  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    return {
      ok: false,
      message: 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน (ต้องเปิดผ่าน HTTPS)',
    };
  }

  const runtime = await loadFirebaseRuntime();
  if (!runtime.configured || !runtime.app || !runtime.vapidKey) {
    return {
      ok: false,
      message:
        'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า Firebase Web Push (FIREBASE_WEB_CONFIG_JSON และ FIREBASE_VAPID_PUBLIC_KEY)',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported) {
    return {
      ok: false,
      message: 'อุปกรณ์หรือเบราว์เซอร์นี้ยังไม่รองรับ Firebase Cloud Messaging',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message: 'ไม่ได้รับอนุญาตการแจ้งเตือน กรุณาเปิดสิทธิ์แจ้งเตือนในการตั้งค่าเบราว์เซอร์/iOS',
    };
  }

  const registration = await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;

  const messaging = getMessaging(runtime.app);
  const token = await getToken(messaging, {
    vapidKey: runtime.vapidKey,
    serviceWorkerRegistration: registration,
  });

  if (!token) {
    return { ok: false, message: 'ไม่สามารถสร้าง FCM Token ได้' };
  }

  await api.registerFcmToken(token, detectDeviceLabel());
  lastTokenSyncAt = Date.now();
  return { ok: true, message: 'เปิดรับการแจ้งเตือนบนอุปกรณ์นี้เรียบร้อยแล้ว' };
}

export async function syncFcmTokenIfGranted(options?: { force?: boolean }): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (isIosBrowserWithoutPwa()) return false;
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  if (!('serviceWorker' in navigator)) return false;

  const now = Date.now();
  if (!options?.force && now - lastTokenSyncAt < TOKEN_SYNC_COOLDOWN_MS) {
    return false;
  }

  try {
    const runtime = await loadFirebaseRuntime();
    if (!runtime.configured || !runtime.app || !runtime.vapidKey) return false;

    const supported = await isSupported().catch(() => false);
    if (!supported) return false;

    const registration = await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;

    const messaging = getMessaging(runtime.app);
    const token = await getToken(messaging, {
      vapidKey: runtime.vapidKey,
      serviceWorkerRegistration: registration,
    });

    if (token) {
      await api.registerFcmToken(token, detectDeviceLabel());
      lastTokenSyncAt = Date.now();
      return true;
    }
    return false;
  } catch {
    // Ignore background token sync errors (e.g. offline/transient wake-up)
    return false;
  }
}

export async function syncDesktopFcmTokenIfGranted(): Promise<void> {
  await syncFcmTokenIfGranted();
}

export function showDesktopForegroundNotification(options: {
  title?: string;
  body?: string;
  notificationId?: number | null;
  onOpen?: (notificationId: number | null) => void;
}): void {
  if (!isDesktopBrowser()) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const title = options.title || 'Worklog Hub';
  const body = options.body || '';
  const notifId = options.notificationId ?? null;

  try {
    const notification = new Notification(title, {
      body,
      icon: './icons/icon-192.png',
      tag: notifId ? `worklog-${notifId}` : 'worklog-notification',
    });

    notification.onclick = () => {
      window.focus();
      notification.close();
      options.onOpen?.(notifId);
    };
  } catch {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((registration) =>
          registration.showNotification(title, {
            body,
            icon: './icons/icon-192.png',
            badge: './icons/favicon-32.png',
            tag: notifId ? `worklog-${notifId}` : 'worklog-notification',
            data: {
              notification_id: notifId ? String(notifId) : '',
              url: notifId ? `./?notification=${notifId}` : './',
            },
          })
        )
        .catch(() => {});
    }
  }
}

export async function listenForegroundMessages(
  onReceive: (payload: { title?: string; body?: string; data?: Record<string, string> }) => void
): Promise<() => void> {
  const runtime = await loadFirebaseRuntime();
  if (!runtime.configured || !runtime.app) return () => {};
  const supported = await isSupported().catch(() => false);
  if (!supported) return () => {};
  const messaging = getMessaging(runtime.app);
  return onMessage(messaging, (payload) => {
    onReceive({
      title: payload.notification?.title,
      body: payload.notification?.body,
      data: payload.data,
    });
  });
}
