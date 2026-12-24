import { env } from '../config/env.js';
import { sanitizeText } from '../utils/sanitize.js';
import { getLokiIntegrationConfig } from './settingsService.js';
import { getBangkokDateTime } from './eqmLokiSummaryService.js';
import { isNoiseLine, sanitizeCommand } from './osLokiSummaryService.js';

const DEFAULT_LOKI_TIMEOUT_MS = 4000;
const DEFAULT_MAX_ENTRIES = 40;
const DEFAULT_FETCH_LIMIT = 120;

/**
 * Registry of Grafana alert rules that should be enriched with live Loki logs.
 * Match priority: __alert_rule_uid__ first, then alertname.
 */
export const ALERT_ENRICHMENT_RULES = [
  {
    id: 'server_os_error_logs',
    ruleUidsEnvVar: 'GRAFANA_OS_ERROR_RULE_UIDS',
    alertNames: ['Server OS Error Logs'],
    baseMatchers: [{ key: 'job', op: '=', value: 'os-logs' }],
    defaultMatchers: [{ key: 'level', op: '=~', value: 'err|crit|alert|emerg' }],
    allowedLabelFilters: ['node', 'unit', 'syslog_identifier', 'level'],
    streamLabelFilters: ['node', 'level'],
    metadataLabelFilters: ['syslog_identifier', 'unit'],
    lookbackMinutes: 10,
    forwardMinutes: 1,
    maxEntries: DEFAULT_MAX_ENTRIES,
    fetchLimit: DEFAULT_FETCH_LIMIT,
  },
];

function getRuleUids(rule) {
  const fromEnv = rule?.ruleUidsEnvVar
    ? String(process.env[rule.ruleUidsEnvVar] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const staticUids = Array.isArray(rule?.ruleUids) ? rule.ruleUids : [];
  return [...new Set([...staticUids, ...fromEnv])];
}

export function escapeLogqlString(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim();
}

export function extractAlertLabels(payload = {}) {
  const firstAlertLabels =
    Array.isArray(payload.alerts) && payload.alerts[0]?.labels
      ? payload.alerts[0].labels
      : {};
  const commonLabels = payload.commonLabels || {};
  return { ...firstAlertLabels, ...commonLabels };
}

export function findMatchingEnrichmentRule(payload = {}, labels = extractAlertLabels(payload)) {
  const ruleUid = String(labels.__alert_rule_uid__ || '').trim();
  if (ruleUid) {
    const byUid = ALERT_ENRICHMENT_RULES.find((r) => getRuleUids(r).includes(ruleUid));
    if (byUid) return byUid;
  }

  const alertName = String(labels.alertname || payload.title || '').trim().toLowerCase();
  if (alertName) {
    const byName = ALERT_ENRICHMENT_RULES.find((r) =>
      r.alertNames.some((name) => name.toLowerCase() === alertName)
    );
    if (byName) return byName;
  }

  return null;
}

function buildStreamSelector(rule, labels = {}, { includeKeys, forceDefaultMatchers = false } = {}) {
  const parts = [];
  const presentKeys = new Set();

  for (const m of rule.baseMatchers || []) {
    parts.push(`${m.key}${m.op}"${escapeLogqlString(m.value)}"`);
    presentKeys.add(m.key);
  }

  const keys = includeKeys || rule.allowedLabelFilters || [];
  for (const key of keys) {
    if (forceDefaultMatchers && (rule.defaultMatchers || []).some((m) => m.key === key)) {
      continue;
    }
    const rawVal = labels[key];
    if (rawVal === undefined || rawVal === null) continue;
    const escaped = escapeLogqlString(rawVal);
    if (!escaped) continue;
    parts.push(`${key}="${escaped}"`);
    presentKeys.add(key);
  }

  for (const m of rule.defaultMatchers || []) {
    if (!presentKeys.has(m.key)) {
      parts.push(`${m.key}${m.op}"${escapeLogqlString(m.value)}"`);
      presentKeys.add(m.key);
    }
  }

  return `{${parts.join(', ')}}`;
}

export function buildLogqlQuery(rule, labels = {}) {
  return buildStreamSelector(rule, labels, {
    includeKeys: rule.allowedLabelFilters || [],
  });
}

/**
 * Build progressive LogQL queries from most specific (Loki 3.x structured-metadata-safe
 * pipeline filters) to broadest core stream selector so alerts still enrich even when
 * fields like `syslog_identifier` or `unit` are stored as structured metadata or relabeled.
 */
export function buildProgressiveLogqlQueries(rule, labels = {}) {
  const queries = [];
  const add = (q) => {
    if (q && !queries.includes(q)) queries.push(q);
  };

  const streamKeys = rule.streamLabelFilters || rule.allowedLabelFilters || [];
  const metaKeys = rule.metadataLabelFilters || [];

  const coreSelector = buildStreamSelector(rule, labels, { includeKeys: streamKeys });

  const metaPipes = [];
  for (const key of metaKeys) {
    const rawVal = labels[key];
    if (rawVal === undefined || rawVal === null) continue;
    const escaped = escapeLogqlString(rawVal);
    if (!escaped) continue;
    metaPipes.push({ key, expr: `${key}="${escaped}"` });
  }

  // 1. Most specific: core stream selector + all metadata pipeline filters
  //    (works for both indexed labels and Loki 3.x structured metadata)
  if (metaPipes.length > 0) {
    add(`${coreSelector} | ${metaPipes.map((p) => p.expr).join(' | ')}`);
  }

  // 2. Relax secondary metadata filter (e.g., drop `unit` while keeping `syslog_identifier`)
  if (metaPipes.length > 1) {
    add(`${coreSelector} | ${metaPipes[0].expr}`);
  }

  // 3. Core stream selector only (e.g., {job="os-logs", node="server-docker", level="crit"})
  add(coreSelector);

  // 4. Broad default matcher fallback (e.g., level=~"err|crit|alert|emerg") if a narrow level was set
  const broadSelector = buildStreamSelector(rule, labels, {
    includeKeys: streamKeys,
    forceDefaultMatchers: true,
  });
  add(broadSelector);

  return queries;
}

export function computeQueryRangeNs(payload = {}, rule, nowMs = Date.now()) {
  const rawStartsAt = Array.isArray(payload.alerts) ? payload.alerts[0]?.startsAt : null;
  let anchorMs = nowMs;
  let hasValidStartsAt = false;

  if (rawStartsAt && !String(rawStartsAt).startsWith('0001-01-01')) {
    const parsed = Date.parse(rawStartsAt);
    if (Number.isFinite(parsed) && parsed > 0) {
      anchorMs = parsed;
      hasValidStartsAt = true;
    }
  }

  const lookbackMs = (rule.lookbackMinutes || 10) * 60_000;
  const forwardMs = (rule.forwardMinutes || 1) * 60_000;

  const startMs = Math.max(0, anchorMs - lookbackMs);
  const endMs = Math.max(startMs + 60_000, Math.min(nowMs + 10_000, anchorMs + forwardMs));

  return {
    startNs: String(BigInt(Math.floor(startMs)) * 1_000_000n),
    endNs: String(BigInt(Math.floor(endMs)) * 1_000_000n),
    anchorMs,
    hasValidStartsAt,
  };
}

export function computeFallbackNowRangeNs(rule, nowMs = Date.now()) {
  const lookbackMs = (rule.lookbackMinutes || 10) * 60_000;
  const startMs = Math.max(0, nowMs - lookbackMs);
  const endMs = nowMs + 10_000;
  return {
    startNs: String(BigInt(Math.floor(startMs)) * 1_000_000n),
    endNs: String(BigInt(Math.floor(endMs)) * 1_000_000n),
  };
}

function formatBangkokTimeFromNs(nsStr) {
  try {
    const ms = Number(BigInt(nsStr) / 1_000_000n);
    if (!Number.isFinite(ms)) return '';
    return getBangkokDateTime(new Date(ms)).slice(11, 19);
  } catch {
    return '';
  }
}

function normalizeDedupKey(line) {
  return String(line || '')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<IP>')
    .replace(/\bpid[= ]\d+\b/gi, 'pid=<PID>')
    .replace(/\[\d+\]/g, '[<PID>]')
    .replace(/\b0x[0-9a-f]+\b/gi, '<HEX>')
    .replace(/\b\d{4,}\b/g, '<NUM>')
    .trim()
    .toLowerCase();
}

export function summarizeLokiStreams(streams = [], maxEntries = DEFAULT_MAX_ENTRIES) {
  const dedupMap = new Map();
  let totalRawLines = 0;

  for (const streamObj of streams) {
    const streamLabels = streamObj?.stream || {};
    const values = Array.isArray(streamObj?.values) ? streamObj.values : [];

    const sourceTag =
      streamLabels.syslog_identifier ||
      streamLabels.unit ||
      streamLabels.service ||
      'os';
    const nodeTag = streamLabels.node || '';
    const levelTag = streamLabels.level || '';

    for (const entry of values) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const [tsNs, rawLine] = entry;
      totalRawLines += 1;

      if (isNoiseLine(rawLine)) continue;

      const cleaned = sanitizeText(sanitizeCommand(rawLine))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 280);
      if (!cleaned) continue;

      const dedupKey = `${nodeTag}|${sourceTag}|${levelTag}|${normalizeDedupKey(cleaned)}`;
      const existing = dedupMap.get(dedupKey);
      const tsBig = BigInt(tsNs);

      if (existing) {
        existing.count += 1;
        if (tsBig > existing.latestNs) {
          existing.latestNs = tsBig;
          existing.latestNsStr = String(tsNs);
          existing.sample = cleaned;
        }
      } else {
        dedupMap.set(dedupKey, {
          count: 1,
          latestNs: tsBig,
          latestNsStr: String(tsNs),
          node: nodeTag,
          source: sourceTag,
          level: levelTag,
          sample: cleaned,
        });
      }
    }
  }

  const sorted = Array.from(dedupMap.values())
    .sort((a, b) => (b.latestNs > a.latestNs ? 1 : b.latestNs < a.latestNs ? -1 : 0))
    .slice(0, maxEntries);

  const lines = sorted.map((item) => {
    const timeStr = formatBangkokTimeFromNs(item.latestNsStr);
    const where = item.node ? `${item.node}/${item.source}` : item.source;
    const lvl = item.level ? ` [${item.level}]` : '';
    const repeat = item.count > 1 ? ` (x${item.count})` : '';
    return `• [${timeStr || '--:--:--'}] ${where}${lvl}${repeat}: ${item.sample}`;
  });

  return {
    totalRawLines,
    uniqueCount: dedupMap.size,
    shownCount: sorted.length,
    summaryText: lines.join('\n'),
  };
}

async function runLokiRangeQuery({
  baseUrl,
  query,
  startNs,
  endNs,
  limit,
  lokiTimeoutMs,
  fetchImpl,
}) {
  const url = new URL(`${baseUrl}/loki/api/v1/query_range`);
  url.searchParams.set('query', query);
  url.searchParams.set('start', startNs);
  url.searchParams.set('end', endNs);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('direction', 'backward');

  const res = await fetchImpl(url.toString(), {
    method: 'GET',
    signal: AbortSignal.timeout(lokiTimeoutMs),
  });

  if (res.status !== 200) {
    return { ok: false, status: res.status, error: `HTTP ${res.status}`, results: [] };
  }

  const body = await res.json();
  const results = Array.isArray(body?.data?.result) ? body.data.result : [];
  return { ok: true, status: 200, error: null, results };
}

/**
 * Fetch and summarize real error logs from Loki for matching Grafana alerts.
 * Uses progressive fallback queries (structured-metadata pipeline -> core stream selector)
 * and a repeat-alert time window fallback when startsAt is older than lookbackMinutes.
 * Gracefully falls back without throwing if Loki is unreachable or times out.
 */
export async function enrichGrafanaAlertWithLoki(
  payload = {},
  {
    lokiUrl = null,
    lokiTimeoutMs = DEFAULT_LOKI_TIMEOUT_MS,
    fetchImpl = fetch,
    nowMs = Date.now(),
  } = {}
) {
  const status = String(payload.status || 'firing').toUpperCase();
  if (status === 'RESOLVED') {
    return { matched: false, skippedReason: 'resolved' };
  }

  const labels = extractAlertLabels(payload);
  const rule = findMatchingEnrichmentRule(payload, labels);
  if (!rule) {
    return { matched: false, skippedReason: 'no_matching_rule' };
  }

  let effectiveUrl = lokiUrl;
  if (!effectiveUrl) {
    try {
      const lokiCfg = await getLokiIntegrationConfig();
      if (!lokiCfg.enabled || !lokiCfg.grafana_enrichment_enabled || !lokiCfg.base_url) {
        return { matched: false, skippedReason: 'loki_disabled' };
      }
      effectiveUrl = lokiCfg.base_url;
    } catch {
      effectiveUrl = env.lokiUrl;
    }
  }

  const baseUrl = String(effectiveUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    return { matched: false, skippedReason: 'loki_unconfigured' };
  }

  const queries = buildProgressiveLogqlQueries(rule, labels);
  const primaryRange = computeQueryRangeNs(payload, rule, nowMs);
  const lookbackMs = (rule.lookbackMinutes || 10) * 60_000;
  const shouldTryNowWindow =
    primaryRange.hasValidStartsAt && nowMs - primaryRange.anchorMs > lookbackMs;

  const windows = [
    { name: 'startsAt', startNs: primaryRange.startNs, endNs: primaryRange.endNs },
  ];
  if (shouldTryNowWindow) {
    const nowRange = computeFallbackNowRangeNs(rule, nowMs);
    windows.push({ name: 'now', startNs: nowRange.startNs, endNs: nowRange.endNs });
  }

  const attempts = [];
  let anyHttp200 = false;
  let lastError = null;
  let lastQuery = queries[0] || '';

  for (const win of windows) {
    for (let i = 0; i < queries.length; i += 1) {
      const query = queries[i];
      lastQuery = query;
      try {
        const res = await runLokiRangeQuery({
          baseUrl,
          query,
          startNs: win.startNs,
          endNs: win.endNs,
          limit: rule.fetchLimit || DEFAULT_FETCH_LIMIT,
          lokiTimeoutMs,
          fetchImpl,
        });

        if (!res.ok) {
          attempts.push({ window: win.name, query, status: res.status, lines: 0 });
          lastError = res.error;
          // On HTTP 400 (e.g. older Loki rejecting structured-metadata pipeline filter),
          // continue to the next simpler fallback query. On 5xx/auth errors, stop immediately.
          if (res.status === 400) continue;
          return {
            matched: true,
            ruleId: rule.id,
            ok: false,
            query,
            attempts,
            error: res.error,
            summaryText: '',
          };
        }

        anyHttp200 = true;
        const summarized = summarizeLokiStreams(res.results, rule.maxEntries || DEFAULT_MAX_ENTRIES);
        attempts.push({
          window: win.name,
          query,
          status: 200,
          lines: summarized.shownCount,
        });

        if (summarized.shownCount > 0) {
          return {
            matched: true,
            ruleId: rule.id,
            ok: true,
            query,
            windowUsed: win.name,
            fallbackUsed: win.name !== 'startsAt' || i > 0,
            attempts,
            ...summarized,
          };
        }
      } catch (err) {
        const msg = err?.message || 'Loki request failed';
        attempts.push({ window: win.name, query, status: 0, lines: 0, error: msg });
        return {
          matched: true,
          ruleId: rule.id,
          ok: false,
          query,
          attempts,
          error: msg,
          summaryText: '',
        };
      }
    }
  }

  if (!anyHttp200 && lastError) {
    return {
      matched: true,
      ruleId: rule.id,
      ok: false,
      query: lastQuery,
      attempts,
      error: lastError,
      summaryText: '',
    };
  }

  return {
    matched: true,
    ruleId: rule.id,
    ok: true,
    query: lastQuery,
    windowUsed: windows[windows.length - 1]?.name || 'startsAt',
    fallbackUsed: attempts.length > 1,
    attempts,
    totalRawLines: 0,
    uniqueCount: 0,
    shownCount: 0,
    summaryText: '',
  };
}
