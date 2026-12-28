import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Bell, FolderKanban, GitBranch, HelpCircle, KeyRound, LayoutDashboard, Loader2, Settings, Zap } from 'lucide-react';
import { api } from './api/client';
import type { AppNotification, UserProfile } from './types';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { RepositoriesPage } from './pages/RepositoriesPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AiUsagePage } from './pages/AiUsagePage';
import { NotificationDrawer } from './components/NotificationDrawer';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { QuickGuideModal } from './components/QuickGuideModal';
import {
  isDesktopBrowser,
  listenForegroundMessages,
  showDesktopForegroundNotification,
  syncFcmTokenIfGranted,
} from './lib/firebase';

type Tab = 'dashboard' | 'analytics' | 'ai-usage' | 'repositories' | 'projects' | 'settings';

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [registeredDevices, setRegisteredDevices] = useState(0);
  const [initialNotifId, setInitialNotifId] = useState<number | null>(null);

  const lastSyncAtRef = useRef<number>(0);

  const loadNotifications = useCallback(async () => {
    lastSyncAtRef.current = Date.now();
    try {
      const res = await api.listNotifications(30);
      setNotifications(res.items);
      setUnreadCount(res.unread_count);
      setRegisteredDevices(res.registered_devices ?? 0);
    } catch {
      // Ignore background notification fetch errors
    }
  }, []);

  const clearPendingNotificationCache = useCallback(async () => {
    if (typeof window === 'undefined' || !('caches' in window)) return;
    try {
      const cache = await window.caches.open('worklog-hub-pending-notif');
      const reqUrl = new URL('/__worklog_pending_notification__', window.location.origin).href;
      await cache.delete(reqUrl);
    } catch {
      // Ignore cache cleanup errors
    }
  }, []);

  const openNotificationFromPush = useCallback(
    (notificationId: number | null) => {
      if (notificationId && Number.isInteger(notificationId) && notificationId > 0) {
        setInitialNotifId(notificationId);
      }
      setNotifOpen(true);
      loadNotifications();
    },
    [loadNotifications]
  );

  const consumePendingNotificationFromCache = useCallback(async () => {
    if (typeof window === 'undefined' || !('caches' in window)) return;
    try {
      const cache = await window.caches.open('worklog-hub-pending-notif');
      const reqUrl = new URL('/__worklog_pending_notification__', window.location.origin).href;
      const res = await cache.match(reqUrl);
      if (!res) return;
      await cache.delete(reqUrl);
      const data = await res.json().catch(() => null);
      if (!data || !data.notificationId) return;
      // Ignore stale taps older than 60 seconds
      if (typeof data.ts === 'number' && Date.now() - data.ts > 60_000) return;
      const rawId = String(data.notificationId);
      const notifId = /^\d+$/.test(rawId) ? Number(rawId) : null;
      openNotificationFromPush(notifId);
    } catch {
      // Ignore cache read errors
    }
  }, [openNotificationFromPush]);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!isDesktopBrowser()) return;
    document.title = unreadCount > 0 ? `(${unreadCount}) แจ้งเตือนใหม่ - Worklog Hub` : 'Worklog Hub';
  }, [unreadCount]);

  useEffect(() => {
    if (!user) return;
    loadNotifications();

    const params = new URLSearchParams(window.location.search);
    const notifParam = params.get('notification');
    if (notifParam && /^\d+$/.test(notifParam)) {
      setInitialNotifId(Number(notifParam));
      setNotifOpen(true);
      clearPendingNotificationCache();
      params.delete('notification');
      const nextSearch = params.toString();
      const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', cleanUrl);
    } else {
      consumePendingNotificationFromCache();
    }

    const desktop = isDesktopBrowser();
    const syncPushToken = (force = false) => {
      syncFcmTokenIfGranted({ force }).then((synced) => {
        if (synced) loadNotifications();
      });
    };
    syncPushToken(true);

    let unsubscribe = () => {};
    listenForegroundMessages((payload) => {
      loadNotifications();
      if (desktop) {
        const rawId = payload.data?.notification_id;
        const notifId = rawId && /^\d+$/.test(rawId) ? Number(rawId) : null;
        showDesktopForegroundNotification({
          title: payload.title,
          body: payload.body,
          notificationId: notifId,
          onOpen: openNotificationFromPush,
        });
      }
    }).then((unsub) => {
      unsubscribe = unsub;
    });

    const handleServiceWorkerMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'FCM_PUSH_RECEIVED') {
        loadNotifications();
      } else if (msg.type === 'PUSH_SUBSCRIPTION_CHANGED') {
        syncPushToken(true);
      } else if (msg.type === 'OPEN_NOTIFICATION') {
        const rawId = msg.notificationId;
        const notifId = rawId && /^\d+$/.test(String(rawId)) ? Number(rawId) : null;
        clearPendingNotificationCache();
        openNotificationFromPush(notifId);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
    }

    let notifChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        notifChannel = new BroadcastChannel('worklog-notif-channel');
        notifChannel.onmessage = (event: MessageEvent) => {
          const msg = event.data;
          if (msg && typeof msg === 'object' && msg.type === 'OPEN_NOTIFICATION') {
            const rawId = msg.notificationId;
            const notifId = rawId && /^\d+$/.test(String(rawId)) ? Number(rawId) : null;
            clearPendingNotificationCache();
            openNotificationFromPush(notifId);
          }
        };
      } catch {
        notifChannel = null;
      }
    }

    let wakeCheckTimer: number | null = null;
    const checkPendingOnWake = () => {
      consumePendingNotificationFromCache();
      if (wakeCheckTimer !== null) window.clearTimeout(wakeCheckTimer);
      wakeCheckTimer = window.setTimeout(() => {
        consumePendingNotificationFromCache();
      }, 350);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkPendingOnWake();
        syncPushToken(false);
        if (Date.now() - lastSyncAtRef.current > 30_000) {
          loadNotifications();
        }
      }
    };
    const handleWindowFocusOrShow = () => {
      checkPendingOnWake();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocusOrShow);
    window.addEventListener('pageshow', handleWindowFocusOrShow);

    return () => {
      unsubscribe();
      if (wakeCheckTimer !== null) window.clearTimeout(wakeCheckTimer);
      if (notifChannel) {
        try {
          notifChannel.close();
        } catch {}
      }
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocusOrShow);
      window.removeEventListener('pageshow', handleWindowFocusOrShow);
    };
  }, [user, loadNotifications, openNotificationFromPush, clearPendingNotificationCache, consumePendingNotificationFromCache]);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setUser(null);
    setNotifications([]);
    setUnreadCount(0);
    setRegisteredDevices(0);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 gap-2 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" /> กำลังตรวจสอบสิทธิ์...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={(u) => setUser(u)} />;
  }

  const navItems: Array<{ key: Tab; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { key: 'dashboard', label: 'Dashboard', shortLabel: 'Timeline', icon: <LayoutDashboard className="w-4 h-4" /> },
    { key: 'analytics', label: 'Analytics & ปฏิทิน', shortLabel: 'ปฏิทิน', icon: <BarChart3 className="w-4 h-4" /> },
    { key: 'ai-usage', label: 'AI Usage', shortLabel: 'AI Usage', icon: <Zap className="w-4 h-4" /> },
    { key: 'repositories', label: 'Git Repos', shortLabel: 'Git', icon: <GitBranch className="w-4 h-4" /> },
    { key: 'projects', label: 'โปรเจกต์ & หัวข้อ', shortLabel: 'โปรเจกต์', icon: <FolderKanban className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <span className="font-bold text-slate-900 tracking-tight text-base">
              Worklog <span className="text-indigo-600">Hub</span>
            </span>

            <nav className="hidden sm:flex items-center gap-1">
              {navItems.map((n) => (
                <button
                  key={n.key}
                  type="button"
                  onClick={() => setTab(n.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                    tab === n.key
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {n.icon}
                  <span>{n.label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              title="คู่มือการใช้งานฉบับย่อ"
              className="inline-flex items-center gap-1.5 p-2 sm:px-2.5 sm:py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-indigo-600 transition"
            >
              <HelpCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">คู่มือ</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNotifOpen(true);
                loadNotifications();
              }}
              title="การแจ้งเตือน"
              className="relative p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-indigo-600 transition"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab(tab === 'settings' ? 'dashboard' : 'settings')}
              title="ตั้งค่าบัญชี & ระบบ"
              className={`relative inline-flex items-center gap-1.5 p-2 sm:px-2.5 sm:py-1.5 rounded-lg border text-xs font-medium transition ${
                tab === 'settings'
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-indigo-600'
              }`}
            >
              <Settings className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">@{user.username}</span>
              {!user.has_gemini_key && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white" />
              )}
            </button>
          </div>
        </div>
      </header>

      {!user.has_gemini_key && (
        <div className="bg-amber-50 border-b border-amber-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              คุณยังไม่ได้ตั้งค่า <strong>Gemini API Key ส่วนตัว</strong> (จำเป็นสำหรับ AI Chat, สรุปงาน และตรวจ Commit)
            </span>
            <button
              type="button"
              onClick={() => setTab('settings')}
              className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium shrink-0"
            >
              ตั้งค่าเลย
            </button>
          </div>
        </div>
      )}

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4 pb-24 sm:py-6 flex-1">
        {tab === 'dashboard' && (
          <DashboardPage
            user={user}
            onOpenSettings={() => setTab('settings')}
            onNavigate={(nextTab) => setTab(nextTab)}
          />
        )}
        {tab === 'analytics' && <AnalyticsPage />}
        {tab === 'ai-usage' && (
          <AiUsagePage
            hasGeminiKey={user.has_gemini_key}
            onOpenSettings={() => setTab('settings')}
          />
        )}
        {tab === 'repositories' && <RepositoriesPage />}
        {tab === 'projects' && <ProjectsPage />}
        {tab === 'settings' && (
          <AccountSettingsModal
            open={true}
            user={user}
            onClose={() => setTab('dashboard')}
            onUserUpdated={(updated) => setUser(updated)}
            onLogout={handleLogout}
          />
        )}
      </main>

      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-5 h-14">
          {navItems.map((n) => (
            <button
              key={n.key}
              type="button"
              onClick={() => setTab(n.key)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition ${
                tab === n.key ? 'text-indigo-600' : 'text-slate-500'
              }`}
            >
              {n.icon}
              <span>{n.shortLabel}</span>
            </button>
          ))}
        </div>
      </nav>
      <NotificationDrawer
        open={notifOpen}
        notifications={notifications}
        unreadCount={unreadCount}
        registeredDevices={registeredDevices}
        initialExpandedId={initialNotifId}
        onClose={() => setNotifOpen(false)}
        onRefresh={loadNotifications}
      />
      <QuickGuideModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onOpenSettings={() => setTab('settings')}
        onNavigate={(nextTab) => setTab(nextTab)}
      />
    </div>
  );
}

export default App;
