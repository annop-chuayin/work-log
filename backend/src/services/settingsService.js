import { env } from '../config/env.js';
import { query, queryOne } from '../db/index.js';

export const DEFAULT_USER_AUTOMATION = {
  weekly_digest_enabled: false,
  weekly_digest_day: 6, // 0=Sun..6=Sat (default Sat)
  weekly_digest_time: '17:30',
  weekly_digest_since_days: 7,
  weekly_digest_sync_first: true,
  weekly_digest_send_fcm: true,
  weekly_digest_last_run_date: null,
  weekly_digest_last_status: null,
  weekly_digest_last_error: null,
  work_start_time: '08:00',
  work_end_time: '17:00',
  lunch_start_time: '12:00',
  lunch_end_time: '13:00',
};

export const DEFAULT_LOKI_CONFIG = {
  enabled: false,
  base_url: '',
  timeout_ms: 30000,
  limit: 50000,
  ai_model: '',
  grafana_enrichment_enabled: false,
};

function normalizeHHMM(value, fallback) {
  const raw = String(value || '').trim();
  const match = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return fallback;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

export async function getUserAutomationSettings(userId) {
  const uid = Number(userId);
  const row = await queryOne(
    `SELECT * FROM user_automation_settings WHERE user_id = $1`,
    [uid]
  );
  if (!row) {
    return {
      user_id: uid,
      ...DEFAULT_USER_AUTOMATION,
      updated_at: null,
    };
  }
  return {
    user_id: uid,
    weekly_digest_enabled: Boolean(row.weekly_digest_enabled),
    weekly_digest_day: Number(row.weekly_digest_day ?? 6),
    weekly_digest_time: normalizeHHMM(row.weekly_digest_time, '17:30'),
    weekly_digest_since_days: Number(row.weekly_digest_since_days ?? 7),
    weekly_digest_sync_first: Boolean(row.weekly_digest_sync_first),
    weekly_digest_send_fcm: Boolean(row.weekly_digest_send_fcm),
    weekly_digest_last_run_date: row.weekly_digest_last_run_date || null,
    weekly_digest_last_status: row.weekly_digest_last_status || null,
    weekly_digest_last_error: row.weekly_digest_last_error || null,
    work_start_time: normalizeHHMM(row.work_start_time, '08:00'),
    work_end_time: normalizeHHMM(row.work_end_time, '17:00'),
    lunch_start_time: normalizeHHMM(row.lunch_start_time, '12:00'),
    lunch_end_time: normalizeHHMM(row.lunch_end_time, '13:00'),
    updated_at: row.updated_at || null,
  };
}

export async function updateUserAutomationSettings(userId, payload = {}) {
  const uid = Number(userId);
  const current = await getUserAutomationSettings(uid);

  const weeklyDigestEnabled =
    payload.weekly_digest_enabled !== undefined
      ? Boolean(payload.weekly_digest_enabled)
      : current.weekly_digest_enabled;
  const rawDay =
    payload.weekly_digest_day !== undefined
      ? Number(payload.weekly_digest_day)
      : current.weekly_digest_day;
  const weeklyDigestDay = Number.isInteger(rawDay) && rawDay >= 0 && rawDay <= 6 ? rawDay : 6;
  const weeklyDigestTime = normalizeHHMM(
    payload.weekly_digest_time ?? current.weekly_digest_time,
    current.weekly_digest_time
  );
  const rawSince =
    payload.weekly_digest_since_days !== undefined
      ? Number(payload.weekly_digest_since_days)
      : current.weekly_digest_since_days;
  const weeklyDigestSinceDays = Math.min(Math.max(1, Math.round(rawSince || 7)), 30);
  const weeklyDigestSyncFirst =
    payload.weekly_digest_sync_first !== undefined
      ? Boolean(payload.weekly_digest_sync_first)
      : current.weekly_digest_sync_first;
  const weeklyDigestSendFcm =
    payload.weekly_digest_send_fcm !== undefined
      ? Boolean(payload.weekly_digest_send_fcm)
      : current.weekly_digest_send_fcm;

  const workStartTime = normalizeHHMM(
    payload.work_start_time ?? current.work_start_time,
    current.work_start_time
  );
  const workEndTime = normalizeHHMM(
    payload.work_end_time ?? current.work_end_time,
    current.work_end_time
  );
  const lunchStartTime = normalizeHHMM(
    payload.lunch_start_time ?? current.lunch_start_time,
    current.lunch_start_time
  );
  const lunchEndTime = normalizeHHMM(
    payload.lunch_end_time ?? current.lunch_end_time,
    current.lunch_end_time
  );

  await query(
    `INSERT INTO user_automation_settings (
       user_id, weekly_digest_enabled, weekly_digest_day, weekly_digest_time,
       weekly_digest_since_days, weekly_digest_sync_first, weekly_digest_send_fcm,
       work_start_time, work_end_time, lunch_start_time, lunch_end_time, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       weekly_digest_enabled = EXCLUDED.weekly_digest_enabled,
       weekly_digest_day = EXCLUDED.weekly_digest_day,
       weekly_digest_time = EXCLUDED.weekly_digest_time,
       weekly_digest_since_days = EXCLUDED.weekly_digest_since_days,
       weekly_digest_sync_first = EXCLUDED.weekly_digest_sync_first,
       weekly_digest_send_fcm = EXCLUDED.weekly_digest_send_fcm,
       work_start_time = EXCLUDED.work_start_time,
       work_end_time = EXCLUDED.work_end_time,
       lunch_start_time = EXCLUDED.lunch_start_time,
       lunch_end_time = EXCLUDED.lunch_end_time,
       updated_at = NOW()`,
    [
      uid,
      weeklyDigestEnabled,
      weeklyDigestDay,
      weeklyDigestTime,
      weeklyDigestSinceDays,
      weeklyDigestSyncFirst,
      weeklyDigestSendFcm,
      workStartTime,
      workEndTime,
      lunchStartTime,
      lunchEndTime,
    ]
  );

  return getUserAutomationSettings(uid);
}

export async function recordWeeklyDigestRun(userId, { runDate, status, error = null }) {
  const uid = Number(userId);
  await query(
    `INSERT INTO user_automation_settings (
       user_id, weekly_digest_last_run_date, weekly_digest_last_status, weekly_digest_last_error, updated_at
     )
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       weekly_digest_last_run_date = EXCLUDED.weekly_digest_last_run_date,
       weekly_digest_last_status = EXCLUDED.weekly_digest_last_status,
       weekly_digest_last_error = EXCLUDED.weekly_digest_last_error,
       updated_at = NOW()`,
    [uid, runDate || null, status || 'success', error ? String(error).slice(0, 500) : null]
  );
}

export async function getLokiIntegrationConfig() {
  const row = await queryOne(
    `SELECT config_json, updated_at FROM system_integrations WHERE key = 'loki'`
  );
  if (!row) {
    return { ...DEFAULT_LOKI_CONFIG, updated_at: null };
  }
  let parsed = {};
  try {
    parsed = JSON.parse(row.config_json || '{}');
  } catch {
    parsed = {};
  }
  return {
    enabled: Boolean(parsed.enabled),
    base_url: String(parsed.base_url || '').trim(),
    timeout_ms: Math.min(Math.max(2000, Number(parsed.timeout_ms) || 30000), 120000),
    limit: Math.min(Math.max(100, Number(parsed.limit) || 50000), 200000),
    ai_model: String(parsed.ai_model || '').trim(),
    grafana_enrichment_enabled: Boolean(parsed.grafana_enrichment_enabled),
    updated_at: row.updated_at || null,
  };
}

export async function updateLokiIntegrationConfig(payload = {}) {
  const current = await getLokiIntegrationConfig();
  const next = {
    enabled: payload.enabled !== undefined ? Boolean(payload.enabled) : current.enabled,
    base_url:
      payload.base_url !== undefined
        ? String(payload.base_url || '').trim().replace(/\/+$/, '')
        : current.base_url,
    timeout_ms: Math.min(
      Math.max(2000, Number(payload.timeout_ms ?? current.timeout_ms) || 30000),
      120000
    ),
    limit: Math.min(
      Math.max(100, Number(payload.limit ?? current.limit) || 50000),
      200000
    ),
    ai_model:
      payload.ai_model !== undefined ? String(payload.ai_model || '').trim() : current.ai_model,
    grafana_enrichment_enabled:
      payload.grafana_enrichment_enabled !== undefined
        ? Boolean(payload.grafana_enrichment_enabled)
        : current.grafana_enrichment_enabled,
  };

  await query(
    `INSERT INTO system_integrations (key, config_json, updated_at)
     VALUES ('loki', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET
       config_json = EXCLUDED.config_json,
       updated_at = NOW()`,
    [JSON.stringify(next)]
  );

  return getLokiIntegrationConfig();
}

export async function testLokiConnection(urlOverride = '') {
  const cfg = await getLokiIntegrationConfig();
  const baseUrl = String(urlOverride || cfg.base_url || env.lokiBaseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  if (!baseUrl) {
    return { ok: false, message: 'กรุณาระบุ Loki Base URL ก่อนทดสอบการเชื่อมต่อ' };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(baseUrl);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { ok: false, message: 'URL ต้องขึ้นต้นด้วย http:// หรือ https://' };
    }
  } catch {
    return { ok: false, message: 'รูปแบบ URL ไม่ถูกต้อง' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const labelsRes = await fetch(`${baseUrl}/loki/api/v1/labels`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!labelsRes.ok) {
      const txt = await labelsRes.text().catch(() => '');
      return {
        ok: false,
        status: labelsRes.status,
        message: `Loki ตอบกลับ HTTP ${labelsRes.status}${txt ? `: ${txt.slice(0, 120)}` : ''}`,
      };
    }
    const data = await labelsRes.json().catch(() => ({}));
    const labels = Array.isArray(data?.data) ? data.data : [];
    return {
      ok: true,
      status: labelsRes.status,
      message: `เชื่อมต่อ Loki สำเร็จ (พบ ${labels.length} labels)`,
      labels_sample: labels.slice(0, 12),
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err?.name === 'AbortError'
          ? 'เชื่อมต่อ Loki หมดเวลา (เกิน 5 วินาที)'
          : `ไม่สามารถเชื่อมต่อ Loki ได้: ${err?.message || String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

const VALID_PRESETS = new Set(['app_php', 'os_linux', 'generic']);

function mapLogMonitor(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    preset: VALID_PRESETS.has(row.preset) ? row.preset : 'generic',
    loki_query: row.loki_query,
    schedule_time: normalizeHHMM(row.schedule_time, '18:30'),
    enabled: Boolean(row.enabled),
    use_ai: Boolean(row.use_ai),
    send_fcm: Boolean(row.send_fcm),
    target_usernames: String(row.target_usernames || '').trim(),
    last_run_date: row.last_run_date || null,
    last_run_at: row.last_run_at || null,
    last_run_status: row.last_run_status || null,
    last_run_summary: row.last_run_summary || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listLogMonitors() {
  const { rows } = await query(`SELECT * FROM log_monitors ORDER BY id ASC`);
  return rows.map(mapLogMonitor);
}

export async function getLogMonitorById(id) {
  const row = await queryOne(`SELECT * FROM log_monitors WHERE id = $1`, [Number(id)]);
  return mapLogMonitor(row);
}

export async function createLogMonitor(payload = {}) {
  const name = String(payload.name || '').trim();
  const lokiQuery = String(payload.loki_query || '').trim();
  if (!name) {
    const err = new Error('กรุณาระบุชื่อ Log Monitor');
    err.statusCode = 400;
    throw err;
  }
  if (!lokiQuery) {
    const err = new Error('กรุณาระบุ LogQL Query เช่น {container="my-app"}');
    err.statusCode = 400;
    throw err;
  }
  const preset = VALID_PRESETS.has(payload.preset) ? payload.preset : 'generic';
  const scheduleTime = normalizeHHMM(payload.schedule_time, '18:30');
  const enabled = payload.enabled !== undefined ? Boolean(payload.enabled) : true;
  const useAi = payload.use_ai !== undefined ? Boolean(payload.use_ai) : true;
  const sendFcm = payload.send_fcm !== undefined ? Boolean(payload.send_fcm) : true;
  const targetUsernames = String(payload.target_usernames || '').trim();

  const row = await queryOne(
    `INSERT INTO log_monitors (
       name, preset, loki_query, schedule_time, enabled, use_ai, send_fcm, target_usernames
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [name.slice(0, 120), preset, lokiQuery, scheduleTime, enabled, useAi, sendFcm, targetUsernames]
  );
  return mapLogMonitor(row);
}

export async function updateLogMonitor(id, payload = {}) {
  const existing = await getLogMonitorById(id);
  if (!existing) {
    const err = new Error('ไม่พบ Log Monitor ที่ระบุ');
    err.statusCode = 404;
    throw err;
  }
  const name =
    payload.name !== undefined ? String(payload.name || '').trim() : existing.name;
  const lokiQuery =
    payload.loki_query !== undefined
      ? String(payload.loki_query || '').trim()
      : existing.loki_query;
  if (!name || !lokiQuery) {
    const err = new Error('ชื่อ Monitor และ LogQL Query ต้องไม่ว่าง');
    err.statusCode = 400;
    throw err;
  }
  const preset =
    payload.preset !== undefined && VALID_PRESETS.has(payload.preset)
      ? payload.preset
      : existing.preset;
  const scheduleTime = normalizeHHMM(
    payload.schedule_time ?? existing.schedule_time,
    existing.schedule_time
  );
  const enabled = payload.enabled !== undefined ? Boolean(payload.enabled) : existing.enabled;
  const useAi = payload.use_ai !== undefined ? Boolean(payload.use_ai) : existing.use_ai;
  const sendFcm = payload.send_fcm !== undefined ? Boolean(payload.send_fcm) : existing.send_fcm;
  const targetUsernames =
    payload.target_usernames !== undefined
      ? String(payload.target_usernames || '').trim()
      : existing.target_usernames;

  const row = await queryOne(
    `UPDATE log_monitors
     SET name = $1,
         preset = $2,
         loki_query = $3,
         schedule_time = $4,
         enabled = $5,
         use_ai = $6,
         send_fcm = $7,
         target_usernames = $8,
         updated_at = NOW()
     WHERE id = $9
     RETURNING *`,
    [
      name.slice(0, 120),
      preset,
      lokiQuery,
      scheduleTime,
      enabled,
      useAi,
      sendFcm,
      targetUsernames,
      Number(id),
    ]
  );
  return mapLogMonitor(row);
}

export async function deleteLogMonitor(id) {
  const res = await query(`DELETE FROM log_monitors WHERE id = $1`, [Number(id)]);
  return (res.rowCount || 0) > 0;
}

export async function recordLogMonitorRun(id, { runDate, status, summary }) {
  await query(
    `UPDATE log_monitors
     SET last_run_date = $1,
         last_run_at = NOW(),
         last_run_status = $2,
         last_run_summary = $3,
         updated_at = NOW()
     WHERE id = $4`,
    [
      runDate || null,
      status || 'success',
      summary ? String(summary).slice(0, 600) : null,
      Number(id),
    ]
  );
}
