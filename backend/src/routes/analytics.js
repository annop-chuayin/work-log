import {
  getAnalyticsOverview,
  getWeeklyOverview,
  getWorkCalendar,
} from '../services/analyticsService.js';
import {
  deleteSavedPolishedReport,
  polishWeeklyReport,
  updateSavedPolishedReport,
} from '../services/weeklyPolishService.js';
import { exportAnnualWorkData } from '../services/annualExportService.js';

export async function analyticsRoutes(fastify, options = {}) {
  fastify.get('/api/analytics/overview', async (request) => {
    const q = request.query || {};
    return getAnalyticsOverview(request.user.userId, {
      start_date: q.start_date || null,
      end_date: q.end_date || null,
      project_id: q.project_id ? Number(q.project_id) : null,
      heatmap_days: q.heatmap_days ? Number(q.heatmap_days) : 180,
    });
  });

  fastify.get('/api/analytics/calendar', async (request) => {
    const q = request.query || {};
    const autoSpan = q.auto_span !== 'false' && q.auto_span !== '0';
    return getWorkCalendar(request.user.userId, {
      month: q.month || null,
      project_id: q.project_id ? Number(q.project_id) : null,
      auto_span: autoSpan,
      max_span_days: q.max_span_days ? Number(q.max_span_days) : 7,
    });
  });

  fastify.get('/api/analytics/weekly', async (request) => {
    const q = request.query || {};
    const autoSpan = q.auto_span !== 'false' && q.auto_span !== '0';
    const includeSunday = q.include_sunday === 'true' || q.include_sunday === '1';
    return getWeeklyOverview(request.user.userId, {
      week_start: q.week_start || null,
      include_sunday: includeSunday,
      project_id: q.project_id ? Number(q.project_id) : null,
      auto_span: autoSpan,
      max_span_days: q.max_span_days ? Number(q.max_span_days) : 7,
    });
  });

  fastify.post('/api/analytics/weekly/polish', async (request) => {
    const body = request.body || {};
    return polishWeeklyReport(request.user.userId, {
      week_start: body.week_start || null,
      include_sunday: Boolean(body.include_sunday),
      project_id: body.project_id ? Number(body.project_id) : null,
      hidden_ids: Array.isArray(body.hidden_ids) ? body.hidden_ids : [],
      force: Boolean(body.force),
      aiClient: options.aiClient,
    });
  });

  fastify.patch('/api/analytics/weekly/polish', async (request) => {
    const body = request.body || {};
    const report = await updateSavedPolishedReport(request.user.userId, {
      week_start: body.week_start,
      include_sunday: Boolean(body.include_sunday),
      project_id: body.project_id ? Number(body.project_id) : null,
      headline: body.headline,
      days: body.days,
      overall_note: body.overall_note,
    });
    return { report };
  });

  fastify.delete('/api/analytics/weekly/polish', async (request) => {
    const q = request.query || {};
    const includeSunday = q.include_sunday === 'true' || q.include_sunday === '1';
    return deleteSavedPolishedReport(request.user.userId, {
      week_start: q.week_start,
      include_sunday: includeSunday,
      project_id: q.project_id ? Number(q.project_id) : null,
    });
  });

  fastify.get('/api/analytics/export-annual', async (request, reply) => {
    const q = request.query || {};
    const includePrompt = q.include_prompt !== 'false' && q.include_prompt !== '0';
    const result = await exportAnnualWorkData(request.user.userId, {
      year: q.year ? Number(q.year) : new Date().getFullYear(),
      projectId: q.project_id ? Number(q.project_id) : null,
      format: q.format === 'json' ? 'json' : 'markdown',
      includePrompt,
    });
    return reply
      .header('Content-Type', result.contentType)
      .header('Content-Disposition', `attachment; filename="${result.filename}"`)
      .header('X-Worklog-Item-Count', String(result.item_count))
      .send(result.content);
  });
}
