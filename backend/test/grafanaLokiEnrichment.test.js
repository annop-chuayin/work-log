import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLogqlQuery,
  computeQueryRangeNs,
  enrichGrafanaAlertWithLoki,
  escapeLogqlString,
  findMatchingEnrichmentRule,
  summarizeLokiStreams,
} from '../src/services/grafanaLokiEnrichmentService.js';

describe('Grafana Loki Alert Enrichment', () => {
  it('matches alert rule by __alert_rule_uid__ or alertname and skips unrelated alerts', () => {
    const byUid = findMatchingEnrichmentRule({
      commonLabels: {
        __alert_rule_uid__: 'demo-os-rule-uid',
        alertname: 'Renamed Alert',
      },
    });
    assert.equal(byUid?.id, 'server_os_error_logs');

    const byName = findMatchingEnrichmentRule({
      commonLabels: {
        alertname: 'Server OS Error Logs',
      },
    });
    assert.equal(byName?.id, 'server_os_error_logs');

    const unrelated = findMatchingEnrichmentRule({
      commonLabels: {
        __alert_rule_uid__: 'other_uid',
        alertname: 'High CPU Usage',
      },
    });
    assert.equal(unrelated, null);
  });

  it('builds safe LogQL queries and escapes special characters', () => {
    assert.equal(escapeLogqlString('bad"val\\test\n'), 'bad\\"val\\\\test');

    const rule = findMatchingEnrichmentRule({
      commonLabels: { alertname: 'Server OS Error Logs' },
    });

    const queryWithoutLevel = buildLogqlQuery(rule, {
      node: 'server-docker',
      unit: 'user-session',
      syslog_identifier: 'systemd"hack',
    });
    assert.equal(
      queryWithoutLevel,
      '{job="os-logs", node="server-docker", unit="user-session", syslog_identifier="systemd\\"hack", level=~"err|crit|alert|emerg"}'
    );

    const queryWithLevel = buildLogqlQuery(rule, {
      node: 'server-docker',
      level: 'err',
    });
    assert.equal(queryWithLevel, '{job="os-logs", node="server-docker", level="err"}');
  });

  it('computes 10-minute lookback window from startsAt', () => {
    const rule = findMatchingEnrichmentRule({
      commonLabels: { alertname: 'Server OS Error Logs' },
    });
    const startsAtMs = Date.parse('2026-12-15T09:00:00.000Z');
    const nowMs = startsAtMs + 120_000;

    const { startNs, endNs } = computeQueryRangeNs(
      { alerts: [{ startsAt: '2026-12-15T09:00:00.000Z' }] },
      rule,
      nowMs
    );

    assert.equal(startNs, String(BigInt(startsAtMs - 10 * 60_000) * 1_000_000n));
    assert.equal(endNs, String(BigInt(startsAtMs + 60_000) * 1_000_000n));
  });

  it('filters noise, masks secrets, deduplicates repeated lines, and caps at maxEntries', () => {
    const baseNs = BigInt(Date.parse('2026-12-15T09:00:00.000Z')) * 1_000_000n;
    const values = [
      [String(baseNs + 1_000_000n), 'Interface "veth1234abcd" not found.'], // noise
      [String(baseNs + 2_000_000n), 'Failed to start job --token=secret123 pid=100'],
      [String(baseNs + 3_000_000n), 'Failed to start job --token=secret123 pid=205'],
      [String(baseNs + 4_000_000n), 'Out of memory: Killed process 9999 (node)'],
    ];

    const summary = summarizeLokiStreams(
      [
        {
          stream: { node: 'server-docker', unit: 'user-session', level: 'err' },
          values,
        },
      ],
      40
    );

    assert.equal(summary.totalRawLines, 4);
    assert.equal(summary.uniqueCount, 2);
    assert.equal(summary.shownCount, 2);
    assert.match(summary.summaryText, /Out of memory: Killed process/);
    assert.match(summary.summaryText, /\(x2\): Failed to start job --token=\*\*\*/);
    assert.doesNotMatch(summary.summaryText, /veth1234abcd/);
    assert.doesNotMatch(summary.summaryText, /secret123/);

    // Verify maxEntries cap
    const manyValues = Array.from({ length: 55 }, (_, i) => [
      String(baseNs + BigInt(i) * 1_000_000n),
      `Unique error message #${i}`,
    ]);
    const capped = summarizeLokiStreams([{ stream: { node: 'n1' }, values: manyValues }], 40);
    assert.equal(capped.uniqueCount, 55);
    assert.equal(capped.shownCount, 40);
  });

  it('fetches Loki logs on FIRING, skips RESOLVED, and falls back gracefully on error', async () => {
    const firingPayload = {
      status: 'firing',
      commonLabels: {
        __alert_rule_uid__: 'demo-os-rule-uid',
        alertname: 'Server OS Error Logs',
        node: 'server-docker',
        unit: 'user-session',
      },
      alerts: [{ startsAt: '2026-12-15T09:00:00.000Z' }],
    };

    let requestedUrl = '';
    const okResult = await enrichGrafanaAlertWithLoki(firingPayload, {
      lokiUrl: 'http://loki.local:3100',
      nowMs: Date.parse('2026-12-15T09:01:00.000Z'),
      fetchImpl: async (url) => {
        requestedUrl = url;
        return {
          status: 200,
          json: async () => ({
            data: {
              result: [
                {
                  stream: { node: 'server-docker', unit: 'user-session', level: 'err' },
                  values: [
                    [
                      String(BigInt(Date.parse('2026-12-15T08:59:30.000Z')) * 1_000_000n),
                      'pam_systemd(sudo:session): Failed to create session',
                    ],
                  ],
                },
              ],
            },
          }),
        };
      },
    });

    assert.equal(okResult.matched, true);
    assert.equal(okResult.ok, true);
    assert.equal(okResult.shownCount, 1);
    assert.match(okResult.summaryText, /Failed to create session/);
    assert.match(requestedUrl, /\/loki\/api\/v1\/query_range\?/);
    assert.match(requestedUrl, /direction=backward/);

    const resolvedResult = await enrichGrafanaAlertWithLoki({
      ...firingPayload,
      status: 'resolved',
    });
    assert.equal(resolvedResult.matched, false);
    assert.equal(resolvedResult.skippedReason, 'resolved');

    const failResult = await enrichGrafanaAlertWithLoki(firingPayload, {
      lokiUrl: 'http://loki.local:3100',
      fetchImpl: async () => ({ status: 503 }),
    });
    assert.equal(failResult.matched, true);
    assert.equal(failResult.ok, false);
    assert.equal(failResult.error, 'HTTP 503');
  });
});
