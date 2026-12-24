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
    ruleUids: String(process.env.GRAFANA_OS_ERROR_RULE_UIDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    alertNames: ['Server OS Error Logs'],
    baseMatchers: [{ key: 'job', op: '=', value: 'os-logs' }],
    defaultMatchers: [{ key: 'level', op: '=~', value: 'err|crit|alert|emerg' }],
    allowedLabelFilters: ['node', 'unit', 'syslog_identifier', 'level'],
    lookbackMinutes: 10,
    forwardMinutes: 1,
    maxEntries: DEFAULT_MAX_ENTRIES,
    fetchLimit: DEFAULT_FETCH_LIMIT,
  },
];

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
    const byUid = ALERT_ENRICHMENT_RULES.find((r) => r.ruleUids.includes(ruleUid));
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

export function buildLogqlQuery(rule, labels = {}) {
  const parts = [];
  const presentKeys = new Set();

  for (const m of rule.baseMatchers || []) {
    parts.push(`${m.key}${m.op}"${escapeLogqlString(m.value)}"`);
    presentKeys.add(m.key);
  }

  for (const key of rule.allowedLabelFilters || []) {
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

export function computeQueryRangeNs(payload = {}, rule, nowMs = Date.now()) {
  const rawStartsAt = Array.isArray(payload.alerts) ? payload.alerts[0]?.startsAt : null;
  let anchorMs = nowMs;

  if (rawStartsAt && !String(rawStartsAt).startsWith('0001-01-01')) {
    const parsed = Date.parse(rawStartsAt);
    if (Number.isFinite(parsed) && parsed > 0) {
      anchorMs = parsed;
    }
  }

  const lookbackMs = (rule.lookbackMinutes || 10) * 60_000;
  const forwardMs = (rule.forwardMinutes || 1) * 60_000;

  const startMs = Math.max(0, anchorMs - lookbackMs);
  const endMs = Math.max(startMs + 60_000, Math.min(nowMs + 10_000, anchorMs + forwardMs));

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

/**
 * Fetch and summarize real error logs from Loki for matching Grafana alerts.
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

  const query = buildLogqlQuery(rule, labels);
  const { startNs, endNs } = computeQueryRangeNs(payload, rule, nowMs);
  const baseUrl = String(effectiveUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    return { matched: false, skippedReason: 'loki_unconfigured' };
  }

  try {
    const url = new URL(`${baseUrl}/loki/api/v1/query_range`);
    url.searchParams.set('query', query);
    url.searchParams.set('start', startNs);
    url.searchParams.set('end', endNs);
    url.searchParams.set('limit', String(rule.fetchLimit || DEFAULT_FETCH_LIMIT));
    url.searchParams.set('direction', 'backward');

    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(lokiTimeoutMs),
    });

    if (res.status !== 200) {
      return {
        matched: true,
        ruleId: rule.id,
        ok: false,
        query,
        error: `HTTP ${res.status}`,
        summaryText: '',
      };
    }

    const body = await res.json();
    const results = Array.isArray(body?.data?.result) ? body.data.result : [];
    const summarized = summarizeLokiStreams(results, rule.maxEntries || DEFAULT_MAX_ENTRIES);

    return {
      matched: true,
      ruleId: rule.id,
      ok: true,
      query,
      ...summarized,
    };
  } catch (err) {
    return {
      matched: true,
      ruleId: rule.id,
      ok: false,
      query,
      error: err?.message || 'Loki request failed',
      summaryText: '',
    };
  }
}
