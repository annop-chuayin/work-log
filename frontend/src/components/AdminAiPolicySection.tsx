import React, { useEffect, useState } from 'react';
import { Check, Loader2, Plus, Shield, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { AiModelCatalogItem } from '../types';

interface AdminAiPolicySectionProps {
  onNotice: (notice: { ok: boolean; text: string } | null) => void;
}

export const AdminAiPolicySection: React.FC<AdminAiPolicySectionProps> = ({ onNotice }) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [catalog, setCatalog] = useState<AiModelCatalogItem[]>([]);
  const [allowedModels, setAllowedModels] = useState<string[]>([]);
  const [customModels, setCustomModels] = useState<Array<{ id: string; label: string }>>([]);
  const [defaultPrimary, setDefaultPrimary] = useState('');
  const [defaultLite, setDefaultLite] = useState('');
  const [maxLen, setMaxLen] = useState(800);

  const [newModelId, setNewModelId] = useState('');
  const [newModelLabel, setNewModelLabel] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getAdminAiPolicy()
      .then((res) => {
        if (!active) return;
        setCatalog(res.catalog);
        setAllowedModels(res.policy.allowed_models);
        setCustomModels(res.policy.custom_models || []);
        setDefaultPrimary(res.policy.default_primary_model);
        setDefaultLite(res.policy.default_lite_model);
        setMaxLen(res.policy.max_custom_instructions_length);
      })
      .catch((err) => {
        if (active) {
          onNotice({
            ok: false,
            text: err instanceof Error ? err.message : 'โหลดนโยบายโมเดล AI ไม่สำเร็จ',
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

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> กำลังโหลดนโยบาย AI...
      </div>
    );
  }

  const allowedSet = new Set(allowedModels);

  const toggleModel = (modelId: string) => {
    if (allowedSet.has(modelId)) {
      if (allowedModels.length <= 1) {
        onNotice({ ok: false, text: 'ต้องเปิดอนุญาตโมเดลไว้อย่างน้อย 1 รุ่นครับ' });
        return;
      }
      const next = allowedModels.filter((m) => m !== modelId);
      setAllowedModels(next);
      if (defaultPrimary === modelId) setDefaultPrimary(next[0]);
      if (defaultLite === modelId) setDefaultLite(next[0]);
    } else {
      setAllowedModels([...allowedModels, modelId]);
    }
  };

  const handleAddCustomModel = () => {
    const cleanId = newModelId.trim().toLowerCase();
    if (!cleanId || !/^[a-z0-9._-]{3,80}$/.test(cleanId)) {
      onNotice({ ok: false, text: 'ชื่อ Model ID ต้องเป็นภาษาอังกฤษ ตัวเลข หรือ . _ - (อย่างน้อย 3 ตัวอักษร)' });
      return;
    }
    if (catalog.some((m) => m.id === cleanId)) {
      onNotice({ ok: false, text: `โมเดล "${cleanId}" มีอยู่ในรายการแล้ว` });
      return;
    }
    const cleanLabel = newModelLabel.trim() || cleanId;
    const nextCustom = [...customModels, { id: cleanId, label: cleanLabel }];
    setCustomModels(nextCustom);
    setCatalog([
      ...catalog,
      {
        id: cleanId,
        label: cleanLabel,
        input_usd_per_1m: null,
        output_usd_per_1m: null,
        is_custom: true,
        is_allowed: true,
      },
    ]);
    setAllowedModels([...allowedModels, cleanId]);
    setNewModelId('');
    setNewModelLabel('');
    onNotice(null);
  };

  const handleRemoveCustomModel = (modelId: string) => {
    if (allowedModels.length <= 1 && allowedSet.has(modelId)) {
      onNotice({ ok: false, text: 'ต้องเหลือโมเดลที่อนุญาตอย่างน้อย 1 รุ่นก่อนลบครับ' });
      return;
    }
    const nextAllowed = allowedModels.filter((m) => m !== modelId);
    setCustomModels(customModels.filter((m) => m.id !== modelId));
    setCatalog(catalog.filter((m) => m.id !== modelId));
    setAllowedModels(nextAllowed);
    if (defaultPrimary === modelId) setDefaultPrimary(nextAllowed[0] || '');
    if (defaultLite === modelId) setDefaultLite(nextAllowed[0] || '');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (allowedModels.length === 0) {
      onNotice({ ok: false, text: 'กรุณาเปิดอนุญาตโมเดลอย่างน้อย 1 รุ่น' });
      return;
    }
    setSaving(true);
    onNotice(null);
    try {
      const res = await api.updateAdminAiPolicy({
        allowed_models: allowedModels,
        custom_models: customModels,
        default_primary_model: defaultPrimary,
        default_lite_model: defaultLite,
        max_custom_instructions_length: maxLen,
      });
      setCatalog(res.catalog);
      setAllowedModels(res.policy.allowed_models);
      setCustomModels(res.policy.custom_models || []);
      setDefaultPrimary(res.policy.default_primary_model);
      setDefaultLite(res.policy.default_lite_model);
      setMaxLen(res.policy.max_custom_instructions_length);
      onNotice({ ok: true, text: 'บันทึกนโยบายโมเดล AI ของระบบเรียบร้อยแล้ว (มีผลทันทีกับผู้ใช้ทุกคน)' });
    } catch (err) {
      onNotice({ ok: false, text: err instanceof Error ? err.message : 'บันทึกนโยบายไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-950 flex items-start gap-2">
        <Shield className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">สิทธิ์ผู้ดูแลระบบ (Admin Model Allowlist)</p>
          <p className="text-[11px] text-amber-900/90 mt-0.5 leading-relaxed">
            ผู้ใช้ทุกคนจะเลือกใช้ได้เฉพาะรุ่นที่เปิดอนุญาตด้านล่าง หากคุณปิดรุ่นใดภายหลัง ระบบจะสลับผู้ใช้ที่เคยเลือกรุ่นนั้นกลับไปใช้โมเดลเริ่มต้นโดยอัตโนมัติ
          </p>
        </div>
      </div>

      {/* Allowed Models Grid */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
            รุ่นโมเดลที่อนุญาต ({allowedModels.length}/{catalog.length})
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {catalog.map((m) => {
            const enabled = allowedSet.has(m.id);
            return (
              <div
                key={m.id}
                className={`p-3 rounded-xl border flex items-center justify-between gap-2 transition ${
                  enabled ? 'border-indigo-300 bg-indigo-50/50' : 'border-slate-200 bg-white opacity-75'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleModel(m.id)}
                  className="flex items-center gap-2.5 text-left min-w-0 flex-1"
                >
                  <div
                    className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                      enabled
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-white border-slate-300 text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{m.label}</p>
                    <p className="text-[11px] text-slate-500 font-mono truncate">
                      {m.id}
                      {m.input_usd_per_1m !== null ? ` • $${m.input_usd_per_1m}/$${m.output_usd_per_1m}` : ' • custom'}
                    </p>
                  </div>
                </button>
                {m.is_custom && (
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomModel(m.id)}
                    title="ลบโมเดลที่เพิ่มเอง"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Add Custom Model */}
      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
        <p className="text-xs font-semibold text-slate-800">เพิ่มชื่อโมเดลใหม่เอง (กรณี Google ออกรุ่นใหม่)</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            placeholder="Model ID เช่น gemini-3.9-flash"
            value={newModelId}
            onChange={(e) => setNewModelId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm font-mono"
          />
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="ชื่อแสดง (ไม่บังคับ)"
              value={newModelLabel}
              onChange={(e) => setNewModelLabel(e.target.value)}
              className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
            />
            <button
              type="button"
              onClick={handleAddCustomModel}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> เพิ่ม
            </button>
          </div>
        </div>
      </div>

      {/* Default Models & Max Instructions Length */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            โมเดลหลักเริ่มต้น (Auto)
          </label>
          <select
            value={defaultPrimary}
            onChange={(e) => setDefaultPrimary(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
          >
            {allowedModels.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            โมเดลเบาเริ่มต้น (Auto)
          </label>
          <select
            value={defaultLite}
            onChange={(e) => setDefaultLite(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
          >
            {allowedModels.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            จำกัดความยาวคำสั่ง AI (ตัวอักษร)
          </label>
          <input
            type="number"
            min={100}
            max={2000}
            step={50}
            value={maxLen}
            onChange={(e) => setMaxLen(Number(e.target.value) || 800)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-sm"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs sm:text-sm font-medium shadow-sm"
      >
        {saving && <Loader2 className="w-4 h-4 animate-spin" />}
        บันทึกนโยบายโมเดล AI
      </button>
    </form>
  );
};
