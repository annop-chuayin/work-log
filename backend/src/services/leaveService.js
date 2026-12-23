import { query, queryOne } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';

export const LEAVE_TYPES = ['annual', 'sick', 'personal', 'wfh', 'other'];
export const LEAVE_SCOPES = ['full_day', 'morning', 'afternoon', 'hourly'];
export const LEAVE_SOURCES = ['chat', 'manual', 'humansoft'];

export const LEAVE_TYPE_LABELS = {
  annual: 'ลาพักร้อน',
  sick: 'ลาป่วย',
  personal: 'ลากิจ',
  wfh: 'WFH / นอกสถานที่',
  other: 'ลาอื่นๆ',
};

export const LEAVE_SCOPE_LABELS = {
  full_day: 'ทั้งวัน',
  morning: 'ครึ่งเช้า',
  afternoon: 'ครึ่งบ่าย',
  hourly: 'รายชั่วโมง',
};

const DEFAULT_SCOPE_TIMES = {
  full_day: { start_time: '08:00', end_time: '17:00' },
  morning: { start_time: '08:00', end_time: '12:00' },
  afternoon: { start_time: '13:00', end_time: '17:00' },
};

function normalizeHHMM(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function resolveLeaveTimes(scope, startTime = null, endTime = null) {
  const safeScope = LEAVE_SCOPES.includes(scope) ? scope : 'full_day';
  if (safeScope === 'hourly') {
    const start = normalizeHHMM(startTime) || '08:00';
    const end = normalizeHHMM(endTime) || '17:00';
    if (start >= end) {
      const err = new Error('เวลาสิ้นสุดการลาต้องมากกว่าเวลาเริ่มต้น');
      err.statusCode = 400;
      throw err;
    }
    return { scope: 'hourly', start_time: start, end_time: end };
  }
  const defaults = DEFAULT_SCOPE_TIMES[safeScope] || DEFAULT_SCOPE_TIMES.full_day;
  return {
    scope: safeScope,
    start_time: normalizeHHMM(startTime) || defaults.start_time,
    end_time: normalizeHHMM(endTime) || defaults.end_time,
  };
}

function formatLeaveRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    leave_date: row.leave_date,
    leave_type: row.leave_type,
    scope: row.scope,
    start_time: row.start_time,
    end_time: row.end_time,
    note: row.note || null,
    source: row.source || 'chat',
    external_ref: row.external_ref || null,
    mute_attendance_alerts: Boolean(row.mute_attendance_alerts),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listLeaves(
  userId,
  { start_date = null, end_date = null, leave_date = null, limit = 200 } = {}
) {
  const uid = Number(userId);
  const where = ['user_id = $1'];
  const params = [uid];

  if (leave_date && /^\d{4}-\d{2}-\d{2}$/.test(leave_date)) {
    params.push(leave_date);
    where.push(`leave_date = $${params.length}`);
  } else {
    if (start_date && /^\d{4}-\d{2}-\d{2}$/.test(start_date)) {
      params.push(start_date);
      where.push(`leave_date >= $${params.length}`);
    }
    if (end_date && /^\d{4}-\d{2}-\d{2}$/.test(end_date)) {
      params.push(end_date);
      where.push(`leave_date <= $${params.length}`);
    }
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || 200), 1000);
  params.push(safeLimit);

  const { rows } = await query(
    `SELECT *
     FROM user_leaves
     WHERE ${where.join(' AND ')}
     ORDER BY leave_date ASC, start_time ASC, id ASC
     LIMIT $${params.length}`,
    params
  );

  return rows.map(formatLeaveRow);
}

export async function getLeaveById(userId, id) {
  const row = await queryOne(
    `SELECT * FROM user_leaves WHERE id = $1 AND user_id = $2`,
    [Number(id), Number(userId)]
  );
  return formatLeaveRow(row);
}

export async function createLeave(
  userId,
  {
    leave_date,
    leave_type = 'personal',
    scope = 'full_day',
    start_time = null,
    end_time = null,
    note = null,
    source = 'chat',
    external_ref = null,
    mute_attendance_alerts = true,
  }
) {
  const uid = Number(userId);
  const dateStr = String(leave_date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const err = new Error('leave_date must be YYYY-MM-DD');
    err.statusCode = 400;
    throw err;
  }

  const safeType = LEAVE_TYPES.includes(leave_type) ? leave_type : 'personal';
  const safeSource = LEAVE_SOURCES.includes(source) ? source : 'chat';
  const resolved = resolveLeaveTimes(scope, start_time, end_time);
  const cleanNote = note ? sanitizeText(String(note)).slice(0, 500) : null;
  const cleanExtRef = external_ref ? String(external_ref).trim().slice(0, 200) : null;

  // Upsert-like dedupe: if exact same date + scope + time range already exists for this user, update it cleanly
  const existing = await queryOne(
    `SELECT id FROM user_leaves
     WHERE user_id = $1 AND leave_date = $2 AND scope = $3 AND start_time = $4 AND end_time = $5
     LIMIT 1`,
    [uid, dateStr, resolved.scope, resolved.start_time, resolved.end_time]
  );

  if (existing) {
    const updated = await queryOne(
      `UPDATE user_leaves
       SET leave_type = $1,
           note = COALESCE($2, note),
           source = $3,
           external_ref = COALESCE($4, external_ref),
           mute_attendance_alerts = $5,
           updated_at = NOW()
       WHERE id = $6 AND user_id = $7
       RETURNING *`,
      [safeType, cleanNote, safeSource, cleanExtRef, Boolean(mute_attendance_alerts), existing.id, uid]
    );
    return { leave: formatLeaveRow(updated), updated: true };
  }

  const inserted = await queryOne(
    `INSERT INTO user_leaves
       (user_id, leave_date, leave_type, scope, start_time, end_time, note, source, external_ref, mute_attendance_alerts)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [
      uid,
      dateStr,
      safeType,
      resolved.scope,
      resolved.start_time,
      resolved.end_time,
      cleanNote,
      safeSource,
      cleanExtRef,
      Boolean(mute_attendance_alerts),
    ]
  );
  return { leave: formatLeaveRow(inserted), updated: false };
}

export async function updateLeave(userId, id, patch = {}) {
  const uid = Number(userId);
  const existing = await getLeaveById(uid, id);
  if (!existing) return null;

  const nextDate =
    patch.leave_date && /^\d{4}-\d{2}-\d{2}$/.test(patch.leave_date)
      ? patch.leave_date
      : existing.leave_date;
  const nextType =
    patch.leave_type && LEAVE_TYPES.includes(patch.leave_type)
      ? patch.leave_type
      : existing.leave_type;
  const nextScope =
    patch.scope && LEAVE_SCOPES.includes(patch.scope) ? patch.scope : existing.scope;
  const resolved = resolveLeaveTimes(
    nextScope,
    patch.start_time !== undefined ? patch.start_time : existing.start_time,
    patch.end_time !== undefined ? patch.end_time : existing.end_time
  );
  const nextNote =
    patch.note !== undefined
      ? patch.note
        ? sanitizeText(String(patch.note)).slice(0, 500)
        : null
      : existing.note;
  const nextMute =
    patch.mute_attendance_alerts !== undefined
      ? Boolean(patch.mute_attendance_alerts)
      : existing.mute_attendance_alerts;

  const updated = await queryOne(
    `UPDATE user_leaves
     SET leave_date = $1,
         leave_type = $2,
         scope = $3,
         start_time = $4,
         end_time = $5,
         note = $6,
         mute_attendance_alerts = $7,
         updated_at = NOW()
     WHERE id = $8 AND user_id = $9
     RETURNING *`,
    [
      nextDate,
      nextType,
      resolved.scope,
      resolved.start_time,
      resolved.end_time,
      nextNote,
      nextMute,
      Number(id),
      uid,
    ]
  );
  return formatLeaveRow(updated);
}

export async function deleteLeave(userId, id) {
  const res = await query(
    `DELETE FROM user_leaves WHERE id = $1 AND user_id = $2`,
    [Number(id), Number(userId)]
  );
  return res.rowCount > 0;
}

export async function deleteLeavesByDate(userId, leaveDate, { scope = null } = {}) {
  const uid = Number(userId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(leaveDate || ''))) return [];

  const params = [uid, leaveDate];
  let scopeClause = '';
  if (scope && LEAVE_SCOPES.includes(scope)) {
    params.push(scope);
    scopeClause = ` AND scope = $${params.length}`;
  }

  const { rows } = await query(
    `DELETE FROM user_leaves
     WHERE user_id = $1 AND leave_date = $2${scopeClause}
     RETURNING *`,
    params
  );
  return rows.map(formatLeaveRow);
}

/**
 * Phase-2 ready helper for Humansoft / Attendance Reminder:
 * Checks whether attendance alerts should be muted for a user at a given date & time (HH:MM).
 */
export async function isMutedByLeave(userId, dateIso, timeHHMM = null) {
  const leaves = await listLeaves(userId, { leave_date: dateIso });
  const active = leaves.filter((l) => l.mute_attendance_alerts);
  if (active.length === 0) {
    return { muted: false, leave: null };
  }

  const fullDay = active.find((l) => l.scope === 'full_day');
  if (fullDay) {
    return { muted: true, leave: fullDay };
  }

  const normalizedTime = normalizeHHMM(timeHHMM);
  if (!normalizedTime) {
    return { muted: false, leave: null };
  }

  const matched = active.find(
    (l) => l.start_time <= normalizedTime && normalizedTime <= l.end_time
  );
  return { muted: Boolean(matched), leave: matched || null };
}

export function formatLeaveSummaryLine(leave) {
  const typeLabel = LEAVE_TYPE_LABELS[leave.leave_type] || leave.leave_type;
  const scopeLabel =
    leave.scope === 'hourly'
      ? `${leave.start_time}–${leave.end_time}`
      : `${LEAVE_SCOPE_LABELS[leave.scope] || leave.scope} (${leave.start_time}–${leave.end_time})`;
  return `${leave.leave_date} · **${typeLabel}** · ${scopeLabel}${leave.note ? ` — ${leave.note}` : ''}`;
}
