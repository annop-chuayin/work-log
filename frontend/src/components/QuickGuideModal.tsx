import React, { useState } from 'react';
import {
  Bell,
  Bot,
  BookOpen,
  GitBranch,
  KeyRound,
  Smartphone,
  Sparkles,
  Webhook,
  X,
  Zap,
} from 'lucide-react';

type GuideTab = 'start' | 'ai-chat' | 'git' | 'keys';

interface QuickGuideModalProps {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onNavigate: (tab: 'dashboard' | 'analytics' | 'ai-usage' | 'repositories' | 'projects') => void;
}

export const QuickGuideModal: React.FC<QuickGuideModalProps> = ({
  open,
  onClose,
  onOpenSettings,
  onNavigate,
}) => {
  const [tab, setTab] = useState<GuideTab>('start');

  if (!open) return null;

  const tabs: Array<{ key: GuideTab; label: string; icon: React.ReactNode }> = [
    { key: 'start', label: 'เริ่มต้น & iPhone', icon: <Smartphone className="w-3.5 h-3.5" /> },
    { key: 'ai-chat', label: 'บันทึกงาน & AI', icon: <Bot className="w-3.5 h-3.5" /> },
    { key: 'git', label: 'Git & โปรเจกต์', icon: <GitBranch className="w-3.5 h-3.5" /> },
    { key: 'keys', label: 'Webhook & Gateway', icon: <KeyRound className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                คู่มือการใช้งาน Worklog Hub
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                สรุปฟีเจอร์สำคัญและวิธีเริ่มต้นสำหรับสมาชิกใหม่
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 sm:px-5 pt-2.5 border-b border-slate-200 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition whitespace-nowrap shrink-0 ${
                tab === t.key
                  ? 'border-indigo-600 text-indigo-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs sm:text-sm text-slate-700 flex-1">
          {tab === 'start' && (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200/80 space-y-1.5">
                <p className="font-semibold text-indigo-950 flex items-center gap-1.5 text-xs sm:text-sm">
                  <Smartphone className="w-4 h-4 text-indigo-600 shrink-0" />
                  วิธีติดตั้งบน iPhone เพื่อรับแจ้งเตือน Push
                </p>
                <ol className="list-decimal list-inside space-y-1 text-xs text-indigo-900/90 leading-relaxed">
                  <li>เปิดเว็บ Worklog Hub ด้วย <strong>Safari</strong> บน iPhone</li>
                  <li>กดปุ่ม <strong>แชร์ (Share)</strong> ที่แถบด้านล่าง แล้วเลือก <strong>เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)</strong></li>
                  <li>เปิดแอปจากไอคอนบนหน้าจอโฮม แล้วกดเปิดแจ้งเตือนในแถบตั้งค่าหรือ Checklist</li>
                </ol>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5 text-xs sm:text-sm">
                  <KeyRound className="w-4 h-4 text-amber-600 shrink-0" />
                  ทำไมต้องใส่ Personal Gemini API Key?
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Worklog Hub แยกโควตา AI และค่าใช้จ่ายตามบัญชีผู้ใช้แต่ละคน คีย์ของคุณจะถูกเข้ารหัสเก็บไว้เฉพาะบัญชีของคุณเท่านั้น และใช้กับ AI Chat, เกลารายงาน, ตรวจความเสี่ยง Commit และสรุปรายสัปดาห์อัตโนมัติ
                </p>
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> ไปตั้งค่า Gemini Key / แจ้งเตือน
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5 text-xs sm:text-sm">
                  <Bell className="w-4 h-4 text-emerald-600 shrink-0" />
                  การแจ้งเตือนสรุปงานประจำสัปดาห์
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  ระบบจะสรุปผลงานตลอดสัปดาห์ให้อัตโนมัติทุกวันเสาร์ตอนเย็น (เมื่อคุณตั้งค่า Gemini API Key และเปิดรับแจ้งเตือนบนอุปกรณ์ไว้แล้ว)
                </p>
              </div>
            </div>
          )}

          {tab === 'ai-chat' && (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5 text-xs sm:text-sm">
                  <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                  ตัวอย่างการพิมพ์คุยกับ AI Chat
                </p>
                <ul className="space-y-1.5 text-xs text-slate-600">
                  <li className="p-2 rounded-lg bg-white border border-slate-200">
                    <span className="font-medium text-slate-800">บันทึกหลายงานรวดเดียว:</span>{' '}
                    &ldquo;วันนี้ประชุมวางแผน API 2 ชม. และแก้บั๊กหน้า login เสร็จแล้ว&rdquo;
                  </li>
                  <li className="p-2 rounded-lg bg-white border border-slate-200">
                    <span className="font-medium text-slate-800">ระบุวันที่ย้อนหลัง:</span>{' '}
                    &ldquo;บันทึกงานเมื่อวาน: อัปเดตเอกสารคู่มือลูกค้า โปรเจกต์ Backend API&rdquo;
                  </li>
                  <li className="p-2 rounded-lg bg-white border border-slate-200">
                    <span className="font-medium text-slate-800">ถามสรุปข้อมูล:</span>{' '}
                    &ldquo;สรุปงานเดือนนี้ทั้งหมดแยกตามโปรเจกต์ให้หน่อย&rdquo;
                  </li>
                </ul>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-1">
                  <p className="font-semibold text-slate-900 text-xs">สรุปรายงาน &amp; ส่งออก PNG</p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    กดปุ่ม <strong>สรุปรายงาน AI</strong> ในหน้า Timeline หรือไปที่หน้า <strong>Analytics &amp; ปฏิทิน</strong> เพื่อดูภาพรวมรายสัปดาห์และดาวน์โหลดเป็นรูปภาพ PNG ส่งเข้ากลุ่มแชตได้ทันที
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-1">
                  <p className="font-semibold text-slate-900 text-xs">ตรวจความเสี่ยง Commit (Risk Review)</p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    บนการ์ดงานที่มาจาก Git สามารถกดปุ่ม <strong>วิเคราะห์ความเสี่ยง</strong> เพื่อให้ AI ตรวจสอบไฟล์ที่แก้และเตือนจุดที่อาจกระทบระบบจริง
                  </p>
                </div>
              </div>
            </div>
          )}

          {tab === 'git' && (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="font-semibold text-slate-900 text-xs sm:text-sm">
                  1. สร้างโปรเจกต์ก่อนเชื่อมต่อ Git
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  ไปที่เมนู <strong>โปรเจกต์ &amp; หัวข้อ</strong> เพื่อสร้างโปรเจกต์ของงานที่คุณดูแล (เช่น Backend, Frontend, Mobile) เพื่อให้ระบบจัดกลุ่ม Commit และงาน Non-Code ได้ตรงหมวด
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="font-semibold text-slate-900 text-xs sm:text-sm">
                  2. ดึง Commit เฉพาะของคุณด้วย Author Emails
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  หากคุณและเพื่อนร่วมทีมใช้ Repository เดียวกัน ระบบจะกรองเฉพาะ Commit ที่ตรงกับอีเมลในช่อง{' '}
                  <strong>Author Emails</strong> ของคุณ (ตรวจสอบได้ด้วยคำสั่ง{' '}
                  <code className="px-1 py-0.5 bg-white border border-slate-200 rounded text-[11px]">
                    git config user.email
                  </code>
                  ) ข้อมูลงานจึงแยกเป็นส่วนตัว ไม่ปะปนกัน
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigate('projects');
                  }}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                >
                  ไปหน้าโปรเจกต์
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigate('repositories');
                  }}
                  className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                >
                  ไปหน้า Git Repos
                </button>
              </div>
            </div>
          )}

          {tab === 'keys' && (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5 text-xs sm:text-sm">
                  <Webhook className="w-4 h-4 text-indigo-600 shrink-0" />
                  Webhook Keys (แจ้งเตือนเข้ามือถือ)
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  ใช้รับการแจ้งเตือนจากระบบภายนอก เช่น GitHub Actions, Jenkins, Cronjob, สคริปต์ Backup หรือ Grafana Alert ให้เด้งแจ้งเตือนเข้ามือถือคุณทันที โดยไม่ต้องเปิดเผยรหัสผ่านบัญชี
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-medium"
                >
                  เปิดหน้า Webhook Keys
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5 text-xs sm:text-sm">
                  <Zap className="w-4 h-4 text-amber-600 shrink-0" />
                  AI Gateway Keys (เรียก Gemini จากสคริปต์ภายนอก)
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  ออกคีย์ <code className="px-1 py-0.5 bg-white border border-slate-200 rounded text-[11px]">wl_gw_...</code>{' '}
                  เพื่อให้บอทหรือสคริปต์ของคุณเรียกใช้งาน Gemini ผ่าน Worklog Hub โดยใช้ Personal Gemini Key ของคุณเป็นตัวจริง และบันทึก Token/ค่าใช้จ่ายรวมไว้ในหน้า AI Usage
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigate('ai-usage');
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium"
                >
                  ไปหน้า AI Usage &amp; Gateway Keys
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium"
          >
            เข้าใจแล้ว
          </button>
        </div>
      </div>
    </div>
  );
};
