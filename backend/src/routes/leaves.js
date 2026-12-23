import { z } from 'zod';
import {
  LEAVE_SCOPES,
  LEAVE_SOURCES,
  LEAVE_TYPES,
  createLeave,
  deleteLeave,
  listLeaves,
  updateLeave,
} from '../services/leaveService.js';

const timeSchema = z.string().regex(/^\d{1,2}:\d{2}$/, 'Time must be HH:MM');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

const createLeaveSchema = z.object({
  leave_date: dateSchema,
  leave_type: z.enum(LEAVE_TYPES).optional().default('personal'),
  scope: z.enum(LEAVE_SCOPES).optional().default('full_day'),
  start_time: timeSchema.nullable().optional(),
  end_time: timeSchema.nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  source: z.enum(LEAVE_SOURCES).optional().default('manual'),
  external_ref: z.string().max(200).nullable().optional(),
  mute_attendance_alerts: z.boolean().optional().default(true),
});

const updateLeaveSchema = z.object({
  leave_date: dateSchema.optional(),
  leave_type: z.enum(LEAVE_TYPES).optional(),
  scope: z.enum(LEAVE_SCOPES).optional(),
  start_time: timeSchema.nullable().optional(),
  end_time: timeSchema.nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  mute_attendance_alerts: z.boolean().optional(),
});

export async function leaveRoutes(fastify) {
  fastify.get('/api/leaves', async (request) => {
    const q = request.query || {};
    const items = await listLeaves(request.user.userId, {
      start_date: q.start_date || null,
      end_date: q.end_date || null,
      leave_date: q.leave_date || null,
      limit: q.limit ? Number(q.limit) : 200,
    });
    return { items };
  });

  fastify.post('/api/leaves', async (request, reply) => {
    const parsed = createLeaveSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid leave payload', details: parsed.error.flatten() });
    }
    const { leave, updated } = await createLeave(request.user.userId, parsed.data);
    return reply.code(updated ? 200 : 201).send(leave);
  });

  fastify.patch('/api/leaves/:id', async (request, reply) => {
    const parsed = updateLeaveSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid leave update payload', details: parsed.error.flatten() });
    }
    const updated = await updateLeave(request.user.userId, request.params.id, parsed.data);
    if (!updated) {
      return reply.code(404).send({ error: 'Leave record not found.' });
    }
    return updated;
  });

  fastify.delete('/api/leaves/:id', async (request, reply) => {
    const deleted = await deleteLeave(request.user.userId, request.params.id);
    if (!deleted) {
      return reply.code(404).send({ error: 'Leave record not found.' });
    }
    return { deleted: true };
  });
}
