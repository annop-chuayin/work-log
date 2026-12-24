import { query } from '../db/index.js';
import { runWeeklyDigestForUser } from './weeklyDigestService.js';
import {
  getLokiIntegrationConfig,
  listLogMonitors,
  recordWeeklyDigestRun,
} from './settingsService.js';
import { runLogMonitorById } from './logMonitorRunner.js';

function getBangkokNowParts(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hh = parts.hour === '24' ? '00' : parts.hour;
  return {
    dateIso: `${parts.year}-${parts.month}-${parts.day}`,
    hhmm: `${hh}:${parts.minute}`,
    dow: dowMap[parts.weekday] ?? 0,
  };
}

export function startAutomationScheduler() {
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { dateIso, hhmm, dow } = getBangkokNowParts();

      // 1. Per-user scheduled Weekly Digest
      const { rows: dueUsers } = await query(
        `SELECT s.*
         FROM user_automation_settings s
         JOIN users u ON u.id = s.user_id
         WHERE u.is_active = TRUE
           AND u.encrypted_gemini_api_key IS NOT NULL
           AND s.weekly_digest_enabled = TRUE
           AND s.weekly_digest_day = $1
           AND s.weekly_digest_time <= $2
           AND (s.weekly_digest_last_run_date IS NULL OR s.weekly_digest_last_run_date <> $3)
         ORDER BY s.user_id ASC`,
        [dow, hhmm, dateIso]
      );

      for (const row of dueUsers) {
        const uid = Number(row.user_id);
        try {
          console.log(
            `[Scheduler] Running scheduled Weekly Digest for user #${uid} (${dateIso} ${hhmm})`
          );
          const res = await runWeeklyDigestForUser(uid, {
            sinceDays: Number(row.weekly_digest_since_days) || 7,
            syncFirst: Boolean(row.weekly_digest_sync_first),
            sendFcm: Boolean(row.weekly_digest_send_fcm),
          });
          await recordWeeklyDigestRun(uid, {
            runDate: dateIso,
            status: res?.skipped ? 'skipped' : 'success',
            error: null,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`[Scheduler] Weekly Digest failed for user #${uid}: ${msg}`);
          await recordWeeklyDigestRun(uid, {
            runDate: dateIso,
            status: 'error',
            error: msg,
          }).catch(() => {});
        }
      }

      // 2. Scheduled Loki Log Monitors (only when Loki integration is enabled)
      const lokiCfg = await getLokiIntegrationConfig();
      if (lokiCfg.enabled && lokiCfg.base_url) {
        const monitors = await listLogMonitors();
        for (const m of monitors) {
          if (!m.enabled) continue;
          if (m.last_run_date === dateIso) continue;
          if (m.schedule_time > hhmm) continue;

          try {
            console.log(
              `[Scheduler] Running Log Monitor #${m.id} "${m.name}" (${dateIso} ${hhmm})`
            );
            await runLogMonitorById(m.id, { date: dateIso, triggeredBy: 'scheduler' });
          } catch (err) {
            console.warn(
              `[Scheduler] Log Monitor #${m.id} failed: ${
                err instanceof Error ? err.message : String(err)
              }`
            );
          }
        }
      }
    } catch (err) {
      console.warn(
        `[Scheduler] Tick error: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      running = false;
    }
  };

  // Start checking 30s after boot, then every 60s
  const bootTimer = setTimeout(() => {
    tick().catch(() => {});
  }, 30 * 1000);
  bootTimer.unref?.();

  const timer = setInterval(() => {
    tick().catch(() => {});
  }, 60 * 1000);
  timer.unref?.();

  console.log('[Scheduler] In-App Automation Scheduler enabled (60s tick, Asia/Bangkok)');

  return {
    stop() {
      clearTimeout(bootTimer);
      clearInterval(timer);
    },
  };
}
