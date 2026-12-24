import { z } from 'zod';
import {
  adminUpdateUser,
  changeUserPassword,
  createUser,
  createUserWebhookKey,
  deleteUser,
  deleteUserWebhookKey,
  getUserById,
  listAllUsers,
  listUserWebhookKeys,
  updateUserAiPreferences,
  updateUserProfile,
  updateUserWebhookKey,
} from '../services/userService.js';
import { handleRelayNotification } from '../services/webhookService.js';
import { env } from '../config/env.js';
import {
  listUserSessions,
  revokeAllUserSessions,
  revokeUserSession,
} from '../services/authService.js';
import {
  AI_STYLE_PRESETS,
  buildModelCatalog,
  getAiModelPolicy,
  syncGeminiCatalogFromModelsDev,
  updateAiModelPolicy,
} from '../services/aiPolicyService.js';

const updateProfileSchema = z.object({
  display_name: z.string().min(1).max(120).optional(),
  telegram_chat_id: z.string().max(64).nullable().optional(),
  gemini_api_key: z.string().max(500).optional(),
  clear_gemini_api_key: z.boolean().optional(),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(6).max(128),
});

const createWebhookKeySchema = z.object({
  name: z.string().min(1).max(100),
});

const updateWebhookKeySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  is_active: z.boolean().optional(),
});

const adminCreateUserSchema = z.object({
  username: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'username must contain only letters, numbers, ., _, or -'),
  display_name: z.string().min(1).max(120),
  password: z.string().min(6).max(128),
  role: z.enum(['admin', 'user']).optional().default('user'),
});

const adminUpdateUserSchema = z.object({
  display_name: z.string().min(1).max(120).optional(),
  role: z.enum(['admin', 'user']).optional(),
  is_active: z.boolean().optional(),
  password: z.string().min(6).max(128).optional(),
});

const updateAiPreferencesSchema = z.object({
  ai_primary_model: z.string().max(100).nullable().optional(),
  ai_lite_model: z.string().max(100).nullable().optional(),
  ai_style_preset: z.string().max(32).optional(),
  ai_custom_instructions: z.string().max(2500).nullable().optional(),
  ai_apply_to_commit_review: z.boolean().optional(),
});

const adminUpdateAiPolicySchema = z.object({
  allowed_models: z.array(z.string().min(1).max(80)).min(1).max(50).optional(),
  custom_models: z
    .array(
      z.union([
        z.string().min(3).max(80),
        z.object({ id: z.string().min(3).max(80), label: z.string().max(80).optional() }),
      ])
    )
    .max(40)
    .optional(),
  primary_fallback_chain: z.array(z.string().min(1).max(80)).min(1).max(20).optional(),
  lite_fallback_chain: z.array(z.string().min(1).max(80)).min(1).max(20).optional(),
  pricing_overrides: z
    .array(
      z.object({
        id: z.string().min(3).max(80),
        label: z.string().max(80).optional(),
        input: z.coerce.number().min(0).max(1000).nullable().optional(),
        output: z.coerce.number().min(0).max(1000).nullable().optional(),
        cached: z.coerce.number().min(0).max(1000).nullable().optional(),
        manual_override: z.boolean().optional(),
      })
    )
    .max(60)
    .optional(),
  default_primary_model: z.string().min(1).max(80).optional(),
  default_lite_model: z.string().min(1).max(80).optional(),
  max_custom_instructions_length: z.coerce.number().int().min(100).max(2000).optional(),
});

export async function userRoutes(fastify) {
  // === Current User Profile & BYOK Gemini Key ===
  fastify.get('/api/profile', async (request) => {
    const user = await getUserById(request.user.userId);
    return { user };
  });

  fastify.patch('/api/profile', async (request, reply) => {
    const parsed = updateProfileSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid profile payload', details: parsed.error.flatten() });
    }
    const updated = await updateUserProfile(request.user.userId, parsed.data);
    return { user: updated };
  });

  fastify.post('/api/profile/change-password', async (request, reply) => {
    const parsed = changePasswordSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });
    }
    return changeUserPassword(
      request.user.userId,
      parsed.data.current_password,
      parsed.data.new_password,
      { currentSessionId: request.user.sessionId || null }
    );
  });

  // === Active Device Sessions (Sliding Idle Timeout) ===
  fastify.get('/api/profile/sessions', async (request) => {
    const items = await listUserSessions(request.user.userId, request.user.sessionId || null);
    return {
      items,
      idle_ttl_hours: Math.max(1, Number(env.sessionTtlHours) || 168),
    };
  });

  fastify.delete('/api/profile/sessions/:id', async (request, reply) => {
    const ok = await revokeUserSession(request.user.userId, request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Session not found.' });
    return { revoked: true };
  });

  fastify.post('/api/profile/sessions/revoke-others', async (request) => {
    const revokedCount = await revokeAllUserSessions(request.user.userId, {
      exceptSessionId: request.user.sessionId || null,
    });
    return { revoked_count: revokedCount };
  });

  // === Per-user Webhook Keys ===
  fastify.get('/api/profile/webhook-keys', async (request) => {
    return { items: await listUserWebhookKeys(request.user.userId) };
  });

  fastify.post('/api/profile/webhook-keys', async (request, reply) => {
    const parsed = createWebhookKeySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'กรุณาระบุชื่อ Webhook Key' });
    }
    const created = await createUserWebhookKey(request.user.userId, parsed.data);
    return reply.code(201).send(created);
  });

  fastify.patch('/api/profile/webhook-keys/:id', async (request, reply) => {
    const parsed = updateWebhookKeySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid webhook key update payload' });
    }
    const updated = await updateUserWebhookKey(request.user.userId, request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Webhook key not found.' });
    return updated;
  });

  fastify.delete('/api/profile/webhook-keys/:id', async (request, reply) => {
    const ok = await deleteUserWebhookKey(request.user.userId, request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Webhook key not found.' });
    return { deleted: true };
  });

  fastify.post('/api/profile/webhook-keys/test', async (request) => {
    return handleRelayNotification(request.user.userId, {
      title: '🔔 ทดสอบแจ้งเตือน Webhook สำเร็จ',
      message: `ระบบสามารถส่งแจ้งเตือนเข้าบัญชี @${request.user.username} และอุปกรณ์ที่ลงทะเบียนไว้ได้เรียบร้อยแล้ว`,
      source: 'webhook-test',
      type: 'external_notify',
    });
  });

  // === Admin User Management (Metadata only; zero access to private user worklogs) ===
  const requireAdmin = async (request, reply) => {
    if (request.user?.role !== 'admin') {
      return reply.code(403).send({ error: 'Admin permission required.' });
    }
  };

  fastify.get('/api/admin/users', { preHandler: requireAdmin }, async () => {
    return { items: await listAllUsers() };
  });

  fastify.post('/api/admin/users', { preHandler: requireAdmin }, async (request, reply) => {
    const parsed = adminCreateUserSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'ข้อมูลผู้ใช้ไม่ถูกต้อง', details: parsed.error.flatten() });
    }
    try {
      const created = await createUser(parsed.data);
      return reply.code(201).send(created);
    } catch (err) {
      if (String(err.code) === '23505') {
        return reply.code(409).send({ error: `ชื่อผู้ใช้ "${parsed.data.username}" ถูกใช้งานแล้ว` });
      }
      throw err;
    }
  });

  fastify.patch('/api/admin/users/:id', { preHandler: requireAdmin }, async (request, reply) => {
    const parsed = adminUpdateUserSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'ข้อมูลอัปเดตผู้ใช้ไม่ถูกต้อง' });
    }
    const updated = await adminUpdateUser(request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'User not found.' });
    return updated;
  });

  fastify.delete('/api/admin/users/:id', { preHandler: requireAdmin }, async (request, reply) => {
    const deleted = await deleteUser(request.params.id, request.user.userId);
    if (!deleted) return reply.code(404).send({ error: 'User not found.' });
    return { deleted: true };
  });

  // === AI Model Policy & Per-User AI Preferences ===
  fastify.get('/api/ai/policy', async () => {
    const policy = await getAiModelPolicy();
    return {
      policy,
      catalog: buildModelCatalog(policy),
      presets: AI_STYLE_PRESETS.map(({ id, label, description }) => ({ id, label, description })),
    };
  });

  fastify.patch('/api/profile/ai-preferences', async (request, reply) => {
    const parsed = updateAiPreferencesSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'ข้อมูลการตั้งค่า AI ไม่ถูกต้อง', details: parsed.error.flatten() });
    }
    const updated = await updateUserAiPreferences(request.user.userId, parsed.data);
    return { user: updated };
  });

  fastify.get('/api/admin/ai-policy', { preHandler: requireAdmin }, async () => {
    const policy = await getAiModelPolicy();
    return {
      policy,
      catalog: buildModelCatalog(policy),
    };
  });

  fastify.put('/api/admin/ai-policy', { preHandler: requireAdmin }, async (request, reply) => {
    const parsed = adminUpdateAiPolicySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'ข้อมูลนโยบายโมเดล AI ไม่ถูกต้อง', details: parsed.error.flatten() });
    }
    const policy = await updateAiModelPolicy(request.user.userId, parsed.data);
    return {
      policy,
      catalog: buildModelCatalog(policy),
    };
  });

  fastify.post('/api/admin/ai-policy/sync', { preHandler: requireAdmin }, async (request, reply) => {
    try {
      const result = await syncGeminiCatalogFromModelsDev(request.user.userId);
      return result;
    } catch (err) {
      const code = err?.statusCode || 502;
      return reply.code(code).send({
        error: err instanceof Error ? err.message : 'ไม่สามารถซิงก์แคตตาล็อกโมเดลจาก models.dev ได้',
      });
    }
  });
}
