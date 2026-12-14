import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  ExternalLink,
  FolderPlus,
  GitBranch,
  KeyRound,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type { UserProfile } from '../types';
import { api } from '../api/client';
import { isIosBrowserWithoutPwa, requestAndRegisterFcmToken } from '../lib/firebase';

interface OnboardingChecklistProps {
  user: UserProfile;
  projectCount: number;
  workItemCount: number;
  onOpenSettings: () => void;
  onNavigate: (tab: 'projects' | 'repositories') => void;
  onAddWorkItem: () => void;
}

export const OnboardingChecklist: React.FC<OnboardingChecklistProps> = ({
  user,
  projectCount,
  workItemCount,
  onOpenSettings,
  onNavigate,
  onAddWorkItem,
}) => {
  const storageKey = `worklog_onboarding_dismissed_${user.id}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(storageKey) === '1';
    } catch {
      return false;
    }
  });
  const [collapsed, setCollapsed] = useState(false);
  const [hasActiveRepo, setHasActiveRepo] = useState(false);
  const [pushReady, setPushReady] = useState(() =>
    typeof Notification !== 'undefined' ? Notification.permission === 'granted' : false
  );
  const [enablingPush, setEnablingPush] = useState(false);
  const [pushMsg, setPushMsg] = useState('');

  useEffect(() => {
    if (dismissed) return;
    api
      .listRepositories()
      .then((res) => setHasActiveRepo(res.items.length > 0))
      .catch(() => {});
  }, [dismissed]);

  if (dismissed) return null;

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (typeof document !== 'undefined' && ua.includes('Mac') && 'ontouchend' in document);
  const iosNeedsPwa = isIosBrowserWithoutPwa();

  const steps = [
    {
      id: 'gemini',
      done: Boolean(user.has_gemini_key),
      title: 'ตั้งค่า Gemini API Key ส่วนตัว',
      desc: 'จำเป็นสำหรับ AI Chat, สรุปงาน, เกลารายงาน และตรวจ Commit (เข้ารหัสเก็บแยกเฉพาะบัญชีคุณ)',
    },
    {
      id: 'project',
      done: projectCount > 0,
      title: 'สร้างโปรเจกต์แรกของคุณ',
      desc: 'ใช้จัดกลุ่มงานและผูก Repository (เช่น ชื่อระบบหรือชื่อแอปที่ดูแล)',
    },
    {
      id: 'work',
      done: hasActiveRepo || workItemCount > 0,
      title: 'เชื่อมต่อ Git Repository หรือบันทึกงานแรก',
      desc: 'ดึง Commit อัตโนมัติด้วยอีเมลของคุณ หรือกดบันทึกงานด้วยตัวเองก็ได้',
    },
    {
      id: 'push',
      done: pushReady,
      title: 'เปิดรับแจ้งเตือนบนมือถือ / คอม (PWA Push)',
      desc:
        iosNeedsPwa
          ? 'บน iPhone: กดปุ่ม "แชร์" ใน Safari → "เพิ่มไปยังหน้าจอโฮม" แล้วเปิดแอปจากไอคอนก่อนกดเปิดแจ้งเตือน'
          : 'รับแจ้งเตือนสรุปงานประจำสัปดาห์และ Webhook ทันทีบนอุปกรณ์นี้',
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const allDone = completedCount === steps.length;

  const handleDismiss = () => {
    try {
      localStorage.setItem(storageKey, '1');
    } catch {
      // Ignore storage error
    }
    setDismissed(true);
  };

  const handleEnablePush = async () => {
    setEnablingPush(true);
    setPushMsg('');
    try {
      const res = await requestAndRegisterFcmToken();
      if (res.ok) {
        setPushReady(true);
        setPushMsg('เปิดรับแจ้งเตือนบนอุปกรณ์นี้สำเร็จแล้ว!');
      } else {
        setPushMsg(res.message);
      }
    } catch (err) {
      setPushMsg(err instanceof Error ? err.message : 'เปิดรับแจ้งเตือนไม่สำเร็จ');
    } finally {
      setEnablingPush(false);
    }
  };

  return (
    <div className="mb-4 rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/90 via-white to-sky-50/70 shadow-sm overflow-hidden">
      <div className="px-4 py-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2.5 min-w-0 text-left flex-1"
        >
          <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                เริ่มต้นใช้งาน Worklog Hub
              </h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  allDone
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-indigo-100 text-indigo-800'
                }`}
              >
                {completedCount}/{steps.length} ขั้นตอน
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate">
              {allDone
                ? 'ตั้งค่าครบทุกขั้นตอนแล้ว! พร้อมใช้งาน Worklog Hub เต็มรูปแบบ'
                : 'ทำตาม 4 ขั้นตอนสั้นๆ เพื่อใช้งาน AI, Git Sync และแจ้งเตือนครบระบบ'}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? 'ขยายดูขั้นตอน' : 'พับเก็บ'}
            className="p-2 rounded-lg text-slate-500 hover:bg-white/80"
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            title="ซ่อนคำแนะนำนี้"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/80"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1 bg-indigo-100/80 w-full">
        <div
          className={`h-full transition-all duration-300 ${allDone ? 'bg-emerald-500' : 'bg-indigo-600'}`}
          style={{ width: `${(completedCount / steps.length) * 100}%` }}
        />
      </div>

      {!collapsed && (
        <div className="p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {/* Step 1: Gemini Key */}
          <div
            className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
              steps[0].done ? 'bg-emerald-50/50 border-emerald-200/80' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {steps[0].done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900">1. {steps[0].title}</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{steps[0].desc}</p>
              </div>
            </div>
            {!steps[0].done && (
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                >
                  <KeyRound className="w-3.5 h-3.5" /> ตั้งค่า Gemini Key
                </button>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-700"
                >
                  ขอคีย์ฟรีที่ AI Studio <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>

          {/* Step 2: Project */}
          <div
            className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
              steps[1].done ? 'bg-emerald-50/50 border-emerald-200/80' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {steps[1].done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900">2. {steps[1].title}</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{steps[1].desc}</p>
              </div>
            </div>
            {!steps[1].done && (
              <div className="pl-6">
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium"
                >
                  <FolderPlus className="w-3.5 h-3.5" /> ไปสร้างโปรเจกต์
                </button>
              </div>
            )}
          </div>

          {/* Step 3: Git Repo or Work Item */}
          <div
            className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
              steps[2].done ? 'bg-emerald-50/50 border-emerald-200/80' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {steps[2].done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900">3. {steps[2].title}</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{steps[2].desc}</p>
              </div>
            </div>
            {!steps[2].done && (
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={() => onNavigate('repositories')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium"
                >
                  <GitBranch className="w-3.5 h-3.5" /> เชื่อมต่อ Git Repo
                </button>
                <button
                  type="button"
                  onClick={onAddWorkItem}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-700"
                >
                  หรือบันทึกงานเอง
                </button>
              </div>
            )}
          </div>

          {/* Step 4: PWA Push Notification */}
          <div
            className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
              steps[3].done ? 'bg-emerald-50/50 border-emerald-200/80' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {steps[3].done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 flex items-center gap-1">
                  4. {steps[3].title}
                  {isIos && <Smartphone className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{steps[3].desc}</p>
                {pushMsg && <p className="text-[11px] text-indigo-700 font-medium mt-1">{pushMsg}</p>}
              </div>
            </div>
            {!steps[3].done && (
              <div className="pl-6">
                <button
                  type="button"
                  disabled={enablingPush}
                  onClick={handleEnablePush}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-medium disabled:opacity-50"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {enablingPush ? 'กำลังเปิดรับแจ้งเตือน...' : 'เปิดรับแจ้งเตือนบนเครื่องนี้'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
