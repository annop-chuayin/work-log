import { env } from '../config/env.js';
import { query } from '../db/index.js';
import { syncAllRepositories } from './gitSyncService.js';

function isWithinActiveHours(now = new Date()) {
  const start = Number.isFinite(env.autoSyncStartHour) ? env.autoSyncStartHour : 7;
  const end = Number.isFinite(env.autoSyncEndHour) ? env.autoSyncEndHour : 23;
  if (start <= 0 && end >= 24) return true;
  const hour = now.getHours();
  if (start <= end) {
    return hour >= start && hour < end;
  }
  // Overnight wrap (e.g. 22 -> 6)
  return hour >= start || hour < end;
}

export function startAutoSyncScheduler(app) {
  const intervalMin = Number(env.autoSyncIntervalMinutes);
  if (!Number.isFinite(intervalMin) || intervalMin <= 0) {
    console.log('[AutoSync] Disabled (AUTO_SYNC_INTERVAL_MINUTES <= 0)');
    return;
  }

  const intervalMs = Math.max(1, intervalMin) * 60 * 1000;
  let running = false;

  const runTick = async (reason = 'interval') => {
    if (running) return;
    if (!isWithinActiveHours()) return;
    running = true;
    try {
      const res = await query(
        `SELECT DISTINCT user_id
         FROM git_repositories
         WHERE is_active = TRUE
         ORDER BY user_id ASC`
      );
      const userIds = res.rows.map((r) => Number(r.user_id)).filter(Boolean);
      if (userIds.length === 0) return;

      for (const uid of userIds) {
        try {
          const summary = await syncAllRepositories(uid, {
            staleOnly: true,
            maxAgeMinutes: intervalMin,
            smartCheck: true,
          });
          if (summary.total_commits_fetched > 0 || summary.failed_count > 0) {
            console.log(
              `[AutoSync:${reason} u=${uid}] fetched=${summary.total_commits_fetched} synced=${summary.synced_count} unchanged=${summary.unchanged_count || 0} skipped=${summary.skipped_count} failed=${summary.failed_count}`
            );
          }
        } catch (err) {
          console.warn(
            `[AutoSync:${reason} u=${uid}] error: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    } catch (err) {
      console.warn(
        `[AutoSync:${reason}] tick failed: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      running = false;
    }
  };

  // Run one light startup check 45s after boot (so DB/migrations settle first)
  const bootTimer = setTimeout(() => {
    runTick('boot').catch(() => {});
  }, 45 * 1000);
  bootTimer.unref?.();

  const timer = setInterval(() => {
    runTick('interval').catch(() => {});
  }, intervalMs);
  timer.unref?.();

  console.log(
    `[AutoSync] Enabled: every ${intervalMin} min (active hours ${env.autoSyncStartHour}:00-${env.autoSyncEndHour}:00, smart ls-remote check)`
  );

  if (app && typeof app.addHook === 'function') {
    app.addHook('onClose', async () => {
      clearTimeout(bootTimer);
      clearInterval(timer);
    });
  }
}
