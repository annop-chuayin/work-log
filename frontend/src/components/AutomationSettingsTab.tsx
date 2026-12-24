import React, { useEffect, useState } from 'react';
import { Bell, CalendarClock, Clock, Loader2, Play, Save } from 'lucide-react';
import { api } from '../api/client';
import type { UserAutomationSettings, UserProfile } from '../types';

interface AutomationSettingsTabProps {
  user: UserProfile;
  onNotice: (notice: { ok: boolean; text: string } | null) => void;
}

const THAI_WEEKDAYS = [
  { value: 1, label: 'วันจันทร์' },
  { value: 2, label: 'วันอังคาร' },
  { value: 3, label: 'วันพุธ' },
  { value: 4, label: 'วันพฤหัสบดี' },
  { value: 5, label: 'วันศุกร์' },
  { value: 6, label: 'วันเสาร์' },
  { value: 0, label: 'วันอาทิตย์' },
];

export const AutomationSettingsTab: React.FC<AutomationSettingsTabProps> = ({ user, onNotice }) => {
  const [settings, setSettings] = useState<UserAutomationSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningNow, setRunningNow] = useState(false);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const res = await api.getAutomationSettings();
      setSettings(res.settings);
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ไม่สามารถโหลดการตั้งค่าอัตโนมัติได้',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    onNotice(null);
    try {
      const res = await api.updateAutomationSettings({
        weekly_digest_enabled: settings.weekly_digest_enabled,
        weekly_digest_day: settings.weekly_digest_day,
        weekly_digest_time: settings.weekly_digest_time,
        weekly_digest_since_days: settings.weekly_digest_since_days,
        weekly_digest_sync_first: settings.weekly_digest_sync_first,
        weekly_digest_send_fcm: settings.weekly_digest_send_fcm,
        work_start_time: settings.work_start_time,
        work_end_time: settings.work_end_time,
        lunch_start_time: settings.lunch_start_time,
        lunch_end_time: settings.lunch_end_time,
      });
      setSettings(res.settings);
      onNotice({ ok: true, text: 'บันทึกการตั้งค่าสรุปอัตโนมัติและเวลาทำงานเรียบร้อยแล้ว' });
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'บันทึกการตั้งค่าไม่สำเร็จ',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRunWeeklyDigestNow = async () => {
    if (!user.has_gemini_key) {
      onNotice({
        ok: false,
        text: 'กรุณาตั้งค่า Gemini API Key ในแท็บ "บัญชีและความปลอดภัย" ก่อนรันสรุปรายสัปดาห์',
      });
      return;
    }
    setRunningNow(true);
    onNotice(null);
    try {
      const res = await api.runWeeklyDigestNow();
      setSettings(res.settings);
      if (res.skipped) {
        onNotice({
          ok: true,
          text: 'รันเสร็จสิ้น แต่ไม่พบรายการงานในช่วงวันที่กำหนดจึงข้ามการส่งสรุป',
        });
      } else {
        onNotice({
          ok: true,
          text: `สร้างสรุปรายสัปดาห์เรียบร้อยแล้ว (${res.item_count} รายการ) และส่งเข้ากล่องแจ้งเตือนแล้ว`,
        });
      }
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ไม่สามารถรันสรุปรายสัปดาห์ได้',
      });
      await loadSettings();
    } finally {
      setRunningNow(false);
    }
  };

  if (loading || !settings) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
        กำลังโหลดการตั้งค่าอัตโนมัติ...
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Weekly Digest Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-indigo-600" />
              สรุปงานประจำสัปดาห์อัตโนมัติ (In-App Scheduler)
            </h3>
            <p className="text-xs text-slate-500">
              ให้ระบบรวบรวมงานและสรุปด้วย AI ให้อัตโนมัติตามวันและเวลาไทย (Asia/Bangkok) โดยไม่ต้องพึ่ง K3s CronJob ภายนอก
            </p>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={settings.weekly_digest_enabled}
              onChange={(e) =>
                setSettings({ ...settings, weekly_digest_enabled: e.target.checked })
              }
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-xs font-semibold text-slate-700">
              {settings.weekly_digest_enabled ? 'เปิดใช้งาน' : 'ปิดไว้'}
            </span>
          </label>
        </div>

        {!user.has_gemini_key && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
            คุณยังไม่ได้ตั้งค่า Gemini API Key ส่วนตัว ระบบจะเริ่มรันสรุปอัตโนมัติได้หลังจากเพิ่มคีย์แล้ว
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">วันที่ต้องการให้สรุป</label>
            <select
              value={settings.weekly_digest_day}
              onChange={(e) =>
                setSettings({ ...settings, weekly_digest_day: Number(e.target.value) })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {THAI_WEEKDAYS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">เวลา (เวลาไทย)</label>
            <input
              type="time"
              value={settings.weekly_digest_time}
              onChange={(e) =>
                setSettings({ ...settings, weekly_digest_time: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">ดึงงานย้อนหลัง (วัน)</label>
            <input
              type="number"
              min={1}
              max={30}
              value={settings.weekly_digest_since_days}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  weekly_digest_since_days: Math.min(30, Math.max(1, Number(e.target.value) || 7)),
                })
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-4 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.weekly_digest_sync_first}
              onChange={(e) =>
                setSettings({ ...settings, weekly_digest_sync_first: e.target.checked })
              }
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            ซิงก์ Git อัตโนมัติก่อนสร้างสรุป
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.weekly_digest_send_fcm}
              onChange={(e) =>
                setSettings({ ...settings, weekly_digest_send_fcm: e.target.checked })
              }
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <Bell className="w-3.5 h-3.5 text-slate-500" />
            ส่ง Push Notification (FCM) เมื่อสรุปเสร็จ
          </label>
        </div>

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-500">
            {settings.weekly_digest_last_run_date ? (
              <span>
                รันล่าสุด: <strong className="text-slate-700">{settings.weekly_digest_last_run_date}</strong>{' '}
                <span
                  className={`px-1.5 py-0.5 rounded font-semibold ${
                    settings.weekly_digest_last_status === 'error'
                      ? 'bg-rose-100 text-rose-700'
                      : settings.weekly_digest_last_status === 'skipped'
                        ? 'bg-slate-100 text-slate-600'
                        : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {settings.weekly_digest_last_status || 'success'}
                </span>
                {settings.weekly_digest_last_error && (
                  <span className="ml-2 text-rose-600">{settings.weekly_digest_last_error}</span>
                )}
              </span>
            ) : (
              <span>ยังไม่เคยรันผ่านตัวตั้งเวลาในแอป</span>
            )}
          </div>

          <button
            type="button"
            disabled={runningNow || !user.has_gemini_key}
            onClick={handleRunWeeklyDigestNow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 text-xs font-semibold transition"
          >
            {runningNow ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {runningNow ? 'กำลังสรุป...' : 'ทดสอบรันสรุปตอนนี้'}
          </button>
        </div>
      </div>

      {/* Standard Work Hours Card */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-sky-600" />
            เวลาทำงานมาตรฐาน (สำหรับระบบวันลาและการแจ้งเตือนในอนาคต)
          </h3>
          <p className="text-xs text-slate-500">
            กำหนดเวลาเข้า-ออกงานและพักเที่ยงของคุณเอง เพื่อให้รองรับการทำงานที่ยืดหยุ่นของแต่ละองค์กร
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">เริ่มงาน</label>
            <input
              type="time"
              value={settings.work_start_time}
              onChange={(e) => setSettings({ ...settings, work_start_time: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">เลิกงาน</label>
            <input
              type="time"
              value={settings.work_end_time}
              onChange={(e) => setSettings({ ...settings, work_end_time: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">เริ่มพักเที่ยง</label>
            <input
              type="time"
              value={settings.lunch_start_time}
              onChange={(e) => setSettings({ ...settings, lunch_start_time: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">จบพักเที่ยง</label>
            <input
              type="time"
              value={settings.lunch_end_time}
              onChange={(e) => setSettings({ ...settings, lunch_end_time: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold shadow-sm transition"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          บันทึกการตั้งค่า
        </button>
      </div>
    </form>
  );
};
