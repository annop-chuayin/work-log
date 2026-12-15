import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Cpu,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/client';
import type { AiPolicyResponse, UserProfile } from '../types';

interface AiPreferencesTabProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onNotice: (notice: { ok: boolean; text: string } | null) => void;
}

const QUICK_RULE_CHIPS = [
  'ห้ามใส่อีโมจิในรายงานสรุป',
  'สรุปแยกเป็น Done / Next / Blocker เสมอ',
  'ลงท้ายด้วยคำว่า ครับ และไม่ต้องเกริ่นนำยาว',
  'เน้นผลลัพธ์ทางธุรกิจ หลีกเลี่ยงศัพท์เทคนิคที่ซับซ้อน',
];

function formatPriceHint(input: number | null, output: number | null): string {
  if (input === null || output === null) return 'Custom';
  return `$${input}/$${output} ต่อ 1M`;
}

export const AiPreferencesTab: React.FC<AiPreferencesTabProps> = ({
  user,
  onUserUpdated,
  onNotice,
}) => {
  const [policyData, setPolicyData] = useState<AiPolicyResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [primaryModel, setPrimaryModel] = useState<string>(user.ai_primary_model || '');
  const [liteModel, setLiteModel] = useState<string>(user.ai_lite_model || '');
  const [stylePreset, setStylePreset] = useState<string>(user.ai_style_preset || 'default');
  const [customInstructions, setCustomInstructions] = useState<string>(user.ai_custom_instructions || '');
  const [applyToCommitReview, setApplyToCommitReview] = useState<boolean>(
    Boolean(user.ai_apply_to_commit_review)
  );

  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<{ text: string; model: string } | null>(null);

  useEffect(() => {
    setPrimaryModel(user.ai_primary_model || '');
    setLiteModel(user.ai_lite_model || '');
    setStylePreset(user.ai_style_preset || 'default');
    setCustomInstructions(user.ai_custom_instructions || '');
    setApplyToCommitReview(Boolean(user.ai_apply_to_commit_review));
  }, [user]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getAiPolicy()
      .then((res) => {
        if (active) setPolicyData(res);
      })
      .catch((err) => {
        if (active) {
          onNotice({
            ok: false,
            text: err instanceof Error ? err.message : 'โหลดรายการโมเดล AI ไม่สำเร็จ',
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onNotice]);

  if (loading || !policyData) {
    return (
      <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> กำลังโหลดการตั้งค่า AI...
      </div>
    );
  }

  const { policy, catalog, presets } = policyData;
  const allowedCatalog = catalog.filter((m) => m.is_allowed);
  const allowedSet = new Set(policy.allowed_models);
  const maxLen = policy.max_custom_instructions_length || 800;

  const primaryDisallowed = Boolean(primaryModel && !allowedSet.has(primaryModel));
  const liteDisallowed = Boolean(liteModel && !allowedSet.has(liteModel));

  const appendRuleChip = (rule: string) => {
    const current = customInstructions.trim();
    if (current.includes(rule)) return;
    const next = current ? `${current}\n- ${rule}` : `- ${rule}`;
    if (next.length <= maxLen) {
      setCustomInstructions(next);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    onNotice(null);
    try {
      const res = await api.updateAiPreferences({
        ai_primary_model: primaryModel && allowedSet.has(primaryModel) ? primaryModel : null,
        ai_lite_model: liteModel && allowedSet.has(liteModel) ? liteModel : null,
        ai_style_preset: stylePreset,
        ai_custom_instructions: customInstructions.trim(),
        ai_apply_to_commit_review: applyToCommitReview,
      });
      onUserUpdated(res.user);
      onNotice({ ok: true, text: 'บันทึกการตั้งค่าโมเดล AI และสไตล์การตอบเรียบร้อยแล้ว' });
    } catch (err) {
      onNotice({ ok: false, text: err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async () => {
    if (!user.has_gemini_key) {
      onNotice({
        ok: false,
        text: 'กรุณาตั้งค่า Personal Gemini API Key ในแท็บ "โปรไฟล์ & Gemini Key" ก่อนทดสอบครับ',
      });
      return;
    }
    setPreviewing(true);
    onNotice(null);
    try {
      const res = await api.previewAiStyle({
        ai_primary_model: primaryModel && allowedSet.has(primaryModel) ? primaryModel : null,
        ai_style_preset: stylePreset,
        ai_custom_instructions: customInstructions.trim(),
      });
      setPreviewResult({ text: res.preview_text, model: res.model_used });
    } catch (err) {
      onNotice({ ok: false, text: err instanceof Error ? err.message : 'ทดสอบสไตล์ไม่สำเร็จ' });
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4">
      {(primaryDisallowed || liteDisallowed) && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            โมเดลที่คุณเคยเลือกไว้ถูก Admin ปิดการใช้งานชั่วคราว ระบบจะสลับไปใช้ค่าเริ่มต้นของระบบโดยอัตโนมัติ กรุณาเลือกโมเดลใหม่แล้วกดบันทึก
          </span>
        </div>
      )}

      {/* Model Selection */}
      <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-indigo-600 shrink-0" />
            เลือกโมเดล Gemini ที่ต้องการใช้
          </h3>
          <span className="text-[11px] text-slate-500">
            อนุญาต {allowedCatalog.length} รุ่น
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              โมเดลหลัก (Chat / สรุปงาน / ตรวจ Commit)
            </label>
            <select
              value={primaryDisallowed ? '' : primaryModel}
              onChange={(e) => setPrimaryModel(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
            >
              <option value="">
                Auto — ตามระบบแนะนำ ({policy.default_primary_model})
              </option>
              {allowedCatalog.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({formatPriceHint(m.input_usd_per_1m, m.output_usd_per_1m)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              โมเดลเบา (แยกหมวดหมู่ / เกลาข้อความ)
            </label>
            <select
              value={liteDisallowed ? '' : liteModel}
              onChange={(e) => setLiteModel(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
            >
              <option value="">
                Auto — ตามระบบแนะนำ ({policy.default_lite_model})
              </option>
              {allowedCatalog.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({formatPriceHint(m.input_usd_per_1m, m.output_usd_per_1m)})
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          ราคาแสดงเป็น Input/Output (USD ต่อ 1 ล้าน Token) และหากโมเดลที่เลือกติด Rate Limit ระบบจะสลับไปโมเดลสำรองให้อัตโนมัติ
        </p>
      </div>

      {/* Style Preset */}
      <div className="space-y-2">
        <label className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
          สไตล์การตอบของ AI (Preset)
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {presets.map((p) => {
            const active = stylePreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setStylePreset(p.id)}
                className={`p-3 rounded-xl border text-left transition ${
                  active
                    ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-200'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-semibold ${active ? 'text-indigo-900' : 'text-slate-800'}`}>
                    {p.label}
                  </span>
                  {active && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{p.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Instructions & Forbidden Words */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <Bot className="w-4 h-4 text-indigo-600 shrink-0" />
            คำสั่งเพิ่มเติม / การใช้คำ / ข้อห้ามส่วนตัว
          </label>
          <span
            className={`text-[11px] font-mono ${
              customInstructions.length > maxLen ? 'text-rose-600 font-semibold' : 'text-slate-400'
            }`}
          >
            {customInstructions.length}/{maxLen}
          </span>
        </div>

        <textarea
          rows={4}
          maxLength={maxLen}
          value={customInstructions}
          onChange={(e) => setCustomInstructions(e.target.value)}
          placeholder="เช่น ห้ามใส่อีโมจิ, ลงท้ายด้วยครับเสมอ, สรุปเป็นหัวข้อ Done / Next / Blocker..."
          className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base sm:text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />

        <div className="flex flex-wrap gap-1.5">
          {QUICK_RULE_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => appendRuleChip(chip)}
              className="px-2.5 py-1 rounded-full border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 hover:text-indigo-700 text-[11px] text-slate-600 transition"
            >
              + {chip}
            </button>
          ))}
        </div>

        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={applyToCommitReview}
            onChange={(e) => setApplyToCommitReview(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          <div className="text-xs">
            <span className="font-medium text-slate-800 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              นำสไตล์และข้อห้ามนี้ไปใช้กับการตรวจความเสี่ยง Commit ด้วย
            </span>
            <p className="text-[11px] text-slate-500 mt-0.5">
              ค่าเริ่มต้นจะปิดไว้ เพื่อไม่ให้คำสั่งที่สั้นเกินไปไปตัดรายละเอียดสำคัญตอนตรวจโค้ด (ระบบยังรักษารูปแบบ JSON และข้อเท็จจริงเสมอ)
            </p>
          </div>
        </label>
      </div>

      {/* Preview Result */}
      {previewResult && (
        <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-indigo-800">
            <span className="font-semibold">ตัวอย่างคำตอบจาก AI</span>
            <span className="font-mono bg-white px-2 py-0.5 rounded border border-indigo-200">
              {previewResult.model}
            </span>
          </div>
          <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed bg-white p-3 rounded-lg border border-indigo-100">
            {previewResult.text}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
        <button
          type="button"
          disabled={previewing}
          onClick={handlePreview}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 text-xs sm:text-sm font-medium"
        >
          {previewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          {previewing ? 'กำลังทดสอบ...' : 'ทดสอบสไตล์การตอบ'}
        </button>

        <button
          type="submit"
          disabled={saving || customInstructions.length > maxLen}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs sm:text-sm font-medium shadow-sm"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          บันทึกการตั้งค่า AI
        </button>
      </div>
    </form>
  );
};
