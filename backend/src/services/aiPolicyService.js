import { env } from '../config/env.js';
import { query, queryOne } from '../db/index.js';
import { MODEL_PRICING_PER_1M_USD } from './aiUsageService.js';

const POLICY_SETTING_KEY = 'ai_model_policy';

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

function buildDefaultPolicy() {
  const builtInIds = MODEL_PRICING_PER_1M_USD.map((m) => m.prefix);
  const envPrimary = env.geminiModel || 'gemini-3.6-flash';
  const envLite = env.geminiLiteModel || 'gemini-3.5-flash-lite';
  const allowed = Array.from(new Set([envPrimary, envLite, ...builtInIds].filter(Boolean)));

  return {
    allowed_models: allowed,
    custom_models: [],
    default_primary_model: allowed.includes(envPrimary) ? envPrimary : allowed[0],
    default_lite_model: allowed.includes(envLite) ? envLite : allowed[0],
    max_custom_instructions_length: 800,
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
  return result.slice(0, 30);
}

function normalizePolicy(raw) {
  const defaults = buildDefaultPolicy();
  const customModels = normalizeCustomModels(raw?.custom_models);
  const knownIds = new Set([
    ...MODEL_PRICING_PER_1M_USD.map((m) => m.prefix),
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

  let defaultPrimary = String(raw?.default_primary_model || '').trim().toLowerCase();
  if (!defaultPrimary || !allowed.includes(defaultPrimary)) {
    defaultPrimary = allowed.includes(defaults.default_primary_model)
      ? defaults.default_primary_model
      : allowed[0];
  }

  let defaultLite = String(raw?.default_lite_model || '').trim().toLowerCase();
  if (!defaultLite || !allowed.includes(defaultLite)) {
    defaultLite = allowed.includes(defaults.default_lite_model)
      ? defaults.default_lite_model
      : allowed[0];
  }

  const rawMaxLen = Number(raw?.max_custom_instructions_length);
  const maxCustomLen = Number.isFinite(rawMaxLen)
    ? Math.min(2000, Math.max(100, Math.round(rawMaxLen)))
    : defaults.max_custom_instructions_length;

  return {
    allowed_models: allowed,
    custom_models: customModels,
    default_primary_model: defaultPrimary,
    default_lite_model: defaultLite,
    max_custom_instructions_length: maxCustomLen,
  };
}

export async function getAiModelPolicy() {
  const row = await queryOne('SELECT value_json, updated_at FROM system_settings WHERE key = $1', [
    POLICY_SETTING_KEY,
  ]);
  const policy = normalizePolicy(row?.value_json || null);
  return {
    ...policy,
    updated_at: row?.updated_at || null,
  };
}

export function buildModelCatalog(policy) {
  const allowedSet = new Set(policy.allowed_models || []);
  const builtIn = MODEL_PRICING_PER_1M_USD.map((m) => ({
    id: m.prefix,
    label: m.label,
    input_usd_per_1m: m.input,
    output_usd_per_1m: m.output,
    is_custom: false,
    is_allowed: allowedSet.has(m.prefix),
  }));

  const custom = (policy.custom_models || []).map((m) => ({
    id: m.id,
    label: m.label || m.id,
    input_usd_per_1m: null,
    output_usd_per_1m: null,
    is_custom: true,
    is_allowed: allowedSet.has(m.id),
  }));

  return [...builtIn, ...custom];
}

export async function updateAiModelPolicy(adminUserId, payload) {
  const current = await getAiModelPolicy();
  const merged = normalizePolicy({
    allowed_models: payload.allowed_models !== undefined ? payload.allowed_models : current.allowed_models,
    custom_models: payload.custom_models !== undefined ? payload.custom_models : current.custom_models,
    default_primary_model:
      payload.default_primary_model !== undefined
        ? payload.default_primary_model
        : current.default_primary_model,
    default_lite_model:
      payload.default_lite_model !== undefined ? payload.default_lite_model : current.default_lite_model,
    max_custom_instructions_length:
      payload.max_custom_instructions_length !== undefined
        ? payload.max_custom_instructions_length
        : current.max_custom_instructions_length,
  });

  const row = await queryOne(
    `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
     RETURNING value_json, updated_at`,
    [POLICY_SETTING_KEY, JSON.stringify(merged), Number(adminUserId)]
  );

  return {
    ...normalizePolicy(row?.value_json || merged),
    updated_at: row?.updated_at || new Date().toISOString(),
  };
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
 * Enforces Admin's allowlist at runtime: if a previously chosen model is no longer allowed,
 * it silently falls back to the Admin-configured default model.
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

  if (tier === 'lite') {
    candidates.push(policy.default_lite_model, policy.default_primary_model);
  } else {
    candidates.push(policy.default_primary_model, policy.default_lite_model);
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
