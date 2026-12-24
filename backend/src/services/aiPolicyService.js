import { env } from '../config/env.js';
import { queryOne } from '../db/index.js';
import { MODEL_PRICING_PER_1M_USD, setDynamicPricingCatalog } from './aiUsageService.js';

const POLICY_SETTING_KEY = 'ai_model_policy';
const MODELS_DEV_API_URL = 'https://models.dev/api.json';
const SYNC_USER_AGENT =
  'Mozilla/5.0 (compatible; WorklogHub/2.0; +https://github.com/annop-chuayin/work-log)';

export const AI_STYLE_PRESETS = [
  {
    id: 'default',
    label: 'สมดุล (ค่าเริ่มต้น)',
    description: 'ตอบชัดเจน กระชับ อ่านง่ายตามมาตรฐานระบบ',
    instruction: '',
  },
  {
    id: 'concise',
    label: 'กระชับเป็นข้อๆ',
    description: 'สั้น ตรงประเด็น เน้นหัวข้อย่อย ไม่อ้อมค้อม',
    instruction: 'ตอบให้สั้น กระชับ ตรงประเด็นที่สุด ใช้หัวข้อย่อยเป็นข้อๆ ตัดคำเกริ่นนำและคำฟุ่มเฟือยออกทั้งหมด',
  },
  {
    id: 'formal',
    label: 'ทางการ / ส่งรายงาน',
    description: 'ภาษาสุภาพ เป็นระบบ เหมาะส่งผู้บริหารหรือลูกค้า',
    instruction: 'ใช้ภาษาไทยสุภาพ เป็นทางการ น่าเชื่อถือ เรียบเรียงเป็นระบบ เหมาะสำหรับส่งรายงานผู้บริหารหรือลูกค้า หลีกเลี่ยงคำสแลง',
  },
  {
    id: 'friendly',
    label: 'เป็นกันเอง',
    description: 'อ่านสบายๆ เหมือนคุยกับเพื่อนร่วมทีม',
    instruction: 'ใช้ภาษาที่เป็นกันเอง อ่านสบาย เข้าใจง่าย เหมือนเพื่อนร่วมทีมสรุปงานให้กันฟัง แต่ยังคงข้อมูลครบถ้วนถูกต้อง',
  },
  {
    id: 'technical',
    label: 'สายเทคนิค',
    description: 'ลงรายละเอียดเทคนิค ทับศัพท์อังกฤษได้ตามบริบท',
    instruction: 'เน้นรายละเอียดเชิงเทคนิค ชื่อไฟล์ API Endpoint สถาปัตยกรรม หรือสาเหตุของบั๊ก สามารถใช้คำศัพท์เทคนิคภาษาอังกฤษทับศัพท์ได้ตามความเหมาะสม',
  },
];

export const VALID_STYLE_PRESET_IDS = new Set(AI_STYLE_PRESETS.map((p) => p.id));

const NON_TEXT_MODEL_RE = /(?:embedding|imagen|veo|tts|live|translate|-image)/i;

export function classifyGeminiModel(id, status = 'active') {
  if (String(status).toLowerCase() === 'deprecated') return 'deprecated';
  const m = String(id || '').toLowerCase();
  if (m.includes('flash-lite')) return 'flash-lite';
  if (m.includes('flash')) return 'flash';
  if (/(?:pro|carbon|neon|hydrogen|helium|argon|titanium|ultra)/.test(m)) return 'pro';
  return 'other';
}

function buildBuiltinCatalogEntries() {
  return MODEL_PRICING_PER_1M_USD.map((m) => ({
    id: m.prefix,
    label: m.label,
    category: classifyGeminiModel(m.prefix, 'active'),
    status: 'active',
    input: m.input,
    output: m.output,
    cached: m.cached,
    context_limit: 1048576,
    manual_override: false,
    source: 'builtin',
    updated_at: null,
  }));
}

function normalizePriceNumber(val, fallback = null) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Number(num.toFixed(6));
}

function normalizeCatalogEntry(raw) {
  if (!raw || !raw.id) return null;
  const id = String(raw.id).trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,80}$/.test(id)) return null;
  const statusRaw = String(raw.status || 'active').toLowerCase();
  const status = ['active', 'beta', 'deprecated', 'custom'].includes(statusRaw)
    ? statusRaw
    : 'active';
  const input = normalizePriceNumber(raw.input, null);
  const output = normalizePriceNumber(raw.output, null);
  const cached =
    normalizePriceNumber(raw.cached, null) ??
    (input !== null ? Number((input * 0.1).toFixed(4)) : null);
  const contextNum = Number(raw.context_limit);
  const contextLimit = Number.isFinite(contextNum) && contextNum > 0 ? Math.round(contextNum) : null;
  const validCategories = new Set(['flash-lite', 'flash', 'pro', 'other', 'deprecated']);
  const category = validCategories.has(raw.category)
    ? raw.category
    : classifyGeminiModel(id, status);

  return {
    id,
    label: String(raw.label || id).trim().slice(0, 80) || id,
    category,
    status,
    input,
    output,
    cached,
    context_limit: contextLimit,
    manual_override: Boolean(raw.manual_override),
    source: String(raw.source || 'builtin').slice(0, 32),
    updated_at: raw.updated_at || null,
  };
}

function buildDefaultPolicy() {
  const builtInIds = MODEL_PRICING_PER_1M_USD.map((m) => m.prefix);
  const envPrimary = env.geminiModel || 'gemini-3.6-flash';
  const envLite = env.geminiLiteModel || 'gemini-3.5-flash-lite';
  const allowed = Array.from(new Set([envPrimary, envLite, ...builtInIds].filter(Boolean)));
  const defaultPrimary = allowed.includes(envPrimary) ? envPrimary : allowed[0];
  const defaultLite = allowed.includes(envLite) ? envLite : allowed[0];

  const primaryChain = Array.from(
    new Set([defaultPrimary, defaultLite, ...allowed].filter((m) => allowed.includes(m)))
  ).slice(0, 5);
  const liteChain = Array.from(
    new Set([defaultLite, 'gemini-3.1-flash-lite', defaultPrimary, ...allowed].filter((m) => allowed.includes(m)))
  ).slice(0, 5);

  return {
    allowed_models: allowed,
    custom_models: [],
    pricing_catalog: buildBuiltinCatalogEntries(),
    primary_fallback_chain: primaryChain,
    lite_fallback_chain: liteChain,
    default_primary_model: primaryChain[0],
    default_lite_model: liteChain[0],
    max_custom_instructions_length: 800,
    last_synced_at: null,
    sync_source: null,
  };
}

function normalizeCustomModels(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const builtInSet = new Set(MODEL_PRICING_PER_1M_USD.map((m) => m.prefix));
  const result = [];
  for (const item of raw) {
    const id = String(typeof item === 'string' ? item : item?.id || '')
      .trim()
      .toLowerCase();
    if (!id || !/^[a-z0-9._-]{3,80}$/.test(id)) continue;
    if (seen.has(id) || builtInSet.has(id)) continue;
    seen.add(id);
    const label = String(typeof item === 'object' && item?.label ? item.label : id).trim().slice(0, 80);
    result.push({ id, label: label || id });
  }
  return result.slice(0, 40);
}

function normalizePricingCatalog(rawCatalog, customModels = []) {
  const map = new Map();
  // Seed built-in defaults first so legacy policies always have complete prices
  for (const entry of buildBuiltinCatalogEntries()) {
    map.set(entry.id, entry);
  }
  if (Array.isArray(rawCatalog)) {
    for (const raw of rawCatalog) {
      const normalized = normalizeCatalogEntry(raw);
      if (normalized) {
        map.set(normalized.id, normalized);
      }
    }
  }
  for (const cm of customModels) {
    if (!map.has(cm.id)) {
      map.set(cm.id, {
        id: cm.id,
        label: cm.label || cm.id,
        category: classifyGeminiModel(cm.id, 'custom'),
        status: 'custom',
        input: null,
        output: null,
        cached: null,
        context_limit: null,
        manual_override: false,
        source: 'manual',
        updated_at: null,
      });
    }
  }
  return Array.from(map.values());
}

function normalizeChain(rawChain, allowed, preferredFirst) {
  const allowedSet = new Set(allowed);
  const cleaned = [];
  if (Array.isArray(rawChain)) {
    for (const item of rawChain) {
      const id = String(item || '').trim().toLowerCase();
      if (id && allowedSet.has(id) && !cleaned.includes(id)) {
        cleaned.push(id);
      }
    }
  }
  if (cleaned.length === 0) {
    if (preferredFirst && allowedSet.has(preferredFirst)) {
      cleaned.push(preferredFirst);
    }
    for (const id of allowed) {
      if (!cleaned.includes(id)) cleaned.push(id);
      if (cleaned.length >= 3) break;
    }
  }
  return cleaned;
}

export function normalizePolicy(raw) {
  const defaults = buildDefaultPolicy();
  const customModels = normalizeCustomModels(raw?.custom_models);
  const pricingCatalog = normalizePricingCatalog(raw?.pricing_catalog, customModels);
  const knownIds = new Set([
    ...pricingCatalog.map((m) => m.id),
    ...customModels.map((m) => m.id),
  ]);

  let allowed = Array.isArray(raw?.allowed_models)
    ? Array.from(
        new Set(
          raw.allowed_models
            .map((m) => String(m || '').trim().toLowerCase())
            .filter((m) => m && knownIds.has(m))
        )
      )
    : defaults.allowed_models;

  if (allowed.length === 0) {
    allowed = [defaults.default_primary_model];
  }

  let legacyDefaultPrimary = String(raw?.default_primary_model || '').trim().toLowerCase();
  if (!legacyDefaultPrimary || !allowed.includes(legacyDefaultPrimary)) {
    legacyDefaultPrimary = allowed.includes(defaults.default_primary_model)
      ? defaults.default_primary_model
      : allowed[0];
  }

  let legacyDefaultLite = String(raw?.default_lite_model || '').trim().toLowerCase();
  if (!legacyDefaultLite || !allowed.includes(legacyDefaultLite)) {
    legacyDefaultLite = allowed.includes(defaults.default_lite_model)
      ? defaults.default_lite_model
      : allowed[0];
  }

  const primaryChain = normalizeChain(raw?.primary_fallback_chain, allowed, legacyDefaultPrimary);
  const liteChain = normalizeChain(raw?.lite_fallback_chain, allowed, legacyDefaultLite);

  // Sync #1 of each chain as default_primary_model / default_lite_model
  const defaultPrimary = primaryChain[0] || allowed[0];
  const defaultLite = liteChain[0] || allowed[0];

  const rawMaxLen = Number(raw?.max_custom_instructions_length);
  const maxCustomLen = Number.isFinite(rawMaxLen)
    ? Math.min(2000, Math.max(100, Math.round(rawMaxLen)))
    : defaults.max_custom_instructions_length;

  return {
    allowed_models: allowed,
    custom_models: customModels,
    pricing_catalog: pricingCatalog,
    primary_fallback_chain: primaryChain,
    lite_fallback_chain: liteChain,
    default_primary_model: defaultPrimary,
    default_lite_model: defaultLite,
    max_custom_instructions_length: maxCustomLen,
    last_synced_at: raw?.last_synced_at || null,
    sync_source: raw?.sync_source || null,
  };
}

async function persistPolicy(adminUserId, policy) {
  const row = await queryOne(
    `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
     RETURNING value_json, updated_at`,
    [POLICY_SETTING_KEY, JSON.stringify(policy), adminUserId ? Number(adminUserId) : null]
  );
  const saved = normalizePolicy(row?.value_json || policy);
  setDynamicPricingCatalog(saved.pricing_catalog);
  return {
    ...saved,
    updated_at: row?.updated_at || new Date().toISOString(),
  };
}

export async function getAiModelPolicy() {
  const row = await queryOne('SELECT value_json, updated_at FROM system_settings WHERE key = $1', [
    POLICY_SETTING_KEY,
  ]);
  const policy = normalizePolicy(row?.value_json || null);
  setDynamicPricingCatalog(policy.pricing_catalog);
  return {
    ...policy,
    updated_at: row?.updated_at || null,
  };
}

const CATEGORY_ORDER = {
  'flash-lite': 1,
  flash: 2,
  pro: 3,
  other: 4,
  deprecated: 5,
};

export function buildModelCatalog(policy) {
  const allowedSet = new Set(policy.allowed_models || []);
  const customSet = new Set((policy.custom_models || []).map((m) => m.id));
  const builtinSet = new Set(MODEL_PRICING_PER_1M_USD.map((m) => m.prefix));

  const items = (policy.pricing_catalog || []).map((entry) => ({
    id: entry.id,
    label: entry.label || entry.id,
    category: entry.category || classifyGeminiModel(entry.id, entry.status),
    status: entry.status || (customSet.has(entry.id) ? 'custom' : 'active'),
    input_usd_per_1m: entry.input,
    output_usd_per_1m: entry.output,
    cached_usd_per_1m: entry.cached,
    context_limit: entry.context_limit || null,
    manual_override: Boolean(entry.manual_override),
    source: entry.source || 'builtin',
    is_custom: customSet.has(entry.id) && !builtinSet.has(entry.id),
    is_allowed: allowedSet.has(entry.id),
  }));

  items.sort((a, b) => {
    const ca = CATEGORY_ORDER[a.category] || 9;
    const cb = CATEGORY_ORDER[b.category] || 9;
    if (ca !== cb) return ca - cb;
    return a.id.localeCompare(b.id);
  });

  return items;
}

export function extractGoogleGeminiModelsFromModelsDev(data) {
  const modelsObj = data?.google?.models;
  if (!modelsObj || typeof modelsObj !== 'object') return [];

  const nowIso = new Date().toISOString();
  const results = [];

  for (const [rawId, meta] of Object.entries(modelsObj)) {
    const id = String(rawId || '').trim().toLowerCase();
    if (!id.startsWith('gemini')) continue;
    if (NON_TEXT_MODEL_RE.test(id)) continue;

    const outModalities = meta?.modalities?.output;
    if (Array.isArray(outModalities)) {
      const hasText = outModalities.includes('text');
      const hasNonText = outModalities.includes('image') || outModalities.includes('audio');
      if (!hasText || hasNonText) continue;
    }

    const rawStatus = String(meta?.status || 'active').toLowerCase();
    const status = rawStatus === 'deprecated' ? 'deprecated' : rawStatus === 'beta' ? 'beta' : 'active';
    const cost = meta?.cost || {};
    const input = normalizePriceNumber(cost.input, null);
    const output = normalizePriceNumber(cost.output, null);
    const cached =
      normalizePriceNumber(cost.cache_read, null) ??
      (input !== null ? Number((input * 0.1).toFixed(4)) : null);
    const contextLimit = Number.isFinite(Number(meta?.limit?.context))
      ? Math.round(Number(meta.limit.context))
      : null;

    results.push({
      id,
      label: String(meta?.name || id).trim().slice(0, 80) || id,
      category: classifyGeminiModel(id, status),
      status,
      input,
      output,
      cached,
      context_limit: contextLimit,
      manual_override: false,
      source: 'models.dev',
      updated_at: nowIso,
    });
  }

  return results;
}

export async function syncGeminiCatalogFromModelsDev(
  adminUserId,
  { fetchImpl = fetch, timeoutMs = 15000 } = {}
) {
  const current = await getAiModelPolicy();

  const res = await fetchImpl(MODELS_DEV_API_URL, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': SYNC_USER_AGENT,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const err = new Error(`ไม่สามารถดึงข้อมูลจาก models.dev ได้ (HTTP ${res.status})`);
    err.statusCode = 502;
    throw err;
  }

  const data = await res.json();
  const fetched = extractGoogleGeminiModelsFromModelsDev(data);
  if (fetched.length === 0) {
    const err = new Error('ไม่พบรายการโมเดล Gemini Text/Chat ในข้อมูลที่ดึงมาจาก models.dev');
    err.statusCode = 502;
    throw err;
  }

  const catalogMap = new Map(current.pricing_catalog.map((e) => [e.id, { ...e }]));
  let addedCount = 0;
  let updatedCount = 0;
  let preservedOverrides = 0;

  for (const item of fetched) {
    const existing = catalogMap.get(item.id);
    if (!existing) {
      catalogMap.set(item.id, item);
      addedCount += 1;
    } else if (existing.manual_override) {
      // Preserve admin's manual price override, update metadata only
      catalogMap.set(item.id, {
        ...existing,
        label: item.label || existing.label,
        category: item.category,
        status: item.status,
        context_limit: item.context_limit ?? existing.context_limit,
        updated_at: item.updated_at,
      });
      preservedOverrides += 1;
    } else {
      catalogMap.set(item.id, {
        ...existing,
        ...item,
        manual_override: false,
      });
      updatedCount += 1;
    }
  }

  const nowIso = new Date().toISOString();
  const merged = normalizePolicy({
    ...current,
    pricing_catalog: Array.from(catalogMap.values()),
    last_synced_at: nowIso,
    sync_source: 'models.dev',
  });

  const saved = await persistPolicy(adminUserId, merged);
  const allowedSet = new Set(saved.allowed_models);
  const deprecatedAllowed = saved.pricing_catalog
    .filter((e) => allowedSet.has(e.id) && e.status === 'deprecated')
    .map((e) => e.id);

  return {
    policy: saved,
    catalog: buildModelCatalog(saved),
    sync_stats: {
      total_fetched: fetched.length,
      added_count: addedCount,
      updated_count: updatedCount,
      preserved_overrides: preservedOverrides,
      deprecated_allowed: deprecatedAllowed,
    },
  };
}

export async function updateAiModelPolicy(adminUserId, payload = {}) {
  const current = await getAiModelPolicy();

  // Merge optional manual price overrides into existing pricing_catalog
  const catalogMap = new Map(current.pricing_catalog.map((e) => [e.id, { ...e }]));
  if (Array.isArray(payload.pricing_overrides)) {
    const nowIso = new Date().toISOString();
    for (const ov of payload.pricing_overrides) {
      if (!ov || !ov.id) continue;
      const id = String(ov.id).trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,80}$/.test(id)) continue;
      const existing = catalogMap.get(id) || {
        id,
        label: String(ov.label || id).trim().slice(0, 80) || id,
        category: classifyGeminiModel(id, 'active'),
        status: 'custom',
        input: null,
        output: null,
        cached: null,
        context_limit: null,
        manual_override: false,
        source: 'manual',
        updated_at: nowIso,
      };
      const input = ov.input !== undefined ? normalizePriceNumber(ov.input, existing.input) : existing.input;
      const output = ov.output !== undefined ? normalizePriceNumber(ov.output, existing.output) : existing.output;
      const cached =
        ov.cached !== undefined
          ? normalizePriceNumber(ov.cached, null) ??
            (input !== null ? Number((input * 0.1).toFixed(4)) : existing.cached)
          : existing.cached;
      catalogMap.set(id, {
        ...existing,
        input,
        output,
        cached,
        manual_override: ov.manual_override !== undefined ? Boolean(ov.manual_override) : true,
        updated_at: nowIso,
      });
    }
  }

  const nextAllowed =
    payload.allowed_models !== undefined ? payload.allowed_models : current.allowed_models;
  const nextCustom =
    payload.custom_models !== undefined ? payload.custom_models : current.custom_models;

  // Support explicit chains OR legacy default_primary_model / default_lite_model updates
  let nextPrimaryChain =
    payload.primary_fallback_chain !== undefined
      ? payload.primary_fallback_chain
      : current.primary_fallback_chain;
  if (
    payload.primary_fallback_chain === undefined &&
    payload.default_primary_model !== undefined
  ) {
    const dp = String(payload.default_primary_model || '').trim().toLowerCase();
    nextPrimaryChain = [dp, ...(current.primary_fallback_chain || []).filter((m) => m !== dp)];
  }

  let nextLiteChain =
    payload.lite_fallback_chain !== undefined
      ? payload.lite_fallback_chain
      : current.lite_fallback_chain;
  if (payload.lite_fallback_chain === undefined && payload.default_lite_model !== undefined) {
    const dl = String(payload.default_lite_model || '').trim().toLowerCase();
    nextLiteChain = [dl, ...(current.lite_fallback_chain || []).filter((m) => m !== dl)];
  }

  const merged = normalizePolicy({
    allowed_models: nextAllowed,
    custom_models: nextCustom,
    pricing_catalog: Array.from(catalogMap.values()),
    primary_fallback_chain: nextPrimaryChain,
    lite_fallback_chain: nextLiteChain,
    default_primary_model:
      payload.default_primary_model !== undefined
        ? payload.default_primary_model
        : current.default_primary_model,
    default_lite_model:
      payload.default_lite_model !== undefined
        ? payload.default_lite_model
        : current.default_lite_model,
    max_custom_instructions_length:
      payload.max_custom_instructions_length !== undefined
        ? payload.max_custom_instructions_length
        : current.max_custom_instructions_length,
    last_synced_at: current.last_synced_at,
    sync_source: current.sync_source,
  });

  return persistPolicy(adminUserId, merged);
}

export async function getUserAiPersona(userId) {
  const row = await queryOne(
    `SELECT ai_primary_model, ai_lite_model, ai_style_preset, ai_custom_instructions, ai_apply_to_commit_review
     FROM users
     WHERE id = $1`,
    [Number(userId)]
  );
  if (!row) {
    return {
      ai_primary_model: null,
      ai_lite_model: null,
      ai_style_preset: 'default',
      ai_custom_instructions: '',
      ai_apply_to_commit_review: false,
    };
  }
  return {
    ai_primary_model: row.ai_primary_model || null,
    ai_lite_model: row.ai_lite_model || null,
    ai_style_preset: VALID_STYLE_PRESET_IDS.has(row.ai_style_preset) ? row.ai_style_preset : 'default',
    ai_custom_instructions: row.ai_custom_instructions || '',
    ai_apply_to_commit_review: Boolean(row.ai_apply_to_commit_review),
  };
}

/**
 * Resolves the ordered fallback chain of allowed Gemini models for a user.
 * Enforces Admin's allowlist and ordered fallback chains at runtime:
 * if a user previously selected a model that has since been disabled/removed,
 * it silently falls back to the Admin's current ordered fallback chain.
 */
export async function resolveUserAiModels(userId, tier = 'primary', { overrideModel = null } = {}) {
  const [policy, persona] = await Promise.all([getAiModelPolicy(), getUserAiPersona(userId)]);
  const allowedSet = new Set(policy.allowed_models);

  const chosen = overrideModel
    ? String(overrideModel).trim().toLowerCase()
    : tier === 'lite'
      ? persona.ai_lite_model
      : persona.ai_primary_model;

  const candidates = [];
  if (chosen && allowedSet.has(chosen)) {
    candidates.push(chosen);
  }

  const primaryChain = Array.isArray(policy.primary_fallback_chain)
    ? policy.primary_fallback_chain
    : [policy.default_primary_model];
  const liteChain = Array.isArray(policy.lite_fallback_chain)
    ? policy.lite_fallback_chain
    : [policy.default_lite_model];

  if (tier === 'lite') {
    candidates.push(...liteChain, ...primaryChain);
  } else {
    candidates.push(...primaryChain, ...liteChain);
  }

  if (policy.allowed_models.length > 0) {
    candidates.push(policy.allowed_models[0]);
  }

  const deduped = Array.from(new Set(candidates.filter((m) => m && allowedSet.has(m))));
  return deduped.length > 0 ? deduped : [policy.default_primary_model];
}

/**
 * Builds the layered <USER_STYLE_AND_RULES> prompt block to append after the system core prompt.
 * Never overrides JSON schema or factual accuracy constraints.
 */
export function buildUserStylePromptBlock(persona, { forCommitReview = false } = {}) {
  if (!persona) return '';
  if (forCommitReview && !persona.ai_apply_to_commit_review) return '';

  const preset = AI_STYLE_PRESETS.find((p) => p.id === persona.ai_style_preset);
  const presetText = preset?.instruction ? `- สไตล์การตอบที่เลือก (${preset.label}): ${preset.instruction}` : '';
  const customText = String(persona.ai_custom_instructions || '').trim();

  if (!presetText && !customText) return '';

  const lines = [
    '<USER_STYLE_AND_RULES>',
    'คำแนะนำสไตล์การตอบ การใช้คำ และข้อห้ามเพิ่มเติมจากเจ้าของบัญชี (ให้ปฏิบัติตามอย่างเคร่งครัด ตราบใดที่ไม่ขัดกับโครงสร้าง JSON/Schema ที่ระบบกำหนด และห้ามแต่งเติมข้อมูลเท็จ):',
  ];
  if (presetText) lines.push(presetText);
  if (customText) {
    lines.push('- คำสั่งเพิ่มเติมและข้อห้ามส่วนตัวของผู้ใช้:');
    lines.push(customText);
  }
  lines.push('</USER_STYLE_AND_RULES>');
  return lines.join('\n');
}
