import { z } from 'zod';
import {
  SESSION_COOKIE_NAME,
  createPersistentSession,
  extractTokenFromRequest,
  getSessionCookieOptions,
  revokeUserSession,
  validateAndSlideSession,
  verifySessionToken,
} from '../services/authService.js';
import { authenticateUser, getUserById } from '../services/userService.js';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export async function authRoutes(fastify) {
  fastify.post('/api/auth/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Username and password are required.' });
    }
    const { username, password } = parsed.data;
    const user = await authenticateUser(username, password);
    if (!user) {
      return reply.code(401).send({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง หรือบัญชีถูกปิดใช้งาน' });
    }

    const userAgent = request.headers['user-agent'] || '';
    const forwardedFor = request.headers['x-forwarded-for'];
    const ipAddress =
      (Array.isArray(forwardedFor) ? forwardedFor[0] : String(forwardedFor || '').split(',')[0].trim()) ||
      request.ip ||
      '';

    const { token } = await createPersistentSession(user, { userAgent, ipAddress });
    reply.setCookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions());

    return { authenticated: true, user, username: user.username, token };
  });

  fastify.post('/api/auth/logout', async (request, reply) => {
    const token = extractTokenFromRequest(request);
    const session = verifySessionToken(token);
    if (session?.sessionId) {
      await revokeUserSession(session.userId, session.sessionId).catch(() => {});
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { authenticated: false };
  });

  fastify.get('/api/auth/me', async (request, reply) => {
    const token = extractTokenFromRequest(request);
    const session = await validateAndSlideSession(token, reply);
    if (!session) {
      return reply.code(401).send({ authenticated: false });
    }
    const user = await getUserById(session.userId);
    if (!user || !user.is_active) {
      return reply.code(401).send({ authenticated: false });
    }
    return { authenticated: true, user, username: user.username };
  });
}
