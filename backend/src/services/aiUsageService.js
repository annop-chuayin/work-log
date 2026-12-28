import { query, queryOne } from '../db/index.js';
import { env } from '../config/env.js';
import { getUsdToThbFxInfo } from './fxRateService.js';

export const MODEL_PRICING_PER_1M_USD = [
  { prefix: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', input: 0.75, output: 3.75, cached: 0.075 },
  { prefix: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', input: 1.5, output: 7.5, cached: 0.15 },
  { prefix: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', input: 0.3, output: 2.5, cached: 0.03 },
  { prefix: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', input: 1.5, output: 9.0, cached: 0.15 },
  { prefix: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', input: 0.25, output: 1.5, cached: 0.025 },
  { prefix: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro', input: 2.0, output: 12.0, cached: 0.2 },
  { prefix: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', input: 0.1, output: 0.4, cached: 0.01 },
  { prefix: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', input: 0.3, output: 2.5, cached: 0.03 },
  { prefix: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', input: 1.25, output: 10.0, cached: 0.125 },
];

const FALLBACK_RATE = { input: 0.3, output: 2.5, cached: 0.03 };

// Dynamic pricing catalog cache (populated from system_settings ai_model_policy)
let dynamicPricingEntries = [];

export function setDynamicPricingCatalog(entries = []) {
  if (!Array.isArray(entries)) {
    dynamicPricingEntries = [];
    return;
  }
  dynamicPricingEntries = entries
    .filter((e) => e && e.id && Number.isFinite(Number(e.input)) && Number.isFinite(Number(e.output)))
    .map((e) => ({
      id: String(e.id).trim().toLowerCase(),
      prefix: String(e.id).trim().toLowerCase(),
      label: e.label || String(e.id),
      input: Number(e.input),
      output: Number(e.output),
      cached:
        e.cached !== null && e.cached !== undefined && Number.isFinite(Number(e.cached))
          ? Number(e.cached)
          : Number((Number(e.input) * 0.1).toFixed(4)),
      category: e.category || 'other',
      status: e.status || 'active',
      manual_override: Boolean(e.manual_override),
      source: e.source || 'builtin',
    }))
    // Longest prefix first so more specific IDs match before shorter prefixes
    .sort((a, b) => b.prefix.length - a.prefix.length);
}

export function getDynamicPricingCatalog() {
  return dynamicPricingEntries;
}

export function getModelPricing(modelName) {
  const m = String(modelName || '').trim().toLowerCase();
  if (m && dynamicPricingEntries.length > 0) {
    const exact = dynamicPricingEntries.find((e) => e.id === m);
    if (exact) return exact;
    const byPrefix = dynamicPricingEntries.find((e) => m.startsWith(e.prefix));
    if (byPrefix) return byPrefix;
  }
  for (const entry of MODEL_PRICING_PER_1M_USD) {
    if (m.startsWith(entry.prefix)) return entry;
  }
  return FALLBACK_RATE;
}

export function extractUsageMetadata(response) {
  const meta = response?.usageMetadata || {};
  const prompt_tokens = Number(meta.promptTokenCount || 0);
  const output_tokens = Number(meta.candidatesTokenCount || 0);
  const thoughts_tokens = Number(meta.thoughtsTokenCount || 0);
  const cached_tokens = Number(meta.cachedContentTokenCount || 0);
  const rawTotal = Number(meta.totalTokenCount || 0);
  const total_tokens = rawTotal > 0 ? rawTotal : prompt_tokens + output_tokens + thoughts_tokens;
  return {
    prompt_tokens,
    output_tokens,
    thoughts_tokens,
    cached_tokens,
    total_tokens,
  };
}

export function calculateCostUsd(modelName, usage) {
  const rate = getModelPricing(modelName);
  const nonCachedInput = Math.max(0, (usage.prompt_tokens || 0) - (usage.cached_tokens || 0));
  const cachedInput = Math.max(0, usage.cached_tokens || 0);
  const billableOutput = Math.max(0, (usage.output_tokens || 0) + (usage.thoughts_tokens || 0));
  const usd =
    (nonCachedInput * rate.input +
      cachedInput * (rate.cached ?? rate.input * 0.1) +
      billableOutput * rate.output) /
    1_000_000;
  return Number(usd.toFixed(8));
}

export async function recordAiUsage({
  userId,
  feature,
  step = null,
  model = 'unknown',
  status = 'success',
  duration_ms = 0,
  response = null,
  ref_type = null,
  ref_id = null,
  error_message = null,
}) {
  const usage = response
    ? extractUsageMetadata(response)
    : {
        prompt_tokens: 0,
        output_tokens: 0,
        thoughts_tokens: 0,
        cached_tokens: 0,
        total_tokens: 0,
      };
  const estimated_cost_usd = status === 'success' ? calculateCostUsd(model, usage) : 0;

  if (userId) {
    try {
      await query(
        `INSERT INTO ai_usage_logs
           (user_id, feature, step, model, status, duration_ms, prompt_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens, estimated_cost_usd, ref_type, ref_id, error_message)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          Number(userId),
          feature,
          step,
          String(model || 'unknown'),
          status,
          Math.max(0, Math.round(Number(duration_ms) || 0)),
          usage.prompt_tokens,
          usage.output_tokens,
          usage.thoughts_tokens,
          usage.cached_tokens,
          usage.total_tokens,
          estimated_cost_usd,
          ref_type,
          ref_id !== null && ref_id !== undefined ? Number(ref_id) : null,
          error_message ? String(error_message).slice(0, 500) : null,
        ]
      );
    } catch {
      // Never block primary AI flow if logging fails
    }
  }

  return {
    model: String(model || 'unknown'),
    ...usage,
    estimated_cost_usd,
    estimated_cost_thb: Number((estimated_cost_usd * env.usdToThbRate).toFixed(6)),
    duration_ms: Math.max(0, Math.round(Number(duration_ms) || 0)),
  };
}

export function aggregateUsageSummaries(list = []) {
  const valid = list.filter(Boolean);
  if (valid.length === 0) return null;
  const agg = {
    models: Array.from(new Set(valid.map((u) => u.model).filter(Boolean))),
    model: valid[valid.length - 1].model,
    calls: valid.length,
    prompt_tokens: 0,
    output_tokens: 0,
    thoughts_tokens: 0,
    cached_tokens: 0,
    total_tokens: 0,
    estimated_cost_usd: 0,
    duration_ms: 0,
  };
  for (const u of valid) {
    agg.prompt_tokens += u.prompt_tokens || 0;
    agg.output_tokens += u.output_tokens || 0;
    agg.thoughts_tokens += u.thoughts_tokens || 0;
    agg.cached_tokens += u.cached_tokens || 0;
    agg.total_tokens += u.total_tokens || 0;
    agg.estimated_cost_usd += u.estimated_cost_usd || 0;
    agg.duration_ms += u.duration_ms || 0;
  }
  agg.estimated_cost_usd = Number(agg.estimated_cost_usd.toFixed(8));
  agg.estimated_cost_thb = Number((agg.estimated_cost_usd * env.usdToThbRate).toFixed(6));
  return agg;
}

export async function getLatestUsageForRef(userId, refType, refId) {
  const row = await queryOne(
    `SELECT model, prompt_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens, estimated_cost_usd, duration_ms
     FROM ai_usage_logs
     WHERE user_id = $1 AND ref_type = $2 AND ref_id = $3 AND status = 'success'
     ORDER BY id DESC
     LIMIT 1`,
    [Number(userId), refType, Number(refId)]
  );
  if (!row) return null;
  return {
    ...row,
    estimated_cost_thb: Number((Number(row.estimated_cost_usd) * env.usdToThbRate).toFixed(6)),
  };
}

export async function getAiUsageSummary(
  userId,
  { days = 30, start_date = null, end_date = null, feature = null, model = null, limit = 100 } = {}
) {
  const where = ['user_id = $1'];
  const params = [Number(userId)];
  const addParam = (v) => {
    params.push(v);
    return `$${params.length}`;
  };

  const periodDays = Number(days) || 30;
  if (start_date) {
    where.push(`to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') >= ${addParam(start_date)}`);
  } else if (days && Number(days) > 0) {
    const d = new Date();
    d.setDate(d.getDate() - (Number(days) - 1));
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    where.push(`to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') >= ${addParam(iso)}`);
  }
  if (end_date) {
    where.push(`to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') <= ${addParam(end_date)}`);
  }
  if (feature) {
    where.push(`feature = ${addParam(feature)}`);
  }
  if (model) {
    where.push(`model = ${addParam(model)}`);
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;

  const totals = await queryOne(
    `SELECT
       COUNT(*)::int AS total_requests,
       COALESCE(SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END), 0)::int AS success_requests,
       COALESCE(SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END), 0)::int AS error_requests,
       COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
       COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
       COALESCE(SUM(thoughts_tokens), 0)::bigint AS thoughts_tokens,
       COALESCE(SUM(cached_tokens), 0)::bigint AS cached_tokens,
       COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
       COALESCE(SUM(estimated_cost_usd), 0)::double precision AS estimated_cost_usd,
       COALESCE(AVG(CASE WHEN status = 'success' THEN duration_ms END), 0)::double precision AS avg_duration_ms,
       COUNT(DISTINCT to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD'))::int AS active_days
     FROM ai_usage_logs
     ${whereSql}`,
    params
  );

  const { rows: byFeature } = await query(
    `SELECT
       feature,
       COUNT(*)::int AS requests,
       COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
       COALESCE(SUM(estimated_cost_usd), 0)::double precision AS estimated_cost_usd
     FROM ai_usage_logs
     ${whereSql}
     GROUP BY feature
     ORDER BY estimated_cost_usd DESC, total_tokens DESC`,
    params
  );

  const { rows: byModel } = await query(
    `SELECT
       model,
       COUNT(*)::int AS requests,
       COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
       COALESCE(SUM(output_tokens + thoughts_tokens), 0)::bigint AS output_tokens,
       COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
       COALESCE(SUM(estimated_cost_usd), 0)::double precision AS estimated_cost_usd
     FROM ai_usage_logs
     ${whereSql}
     GROUP BY model
     ORDER BY estimated_cost_usd DESC, total_tokens DESC`,
    params
  );

  const { rows: byDayDesc } = await query(
    `SELECT
       to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS date,
       COUNT(*)::int AS requests,
       COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
       COALESCE(SUM(estimated_cost_usd), 0)::double precision AS estimated_cost_usd
     FROM ai_usage_logs
     ${whereSql}
     GROUP BY to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD')
     ORDER BY date DESC
     LIMIT 31`,
    params
  );

  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 300);
  const { rows: logs } = await query(
    `SELECT *
     FROM ai_usage_logs
     ${whereSql}
     ORDER BY id DESC
     LIMIT $${params.length + 1}`,
    [...params, safeLimit]
  );

  const totalCostUsd = Number(totals?.estimated_cost_usd || 0);
  const activeDays = Number(totals?.active_days || 0);
  const denomDays = Math.max(1, Math.min(periodDays, activeDays > 0 ? periodDays : 30));
  const projectedMonthlyUsd =
    activeDays > 0 ? Number(((totalCostUsd / denomDays) * 30).toFixed(6)) : 0;

  const fxInfo = await getUsdToThbFxInfo();

  return {
    usd_to_thb_rate: fxInfo.effective_rate,
    fx_rate: fxInfo,
    kpis: {
      total_requests: Number(totals?.total_requests || 0),
      success_requests: Number(totals?.success_requests || 0),
      error_requests: Number(totals?.error_requests || 0),
      prompt_tokens: Number(totals?.prompt_tokens || 0),
      output_tokens: Number(totals?.output_tokens || 0),
      thoughts_tokens: Number(totals?.thoughts_tokens || 0),
      cached_tokens: Number(totals?.cached_tokens || 0),
      total_tokens: Number(totals?.total_tokens || 0),
      estimated_cost_usd: Number(totalCostUsd.toFixed(6)),
      projected_monthly_usd: projectedMonthlyUsd,
      avg_duration_ms: Math.round(Number(totals?.avg_duration_ms || 0)),
      active_days: activeDays,
    },
    by_feature: byFeature.map((r) => ({ ...r, total_tokens: Number(r.total_tokens) })),
    by_model: byModel.map((r) => ({
      ...r,
      prompt_tokens: Number(r.prompt_tokens),
      output_tokens: Number(r.output_tokens),
      total_tokens: Number(r.total_tokens),
    })),
    by_day: byDayDesc.reverse().map((r) => ({ ...r, total_tokens: Number(r.total_tokens) })),
    logs,
    pricing_table: await resolveActivePricingTable(),
  };
}

export async function clearAiUsageLogs(userId) {
  await query('DELETE FROM ai_usage_logs WHERE user_id = $1', [Number(userId)]);
}

async function resolveActivePricingTable() {
  try {
    const row = await queryOne(`SELECT value_json FROM system_settings WHERE key = 'ai_model_policy'`);
    const policy = row?.value_json;
    if (policy && Array.isArray(policy.allowed_models) && policy.allowed_models.length > 0) {
      const catalogMap = new Map();
      for (const m of MODEL_PRICING_PER_1M_USD) {
        catalogMap.set(m.prefix, {
          prefix: m.prefix,
          label: m.label,
          input: m.input,
          output: m.output,
          cached: m.cached,
          manual_override: false,
          source: 'builtin',
        });
      }
      if (Array.isArray(policy.pricing_catalog)) {
        setDynamicPricingCatalog(policy.pricing_catalog);
        for (const entry of policy.pricing_catalog) {
          if (!entry || !entry.id) continue;
          const id = String(entry.id).trim().toLowerCase();
          if (Number.isFinite(Number(entry.input)) && Number.isFinite(Number(entry.output))) {
            catalogMap.set(id, {
              prefix: id,
              label: entry.label || id,
              input: Number(entry.input),
              output: Number(entry.output),
              cached:
                entry.cached !== null && entry.cached !== undefined && Number.isFinite(Number(entry.cached))
                  ? Number(entry.cached)
                  : Number((Number(entry.input) * 0.1).toFixed(4)),
              status: entry.status || 'active',
              category: entry.category || 'other',
              manual_override: Boolean(entry.manual_override),
              source: entry.source || 'models.dev',
            });
          }
        }
      }

      const activeRows = [];
      for (const rawId of policy.allowed_models) {
        const id = String(rawId || '').trim().toLowerCase();
        const found = catalogMap.get(id);
        if (found) {
          activeRows.push(found);
        } else {
          const fallback = getModelPricing(id);
          activeRows.push({
            prefix: id,
            label: id,
            input: fallback.input,
            output: fallback.output,
            cached: fallback.cached ?? Number((fallback.input * 0.1).toFixed(4)),
            status: 'custom',
            category: 'other',
            manual_override: false,
            source: 'fallback',
          });
        }
      }
      if (activeRows.length > 0) return activeRows;
    }
  } catch {
    // Fallback to built-in list if settings table unavailable
  }
  return MODEL_PRICING_PER_1M_USD;
}
