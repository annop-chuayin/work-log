import {
  createLogMonitor,
  deleteLogMonitor,
  getLokiIntegrationConfig,
  getUserAutomationSettings,
  listLogMonitors,
  recordWeeklyDigestRun,
  testLokiConnection,
  updateLogMonitor,
  updateLokiIntegrationConfig,
  updateUserAutomationSettings,
} from '../services/settingsService.js';
import { runWeeklyDigestForUser } from '../services/weeklyDigestService.js';
import { runLogMonitorById } from '../services/logMonitorRunner.js';
import { getBangkokDateIso } from '../services/eqmLokiSummaryService.js';

function requireAdmin(request, reply) {
  if (request.user?.role !== 'admin') {
    reply.code(403).send({ error: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่เข้าถึงการตั้งค่านี้ได้' });
    return false;
  }
  return true;
}

export async function settingsRoutes(fastify) {
  // Per-user Automation & Work Hours Settings
  fastify.get('/api/settings/automation', async (request) => {
    const settings = await getUserAutomationSettings(request.user.userId);
    return { settings };
  });

  fastify.put('/api/settings/automation', async (request) => {
    const settings = await updateUserAutomationSettings(request.user.userId, request.body || {});
    return { settings };
  });

  fastify.post('/api/settings/automation/weekly-digest/run', async (request) => {
    const uid = request.user.userId;
    const settings = await getUserAutomationSettings(uid);
    const todayIso = getBangkokDateIso();
    try {
      const result = await runWeeklyDigestForUser(uid, {
        sinceDays: settings.weekly_digest_since_days,
        syncFirst: settings.weekly_digest_sync_first,
        sendFcm: settings.weekly_digest_send_fcm,
      });
      await recordWeeklyDigestRun(uid, {
        runDate: todayIso,
        status: result?.skipped ? 'skipped' : 'success',
        error: null,
      });
      const updated = await getUserAutomationSettings(uid);
      return {
        ok: true,
        skipped: Boolean(result?.skipped),
        item_count: result?.item_count || 0,
        settings: updated,
      };
    } catch (err) {
      await recordWeeklyDigestRun(uid, {
        runDate: todayIso,
        status: 'error',
        error: err?.message || 'Weekly digest failed',
      }).catch(() => {});
      throw err;
    }
  });

  // Admin: Loki Integration Settings
  fastify.get('/api/settings/integrations/loki', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const config = await getLokiIntegrationConfig();
    return { config };
  });

  fastify.put('/api/settings/integrations/loki', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const config = await updateLokiIntegrationConfig(request.body || {});
    return { config };
  });

  fastify.post('/api/settings/integrations/loki/test', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const urlOverride = request.body?.base_url || '';
    const result = await testLokiConnection(urlOverride);
    return result;
  });

  // Admin: Log Monitors CRUD + Run Now
  fastify.get('/api/settings/log-monitors', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const monitors = await listLogMonitors();
    return { monitors };
  });

  fastify.post('/api/settings/log-monitors', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const monitor = await createLogMonitor(request.body || {});
    return reply.code(201).send({ monitor });
  });

  fastify.put('/api/settings/log-monitors/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const monitor = await updateLogMonitor(request.params.id, request.body || {});
    return { monitor };
  });

  fastify.delete('/api/settings/log-monitors/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const deleted = await deleteLogMonitor(request.params.id);
    if (!deleted) {
      return reply.code(404).send({ error: 'ไม่พบ Log Monitor ที่ระบุ' });
    }
    return { deleted: true };
  });

  fastify.post('/api/settings/log-monitors/:id/run', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const result = await runLogMonitorById(request.params.id, {
      date: request.body?.date || null,
      triggeredBy: 'manual',
    });
    return result;
  });
}
