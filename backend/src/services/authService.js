import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { query, queryOne } from '../db/index.js';

export const SESSION_COOKIE_NAME = 'worklog_session';
// Refresh sliding idle expiry & cookie at most once per hour per active session
const SLIDE_REFRESH_INTERVAL_MS = 60 * 60 * 1000;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', env.authSecret)
    .update(payloadB64)
    .digest('base64url');
}

export function getSessionTtlSeconds() {
  return Math.max(1, Number(env.sessionTtlHours) || 168) * 3600;
}

export function getSessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd && process.env.COOKIE_SECURE !== 'false',
    path: '/',
    maxAge: getSessionTtlSeconds(),
  };
}

export function parseDeviceLabelFromUserAgent(uaRaw) {
  const ua = String(uaRaw || '');
  if (!ua) return 'Web Browser';

  let os = 'Web';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/CriOS|Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) || /AppleWebKit/i.test(ua)) {
    browser = os === 'iPhone' || os === 'iPad' ? 'Safari / PWA' : 'Safari';
  }

  return browser ? `${os} (${browser})` : os;
}

export function createSessionToken(user, { sessionId = null } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + getSessionTtlSeconds();
  const payload = {
    uid: Number(user.id),
    sub: user.username,
    role: user.role || 'user',
    ...(sessionId ? { sid: sessionId } : {}),
    iat: nowSec,
    exp: expSec,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.uid || !payload.sub || !payload.exp || payload.exp < nowSec) {
      return null;
    }
    return {
      userId: Number(payload.uid),
      username: payload.sub,
      role: payload.role || 'user',
      sessionId: payload.sid || null,
      iat: payload.iat || nowSec,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

export function extractTokenFromRequest(request) {
  const cookieToken = request.cookies?.[SESSION_COOKIE_NAME];
  if (cookieToken) return cookieToken;

  const authHeader = request.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export async function createPersistentSession(user, { userAgent = '', ipAddress = '' } = {}) {
  const sessionId = crypto.randomUUID();
  const ttlSec = getSessionTtlSeconds();
  const expiresAt = new Date(Date.now() + ttlSec * 1000);
  const deviceLabel = parseDeviceLabelFromUserAgent(userAgent);
  const safeIp = String(ipAddress || '').slice(0, 100) || null;
  const safeUa = String(userAgent || '').slice(0, 500) || null;

  await query(
    `INSERT INTO user_sessions (id, user_id, device_label, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [sessionId, Number(user.id), deviceLabel, safeUa, safeIp, expiresAt.toISOString()]
  );

  // Best-effort cleanup of very old expired/revoked rows (> 30 days)
  query(
    `DELETE FROM user_sessions
     WHERE user_id = $1
       AND (
         (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL '30 days')
         OR expires_at < NOW() - INTERVAL '30 days'
       )`,
    [Number(user.id)]
  ).catch(() => {});

  const token = createSessionToken(user, { sessionId });
  return { sessionId, token, expiresAt, deviceLabel };
}

/**
 * Verifies the session token against HMAC + PostgreSQL `user_sessions`,
 * and automatically slides the idle expiration forward (default +7 days from last activity)
 * while refreshing the HttpOnly cookie so active devices never get logged out.
 */
export async function validateAndSlideSession(token, reply = null) {
  const session = verifySessionToken(token);
  if (!session) return null;

  const ttlSec = getSessionTtlSeconds();
  const nowMs = Date.now();

  // Backward compatibility for legacy stateless cookies issued before user_sessions existed
  if (!session.sessionId) {
    const iatMs = (session.iat || 0) * 1000;
    if (reply && nowMs - iatMs >= SLIDE_REFRESH_INTERVAL_MS) {
      const refreshed = createSessionToken({
        id: session.userId,
        username: session.username,
        role: session.role,
      });
      reply.setCookie(SESSION_COOKIE_NAME, refreshed, getSessionCookieOptions());
    }
    return session;
  }

  const row = await queryOne(
    `SELECT id, user_id, last_seen_at, expires_at
     FROM user_sessions
     WHERE id = $1
       AND user_id = $2
       AND revoked_at IS NULL
       AND expires_at > NOW()`,
    [session.sessionId, session.userId]
  );

  if (!row) return null;

  const lastSeenMs = row.last_seen_at ? new Date(row.last_seen_at).getTime() : 0;
  if (nowMs - lastSeenMs >= SLIDE_REFRESH_INTERVAL_MS) {
    const nextExpiresAt = new Date(nowMs + ttlSec * 1000);
    await query(
      `UPDATE user_sessions
       SET last_seen_at = NOW(),
           expires_at = $1
       WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL`,
      [nextExpiresAt.toISOString(), session.sessionId, session.userId]
    );

    if (reply) {
      const refreshedToken = createSessionToken(
        { id: session.userId, username: session.username, role: session.role },
        { sessionId: session.sessionId }
      );
      reply.setCookie(SESSION_COOKIE_NAME, refreshedToken, getSessionCookieOptions());
    }
  }

  return session;
}

export async function listUserSessions(userId, currentSessionId = null) {
  const { rows } = await query(
    `SELECT id, device_label, ip_address, created_at, last_seen_at, expires_at
     FROM user_sessions
     WHERE user_id = $1
       AND revoked_at IS NULL
       AND expires_at > NOW()
     ORDER BY last_seen_at DESC`,
    [Number(userId)]
  );

  return rows.map((row) => ({
    id: row.id,
    device_label: row.device_label || 'Web Browser',
    ip_address: row.ip_address || null,
    created_at: row.created_at,
    last_seen_at: row.last_seen_at,
    expires_at: row.expires_at,
    is_current: Boolean(currentSessionId && row.id === currentSessionId),
  }));
}

export async function revokeUserSession(userId, sessionId) {
  if (!sessionId) return false;
  const res = await query(
    `UPDATE user_sessions
     SET revoked_at = NOW()
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [String(sessionId), Number(userId)]
  );
  return res.rowCount > 0;
}

export async function revokeAllUserSessions(userId, { exceptSessionId = null } = {}) {
  if (exceptSessionId) {
    const res = await query(
      `UPDATE user_sessions
       SET revoked_at = NOW()
       WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [Number(userId), String(exceptSessionId)]
    );
    return res.rowCount;
  }
  const res = await query(
    `UPDATE user_sessions
     SET revoked_at = NOW()
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [Number(userId)]
  );
  return res.rowCount;
}
