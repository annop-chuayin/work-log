import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { query, queryOne } from '../db/index.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_STORED_WEEKS_PER_USER = 16;

function formatIsoDateUtc(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

export function getBangkokDateIso(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now);
}

export function getMondayOfIsoDate(dateIso) {
  const [y, m, d] = String(dateIso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diffToMonday);
  return formatIsoDateUtc(dt);
}

export function shiftIsoDate(dateIso, deltaDays) {
  const [y, m, d] = String(dateIso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return formatIsoDateUtc(dt);
}

export function getCurrentWeekStartBangkok(now = new Date()) {
  return getMondayOfIsoDate(getBangkokDateIso(now));
}

export function resolvePublicBaseUrl(request) {
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;

  const rawProto = String(request?.headers?.['x-forwarded-proto'] || request?.protocol || 'https')
    .split(',')[0]
    .trim();
  const rawHost = String(request?.headers?.['x-forwarded-host'] || request?.headers?.host || '')
    .split(',')[0]
    .trim();
  const rawPrefix = String(request?.headers?.['x-forwarded-prefix'] || '')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');
  const prefix = rawPrefix ? (rawPrefix.startsWith('/') ? rawPrefix : `/${rawPrefix}`) : '';

  if (rawHost) {
    return `${rawProto || 'https'}://${rawHost}${prefix}`;
  }
  return `http://localhost:${env.port}${prefix}`;
}

function computeImageSignature(imageId, exp) {
  return crypto
    .createHmac('sha256', env.authSecret)
    .update(`weekly-report-img:${imageId}:${exp}`)
    .digest('hex')
    .slice(0, 32);
}

export function signWeeklyReportImageUrl({ imageId, updatedAt, baseUrl, ttlSeconds = 86400 }) {
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Number(ttlSeconds) || 86400);
  const sig = computeImageSignature(imageId, exp);
  const ver = updatedAt ? Math.floor(new Date(updatedAt).getTime() / 1000) : exp;
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  return `${cleanBase}/api/automation/weekly-report/images/${imageId}.png?exp=${exp}&sig=${sig}&v=${ver}`;
}

export function verifyWeeklyReportImageSignature({ imageId, exp, sig }) {
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const provided = String(sig || '').trim();
  if (!/^[0-9a-f]{32}$/i.test(provided)) {
    return false;
  }
  const expected = computeImageSignature(imageId, expNum);
  const a = Buffer.from(provided.toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function decodePngBase64(rawInput) {
  const str = String(rawInput || '').trim();
  const cleaned = str.replace(/^data:image\/png;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) {
    const err = new Error('ไม่พบข้อมูลรูปภาพ PNG');
    err.statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(cleaned, 'base64');
  if (buffer.length < 16 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    const err = new Error('ไฟล์รูปภาพต้องเป็นรูปแบบ PNG ที่ถูกต้อง');
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('ขนาดรูปภาพ PNG เกิน 8 MB');
    err.statusCode = 413;
    throw err;
  }
  return buffer;
}

export async function saveWeeklyReportImage(
  userId,
  { week_start, week_end = null, is_polished = true, image_base64 }
) {
  const uid = Number(userId);
  const cleanWeekStart = getMondayOfIsoDate(week_start);
  const cleanWeekEnd = week_end || shiftIsoDate(cleanWeekStart, 6);
  const buffer = decodePngBase64(image_base64);

  const saved = await queryOne(
    `INSERT INTO weekly_report_images
       (user_id, week_start, week_end, is_polished, mime_type, file_size, image_data, updated_at)
     VALUES ($1, $2, $3, $4, 'image/png', $5, $6, NOW())
     ON CONFLICT (user_id, week_start) DO UPDATE SET
       week_end = EXCLUDED.week_end,
       is_polished = EXCLUDED.is_polished,
       mime_type = EXCLUDED.mime_type,
       file_size = EXCLUDED.file_size,
       image_data = EXCLUDED.image_data,
       updated_at = NOW()
     RETURNING id, user_id, week_start, week_end, is_polished, mime_type, file_size, created_at, updated_at`,
    [uid, cleanWeekStart, cleanWeekEnd, Boolean(is_polished), buffer.length, buffer]
  );

  // Keep storage lean: retain latest N weeks per user
  await query(
    `DELETE FROM weekly_report_images
     WHERE user_id = $1
       AND id NOT IN (
         SELECT id FROM weekly_report_images
         WHERE user_id = $1
         ORDER BY week_start DESC
         LIMIT $2
       )`,
    [uid, MAX_STORED_WEEKS_PER_USER]
  ).catch(() => {});

  return {
    id: saved.id,
    week_start: saved.week_start,
    week_end: saved.week_end,
    is_polished: Boolean(saved.is_polished),
    mime_type: saved.mime_type,
    file_size: saved.file_size,
    created_at: saved.created_at,
    updated_at: saved.updated_at,
  };
}

export async function getWeeklyReportImageMeta(userId, weekStart) {
  const uid = Number(userId);
  const cleanWeekStart = getMondayOfIsoDate(weekStart);
  const row = await queryOne(
    `SELECT id, week_start, week_end, is_polished, mime_type, file_size, created_at, updated_at
     FROM weekly_report_images
     WHERE user_id = $1 AND week_start = $2`,
    [uid, cleanWeekStart]
  );
  if (!row) return null;
  return {
    id: row.id,
    week_start: row.week_start,
    week_end: row.week_end,
    is_polished: Boolean(row.is_polished),
    mime_type: row.mime_type,
    file_size: row.file_size,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function deleteWeeklyReportImage(userId, weekStart) {
  const uid = Number(userId);
  const cleanWeekStart = getMondayOfIsoDate(weekStart);
  const res = await query(
    'DELETE FROM weekly_report_images WHERE user_id = $1 AND week_start = $2',
    [uid, cleanWeekStart]
  );
  return res.rowCount > 0;
}

export async function getWeeklyReportImageBinaryById(imageId) {
  const id = Number(imageId);
  if (!Number.isInteger(id) || id <= 0) return null;
  return queryOne(
    `SELECT id, mime_type, file_size, image_data, updated_at
     FROM weekly_report_images
     WHERE id = $1`,
    [id]
  );
}

export async function getLatestWeeklyReportForAutomation(
  userId,
  { baseUrl, weekStart = null, includeMeta = false } = {}
) {
  const uid = Number(userId);
  const targetWeekStart = weekStart
    ? getMondayOfIsoDate(weekStart)
    : getCurrentWeekStartBangkok();
  const targetWeekEnd = shiftIsoDate(targetWeekStart, 6);

  const digest = await queryOne(
    `SELECT id, digest_date, start_date, end_date, summary_text, item_count, created_at
     FROM weekly_digests
     WHERE user_id = $1
       AND digest_date >= $2
       AND digest_date <= $3
     ORDER BY id DESC
     LIMIT 1`,
    [uid, targetWeekStart, targetWeekEnd]
  );

  const polishedImg = await queryOne(
    `SELECT id, week_start, week_end, is_polished, file_size, updated_at
     FROM weekly_report_images
     WHERE user_id = $1
       AND week_start = $2
       AND is_polished = TRUE
     LIMIT 1`,
    [uid, targetWeekStart]
  );

  const message = digest ? String(digest.summary_text || '').trim() : '';
  const images = polishedImg
    ? [
        signWeeklyReportImageUrl({
          imageId: polishedImg.id,
          updatedAt: polishedImg.updated_at,
          baseUrl,
          ttlSeconds: 86400,
        }),
      ]
    : [];

  if (!includeMeta) {
    return { message, images };
  }

  return {
    message,
    images,
    meta: {
      week_start: targetWeekStart,
      week_end: targetWeekEnd,
      has_digest: Boolean(digest),
      digest_id: digest?.id || null,
      digest_date: digest?.digest_date || null,
      has_polished_image: Boolean(polishedImg),
      image_updated_at: polishedImg?.updated_at || null,
    },
  };
}
