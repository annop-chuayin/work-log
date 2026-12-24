import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Loader2,
  Pencil,
  Play,
  Plus,
  Save,
  Server,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type { LogMonitorItem, LogMonitorPreset, LokiIntegrationConfig } from '../types';

interface LokiMonitorsTabProps {
  onNotice: (notice: { ok: boolean; text: string } | null) => void;
}

const PRESET_OPTIONS: Array<{ value: LogMonitorPreset; label: string; desc: string }> = [
  {
    value: 'generic',
    label: 'Generic LogQL',
    desc: 'นับบรรทัด Log + Error/Warning ทั่วไป ใช้ได้กับทุกแอป',
  },
  {
    value: 'app_php',
    label: 'App / PHP / Nginx',
    desc: 'วิเคราะห์ประสิทธิภาพ Response Time, Slow Query และ AI Insight',
  },
  {
    value: 'os_linux',
    label: 'Linux OS / Systemd',
    desc: 'วิเคราะห์ความปลอดภัย OS, SSH/Auth, Kernel, Service Error และ AI Insight',
  },
];

const EMPTY_MONITOR_FORM = {
  name: '',
  preset: 'generic' as LogMonitorPreset,
  loki_query: '',
  schedule_time: '18:30',
  enabled: true,
  use_ai: true,
  send_fcm: true,
  target_usernames: '',
};

export const LokiMonitorsTab: React.FC<LokiMonitorsTabProps> = ({ onNotice }) => {
  const [config, setConfig] = useState<LokiIntegrationConfig | null>(null);
  const [monitors, setMonitors] = useState<LogMonitorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    labels_sample?: string[];
  } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_MONITOR_FORM);
  const [savingMonitor, setSavingMonitor] = useState(false);
  const [runningMonitorId, setRunningMonitorId] = useState<number | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cfgRes, monRes] = await Promise.all([api.getLokiConfig(), api.listLogMonitors()]);
      setConfig(cfgRes.config);
      setMonitors(monRes.monitors || []);
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูล Loki Monitors ได้',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSavingConfig(true);
    onNotice(null);
    try {
      const res = await api.updateLokiConfig({
        enabled: config.enabled,
        base_url: config.base_url,
        timeout_ms: config.timeout_ms,
        limit: config.limit,
        ai_model: config.ai_model,
        grafana_enrichment_enabled: config.grafana_enrichment_enabled,
      });
      setConfig(res.config);
      onNotice({ ok: true, text: 'บันทึกการตั้งค่าการเชื่อมต่อ Loki เรียบร้อยแล้ว' });
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'บันทึกการเชื่อมต่อ Loki ไม่สำเร็จ',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await api.testLokiConnection(config?.base_url || '');
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'ทดสอบการเชื่อมต่อไม่สำเร็จ',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const openCreateForm = () => {
    setEditingId(null);
    setForm(EMPTY_MONITOR_FORM);
    setFormOpen(true);
  };

  const openEditForm = (m: LogMonitorItem) => {
    setEditingId(m.id);
    setForm({
      name: m.name,
      preset: m.preset,
      loki_query: m.loki_query,
      schedule_time: m.schedule_time,
      enabled: m.enabled,
      use_ai: m.use_ai,
      send_fcm: m.send_fcm,
      target_usernames: m.target_usernames || '',
    });
    setFormOpen(true);
  };

  const handleSaveMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMonitor(true);
    onNotice(null);
    try {
      if (editingId) {
        await api.updateLogMonitor(editingId, form);
        onNotice({ ok: true, text: `อัปเดต Monitor "${form.name}" เรียบร้อยแล้ว` });
      } else {
        await api.createLogMonitor(form);
        onNotice({ ok: true, text: `เพิ่ม Monitor "${form.name}" เรียบร้อยแล้ว` });
      }
      setFormOpen(false);
      setEditingId(null);
      await loadAll();
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'บันทึก Log Monitor ไม่สำเร็จ',
      });
    } finally {
      setSavingMonitor(false);
    }
  };

  const handleToggleMonitor = async (m: LogMonitorItem) => {
    try {
      await api.updateLogMonitor(m.id, { enabled: !m.enabled });
      setMonitors((prev) =>
        prev.map((item) => (item.id === m.id ? { ...item, enabled: !m.enabled } : item))
      );
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'เปลี่ยนสถานะ Monitor ไม่สำเร็จ',
      });
    }
  };

  const handleDeleteMonitor = async (m: LogMonitorItem) => {
    if (!window.confirm(`ต้องการลบ Log Monitor "${m.name}" ใช่หรือไม่?`)) return;
    try {
      await api.deleteLogMonitor(m.id);
      setMonitors((prev) => prev.filter((item) => item.id !== m.id));
      onNotice({ ok: true, text: `ลบ Monitor "${m.name}" แล้ว` });
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ลบ Monitor ไม่สำเร็จ',
      });
    }
  };

  const handleRunMonitor = async (m: LogMonitorItem) => {
    setRunningMonitorId(m.id);
    onNotice(null);
    try {
      const res = await api.runLogMonitorNow(m.id);
      onNotice({
        ok: true,
        text: `รัน "${m.name}" สำเร็จ: ${res.summary}`,
      });
      await loadAll();
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : `รัน "${m.name}" ไม่สำเร็จ`,
      });
      await loadAll();
    } finally {
      setRunningMonitorId(null);
    }
  };

  if (loading || !config) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-500 gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
        กำลังโหลดการตั้งค่า Loki & Log Monitors...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Loki Connection Settings */}
      <form
        onSubmit={handleSaveConfig}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Server className="w-4 h-4 text-indigo-600" />
              การเชื่อมต่อ Grafana Loki (Optional Module)
            </h3>
            <p className="text-xs text-slate-500">
              โมดูลเสริมสำหรับระบบที่มี Grafana Loki — หากไม่ได้ใช้งาน สามารถปิดไว้ได้เลยโดยไม่กระทบฟีเจอร์หลัก
            </p>
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-xs font-semibold text-slate-700">
              {config.enabled ? 'เปิดใช้งาน' : 'ปิดไว้'}
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Loki Base URL</label>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="เช่น http://loki.monitoring.svc.cluster.local:3100"
                value={config.base_url}
                onChange={(e) => setConfig({ ...config, base_url: e.target.value })}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                disabled={testingConn || !config.base_url.trim()}
                onClick={handleTestConnection}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-slate-700"
              >
                {testingConn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                ทดสอบ
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Timeout (ms)</label>
            <input
              type="number"
              min={2000}
              max={120000}
              step={1000}
              value={config.timeout_ms}
              onChange={(e) => setConfig({ ...config, timeout_ms: Number(e.target.value) || 30000 })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Max Log Lines / Query</label>
            <input
              type="number"
              min={100}
              max={200000}
              step={1000}
              value={config.limit}
              onChange={(e) => setConfig({ ...config, limit: Number(e.target.value) || 50000 })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={config.grafana_enrichment_enabled}
            onChange={(e) =>
              setConfig({ ...config, grafana_enrichment_enabled: e.target.checked })
            }
            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          แนบ Log จริงจาก Loki อัตโนมัติเมื่อได้รับ Grafana Alert Webhook
        </label>

        {testResult && (
          <div
            className={`rounded-lg px-3 py-2 text-xs flex items-start gap-2 ${
              testResult.ok
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border border-rose-200 text-rose-800'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            )}
            <div className="space-y-1">
              <div className="font-medium">{testResult.message}</div>
              {testResult.labels_sample && testResult.labels_sample.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {testResult.labels_sample.map((lbl) => (
                    <span
                      key={lbl}
                      className="px-1.5 py-0.5 rounded bg-white/80 border border-emerald-200 font-mono text-[10px]"
                    >
                      {lbl}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingConfig}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold"
          >
            {savingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            บันทึกการเชื่อมต่อ
          </button>
        </div>
      </form>

      {/* Monitors List */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">รายการ Log Monitors ประจำวัน</h3>
            <p className="text-xs text-slate-500">
              ตั้งเวลาสรุป Log จาก Loki อัตโนมัติทุกวันผ่าน In-App Scheduler หรือกดรันทดสอบได้ทันที
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            เพิ่ม Monitor
          </button>
        </div>

        {formOpen && (
          <form
            onSubmit={handleSaveMonitor}
            className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3"
          >
            <div className="text-xs font-bold text-indigo-900">
              {editingId ? 'แก้ไข Log Monitor' : 'เพิ่ม Log Monitor ใหม่'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ชื่อ Monitor</label>
                <input
                  type="text"
                  required
                  placeholder="เช่น App Production Logs"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">รูปแบบการวิเคราะห์ (Preset)</label>
                <select
                  value={form.preset}
                  onChange={(e) => setForm({ ...form, preset: e.target.value as LogMonitorPreset })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {PRESET_OPTIONS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">LogQL Query</label>
                <input
                  type="text"
                  required
                  placeholder='เช่น {container="my-app"} หรือ {job="os-logs"}'
                  value={form.loki_query}
                  onChange={(e) => setForm({ ...form, loki_query: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">เวลารันประจำวัน (เวลาไทย)</label>
                <input
                  type="time"
                  value={form.schedule_time}
                  onChange={(e) => setForm({ ...form, schedule_time: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  ผู้รับแจ้งเตือน (username คั่นด้วย , หรือเว้นว่าง = Admin)
                </label>
                <input
                  type="text"
                  placeholder="เว้นว่างเพื่อส่งให้ Admin หลัก"
                  value={form.target_usernames}
                  onChange={(e) => setForm({ ...form, target_usernames: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                />
                เปิดใช้งาน
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.use_ai}
                  onChange={(e) => setForm({ ...form, use_ai: e.target.checked })}
                />
                วิเคราะห์สรุปด้วย AI
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.send_fcm}
                  onChange={(e) => setForm({ ...form, send_fcm: e.target.checked })}
                />
                ส่ง Push Notification (FCM)
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={savingMonitor}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
              >
                {savingMonitor && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                บันทึก Monitor
              </button>
            </div>
          </form>
        )}

        {monitors.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            ยังไม่มี Log Monitor — กด "เพิ่ม Monitor" เพื่อเริ่มตั้งเวลาสรุป Log จาก Loki
          </div>
        ) : (
          <div className="space-y-2.5">
            {monitors.map((m) => {
              const presetLabel =
                PRESET_OPTIONS.find((p) => p.value === m.preset)?.label || m.preset;
              const isRunning = runningMonitorId === m.id;
              return (
                <div
                  key={m.id}
                  className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    m.enabled ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-70'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-slate-900">{m.name}</span>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-semibold">
                        {presetLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-mono">
                        ทุกวัน {m.schedule_time}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-slate-600 truncate">{m.loki_query}</div>
                    {m.last_run_date && (
                      <div className="text-[11px] text-slate-500">
                        รันล่าสุด {m.last_run_date} —{' '}
                        <span
                          className={
                            m.last_run_status === 'error'
                              ? 'text-rose-600 font-semibold'
                              : 'text-emerald-700 font-semibold'
                          }
                        >
                          {m.last_run_status}
                        </span>
                        {m.last_run_summary ? ` (${m.last_run_summary})` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleMonitor(m)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                        m.enabled
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-500'
                      }`}
                    >
                      {m.enabled ? 'เปิดอยู่' : 'ปิดไว้'}
                    </button>
                    <button
                      type="button"
                      disabled={isRunning || !config.base_url}
                      onClick={() => handleRunMonitor(m)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 text-xs font-semibold"
                      title="รันสรุปวันนี้ทันที"
                    >
                      {isRunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      รัน
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(m)}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                      title="แก้ไข"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMonitor(m)}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                      title="ลบ"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
