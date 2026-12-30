import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CalendarDays,
  CalendarRange,
  Download,
  FileCode2,
  FileText,
  GitCommit,
  Loader2,
  Pin,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AnalyticsOverview,
  Project,
  WeeklyOverviewResponse,
  WorkCalendarResponse,
} from '../types';
import { ActivityHeatmap } from '../components/ActivityHeatmap';
import { WorkCalendarView } from '../components/WorkCalendarView';
import { WeeklyOverviewView, getMondayOfWeekIso } from '../components/WeeklyOverviewView';

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function currentMonthIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function daysAgoIso(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const AnalyticsPage: React.FC = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [periodDays, setPeriodDays] = useState<number>(90);
  const [calendarMode, setCalendarMode] = useState<'weekly' | 'monthly'>('weekly');
  const [weekStart, setWeekStart] = useState(getMondayOfWeekIso());
  const [includeSunday, setIncludeSunday] = useState(false);
  const [month, setMonth] = useState(currentMonthIso());
  const [autoSpan, setAutoSpan] = useState(true);
  const [selectedDate, setSelectedDate] = useState<string | null>(todayIso());

  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [calendar, setCalendar] = useState<WorkCalendarResponse | null>(null);
  const [weeklyOverview, setWeeklyOverview] = useState<WeeklyOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingCalendar, setLoadingCalendar] = useState(true);
  const [loadingWeekly, setLoadingWeekly] = useState(true);
  const [weeklyError, setWeeklyError] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [exportYear, setExportYear] = useState<number>(() => new Date().getFullYear());
  const [exportFormat, setExportFormat] = useState<'markdown' | 'json'>('markdown');
  const [exportIncludePrompt, setExportIncludePrompt] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    api
      .listProjects()
      .then((res) => setProjects(res.items))
      .catch(() => {});
  }, []);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const data = await api.getAnalyticsOverview({
        start_date: daysAgoIso(periodDays - 1),
        end_date: todayIso(),
        project_id: projectId ? Number(projectId) : undefined,
        heatmap_days: Math.max(periodDays, 180),
      });
      setOverview(data);
    } finally {
      setLoadingOverview(false);
    }
  }, [periodDays, projectId]);

  const loadCalendar = useCallback(async () => {
    setLoadingCalendar(true);
    try {
      const data = await api.getWorkCalendar({
        month,
        project_id: projectId ? Number(projectId) : undefined,
        auto_span: autoSpan,
        max_span_days: 7,
      });
      setCalendar(data);
    } finally {
      setLoadingCalendar(false);
    }
  }, [month, projectId, autoSpan]);

  const loadWeekly = useCallback(async () => {
    setLoadingWeekly(true);
    setWeeklyError('');
    try {
      const data = await api.getWeeklyOverview({
        week_start: weekStart,
        include_sunday: includeSunday,
        project_id: projectId ? Number(projectId) : undefined,
        auto_span: autoSpan,
        max_span_days: 7,
      });
      setWeeklyOverview(data);
    } catch (err) {
      setWeeklyOverview(null);
      setWeeklyError(err instanceof Error ? err.message : 'ไม่สามารถโหลดภาพรวมรายสัปดาห์ได้');
    } finally {
      setLoadingWeekly(false);
    }
  }, [weekStart, includeSunday, projectId, autoSpan]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  useEffect(() => {
    loadWeekly();
  }, [loadWeekly]);

  const handleSelectHeatmapDate = (dateIso: string) => {
    const targetMonth = dateIso.slice(0, 7);
    if (targetMonth !== month) setMonth(targetMonth);
    setWeekStart(getMondayOfWeekIso(dateIso));
    setSelectedDate(dateIso);
  };

  const handleUpdateStartedDate = async (itemId: number, startedDate: string | null) => {
    await api.updateWorkItem(itemId, { started_date: startedDate });
    await Promise.all([loadCalendar(), loadWeekly()]);
  };

  const handleDeleteLeave = async (leaveId: number) => {
    await api.deleteLeave(leaveId);
    await loadCalendar();
  };

  const handleDeleteHoliday = async (holidayId: number) => {
    await api.deleteHoliday(holidayId);
    await Promise.all([loadCalendar(), loadWeekly()]);
  };

  const handleExportAnnual = async () => {
    setExporting(true);
    setExportMessage(null);
    try {
      const sp = new URLSearchParams();
      sp.set('year', String(exportYear));
      sp.set('format', exportFormat);
      sp.set('include_prompt', String(exportIncludePrompt));
      if (projectId) sp.set('project_id', projectId);

      const res = await fetch(`api/analytics/export-annual?${sp.toString()}`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `ส่งออกข้อมูลไม่สำเร็จ (${res.status})`);
      }

      const blob = await res.blob();
      const itemCount = res.headers.get('X-Worklog-Item-Count') || '0';
      const ext = exportFormat === 'json' ? 'json' : 'md';
      const suffix = projectId ? `-project-${projectId}` : '';
      const filename = `worklog-annual-${exportYear}${suffix}.${ext}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setExportMessage({
        ok: true,
        text: `ดาวน์โหลด ${filename} สำเร็จ (${itemCount} รายการ)`,
      });
    } catch (err) {
      setExportMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งออกข้อมูล',
      });
    } finally {
      setExporting(false);
    }
  };

  const kpis = overview?.kpis;
  const gitPct =
    kpis && kpis.total_items > 0 ? Math.round((kpis.git_count / kpis.total_items) * 100) : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-indigo-600" />
            Analytics, Heatmap &amp; ปฏิทินการทำงาน
          </h1>
          <p className="text-xs text-slate-500">
            ภาพรวมสถิติการทำงาน ความถี่รายวัน และปฏิทินแบบ Hybrid (ระบุวันเริ่มจริง + Smart Auto-Span 7 วันทำการ)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setExportMessage(null);
              setExportOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export รายปี (AI)</span>
          </button>

          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">ทุกโปรเจกต์</option>
            {projects.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-slate-200 bg-white overflow-hidden text-xs font-medium">
            {[
              [30, '30 วัน'],
              [90, '90 วัน'],
              [180, '6 เดือน'],
              [365, '1 ปี'],
            ].map(([days, label]) => (
              <button
                key={days}
                type="button"
                onClick={() => setPeriodDays(Number(days))}
                className={`px-2.5 py-1.5 transition ${
                  periodDays === Number(days)
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>รายการงานทั้งหมด ({periodDays} วัน)</span>
            <Activity className="w-4 h-4 text-indigo-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-slate-900">
            {loadingOverview ? '...' : kpis?.total_items ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            โปรเจกต์หลัก: {kpis?.top_project || '-'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Git vs Non-Code</span>
            <GitCommit className="w-4 h-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-slate-900">
            {loadingOverview ? '...' : `${gitPct}% / ${100 - gitPct}%`}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Git {kpis?.git_count ?? 0} &bull; Manual {kpis?.manual_count ?? 0}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>วันที่มีบันทึกงาน (Active Days)</span>
            <CalendarDays className="w-4 h-4 text-sky-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-slate-900">
            {loadingOverview ? '...' : kpis?.active_days ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">จากช่วง {periodDays} วันล่าสุด</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>งานสำคัญ / ติดปัญหา</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 flex items-center gap-2">
            <span>{kpis?.pinned_count ?? 0}</span>
            <span className="text-slate-300 font-normal">/</span>
            <span className="text-rose-600">{kpis?.blocker_count ?? 0}</span>
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 inline-flex items-center gap-1">
            <Pin className="w-3 h-3 text-amber-500" /> ปักหมุด / Blocker
          </p>
        </div>
      </div>

      {/* View Switcher: Weekly Overview (Report Card) vs Monthly Calendar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setCalendarMode('weekly')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                calendarMode === 'weekly'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <CalendarRange className="w-3.5 h-3.5" />
              ภาพรวมรายสัปดาห์ (แคปรายงาน)
            </button>
            <button
              type="button"
              onClick={() => setCalendarMode('monthly')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                calendarMode === 'monthly'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              ปฏิทินรายเดือน
            </button>
          </div>
        </div>

        {calendarMode === 'weekly' ? (
          <WeeklyOverviewView
            data={weeklyOverview}
            loading={loadingWeekly}
            error={weeklyError}
            weekStart={weekStart}
            includeSunday={includeSunday}
            autoSpan={autoSpan}
            projectId={projectId ? Number(projectId) : null}
            projectFilterName={
              projectId
                ? projects.find((p) => String(p.id) === projectId)?.name || null
                : null
            }
            onChangeWeekStart={setWeekStart}
            onToggleIncludeSunday={setIncludeSunday}
            onToggleAutoSpan={setAutoSpan}
            onRetry={loadWeekly}
            onPolishedReportChange={(report) =>
              setWeeklyOverview((prev) => (prev ? { ...prev, polished_report: report } : prev))
            }
          />
        ) : (
          <WorkCalendarView
            calendar={calendar}
            loading={loadingCalendar}
            month={month}
            autoSpan={autoSpan}
            selectedDate={selectedDate}
            onChangeMonth={setMonth}
            onToggleAutoSpan={setAutoSpan}
            onSelectDate={setSelectedDate}
            onUpdateStartedDate={handleUpdateStartedDate}
            onDeleteLeave={handleDeleteLeave}
            onDeleteHoliday={handleDeleteHoliday}
          />
        )}
      </div>

      {/* Activity Heatmap */}
      {overview && (
        <ActivityHeatmap
          cells={overview.heatmap}
          selectedDate={selectedDate}
          onSelectDate={handleSelectHeatmapDate}
        />
      )}

      {/* Breakdown Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-sm space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">สัดส่วนงานแยกตามโปรเจกต์</h2>
          {loadingOverview ? (
            <div className="py-6 flex justify-center text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          ) : !overview || overview.by_project.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">ยังไม่มีข้อมูลในช่วงเวลานี้</p>
          ) : (
            <div className="space-y-3">
              {overview.by_project.map((p) => (
                <div key={String(p.project_id ?? 'general')} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: p.project_color }}
                      />
                      {p.project_name}
                    </span>
                    <span className="text-slate-500 font-mono">
                      {p.count} ({p.percentage}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${Math.max(p.percentage, 2)}%`, backgroundColor: p.project_color }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-sm space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">สัดส่วนงานแยกตามหัวข้อ (Category)</h2>
          {loadingOverview ? (
            <div className="py-6 flex justify-center text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          ) : !overview || overview.by_category.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">ยังไม่มีข้อมูลในช่วงเวลานี้</p>
          ) : (
            <div className="space-y-3">
              {overview.by_category.map((c) => (
                <div key={c.category_id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">{c.category_name}</span>
                    <span className="text-slate-500 font-mono">
                      {c.count} ({c.percentage}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-500 transition-all"
                      style={{ width: `${Math.max(c.percentage, 2)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {exportOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-indigo-600" />
                <h2 className="text-sm font-semibold text-slate-900">
                  ส่งออกข้อมูลดิบทั้งปี (สำหรับ AI Pro)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                ดึงรายการงานทั้งปีพร้อม KPI จริงแยกตามโปรเจกต์และไตรมาส (Q1–Q4) สำหรับนำไปอัปโหลดให้ AI Pro สรุปต่อได้ทันที โดยไม่กินโควต้า API ในระบบ
                {projectId && (
                  <span className="block mt-1 font-medium text-indigo-700">
                    * กำลังกรองเฉพาะโปรเจกต์ที่เลือกไว้ด้านบน
                  </span>
                )}
              </p>

              <div>
                <label className="block font-medium text-slate-700 mb-1">เลือกปี (ค.ศ.)</label>
                <select
                  value={exportYear}
                  onChange={(e) => setExportYear(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {[0, 1, 2].map((offset) => {
                    const y = new Date().getFullYear() - offset;
                    return (
                      <option key={y} value={y}>
                        {y} (พ.ศ. {y + 543})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-medium text-slate-700">รูปแบบไฟล์</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setExportFormat('markdown')}
                    className={`p-3 rounded-xl border text-left transition ${
                      exportFormat === 'markdown'
                        ? 'border-indigo-500 bg-indigo-50/70 text-indigo-900 ring-1 ring-indigo-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <FileText className="w-3.5 h-3.5" />
                      Markdown (.md)
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">แนะนำสำหรับวางใน AI Pro</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setExportFormat('json')}
                    className={`p-3 rounded-xl border text-left transition ${
                      exportFormat === 'json'
                        ? 'border-indigo-500 bg-indigo-50/70 text-indigo-900 ring-1 ring-indigo-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <FileCode2 className="w-3.5 h-3.5" />
                      JSON (.json)
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">สำหรับนำไปประมวลผลต่อ</p>
                  </button>
                </div>
              </div>

              {exportFormat === 'markdown' && (
                <label className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exportIncludePrompt}
                    onChange={(e) => setExportIncludePrompt(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span className="text-slate-700">
                    แนบ <strong>Prompt สรุปผู้บริหาร 3 ชั้น</strong> ไว้บนสุดของไฟล์ (อัปโหลดปุ๊บสั่ง AI สรุปได้ทันที)
                  </span>
                </label>
              )}

              {exportMessage && (
                <div
                  className={`p-2.5 rounded-lg border ${
                    exportMessage.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {exportMessage.text}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setExportOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium"
                >
                  ปิด
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={handleExportAnnual}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold"
                >
                  {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  {exporting ? 'กำลังเตรียมไฟล์...' : 'ดาวน์โหลดไฟล์'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
