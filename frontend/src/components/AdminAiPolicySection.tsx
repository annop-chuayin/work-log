import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { AiModelCatalogItem, AiModelCategory } from '../types';

interface AdminAiPolicySectionProps {
  onNotice: (notice: { ok: boolean; text: string } | null) => void;
}

interface PriceDraft {
  input: string;
  output: string;
  cached: string;
  manual_override: boolean;
}

const CATEGORY_META: Array<{ key: AiModelCategory; title: string; subtitle: string }> = [
  { key: 'flash-lite', title: 'Flash-Lite', subtitle: 'เบา ประหยัด ตอบเร็ว เหมาะกับงานจัดหมวด/แจ้งเตือน' },
  { key: 'flash', title: 'Flash', subtitle: 'สมดุลระหว่างความเร็ว คุณภาพ และค่าใช้จ่าย' },
  { key: 'pro', title: 'Pro / Flagship', subtitle: 'เหมาะกับงานวิเคราะห์เชิงลึกและโจทย์ซับซ้อน' },
  { key: 'other', title: 'อื่นๆ (Other / Custom)', subtitle: 'โมเดลที่เพิ่มเองหรือยังไม่จัดหมวดหลัก' },
  { key: 'deprecated', title: 'Deprecated (รุ่นเก่า / ปลดระวาง)', subtitle: 'ควรพิจารณาติ๊กปิดและเปลี่ยนไปใช้รุ่นใหม่' },
];

function formatContext(ctx?: number | null) {
  if (!ctx) return '';
  if (ctx >= 1_000_000) return `${(ctx / 1_048_576 >= 0.99 ? Math.round(ctx / 1_048_576) : (ctx / 1_000_000).toFixed(1))}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}K`;
  return String(ctx);
}

function formatSyncTime(iso?: string | null) {
  if (!iso) return 'ยังไม่เคยซิงก์ (ใช้ค่าตั้งต้นในระบบ)';
  try {
    return new Date(iso).toLocaleString('th-TH', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

export const AdminAiPolicySection: React.FC<AdminAiPolicySectionProps> = ({ onNotice }) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [catalog, setCatalog] = useState<AiModelCatalogItem[]>([]);
  const [allowedModels, setAllowedModels] = useState<string[]>([]);
  const [customModels, setCustomModels] = useState<Array<{ id: string; label: string }>>([]);
  const [primaryChain, setPrimaryChain] = useState<string[]>([]);
  const [liteChain, setLiteChain] = useState<string[]>([]);
  const [maxLen, setMaxLen] = useState(800);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [showDeprecated, setShowDeprecated] = useState(false);
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, PriceDraft>>({});
  const [dirtyOverrides, setDirtyOverrides] = useState<
    Record<string, { id: string; input: number | null; output: number | null; cached: number | null; manual_override: boolean }>
  >({});

  const [newModelId, setNewModelId] = useState('');
  const [newModelLabel, setNewModelLabel] = useState('');

  const applyPolicyResponse = (res: {
    catalog: AiModelCatalogItem[];
    policy: {
      allowed_models: string[];
      custom_models?: Array<{ id: string; label: string }>;
      primary_fallback_chain?: string[];
      lite_fallback_chain?: string[];
      default_primary_model: string;
      default_lite_model: string;
      max_custom_instructions_length: number;
      last_synced_at?: string | null;
    };
  }) => {
    setCatalog(res.catalog);
    setAllowedModels(res.policy.allowed_models);
    setCustomModels(res.policy.custom_models || []);
    setPrimaryChain(
      res.policy.primary_fallback_chain && res.policy.primary_fallback_chain.length > 0
        ? res.policy.primary_fallback_chain
        : [res.policy.default_primary_model].filter(Boolean)
    );
    setLiteChain(
      res.policy.lite_fallback_chain && res.policy.lite_fallback_chain.length > 0
        ? res.policy.lite_fallback_chain
        : [res.policy.default_lite_model].filter(Boolean)
    );
    setMaxLen(res.policy.max_custom_instructions_length);
    setLastSyncedAt(res.policy.last_synced_at || null);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getAdminAiPolicy()
      .then((res) => {
        if (!active) return;
        applyPolicyResponse(res);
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

  const allowedSet = useMemo(() => new Set(allowedModels), [allowedModels]);

  const groupedCatalog = useMemo(() => {
    const map: Record<AiModelCategory, AiModelCatalogItem[]> = {
      'flash-lite': [],
      flash: [],
      pro: [],
      other: [],
      deprecated: [],
    };
    for (const item of catalog) {
      const cat: AiModelCategory =
        item.status === 'deprecated'
          ? 'deprecated'
          : item.category && item.category in map
            ? item.category
            : 'other';
      map[cat].push(item);
    }
    return map;
  }, [catalog]);

  const deprecatedEnabled = useMemo(
    () => catalog.filter((m) => allowedSet.has(m.id) && m.status === 'deprecated').map((m) => m.id),
    [catalog, allowedSet]
  );

  useEffect(() => {
    if (deprecatedEnabled.length > 0) setShowDeprecated(true);
  }, [deprecatedEnabled.length]);

  if (loading) {
    return (
      <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> กำลังโหลดนโยบาย AI...
      </div>
    );
  }

  const pruneChains = (nextAllowed: string[]) => {
    const nextSet = new Set(nextAllowed);
    setPrimaryChain((prev) => {
      const filtered = prev.filter((id) => nextSet.has(id));
      return filtered.length > 0 ? filtered : nextAllowed.slice(0, 1);
    });
    setLiteChain((prev) => {
      const filtered = prev.filter((id) => nextSet.has(id));
      return filtered.length > 0 ? filtered : nextAllowed.slice(0, 1);
    });
  };

  const toggleModel = (modelId: string) => {
    if (allowedSet.has(modelId)) {
      if (allowedModels.length <= 1) {
        onNotice({ ok: false, text: 'ต้องเปิดอนุญาตโมเดลไว้อย่างน้อย 1 รุ่นครับ' });
        return;
      }
      const next = allowedModels.filter((m) => m !== modelId);
      setAllowedModels(next);
      pruneChains(next);
    } else {
      setAllowedModels([...allowedModels, modelId]);
    }
  };

  const handleSyncCatalog = async () => {
    setSyncing(true);
    onNotice(null);
    try {
      const res = await api.syncAdminAiPolicy();
      applyPolicyResponse(res);
      setDirtyOverrides({});
      const stats = res.sync_stats;
      const parts = [
        `ซิงก์สำเร็จจาก models.dev (พบ ${stats.total_fetched} รุ่น`,
        `เพิ่มใหม่ ${stats.added_count}`,
        `อัปเดต ${stats.updated_count}`,
      ];
      if (stats.preserved_overrides > 0) parts.push(`คงราคา Override ${stats.preserved_overrides}`);
      let msg = `${parts.join(' • ')})`;
      if (stats.deprecated_allowed.length > 0) {
        msg += ` — พบโมเดลที่เปิดอยู่ถูกปลดระวาง: ${stats.deprecated_allowed.join(', ')}`;
      }
      onNotice({ ok: true, text: msg });
    } catch (err) {
      onNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ซิงก์แคตตาล็อกโมเดลจาก models.dev ไม่สำเร็จ',
      });
    } finally {
      setSyncing(false);
    }
  };

  const openPriceEditor = (item: AiModelCatalogItem) => {
    if (editingPriceId === item.id) {
      setEditingPriceId(null);
      return;
    }
    setPriceDrafts((prev) => ({
      ...prev,
      [item.id]: {
        input: item.input_usd_per_1m !== null ? String(item.input_usd_per_1m) : '',
        output: item.output_usd_per_1m !== null ? String(item.output_usd_per_1m) : '',
        cached:
          item.cached_usd_per_1m !== null && item.cached_usd_per_1m !== undefined
            ? String(item.cached_usd_per_1m)
            : '',
        manual_override: Boolean(item.manual_override),
      },
    }));
    setEditingPriceId(item.id);
  };

  const applyPriceDraft = (item: AiModelCatalogItem) => {
    const draft = priceDrafts[item.id];
    if (!draft) return;
    const input = draft.input.trim() === '' ? null : Number(draft.input);
    const output = draft.output.trim() === '' ? null : Number(draft.output);
    const cached =
      draft.cached.trim() === ''
        ? input !== null && Number.isFinite(input)
          ? Number((input * 0.1).toFixed(4))
          : null
        : Number(draft.cached);

    if (
      (input !== null && (!Number.isFinite(input) || input < 0)) ||
      (output !== null && (!Number.isFinite(output) || output < 0)) ||
      (cached !== null && (!Number.isFinite(cached) || cached < 0))
    ) {
      onNotice({ ok: false, text: 'กรุณากรอกราคาเป็นตัวเลขมากกว่าหรือเท่ากับ 0' });
      return;
    }

    setCatalog((prev) =>
      prev.map((m) =>
        m.id === item.id
          ? {
              ...m,
              input_usd_per_1m: input,
              output_usd_per_1m: output,
              cached_usd_per_1m: cached,
              manual_override: true,
            }
          : m
      )
    );
    setDirtyOverrides((prev) => ({
      ...prev,
      [item.id]: { id: item.id, input, output, cached, manual_override: true },
    }));
    setEditingPriceId(null);
  };

  const clearPriceOverride = (item: AiModelCatalogItem) => {
    setCatalog((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, manual_override: false } : m))
    );
    setDirtyOverrides((prev) => ({
      ...prev,
      [item.id]: {
        id: item.id,
        input: item.input_usd_per_1m,
        output: item.output_usd_per_1m,
        cached: item.cached_usd_per_1m ?? null,
        manual_override: false,
      },
    }));
    setEditingPriceId(null);
  };

  const handleAddCustomModel = () => {
    const cleanId = newModelId.trim().toLowerCase();
    if (!cleanId || !/^[a-z0-9._-]{3,80}$/.test(cleanId)) {
      onNotice({
        ok: false,
        text: 'ชื่อ Model ID ต้องเป็นภาษาอังกฤษ ตัวเลข หรือ . _ - (อย่างน้อย 3 ตัวอักษร)',
      });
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
        category: 'other',
        status: 'custom',
        input_usd_per_1m: null,
        output_usd_per_1m: null,
        cached_usd_per_1m: null,
        manual_override: false,
        source: 'manual',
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
    pruneChains(nextAllowed);
  };

  const moveInChain = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    index: number,
    delta: -1 | 1
  ) => {
    setter((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const removeFromChain = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    id: string
  ) => {
    setter((prev) => (prev.length <= 1 ? prev : prev.filter((item) => item !== id)));
  };

  const addToChain = (setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    if (!id) return;
    setter((prev) => (prev.includes(id) ? prev : [...prev, id]));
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
      const overridesList = Object.values(dirtyOverrides);
      const res = await api.updateAdminAiPolicy({
        allowed_models: allowedModels,
        custom_models: customModels,
        primary_fallback_chain: primaryChain.length > 0 ? primaryChain : [allowedModels[0]],
        lite_fallback_chain: liteChain.length > 0 ? liteChain : [allowedModels[0]],
        pricing_overrides: overridesList.length > 0 ? overridesList : undefined,
        max_custom_instructions_length: maxLen,
      });
      applyPolicyResponse(res);
      setDirtyOverrides({});
      onNotice({
        ok: true,
        text: 'บันทึกนโยบายโมเดล ราคา และลำดับ Fallback เรียบร้อยแล้ว (มีผลทันทีกับผู้ใช้ทุกคน)',
      });
    } catch (err) {
      onNotice({ ok: false, text: err instanceof Error ? err.message : 'บันทึกนโยบายไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  const renderChainEditor = (
    title: string,
    subtitle: string,
    chain: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    const addable = allowedModels.filter((id) => !chain.includes(id));
    return (
      <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5">
        <div>
          <p className="text-xs font-semibold text-slate-900">{title}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="space-y-1.5">
          {chain.map((id, idx) => (
            <div
              key={id}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                    idx === 0 ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {idx + 1}
                </span>
                <span className="text-xs font-mono text-slate-800 truncate">{id}</span>
                {idx === 0 && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-100 text-indigo-700 shrink-0">
                    Default
                  </span>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => moveInChain(setter, idx, -1)}
                  className="p-1 rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                  title="เลื่อนขึ้น"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === chain.length - 1}
                  onClick={() => moveInChain(setter, idx, 1)}
                  className="p-1 rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                  title="เลื่อนลง"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={chain.length <= 1}
                  onClick={() => removeFromChain(setter, id)}
                  className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                  title="นำออกจากลำดับ Fallback"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {addable.length > 0 && (
          <select
            value=""
            onChange={(e) => addToChain(setter, e.target.value)}
            className="w-full rounded-lg border border-dashed border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-600"
          >
            <option value="">+ เพิ่มโมเดลเข้าลำดับ Fallback...</option>
            {addable.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };

  return (
    <form onSubmit={handleSave} className="space-y-4">
      {/* Header Banner + Sync Button */}
      <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          <Shield className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">สิทธิ์ผู้ดูแลระบบ (Allowlist, Pricing Sync & Dynamic Fallback)</p>
            <p className="text-[11px] text-amber-900/90 mt-0.5 leading-relaxed">
              ซิงก์รายชื่อและราคาจาก <span className="font-mono">models.dev</span> ได้ในคลิกเดียว หากปิดรุ่นที่ผู้ใช้เคยเลือกไว้ ระบบจะสลับไปใช้ลำดับ Fallback ที่ตั้งไว้ด้านล่างโดยอัตโนมัติ
            </p>
            <p className="text-[10px] text-amber-800/80 mt-1">
              ซิงก์ล่าสุด: {formatSyncTime(lastSyncedAt)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSyncCatalog}
          disabled={syncing}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'กำลังซิงก์...' : 'ซิงก์โมเดล & ราคา'}
        </button>
      </div>

      {/* Deprecated Warning */}
      {deprecatedEnabled.length > 0 && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">พบโมเดลที่เปิดใช้อยู่ถูกปลดระวาง (Deprecated)</p>
            <p className="text-[11px] mt-0.5">
              รุ่น <span className="font-mono font-semibold">{deprecatedEnabled.join(', ')}</span> ถูกระบุว่าเก่า/ปลดระวางใน models.dev แนะนำให้ติ๊กออกและเลือกรุ่นใหม่แทน
            </p>
          </div>
        </div>
      )}

      {/* Categorized Allowed Models */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
            เลือกโมเดลที่เปิดใช้งาน ({allowedModels.length}/{catalog.length})
          </h3>
        </div>

        {CATEGORY_META.map((cat) => {
          const items = groupedCatalog[cat.key];
          if (items.length === 0) return null;
          const isDep = cat.key === 'deprecated';
          const enabledCount = items.filter((m) => allowedSet.has(m.id)).length;

          return (
            <div key={cat.key} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div
                className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                  isDep ? 'bg-slate-50 cursor-pointer hover:bg-slate-100' : 'bg-slate-50/70 border-b border-slate-200'
                }`}
                onClick={isDep ? () => setShowDeprecated((v) => !v) : undefined}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    {cat.title}
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600">
                      {enabledCount}/{items.length}
                    </span>
                  </p>
                  <p className="text-[10px] text-slate-500">{cat.subtitle}</p>
                </div>
                {isDep && (
                  showDeprecated ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />
                )}
              </div>

              {(!isDep || showDeprecated) && (
                <div className="p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {items.map((m) => {
                    const enabled = allowedSet.has(m.id);
                    const isEditing = editingPriceId === m.id;
                    const draft = priceDrafts[m.id];

                    return (
                      <div
                        key={m.id}
                        className={`p-2.5 rounded-xl border transition space-y-2 ${
                          enabled
                            ? 'border-indigo-300 bg-indigo-50/40'
                            : 'border-slate-200 bg-white opacity-80'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => toggleModel(m.id)}
                            className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                          >
                            <div
                              className={`w-5 h-5 mt-0.5 rounded-md border flex items-center justify-center shrink-0 ${
                                enabled
                                  ? 'bg-indigo-600 border-indigo-600 text-white'
                                  : 'bg-white border-slate-300 text-transparent'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="text-xs font-semibold text-slate-900 truncate">{m.label}</p>
                                {m.status === 'beta' && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-sky-100 text-sky-700">
                                    Beta
                                  </span>
                                )}
                                {m.status === 'deprecated' && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-rose-100 text-rose-700">
                                    Deprecated
                                  </span>
                                )}
                                {m.manual_override && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-amber-100 text-amber-800">
                                    Override
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 font-mono truncate">
                                {m.id}
                                {m.context_limit ? ` • ${formatContext(m.context_limit)}` : ''}
                              </p>
                              <p className="text-[10px] font-mono text-slate-600 mt-0.5">
                                {m.input_usd_per_1m !== null && m.output_usd_per_1m !== null
                                  ? `In $${m.input_usd_per_1m} / Out $${m.output_usd_per_1m} / Cache $${m.cached_usd_per_1m ?? (m.input_usd_per_1m * 0.1).toFixed(3)}`
                                  : 'ยังไม่มีราคา (กดรูปดินสอเพื่อกรอก)'}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => openPriceEditor(m)}
                              title="แก้ราคาทับ (Manual Override)"
                              className={`p-1.5 rounded-lg ${
                                isEditing
                                  ? 'bg-indigo-100 text-indigo-700'
                                  : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {m.is_custom && (
                              <button
                                type="button"
                                onClick={() => handleRemoveCustomModel(m.id)}
                                title="ลบโมเดลที่เพิ่มเอง"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Inline Price Override Editor */}
                        {isEditing && draft && (
                          <div className="pt-2 border-t border-slate-200/80 space-y-2">
                            <div className="grid grid-cols-3 gap-1.5">
                              <div>
                                <label className="block text-[9px] text-slate-500 mb-0.5">In / 1M ($)</label>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={draft.input}
                                  onChange={(e) =>
                                    setPriceDrafts((p) => ({
                                      ...p,
                                      [m.id]: { ...p[m.id], input: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[9px] text-slate-500 mb-0.5">Out / 1M ($)</label>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={draft.output}
                                  onChange={(e) =>
                                    setPriceDrafts((p) => ({
                                      ...p,
                                      [m.id]: { ...p[m.id], output: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[9px] text-slate-500 mb-0.5">Cache / 1M ($)</label>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={draft.cached}
                                  onChange={(e) =>
                                    setPriceDrafts((p) => ({
                                      ...p,
                                      [m.id]: { ...p[m.id], cached: e.target.value },
                                    }))
                                  }
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono"
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              {m.manual_override ? (
                                <button
                                  type="button"
                                  onClick={() => clearPriceOverride(m)}
                                  className="inline-flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-800"
                                >
                                  <RotateCcw className="w-3 h-3" /> ยกเลิก Override
                                </button>
                              ) : (
                                <span className="text-[10px] text-slate-400">ราคาที่แก้จะไม่โดนทับตอนซิงก์</span>
                              )}
                              <button
                                type="button"
                                onClick={() => applyPriceDraft(m)}
                                className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-medium"
                              >
                                ใช้ราคานี้
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Dynamic Fallback Chains */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {renderChainEditor(
          'ลำดับ Fallback งานหลัก (Primary Chain)',
          'ใช้กับ AI Chat, สรุปงาน, Commit Risk และ Weekly Digest — อันดับ 1 คือค่าเริ่มต้น (Default)',
          primaryChain,
          setPrimaryChain
        )}
        {renderChainEditor(
          'ลำดับ Fallback งานเบา / เบื้องหลัง (Lite Chain)',
          'ใช้กับแยกหมวดหมู่, เกลาข้อความ และ Grafana Alert AI — อันดับ 1 คือค่าเริ่มต้น (Default)',
          liteChain,
          setLiteChain
        )}
      </div>

      {/* Add Custom Model & Max Instructions Length */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
          <p className="text-xs font-semibold text-slate-800">
            เพิ่มชื่อโมเดลใหม่เอง (กรณีไม่มีใน models.dev)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="Model ID เช่น gemini-4.1-flash"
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

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-center">
          <label className="block text-xs font-semibold text-slate-800 mb-1.5">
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
