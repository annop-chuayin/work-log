import { z } from 'zod';
import {
  HOLIDAY_SOURCES,
  HOLIDAY_TYPES,
  createHoliday,
  deleteHoliday,
  listHolidays,
  updateHoliday,
} from '../services/holidayService.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

const createHolidaySchema = z.object({
  holiday_date: dateSchema,
  name: z.string().min(1).max(120),
  holiday_type: z.enum(HOLIDAY_TYPES).optional().default('company'),
  note: z.string().max(500).nullable().optional(),
  source: z.enum(HOLIDAY_SOURCES).optional().default('manual'),
});

const updateHolidaySchema = z.object({
  holiday_date: dateSchema.optional(),
  name: z.string().min(1).max(120).optional(),
  holiday_type: z.enum(HOLIDAY_TYPES).optional(),
  note: z.string().max(500).nullable().optional(),
});

export async function holidayRoutes(fastify) {
  fastify.get('/api/holidays', async (request) => {
    const q = request.query || {};
    const items = await listHolidays(request.user.userId, {
      start_date: q.start_date || null,
      end_date: q.end_date || null,
      holiday_date: q.holiday_date || null,
      limit: q.limit ? Number(q.limit) : 200,
    });
    return { items };
  });

  fastify.post('/api/holidays', async (request, reply) => {
    const parsed = createHolidaySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid holiday payload', details: parsed.error.flatten() });
    }
    const { holiday, updated } = await createHoliday(request.user.userId, parsed.data);
    return reply.code(updated ? 200 : 201).send(holiday);
  });

  fastify.patch('/api/holidays/:id', async (request, reply) => {
    const parsed = updateHolidaySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid holiday update payload', details: parsed.error.flatten() });
    }
    const updated = await updateHoliday(request.user.userId, request.params.id, parsed.data);
    if (!updated) {
      return reply.code(404).send({ error: 'Holiday record not found.' });
    }
    return updated;
  });

  fastify.delete('/api/holidays/:id', async (request, reply) => {
    const deleted = await deleteHoliday(request.user.userId, request.params.id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Holiday record not found.' });
    }
    return { deleted: true };
  });
}
