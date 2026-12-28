import { query, queryOne } from '../db/index.js';
import { env } from '../config/env.js';

export const FX_SETTING_KEY = 'fx_rate_usd_thb';
export const DEFAULT_FX_MARKUP_PCT = 2.5;
const FRANKFURTER_URL = 'https://api.frankfurter.dev/v2/rate/usd/thb';
const FALLBACK_OPEN_RATES_URL = 'https://open-rates.currencyfreaks.com/rates?base=USD';
const FETCH_TIMEOUT_MS = 6000;
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function getBangkokDateIso(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function computeEffectiveRate(baseRate, markupPct = 0) {
  const safeBase = Number.isFinite(Number(baseRate)) && Number(baseRate) > 0 ? Number(baseRate) : env.usdToThbRate;
  const safeMarkup = Number.isFinite(Number(markupPct)) && Number(markupPct) >= 0 ? Number(markupPct) : 0;
  return Number((safeBase * (1 + safeMarkup / 100)).toFixed(4));
}

function normalizeMarkupPct(val, fallback = DEFAULT_FX_MARKUP_PCT) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 25) return fallback;
  return Number(n.toFixed(2));
}

async function readCachedFxSetting() {
  try {
    const row = await queryOne('SELECT value_json, updated_at FROM system_settings WHERE key = $1', [
      FX_SETTING_KEY,
    ]);
    if (!row || !row.value_json || typeof row.value_json !== 'object') return null;
    return row.value_json;
  } catch {
    return null;
  }
}

async function writeCachedFxSetting(payload, updatedBy = null) {
  await query(
    `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_by = COALESCE(EXCLUDED.updated_by, system_settings.updated_by),
           updated_at = NOW()`,
    [FX_SETTING_KEY, JSON.stringify(payload), updatedBy !== null ? Number(updatedBy) : null]
  );
}

async function fetchFromFrankfurter(fetchImpl = fetch) {
  const res = await fetchImpl(FRANKFURTER_URL, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'WorklogHub/2.0',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Frankfurter HTTP ${res.status}`);
  const data = await res.json();
  // Frankfurter v2 /rate/usd/thb returns { date, base, quote, rate }
  const rate = Number(data?.rate);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('Frankfurter returned invalid USD/THB rate');
  }
  return {
    base_rate: Number(rate.toFixed(4)),
    rate_date: typeof data?.date === 'string' ? data.date.slice(0, 10) : getBangkokDateIso(),
    source: 'frankfurter',
  };
}

async function fetchFromFallbackOpenRates(fetchImpl = fetch) {
  const res = await fetchImpl(FALLBACK_OPEN_RATES_URL, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'WorklogHub/2.0',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`OpenRates HTTP ${res.status}`);
  const data = await res.json();
  const rate = Number(data?.rates?.THB);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('OpenRates returned invalid USD/THB rate');
  }
  return {
    base_rate: Number(rate.toFixed(4)),
    rate_date: typeof data?.date === 'string' ? data.date.slice(0, 10) : getBangkokDateIso(),
    source: 'currencyfreaks_open',
  };
}

function isCacheFresh(cached) {
  if (!cached || !Number.isFinite(Number(cached.base_rate)) || Number(cached.base_rate) <= 0) {
    return false;
  }
  if (!cached.fetched_at) return false;
  const fetchedMs = Date.parse(cached.fetched_at);
  if (!Number.isFinite(fetchedMs)) return false;
  const ageMs = Date.now() - fetchedMs;
  if (ageMs >= CACHE_MAX_AGE_MS) return false;
  // Refresh when Bangkok calendar day rolls over
  return getBangkokDateIso(new Date(fetchedMs)) === getBangkokDateIso(new Date());
}

function buildFxResponse(payload, { stale = false } = {}) {
  const markupPct = normalizeMarkupPct(payload?.markup_pct, DEFAULT_FX_MARKUP_PCT);
  const baseRate =
    Number.isFinite(Number(payload?.base_rate)) && Number(payload.base_rate) > 0
      ? Number(Number(payload.base_rate).toFixed(4))
      : Number(env.usdToThbRate);
  return {
    base_rate: baseRate,
    markup_pct: markupPct,
    effective_rate: computeEffectiveRate(baseRate, markupPct),
    rate_date: payload?.rate_date || null,
    fetched_at: payload?.fetched_at || null,
    source: payload?.source || 'env_fallback',
    stale: Boolean(stale),
  };
}

export async function getUsdToThbFxInfo({ forceRefresh = false, fetchImpl = fetch } = {}) {
  const cached = await readCachedFxSetting();
  const markupPct = normalizeMarkupPct(cached?.markup_pct, DEFAULT_FX_MARKUP_PCT);

  if (!forceRefresh && isCacheFresh(cached)) {
    return buildFxResponse(cached, { stale: false });
  }

  let fetched = null;
  try {
    fetched = await fetchFromFrankfurter(fetchImpl);
  } catch (primaryErr) {
    try {
      fetched = await fetchFromFallbackOpenRates(fetchImpl);
    } catch (fallbackErr) {
      console.warn(
        `[FX Rate] ดึงค่าเงิน USD/THB ไม่สำเร็จ (primary: ${primaryErr.message}, fallback: ${fallbackErr.message})`
      );
    }
  }

  if (fetched) {
    const nextPayload = {
      base_rate: fetched.base_rate,
      markup_pct: markupPct,
      rate_date: fetched.rate_date,
      fetched_at: new Date().toISOString(),
      source: fetched.source,
    };
    try {
      await writeCachedFxSetting(nextPayload);
    } catch (dbErr) {
      console.warn(`[FX Rate] บันทึกแคชลง system_settings ไม่สำเร็จ: ${dbErr.message}`);
    }
    return buildFxResponse(nextPayload, { stale: false });
  }

  // Fallback to stale cached value if available
  if (cached && Number.isFinite(Number(cached.base_rate)) && Number(cached.base_rate) > 0) {
    return buildFxResponse(cached, { stale: true });
  }

  // Final fallback to env.usdToThbRate (no markup applied twice if env is already flat)
  return buildFxResponse(
    {
      base_rate: Number(env.usdToThbRate) || 35,
      markup_pct: 0,
      rate_date: null,
      fetched_at: null,
      source: 'env_fallback',
    },
    { stale: true }
  );
}

export async function updateFxMarkupPct(markupPct, { updatedBy = null } = {}) {
  const nextMarkup = normalizeMarkupPct(markupPct, -1);
  if (nextMarkup < 0) {
    const err = new Error('FX Markup % ต้องเป็นตัวเลขระหว่าง 0 ถึง 25');
    err.statusCode = 400;
    throw err;
  }

  const cached = await readCachedFxSetting();
  const baseRate =
    cached && Number.isFinite(Number(cached.base_rate)) && Number(cached.base_rate) > 0
      ? Number(Number(cached.base_rate).toFixed(4))
      : Number(env.usdToThbRate) || 35;

  const nextPayload = {
    base_rate: baseRate,
    markup_pct: nextMarkup,
    rate_date: cached?.rate_date || null,
    fetched_at: cached?.fetched_at || null,
    source: cached?.source || 'env_fallback',
  };

  await writeCachedFxSetting(nextPayload, updatedBy);
  return buildFxResponse(nextPayload, { stale: !isCacheFresh(cached) });
}
