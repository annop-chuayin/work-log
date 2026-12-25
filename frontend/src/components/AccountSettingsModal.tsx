import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Monitor,
  Plus,
  Smartphone,
  Power,
  Shield,
  Trash2,
  User,
  Users,
  BellRing,
  ChevronDown,
  ChevronUp,
  Send,
  SlidersHorizontal,
  Server,
  Sparkles,
  Terminal,
  Webhook,
} from 'lucide-react';
import { api } from '../api/client';
import type { UserProfile, UserSessionItem, UserWebhookKey } from '../types';
import { AiPreferencesTab } from './AiPreferencesTab';
import { AdminAiPolicySection } from './AdminAiPolicySection';
import { AutomationSettingsTab } from './AutomationSettingsTab';
import { LokiMonitorsTab } from './LokiMonitorsTab';

interface AccountSettingsModalProps {
  open: boolean;
  user: UserProfile;
  onClose: () => void;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => Promise<void> | void;
}

type SettingsTab = 'profile' | 'ai' | 'automation' | 'webhooks' | 'loki' | 'users' | 'ai-policy';

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({
  open,
  user,
  onClose,
  onUserUpdated,
  onLogout,
}) => {
  const [tab, setTab] = useState<SettingsTab>('profile');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmLogoutOpen(false);
      setLoggingOut(false);
    }
  }, [open]);

  const handleConfirmLogout = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
      setConfirmLogoutOpen(false);
    }
  };

  // Profile & BYOK Gemini Key
  const [displayName, setDisplayName] = useState(user.display_name);
  const [geminiKey, setGeminiKey] = useState('');
  const [telegramChatId, setTelegramChatId] = useState(user.telegram_chat_id || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Change Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  // Active Device Sessions
  const [sessions, setSessions] = useState<UserSessionItem[]>([]);
  const [idleTtlHours, setIdleTtlHours] = useState<number>(168);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  // Webhook Keys
  const [webhookKeys, setWebhookKeys] = useState<UserWebhookKey[]>([]);
  const [loadingWebhooks, setLoadingWebhooks] = useState(false);
  const [newWhName, setNewWhName] = useState('');
  const [newRawWhKey, setNewRawWhKey] = useState<{ name: string; raw_key: string } | null>(null);
  const [copiedWh, setCopiedWh] = useState(false);
  const [whSnippetTab, setWhSnippetTab] = useState<'curl' | 'node' | 'python' | 'grafana' | 'weekly'>('curl');
  const [copiedWhId, setCopiedWhId] = useState<string>('');
  const [showWhGuide, setShowWhGuide] = useState(true);
  const [testingWh, setTestingWh] = useState(false);

  // Admin Users
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<'user' | 'admin'>('user');
  const [creatingUser, setCreatingUser] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-domain';

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await api.listSessions();
      setSessions(res.items || []);
      if (res.idle_ttl_hours) setIdleTtlHours(res.idle_ttl_hours);
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  const loadWebhooks = useCallback(async () => {
    setLoadingWebhooks(true);
    try {
      const res = await api.listWebhookKeys();
      setWebhookKeys(res.items);
    } finally {
      setLoadingWebhooks(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    if (user.role !== 'admin') return;
    setLoadingUsers(true);
    try {
      const res = await api.listAdminUsers();
      setAllUsers(res.items);
    } finally {
      setLoadingUsers(false);
    }
  }, [user.role]);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setDisplayName(user.display_name);
    setTelegramChatId(user.telegram_chat_id || '');
    setGeminiKey('');
    setNewRawWhKey(null);
    loadSessions().catch(() => {});
    loadWebhooks().catch(() => {});
    if (user.role === 'admin') {
      loadUsers().catch(() => {});
    }
  }, [open, user, loadSessions, loadWebhooks, loadUsers]);

  if (!open) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setNotice(null);
    try {
      const res = await api.updateProfile({
        display_name: displayName.trim(),
        telegram_chat_id: telegramChatId.trim() || null,
        gemini_api_key: geminiKey.trim() || undefined,
      });
      onUserUpdated(res.user);
      setGeminiKey('');
      setNotice({ ok: true, text: 'บันทึกโปรไฟล์และ Gemini API Key เรียบร้อยแล้ว' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleClearGeminiKey = async () => {
    if (!window.confirm('ต้องการลบ Gemini API Key ส่วนตัวออกจากบัญชีนี้ใช่หรือไม่?')) return;
    const res = await api.updateProfile({ clear_gemini_api_key: true });
    onUserUpdated(res.user);
    setNotice({ ok: true, text: 'ลบ Gemini API Key ออกจากบัญชีแล้ว' });
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangingPass(true);
    setNotice(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setNotice({ ok: true, text: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว และออกจากระบบในอุปกรณ์อื่นทั้งหมดแล้ว' });
      loadSessions().catch(() => {});
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ' });
    } finally {
      setChangingPass(false);
    }
  };

  const handleRevokeSession = async (session: UserSessionItem) => {
    if (!window.confirm(`ต้องการบังคับออกจากระบบบน "${session.device_label}" ใช่หรือไม่?`)) return;
    setRevokingSessionId(session.id);
    setNotice(null);
    try {
      await api.revokeSession(session.id);
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
      setNotice({ ok: true, text: `ออกจากระบบบน "${session.device_label}" เรียบร้อยแล้ว` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'ไม่สามารถยกเลิกเซสชันได้' });
    } finally {
      setRevokingSessionId(null);
    }
  };

  const handleRevokeOtherSessions = async () => {
    if (!window.confirm('ต้องการออกจากระบบในอุปกรณ์อื่นทั้งหมด (คงไว้เฉพาะเครื่องนี้) ใช่หรือไม่?')) return;
    setRevokingOthers(true);
    setNotice(null);
    try {
      const res = await api.revokeOtherSessions();
      await loadSessions();
      setNotice({
        ok: true,
        text: res.revoked_count > 0
          ? `ออกจากระบบในอุปกรณ์อื่น ${res.revoked_count} เครื่องเรียบร้อยแล้ว`
          : 'ไม่มีอุปกรณ์อื่นที่ล็อกอินอยู่',
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'ไม่สามารถออกจากระบบเครื่องอื่นได้' });
    } finally {
      setRevokingOthers(false);
    }
  };

  const formatSessionTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleString('th-TH', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const isMobileSession = (label: string) => /iphone|ipad|android/i.test(label);

  const handleCreateWebhookKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWhName.trim()) return;
    setNotice(null);
    try {
      const created = await api.createWebhookKey(newWhName.trim());
      setNewRawWhKey({ name: created.name, raw_key: created.raw_key });
      setNewWhName('');
      await loadWebhooks();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'สร้าง Webhook Key ไม่สำเร็จ' });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    setNotice(null);
    try {
      await api.createAdminUser({
        username: newUsername.trim(),
        display_name: newDisplay.trim() || newUsername.trim(),
        password: newUserPass,
        role: newUserRole,
      });
      setNewUsername('');
      setNewDisplay('');
      setNewUserPass('');
      setNewUserRole('user');
      setNotice({ ok: true, text: 'สร้างบัญชีผู้ใช้ใหม่เรียบร้อยแล้ว' });
      await loadUsers();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'สร้างผู้ใช้ไม่สำเร็จ' });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleResetUserPass = async (u: UserProfile) => {
    const nextPass = window.prompt(`ตั้งรหัสผ่านใหม่ให้ @${u.username} (อย่างน้อย 6 ตัวอักษร):`);
    if (!nextPass || nextPass.length < 6) return;
    await api.updateAdminUser(u.id, { password: nextPass });
    setNotice({ ok: true, text: `รีเซ็ตรหัสผ่านให้ @${u.username} เรียบร้อยแล้ว` });
  };

  const personalItems: Array<{ key: SettingsTab; label: string; icon: React.ReactNode }> = [
    { key: 'profile', label: 'บัญชีและความปลอดภัย', icon: <User className="w-4 h-4" /> },
    { key: 'ai', label: 'AI & สไตล์การเขียน', icon: <Sparkles className="w-4 h-4" /> },
    { key: 'automation', label: 'สรุปอัตโนมัติ & เวลาทำงาน', icon: <CalendarClock className="w-4 h-4" /> },
    { key: 'webhooks', label: 'Webhooks & API', icon: <Webhook className="w-4 h-4" /> },
  ];

  const adminItems: Array<{ key: SettingsTab; label: string; icon: React.ReactNode }> = [
    { key: 'loki', label: 'Log Monitors (Loki)', icon: <Server className="w-4 h-4" /> },
    { key: 'ai-policy', label: 'นโยบายโมเดล AI', icon: <SlidersHorizontal className="w-4 h-4" /> },
    { key: 'users', label: `จัดการผู้ใช้ (${allUsers.length})`, icon: <Users className="w-4 h-4" /> },
  ];

  const selectTab = (next: SettingsTab) => {
    setNotice(null);
    setTab(next);
  };

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            กลับหน้าหลัก
          </button>
          <div>
            <h1 className="text-lg font-bold text-slate-900">ตั้งค่าบัญชี &amp; ระบบ</h1>
            <p className="text-xs text-slate-500">
              @{user.username} ({user.role === 'admin' ? 'Admin' : 'User'})
            </p>
          </div>
        </div>
      </div>

      {/* Mobile Horizontal Pill Navigation */}
      <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-1">
        {[...personalItems, ...(user.role === 'admin' ? adminItems : [])].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => selectTab(item.key)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap transition ${
              tab === item.key
                ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {/* Desktop Two-Column Layout: Left Sidebar + Right Content */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-5 items-start">
        <aside className="hidden lg:flex flex-col gap-4 bg-white border border-slate-200 rounded-2xl p-3 sticky top-20">
          <div className="space-y-1">
            <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              ตั้งค่าส่วนตัว
            </div>
            {personalItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => selectTab(item.key)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition text-left ${
                  tab === item.key
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {user.role === 'admin' && (
            <div className="space-y-1 pt-2 border-t border-slate-100">
              <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                ระบบ &amp; การเชื่อมต่อ (Admin)
              </div>
              {adminItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => selectTab(item.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition text-left ${
                    tab === item.key
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setConfirmLogoutOpen(true)}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 transition text-left"
            >
              <LogOut className="w-4 h-4" />
              <span>ออกจากระบบ (เครื่องนี้)</span>
            </button>
          </div>
        </aside>

        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-4 sm:p-6 space-y-4">
          {notice && (
            <div
              className={`p-3 rounded-xl border text-xs ${
                notice.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {notice.text}
            </div>
          )}

          {tab === 'profile' && (
            <div className="space-y-5">
              <form onSubmit={handleSaveProfile} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ชื่อแสดงผล</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm"
                  />
                </div>

                <div className="p-3.5 rounded-xl bg-indigo-50/50 border border-indigo-200/80 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-indigo-950 flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-indigo-600" />
                      Gemini API Key ส่วนตัว (จำเป็นสำหรับ AI)
                    </label>
                    {user.has_gemini_key ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-medium font-mono">
                        ตั้งค่าแล้ว ({user.gemini_key_prefix})
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                        ยังไม่ได้ตั้งค่า
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600">
                    ระบบเข้ารหัสคีย์ด้วย AES-256-GCM และใช้เฉพาะกับบัญชีของคุณเท่านั้น (ไม่มีคีย์ส่วนกลาง)
                  </p>
                  <input
                    type="password"
                    placeholder={
                      user.has_gemini_key
                        ? 'กรอกคีย์ใหม่หากต้องการเปลี่ยน (เว้นว่างเพื่อใช้คีย์เดิม)'
                        : 'วาง Gemini API Key จาก Google AI Studio (AIza...)'
                    }
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-base sm:text-sm font-mono"
                  />
                  {user.has_gemini_key && (
                    <button
                      type="button"
                      onClick={handleClearGeminiKey}
                      className="text-[11px] text-rose-600 hover:underline font-medium"
                    >
                      ลบ Gemini API Key ออกจากบัญชี
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Telegram Chat ID ส่วนตัว (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น 123456789"
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm font-mono"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium"
                  >
                    {savingProfile && <Loader2 className="w-4 h-4 animate-spin" />}
                    บันทึกข้อมูลโปรไฟล์
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleChangePassword}
                className="pt-4 border-t border-slate-200 space-y-3"
              >
                <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-500" /> เปลี่ยนรหัสผ่าน
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="password"
                    required
                    placeholder="รหัสผ่านปัจจุบัน"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={changingPass}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium"
                  >
                    {changingPass ? 'กำลังเปลี่ยน...' : 'เปลี่ยนรหัสผ่าน'}
                  </button>
                </div>
              </form>

              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5 text-slate-500" /> อุปกรณ์ที่ล็อกอินอยู่
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      ต่ออายุอัตโนมัติทุกครั้งที่ใช้งาน — จะหลุดเฉพาะเครื่องที่ไม่ได้เข้าใช้งานเกิน{' '}
                      {idleTtlHours >= 24
                        ? `${Math.round(idleTtlHours / 24)} วัน`
                        : `${idleTtlHours} ชั่วโมง`}
                    </p>
                  </div>
                  {sessions.filter((s) => !s.is_current).length > 0 && (
                    <button
                      type="button"
                      onClick={handleRevokeOtherSessions}
                      disabled={revokingOthers}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-xs font-medium"
                    >
                      {revokingOthers ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <LogOut className="w-3.5 h-3.5" />
                      )}
                      ออกทุกเครื่องอื่น
                    </button>
                  )}
                </div>

                {loadingSessions ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> กำลังโหลดรายการอุปกรณ์...
                  </div>
                ) : sessions.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">
                    ยังไม่พบรายการอุปกรณ์ที่บันทึกไว้ (ระบบจะบันทึกอัตโนมัติเมื่อล็อกอินครั้งถัดไป)
                  </p>
                ) : (
                  <div className="space-y-2">
                    {sessions.map((s) => {
                      const mobile = isMobileSession(s.device_label);
                      return (
                        <div
                          key={s.id}
                          className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 ${
                            s.is_current
                              ? 'border-emerald-200 bg-emerald-50/50'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div
                              className={`mt-0.5 p-1.5 rounded-lg shrink-0 ${
                                s.is_current
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {mobile ? (
                                <Smartphone className="w-4 h-4" />
                              ) : (
                                <Monitor className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-800 truncate">
                                  {s.device_label}
                                </span>
                                {s.is_current && (
                                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-semibold">
                                    เครื่องนี้
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 space-y-0.5">
                                <div>
                                  ใช้งานล่าสุด: {formatSessionTime(s.last_seen_at)}
                                  {s.ip_address ? ` · IP ${s.ip_address}` : ''}
                                </div>
                                <div>
                                  หมดอายุหากไม่ใช้งาน: {formatSessionTime(s.expires_at)}
                                </div>
                              </div>
                            </div>
                          </div>
                          {!s.is_current && (
                            <button
                              type="button"
                              onClick={() => handleRevokeSession(s)}
                              disabled={revokingSessionId === s.id}
                              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 text-slate-600 text-xs font-medium"
                            >
                              {revokingSessionId === s.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <LogOut className="w-3.5 h-3.5" />
                              )}
                              เตะออก
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'webhooks' && (() => {
            const sampleKey = newRawWhKey?.raw_key || 'wl_wh_YOUR_WEBHOOK_KEY';
            const notifyUrl = `${origin}/api/webhooks/notify`;
            const grafanaUrl = `${origin}/api/webhooks/grafana`;
            const weeklyAutomationUrl = `${origin}/api/automation/weekly-report/latest`;
            const copyText = async (id: string, value: string) => {
              await navigator.clipboard.writeText(value);
              setCopiedWhId(id);
              setTimeout(() => setCopiedWhId(''), 1800);
            };
            const snippets: Record<'curl' | 'node' | 'python' | 'grafana' | 'weekly', { label: string; code: string }> = {
              curl: {
                label: 'cURL',
                code: `curl -X POST "${notifyUrl}" \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Key: ${sampleKey}" \
  -d '{"title":"Deploy สำเร็จ","message":"บริการ API อัปเดตเวอร์ชันใหม่แล้ว","source":"ci-cd"}'`,
              },
              node: {
                label: 'Node.js',
                code: `await fetch("${notifyUrl}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Webhook-Key": "${sampleKey}",
  },
  body: JSON.stringify({
    title: "Backup เสร็จสิ้น",
    message: "สำรองฐานข้อมูลประจำวันเรียบร้อย",
    source: "cron-backup",
  }),
});`,
              },
              python: {
                label: 'Python',
                code: `import requests

requests.post(
    "${notifyUrl}",
    headers={"X-Webhook-Key": "${sampleKey}"},
    json={
        "title": "Job เสร็จสมบูรณ์",
        "message": "ประมวลผลข้อมูลรอบดึกเรียบร้อย",
        "source": "python-worker",
    },
    timeout=10,
)`,
              },
              grafana: {
                label: 'Grafana',
                code: `# ใน Grafana > Alerting > Contact points > เลือก Type: Webhook
URL: ${grafanaUrl}?key=${sampleKey}
HTTP Method: POST

# (หรือใส่ Header แทน query ?key=)
# Header Name: X-Webhook-Key
# Header Value: ${sampleKey}`,
              },
              weekly: {
                label: 'LINE Auto',
                code: `# ดึงข้อความสรุปรายสัปดาห์ + รูปฉบับเกลาล่าสุด (ถ้ามี)
curl -X GET "${weeklyAutomationUrl}" \
  -H "X-API-Key: ${sampleKey}"

# ตัวอย่าง JSON ที่ตอบกลับ:
# {
#   "message": "📊 สรุปความคืบหน้าประจำสัปดาห์...",
#   "images": ["${origin}/api/automation/weekly-report/images/1.png?exp=...&sig=..."]
# }`,
              },
            };

            const handleTestWebhookPush = async () => {
              setTestingWh(true);
              setNotice(null);
              try {
                const res = await api.testWebhookNotification();
                const pushSent = res.push?.sent_count || 0;
                setNotice({
                  ok: true,
                  text:
                    pushSent > 0
                      ? `ส่งแจ้งเตือนทดสอบเข้าแอปและ Push (${pushSent} อุปกรณ์) สำเร็จแล้ว`
                      : 'ส่งแจ้งเตือนทดสอบเข้ากล่องข้อความในแอปแล้ว (หากต้องการเด้งบนมือถือ กรุณาเปิดรับแจ้งเตือน Push)',
                });
              } catch (err) {
                setNotice({
                  ok: false,
                  text: err instanceof Error ? err.message : 'ส่งแจ้งเตือนทดสอบไม่สำเร็จ',
                });
              } finally {
                setTestingWh(false);
              }
            };

            return (
              <div className="space-y-4">
                {/* Use-case summary + quick test button */}
                <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200/80 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="space-y-0.5">
                      <h3 className="text-xs font-semibold text-indigo-950 flex items-center gap-1.5">
                        <BellRing className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        Webhook แจ้งเตือนส่วนตัว (@{user.username})
                      </h3>
                      <p className="text-[11px] text-indigo-900/80 leading-relaxed">
                        ใช้ส่งแจ้งเตือนจากสคริปต์/เซิร์ฟเวอร์ภายนอกเข้าบัญชีของคุณโดยตรง (ไม่ปนกับผู้ใช้อื่น):
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={testingWh}
                      onClick={handleTestWebhookPush}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium shrink-0"
                    >
                      {testingWh ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      ทดสอบส่งแจ้งเตือน
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="p-2.5 rounded-lg bg-white/90 border border-indigo-100">
                      <span className="font-semibold text-slate-800 block">1. แจ้งเตือนทั่วไป (Notify)</span>
                      <span className="text-slate-600">
                        ยิงจาก CI/CD, Deploy script, Backup หรือ CronJob เพื่อเด้งเตือนเข้าแอป + มือถือ
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white/90 border border-indigo-100">
                      <span className="font-semibold text-slate-800 block">2. Grafana Alert + AI วิเคราะห์</span>
                      <span className="text-slate-600">
                        ส่ง Alert จาก Grafana เข้ามา ระบบจะใช้ Gemini Key ของคุณสรุปความเสี่ยงและวิธีแก้ให้ทันที
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white/90 border border-indigo-100">
                      <span className="font-semibold text-slate-800 block">3. ดึงสรุปรายสัปดาห์ (UI Automation)</span>
                      <span className="text-slate-600">
                        ให้สคริปต์ดึงข้อความสรุป + ลิงก์รูปฉบับเกลาของสัปดาห์นี้เป็น JSON ไปส่งต่อเข้า LINE
                      </span>
                    </div>
                  </div>
                </div>

                {newRawWhKey && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                    <p className="text-xs font-semibold text-emerald-900">
                      สร้างคีย์ &quot;{newRawWhKey.name}&quot; สำเร็จ (คัดลอกเก็บไว้ตอนนี้ ระบบแสดงครั้งเดียว)
                    </p>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <code className="flex-1 px-2.5 py-2 sm:py-1.5 rounded bg-white border border-emerald-200 text-xs font-mono break-all">
                        {newRawWhKey.raw_key}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(newRawWhKey.raw_key);
                          setCopiedWh(true);
                          setTimeout(() => setCopiedWh(false), 1800);
                        }}
                        className="px-3 py-2 sm:py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium inline-flex items-center justify-center gap-1 shrink-0"
                      >
                        {copiedWh ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedWh ? 'คัดลอกแล้ว' : 'คัดลอกคีย์'}
                      </button>
                    </div>
                  </div>
                )}

                <form onSubmit={handleCreateWebhookKey} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    required
                    placeholder="ชื่อคีย์ เช่น Grafana Prod, Deploy Script"
                    value={newWhName}
                    onChange={(e) => setNewWhName(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2.5 sm:py-2 text-base sm:text-xs"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 px-3.5 py-2.5 sm:py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" /> สร้างคีย์
                  </button>
                </form>

                {loadingWebhooks ? (
                  <div className="py-5 flex justify-center text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin" />
                  </div>
                ) : webhookKeys.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-4 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                    ยังไม่มี Webhook Key ส่วนตัว — กด &quot;สร้างคีย์&quot; ด้านบนเพื่อเริ่มใช้งาน
                  </p>
                ) : (
                  <div className="space-y-2">
                    {webhookKeys.map((wk) => (
                      <div
                        key={wk.id}
                        className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                          wk.is_active ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium text-slate-900 truncate">{wk.name}</span>
                            <code className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                              {wk.key_prefix}
                            </code>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            ใช้ล่าสุด:{' '}
                            {wk.last_used_at ? new Date(wk.last_used_at).toLocaleString('th-TH') : 'ยังไม่เคยใช้'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            title={wk.is_active ? 'ปิดใช้งานชั่วคราว' : 'เปิดใช้งาน'}
                            onClick={async () => {
                              await api.updateWebhookKey(wk.id, { is_active: !wk.is_active });
                              await loadWebhooks();
                            }}
                            className={`p-2 sm:p-1.5 rounded-lg border ${
                              wk.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-white text-slate-400'
                            }`}
                          >
                            <Power className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="ลบคีย์"
                            onClick={async () => {
                              if (!window.confirm(`ลบ Webhook Key "${wk.name}" ใช่หรือไม่?`)) return;
                              await api.deleteWebhookKey(wk.id);
                              await loadWebhooks();
                            }}
                            className="p-2 sm:p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Collapsible Endpoints + Code Examples */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowWhGuide((v) => !v)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-800 hover:bg-slate-100/70"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-indigo-600" />
                      Endpoints และตัวอย่างการเชื่อมต่อ
                    </span>
                    {showWhGuide ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                  </button>

                  {showWhGuide && (
                    <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-slate-200/80">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                          <div className="min-w-0">
                            <span className="text-[10px] font-semibold text-indigo-600 uppercase block">Notify General</span>
                            <code className="text-[11px] font-mono text-slate-700 break-all">{notifyUrl}</code>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText('ep-notify', notifyUrl)}
                            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700 shrink-0"
                          >
                            {copiedWhId === 'ep-notify' ? 'คัดลอกแล้ว' : 'Copy'}
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                          <div className="min-w-0">
                            <span className="text-[10px] font-semibold text-rose-600 uppercase block">Grafana Alert + AI</span>
                            <code className="text-[11px] font-mono text-slate-700 break-all">{grafanaUrl}</code>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText('ep-grafana', grafanaUrl)}
                            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700 shrink-0"
                          >
                            {copiedWhId === 'ep-grafana' ? 'คัดลอกแล้ว' : 'Copy'}
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                          <div className="min-w-0">
                            <span className="text-[10px] font-semibold text-emerald-600 uppercase block">Weekly Report Automation (GET)</span>
                            <code className="text-[11px] font-mono text-slate-700 break-all">{weeklyAutomationUrl}</code>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText('ep-weekly', weeklyAutomationUrl)}
                            className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700 shrink-0"
                          >
                            {copiedWhId === 'ep-weekly' ? 'คัดลอกแล้ว' : 'Copy'}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1 overflow-x-auto">
                            {(['curl', 'node', 'python', 'grafana', 'weekly'] as const).map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => setWhSnippetTab(t)}
                                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
                                  whSnippetTab === t
                                    ? 'bg-slate-900 text-white'
                                    : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                {snippets[t].label}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText('snippet', snippets[whSnippetTab].code)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
                          >
                            {copiedWhId === 'snippet' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedWhId === 'snippet' ? 'คัดลอกโค้ดแล้ว' : 'คัดลอกโค้ด'}
                          </button>
                        </div>
                        <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] leading-relaxed overflow-x-auto">
                          {snippets[whSnippetTab].code}
                        </pre>
                        {!newRawWhKey && (
                          <p className="text-[10px] text-slate-500">
                            * แทนที่ <code className="font-mono">wl_wh_YOUR_WEBHOOK_KEY</code> ด้วยคีย์ของคุณ (เมื่อสร้างคีย์ใหม่ ระบบจะใส่คีย์จริงในตัวอย่างให้อัตโนมัติ)
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {tab === 'users' && user.role === 'admin' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateUser}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
              >
                <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-indigo-600" /> เพิ่มผู้ใช้ใหม่
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="username (ภาษาอังกฤษ/ตัวเลข)"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs font-mono"
                  />
                  <input
                    type="text"
                    required
                    placeholder="ชื่อแสดงผล เช่น Somchai"
                    value={newDisplay}
                    onChange={(e) => setNewDisplay(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="รหัสผ่านเริ่มต้น (อย่างน้อย 6 ตัว)"
                    value={newUserPass}
                    onChange={(e) => setNewUserPass(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
                  />
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as 'user' | 'admin')}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
                  >
                    <option value="user">User (ผู้ใช้ทั่วไป)</option>
                    <option value="admin">Admin (ผู้ดูแลระบบ)</option>
                  </select>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
                  >
                    {creatingUser && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    สร้างบัญชีผู้ใช้
                  </button>
                </div>
              </form>

              {loadingUsers ? (
                <div className="py-6 flex justify-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : (
                <div className="space-y-2">
                  {allUsers.map((u) => (
                    <div
                      key={u.id}
                      className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                        u.is_active ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-slate-900">{u.display_name}</span>
                          <span className="text-xs font-mono text-slate-500">@{u.username}</span>
                          {u.role === 'admin' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold">
                              <Shield className="w-2.5 h-2.5" /> Admin
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                              u.has_gemini_key
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {u.has_gemini_key ? 'มี Gemini Key' : 'ยังไม่ใส่ Key'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleResetUserPass(u)}
                          className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                        >
                          รีเซ็ตรหัส
                        </button>
                        {u.id !== user.id && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.updateAdminUser(u.id, { is_active: !u.is_active });
                                await loadUsers();
                              }}
                              className={`p-1.5 rounded-lg border ${
                                u.is_active
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-white text-slate-400'
                              }`}
                              title={u.is_active ? 'ปิดใช้งานบัญชี' : 'เปิดใช้งานบัญชี'}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.confirm(`ลบบัญชี @${u.username} และข้อมูลทั้งหมดของเขาทิ้งถาวรใช่หรือไม่?`)) {
                                  return;
                                }
                                await api.deleteAdminUser(u.id);
                                await loadUsers();
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              title="ลบบัญชี"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'ai' && (
            <AiPreferencesTab
              user={user}
              onUserUpdated={onUserUpdated}
              onNotice={setNotice}
            />
          )}

          {tab === 'automation' && (
            <AutomationSettingsTab user={user} onNotice={setNotice} />
          )}

          {tab === 'loki' && user.role === 'admin' && (
            <LokiMonitorsTab onNotice={setNotice} />
          )}

          {tab === 'ai-policy' && user.role === 'admin' && (
            <AdminAiPolicySection onNotice={setNotice} />
          )}
          </div>

          {/* Mobile Footer with Logout */}
          <div className="lg:hidden px-4 py-3 border-t border-slate-200 bg-slate-50/80 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setConfirmLogoutOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-xs font-semibold transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              ออกจากระบบ (เครื่องนี้)
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium transition"
            >
              กลับหน้าหลัก
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog before Logout */}
      {confirmLogoutOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => {
            if (!loggingOut) setConfirmLogoutOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <LogOut className="w-4 h-4" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-bold text-slate-900">ยืนยันออกจากระบบ</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  ต้องการออกจากระบบบัญชี <span className="font-semibold text-slate-800">@{user.username}</span> บนอุปกรณ์นี้ใช่หรือไม่?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setConfirmLogoutOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-medium transition"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleConfirmLogout}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold transition"
              >
                {loggingOut ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogOut className="w-3.5 h-3.5" />
                )}
                <span>{loggingOut ? 'กำลังออก...' : 'ออกจากระบบ'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
