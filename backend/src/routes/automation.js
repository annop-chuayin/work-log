import { z } from 'zod';
import { authenticateWebhookRequest } from '../services/webhookService.js';
import { extractTokenFromRequest, validateAndSlideSession } from '../services/authService.js';
import { getUserById } from '../services/userService.js';
import {
  deleteWeeklyReportImage,
  getLatestWeeklyReportForAutomation,
  getWeeklyReportImageBinaryById,
  getWeeklyReportImageMeta,
  resolvePublicBaseUrl,
  saveWeeklyReportImage,
  verifyWeeklyReportImageSignature,
} from '../services/weeklyReportExportService.js';

const uploadImageSchema = z.object({
  week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  week_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  is_polished: z.boolean().optional().default(true),
  image_base64: z.string().min(32),
});

async function resolveAutomationUser(request, reply) {
  // 1. Prefer Webhook/API Key (X-API-Key, X-Webhook-Key, Authorization: Bearer, or ?key=)
  const keyUser = await authenticateWebhookRequest(request);
  if (keyUser) {
    return { userId: keyUser.userId, username: keyUser.username };
  }

  // 2. Fallback to logged-in browser session so user can preview the endpoint directly
  const token = extractTokenFromRequest(request);
  if (token) {
    const session = await validateAndSlideSession(token, reply);
    if (session) {
      const user = await getUserById(session.userId);
      if (user && user.is_active) {
        return { userId: user.id, username: user.username };
      }
    }
  }

  return null;
}

export async function automationRoutes(fastify) {
  // Authenticated web UI: check whether a polished image is queued for this week
  fastify.get('/api/automation/weekly-report/image', async (request, reply) => {
    const weekStart = String(request.query?.week_start || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
      return reply.code(400).send({ error: 'week_start must be YYYY-MM-DD' });
    }
    const image = await getWeeklyReportImageMeta(request.user.userId, weekStart);
    return { image };
  });

  // Authenticated web UI: upload/overwrite polished weekly PNG for automation queue
  fastify.post(
    '/api/automation/weekly-report/image',
    { bodyLimit: 12 * 1024 * 1024 },
    async (request, reply) => {
      const parsed = uploadImageSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'Invalid weekly report image payload',
          details: parsed.error.flatten(),
        });
      }
      const saved = await saveWeeklyReportImage(request.user.userId, parsed.data);
      return { ok: true, image: saved };
    }
  );

  // Authenticated web UI: remove queued image for a week
  fastify.delete('/api/automation/weekly-report/image', async (request, reply) => {
    const weekStart = String(request.query?.week_start || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
      return reply.code(400).send({ error: 'week_start must be YYYY-MM-DD' });
    }
    const deleted = await deleteWeeklyReportImage(request.user.userId, weekStart);
    return { ok: true, deleted };
  });

  // External UI Automation endpoint: returns { message, images }
  fastify.get('/api/automation/weekly-report/latest', async (request, reply) => {
    const auth = await resolveAutomationUser(request, reply);
    if (!auth) {
      return reply.code(401).send({
        error: 'Unauthorized: provide X-API-Key, X-Webhook-Key, Authorization: Bearer, or ?key=',
      });
    }

    const rawWeekStart = String(request.query?.week_start || '').trim();
    const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(rawWeekStart) ? rawWeekStart : null;
    const includeMeta =
      request.query?.include_meta === 'true' || request.query?.include_meta === '1';

    const baseUrl = resolvePublicBaseUrl(request);
    const payload = await getLatestWeeklyReportForAutomation(auth.userId, {
      baseUrl,
      weekStart,
      includeMeta,
    });
    return payload;
  });

  // Public signed image URL endpoint for UI Automation / LINE image download
  fastify.get('/api/automation/weekly-report/images/:filename', async (request, reply) => {
    const rawFilename = String(request.params?.filename || '');
    const match = rawFilename.match(/^(\d+)(?:\.png)?$/i);
    if (!match) {
      return reply.code(404).send({ error: 'Image not found' });
    }
    const imageId = Number(match[1]);
    const exp = request.query?.exp;
    const sig = request.query?.sig;

    if (!verifyWeeklyReportImageSignature({ imageId, exp, sig })) {
      return reply.code(403).send({ error: 'Invalid or expired image signature' });
    }

    const row = await getWeeklyReportImageBinaryById(imageId);
    if (!row || !row.image_data) {
      return reply.code(404).send({ error: 'Image not found' });
    }

    reply
      .header('Content-Type', row.mime_type || 'image/png')
      .header('Content-Length', row.image_data.length)
      .header('Cache-Control', 'private, max-age=300')
      .header('Content-Disposition', `inline; filename="weekly-report-${row.id}.png"`);
    return reply.send(row.image_data);
  });
}
