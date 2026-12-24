import { query } from '../db/index.js';
import { createAppNotification, isChannelEnabled, sendFcmPush } from './notificationService.js';
import { getBangkokDateIso, runDailyEqmLokiSummary } from './eqmLokiSummaryService.js';
import { runDailyOsLokiSummary } from './osLokiSummaryService.js';
import {
  getLogMonitorById,
  getLokiIntegrationConfig,
  recordLogMonitorRun,
} from './settingsService.js';

async function resolveMonitorRecipientUserIds(targetUsernamesStr = '') {
  const usernames = String(targetUsernamesStr || '')
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);

  if (usernames.length > 0) {
    const { rows } = await query(
      `SELECT id FROM users WHERE LOWER(username) = ANY($1) AND is_active = TRUE ORDER BY id ASC`,
      [usernames]
    );
    if (rows.length > 0) {
      return rows.map((r) => Number(r.id));
    }
  }

  const { rows: adminRows } = await query(
    `SELECT id FROM users WHERE role = 'admin' AND is_active = TRUE ORDER BY id ASC LIMIT 1`
  );
  if (adminRows.length > 0) {
    return [Number(adminRows[0].id)];
  }
  throw new Error('No active admin user found to receive log monitor notification.');
}

async function runGenericLokiMonitor(monitor, lokiCfg, { date = null, fetchImpl = fetch } = {}) {
  const targetDate = date || getBangkokDateIso();
  const baseUrl = String(lokiCfg.base_url || '').replace(/\/+$/, '');
  const startMs = new Date(`${targetDate}T00:00:00+07:00`).getTime();
  const endMs = new Date(`${targetDate}T23:59:59+07:00`).getTime();

  const url = new URL(`${baseUrl}/loki/api/v1/query_range`);
  url.searchParams.set('query', monitor.loki_query);
  url.searchParams.set('start', String(startMs * 1_000_000));
  url.searchParams.set('end', String(endMs * 1_000_000));
  url.searchParams.set('limit', String(Math.min(lokiCfg.limit || 5000, 5000)));
  url.searchParams.set('direction', 'backward');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), lokiCfg.timeout_ms || 30000);

  let totalLines = 0;
  let errorLines = 0;
  let warnLines = 0;
  const sampleErrors = [];

  try {
    const res = await fetchImpl(url.toString(), { signal: controller.signal });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Loki HTTP ${res.status}: ${txt.slice(0, 160)}`);
    }
    const body = await res.json();
    const streams = Array.isArray(body?.data?.result) ? body.data.result : [];
    for (const stream of streams) {
      const values = Array.isArray(stream?.values) ? stream.values : [];
      for (const [, line] of values) {
        totalLines += 1;
        const raw = String(line || '');
        if (/\b(error|err|fatal|exception|panic|crit|emerg|500)\b/i.test(raw)) {
          errorLines += 1;
          if (sampleErrors.length < 5) {
            sampleErrors.push(raw.replace(/\s+/g, ' ').trim().slice(0, 180));
          }
        } else if (/\b(warn|warning)\b/i.test(raw)) {
          warnLines += 1;
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }

  const lines = [
    `📡 **${monitor.name}** (${targetDate})`,
    `• Query: \`${monitor.loki_query}\``,
    `• Log ทั้งหมด: ${totalLines.toLocaleString()} บรรทัด`,
    `• Error / Critical: ${errorLines.toLocaleString()} | Warning: ${warnLines.toLocaleString()}`,
  ];
  if (sampleErrors.length > 0) {
    lines.push('', '**ตัวอย่าง Error ล่าสุด:**');
    for (const errLine of sampleErrors) {
      lines.push(`- ${errLine}`);
    }
  } else if (totalLines === 0) {
    lines.push('', 'ไม่พบรายการ Log ในช่วงเวลาของวันนี้');
  } else {
    lines.push('', 'ไม่พบ Error ผิดปกติในรอบวันนี้');
  }

  const message = lines.join('\n');
  const recipientIds = await resolveMonitorRecipientUserIds(monitor.target_usernames);
  const allowFcm = Boolean(monitor.send_fcm) && isChannelEnabled('fcm');

  for (const uid of recipientIds) {
    const notif = await createAppNotification(uid, {
      type: 'loki_monitor_daily',
      title: `📡 ${monitor.name}`,
      full_content: message,
      ref_type: `log-monitor-${monitor.id}`,
    });
    if (allowFcm) {
      await sendFcmPush(uid, {
        title: notif.title,
        body: notif.body_preview,
        data: {
          type: 'loki_monitor_daily',
          source: `log-monitor-${monitor.id}`,
          notification_id: String(notif.id),
          url: `./?notification=${notif.id}`,
        },
      }).catch(() => {});
    }
  }

  return {
    date: targetDate,
    summary: `รวม ${totalLines} บรรทัด (Error ${errorLines}, Warn ${warnLines})`,
    message,
  };
}

export async function runLogMonitorById(
  monitorId,
  { date = null, triggeredBy = 'manual', aiClient = null, fetchImpl = fetch } = {}
) {
  const monitor = await getLogMonitorById(monitorId);
  if (!monitor) {
    const err = new Error('ไม่พบ Log Monitor ที่ระบุ');
    err.statusCode = 404;
    throw err;
  }

  const lokiCfg = await getLokiIntegrationConfig();
  if (!lokiCfg.base_url) {
    const err = new Error('ยังไม่ได้ตั้งค่า Loki Base URL ในหน้าตั้งค่าการเชื่อมต่อ');
    err.statusCode = 400;
    throw err;
  }

  const runDate = date || getBangkokDateIso();

  try {
    let summaryText = '';
    if (monitor.preset === 'app_php') {
      const targetUserIds = await resolveMonitorRecipientUserIds(monitor.target_usernames);
      const res = await runDailyEqmLokiSummary({
        userId: null,
        targetUserIds,
        date: runDate,
        sendFcm: monitor.send_fcm,
        includeAi: monitor.use_ai,
        lokiUrl: lokiCfg.base_url,
        lokiQuery: monitor.loki_query,
        lokiLimit: lokiCfg.limit,
        lokiTimeoutMs: lokiCfg.timeout_ms,
        title: `📊 ${monitor.name}`,
        aiClient,
        fetchImpl,
      });
      summaryText = `สรุปสำเร็จ (${triggeredBy}) — ส่งแจ้งเตือน ${targetUserIds.length} บัญชี`;
      await recordLogMonitorRun(monitor.id, {
        runDate,
        status: 'success',
        summary: summaryText,
      });
      return { ok: true, monitor_id: monitor.id, run_date: runDate, summary: summaryText, result: res };
    }

    if (monitor.preset === 'os_linux') {
      const targetUserIds = await resolveMonitorRecipientUserIds(monitor.target_usernames);
      const res = await runDailyOsLokiSummary({
        userId: targetUserIds[0],
        date: runDate,
        sendFcm: monitor.send_fcm,
        includeAi: monitor.use_ai,
        lokiUrl: lokiCfg.base_url,
        lokiQuery: monitor.loki_query,
        lokiLimit: lokiCfg.limit,
        lokiTimeoutMs: lokiCfg.timeout_ms,
        title: `🛡️ ${monitor.name}`,
        aiClient,
        fetchImpl,
      });
      summaryText = `สรุปสำเร็จ (${triggeredBy})`;
      await recordLogMonitorRun(monitor.id, {
        runDate,
        status: 'success',
        summary: summaryText,
      });
      return { ok: true, monitor_id: monitor.id, run_date: runDate, summary: summaryText, result: res };
    }

    const res = await runGenericLokiMonitor(monitor, lokiCfg, { date: runDate, fetchImpl });
    summaryText = `${res.summary} (${triggeredBy})`;
    await recordLogMonitorRun(monitor.id, {
      runDate,
      status: 'success',
      summary: summaryText,
    });
    return { ok: true, monitor_id: monitor.id, run_date: runDate, summary: summaryText, result: res };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await recordLogMonitorRun(monitor.id, {
      runDate,
      status: 'error',
      summary: errMsg,
    }).catch(() => {});
    throw err;
  }
}
