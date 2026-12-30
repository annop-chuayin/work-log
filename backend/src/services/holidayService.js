import { query, queryOne } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';

export const HOLIDAY_TYPES = ['public', 'company', 'shift_off'];
export const HOLIDAY_SOURCES = ['chat', 'manual'];

export const HOLIDAY_TYPE_LABELS = {
  public: 'วันหยุดนักขัตฤกษ์',
  company: 'วันหยุดบริษัท',
  shift_off: 'วันหยุดกะ (สลับวันหยุด)',
};

function formatHolidayRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    holiday_date: row.holiday_date,
    name: row.name,
    holiday_type: HOLIDAY_TYPES.includes(row.holiday_type) ? row.holiday_type : 'company',
    note: row.note || null,
    source: row.source || 'chat',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listHolidays(
  userId,
  { start_date = null, end_date = null, holiday_date = null, limit = 200 } = {}
) {
  const uid = Number(userId);
  const where = ['user_id = $1'];
  const params = [uid];

  if (holiday_date && /^\d{4}-\d{2}-\d{2}$/.test(holiday_date)) {
    params.push(holiday_date);
    where.push(`holiday_date = $${params.length}`);
  } else {
    if (start_date && /^\d{4}-\d{2}-\d{2}$/.test(start_date)) {
      params.push(start_date);
      where.push(`holiday_date >= $${params.length}`);
    }
    if (end_date && /^\d{4}-\d{2}-\d{2}$/.test(end_date)) {
      params.push(end_date);
      where.push(`holiday_date <= $${params.length}`);
    }
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || 200), 1000);
  params.push(safeLimit);

  const { rows } = await query(
    `SELECT *
     FROM user_holidays
     WHERE ${where.join(' AND ')}
     ORDER BY holiday_date ASC, id ASC
     LIMIT $${params.length}`,
    params
  );

  return rows.map(formatHolidayRow);
}

export async function createHoliday(
  userId,
  { holiday_date, name, holiday_type = 'company', note = null, source = 'chat' }
) {
  const uid = Number(userId);
  const dateStr = String(holiday_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const err = new Error('holiday_date must be YYYY-MM-DD');
    err.statusCode = 400;
    throw err;
  }

  const safeType = HOLIDAY_TYPES.includes(holiday_type) ? holiday_type : 'company';
  const safeSource = HOLIDAY_SOURCES.includes(source) ? source : 'chat';
  const defaultName = HOLIDAY_TYPE_LABELS[safeType] || 'วันหยุด';
  const cleanName = sanitizeText(String(name || defaultName)).trim().slice(0, 120) || defaultName;
  const cleanNote = note ? sanitizeText(String(note)).trim().slice(0, 500) : null;

  const existing = await queryOne(
    `SELECT id FROM user_holidays WHERE user_id = $1 AND holiday_date = $2`,
    [uid, dateStr]
  );

  const row = await queryOne(
    `INSERT INTO user_holidays (user_id, holiday_date, name, holiday_type, note, source)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id, holiday_date) DO UPDATE
       SET name = EXCLUDED.name,
           holiday_type = EXCLUDED.holiday_type,
           note = EXCLUDED.note,
           source = EXCLUDED.source,
           updated_at = NOW()
     RETURNING *`,
    [uid, dateStr, cleanName, safeType, cleanNote, safeSource]
  );

  return { holiday: formatHolidayRow(row), updated: Boolean(existing) };
}

export async function updateHoliday(userId, id, data = {}) {
  const existing = await queryOne(
    `SELECT * FROM user_holidays WHERE id = $1 AND user_id = $2`,
    [Number(id), Number(userId)]
  );
  if (!existing) return null;

  const nextDate =
    data.holiday_date && /^\d{4}-\d{2}-\d{2}$/.test(String(data.holiday_date).trim())
      ? String(data.holiday_date).trim()
      : existing.holiday_date;
  const nextType =
    data.holiday_type && HOLIDAY_TYPES.includes(data.holiday_type)
      ? data.holiday_type
      : existing.holiday_type;
  const nextName =
    data.name !== undefined
      ? sanitizeText(String(data.name || '')).trim().slice(0, 120) || existing.name
      : existing.name;
  const nextNote =
    data.note !== undefined
      ? data.note
        ? sanitizeText(String(data.note)).trim().slice(0, 500)
        : null
      : existing.note;

  const row = await queryOne(
    `UPDATE user_holidays
     SET holiday_date = $1,
         name = $2,
         holiday_type = $3,
         note = $4,
         updated_at = NOW()
     WHERE id = $5 AND user_id = $6
     RETURNING *`,
    [nextDate, nextName, nextType, nextNote, Number(id), Number(userId)]
  );
  return formatHolidayRow(row);
}

export async function deleteHoliday(userId, id) {
  const res = await query(
    `DELETE FROM user_holidays WHERE id = $1 AND user_id = $2`,
    [Number(id), Number(userId)]
  );
  return res.rowCount > 0;
}

export async function deleteHolidaysByDate(userId, holidayDate) {
  const dateStr = String(holidayDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return [];
  const { rows } = await query(
    `DELETE FROM user_holidays
     WHERE user_id = $1 AND holiday_date = $2
     RETURNING *`,
    [Number(userId), dateStr]
  );
  return rows.map(formatHolidayRow);
}

export function formatHolidaySummaryLine(h) {
  const typeLabel = HOLIDAY_TYPE_LABELS[h.holiday_type] || 'วันหยุด';
  const notePart = h.note ? ` — ${h.note}` : '';
  return `[${h.holiday_date}] ${h.name} (${typeLabel})${notePart}`;
}
