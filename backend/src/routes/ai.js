import { z } from 'zod';
import {
  clearChatMessages,
  handleAiChat,
  listChatMessages,
  previewUserAiStyle,
  saveChatMessage,
  summarizeWorkItems,
} from '../services/aiService.js';
import { clearAiUsageLogs, getAiUsageSummary } from '../services/aiUsageService.js';
import { getUsdToThbFxInfo, updateFxMarkupPct } from '../services/fxRateService.js';

const summarizeSchema = z.object({
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  project_id: z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional(),
  source_type: z.enum(['git', 'manual']).optional(),
  category_id: z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional(),
  category: z.string().optional(),
  status: z.enum(['done', 'in_progress', 'blocker']).optional(),
  is_pinned: z.boolean().optional(),
  q: z.string().optional(),
  tone: z.enum(['executive', 'technical', 'line']).optional().default('executive'),
});

const chatSchema = z.object({
  message: z.string().min(1).max(4000),
});

const fxMarkupSchema = z.object({
  markup_pct: z.coerce.number().min(0).max(25),
});

const stylePreviewSchema = z.object({
  ai_primary_model: z.string().max(100).nullable().optional(),
  ai_style_preset: z.string().max(32).optional().default('default'),
  ai_custom_instructions: z.string().max(2500).optional().default(''),
});

export async function aiRoutes(fastify, opts = {}) {
  fastify.get('/api/ai/usage', async (request) => {
    const q = request.query || {};
    return getAiUsageSummary(request.user.userId, {
      days: q.days !== undefined ? Number(q.days) : 30,
      start_date: q.start_date || null,
      end_date: q.end_date || null,
      feature: q.feature || null,
      model: q.model || null,
      limit: q.limit ? Number(q.limit) : 100,
    });
  });

  fastify.delete('/api/ai/usage', async (request) => {
    await clearAiUsageLogs(request.user.userId);
    return { cleared: true };
  });

  fastify.get('/api/ai/fx-rate', async () => {
    return getUsdToThbFxInfo();
  });

  fastify.post('/api/ai/fx-rate/refresh', async () => {
    return getUsdToThbFxInfo({ forceRefresh: true });
  });

  fastify.patch('/api/ai/fx-rate', async (request, reply) => {
    const parsed = fxMarkupSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'FX Markup % ต้องเป็นตัวเลขระหว่าง 0 ถึง 25' });
    }
    return updateFxMarkupPct(parsed.data.markup_pct, { updatedBy: request.user.userId });
  });

  fastify.post('/api/ai/summarize', async (request, reply) => {
    const parsed = summarizeSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid summarize payload', details: parsed.error.flatten() });
    }
    return summarizeWorkItems(request.user.userId, parsed.data, { aiClient: opts.aiClient });
  });

  fastify.get('/api/ai/chat/history', async (request) => {
    const limit = request.query?.limit ? Number(request.query.limit) : 100;
    return { items: await listChatMessages(request.user.userId, limit) };
  });

  fastify.delete('/api/ai/chat/history', async (request) => {
    await clearChatMessages(request.user.userId);
    return { cleared: true };
  });

  fastify.post('/api/ai/chat', async (request, reply) => {
    const parsed = chatSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Message is required.' });
    }
    const uid = request.user.userId;
    await saveChatMessage(uid, { role: 'user', message: parsed.data.message });
    try {
      const result = await handleAiChat(uid, parsed.data.message, { aiClient: opts.aiClient });
      await saveChatMessage(uid, {
        role: 'assistant',
        message: result.answer_markdown,
        data: result,
      });
      return result;
    } catch (err) {
      await saveChatMessage(uid, {
        role: 'assistant',
        message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ AI',
        is_error: true,
      });
      throw err;
    }
  });

  fastify.post('/api/ai/style-preview', async (request, reply) => {
    const parsed = stylePreviewSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid style preview payload' });
    }
    return previewUserAiStyle(request.user.userId, parsed.data, { aiClient: opts.aiClient });
  });
}
