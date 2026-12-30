import crypto from 'node:crypto';
import { Type } from '@google/genai';
import { query, queryOne } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';
import { listProjects, getProjectBySlug } from './projectService.js';
import { listCategories } from './categoryService.js';
import { listWorkItems, createWorkItem } from './workItemService.js';
import {
  LEAVE_SCOPES,
  LEAVE_TYPES,
  createLeave,
  deleteLeavesByDate,
  formatLeaveSummaryLine,
  listLeaves,
} from './leaveService.js';
import {
  HOLIDAY_TYPES,
  createHoliday,
  deleteHolidaysByDate,
  formatHolidaySummaryLine,
  listHolidays,
} from './holidayService.js';
import { getUserGeminiClient } from './userService.js';
import {
  buildChatQuerySystemInstruction,
  buildSummarySystemInstruction,
  extractSystemNames,
  formatThaiShortDate,
} from './aiPrompts.js';
import { aggregateUsageSummaries, recordAiUsage } from './aiUsageService.js';
import { buildUserStylePromptBlock, getUserAiPersona, resolveUserAiModels } from './aiPolicyService.js';

export const HIGH_PRIORITY_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
export const LOW_PRIORITY_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

export async function generateWithModels(client, models, params, meta = {}) {
  let lastError = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const started = Date.now();
    try {
      const response = await client.models.generateContent({ ...params, model });
      const usage = await recordAiUsage({
        userId: meta.userId,
        feature: meta.feature || 'ai_general',
        step: meta.step || null,
        model: response?.modelVersion || model,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
        ref_type: meta.ref_type || null,
        ref_id: meta.ref_id ?? null,
      });
      return { response, modelUsed: response?.modelVersion || model, usage };
    } catch (err) {
      lastError = err;
      await recordAiUsage({
        userId: meta.userId,
        feature: meta.feature || 'ai_general',
        step: meta.step || null,
        model,
        status: err?.name === 'TimeoutError' ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        ref_type: meta.ref_type || null,
        ref_id: meta.ref_id ?? null,
        error_message: err?.message || 'AI request failed',
      });
      if (i === models.length - 1) throw lastError;
    }
  }
  throw lastError;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getItemChronoTimeKey(item) {
  if (item.work_time && /^\d{2}:\d{2}/.test(String(item.work_time))) {
    return String(item.work_time).slice(0, 8);
  }
  if (item.created_at) {
    try {
      return new Date(item.created_at).toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Bangkok',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
    } catch {
      return '23:59:59';
    }
  }
  return '23:59:59';
}

function formatItemsForPrompt(items, maxItems = 150) {
  const ordered = items.slice(0, maxItems).sort((a, b) => {
    const dateCmp = String(a.work_date || '').localeCompare(String(b.work_date || ''));
    if (dateCmp !== 0) return dateCmp;
    const timeCmp = getItemChronoTimeKey(a).localeCompare(getItemChronoTimeKey(b));
    if (timeCmp !== 0) return timeCmp;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
  return ordered.map((item) => ({
    work_date: item.work_date,
    project: item.project_name || 'General',
    category: item.category_name,
    title: sanitizeText(item.title),
    summary: item.summary ? sanitizeText(item.summary) : null,
    status: item.status,
    is_pinned: item.is_pinned,
  }));
}

export async function summarizeWorkItems(userId, params, { aiClient = null } = {}) {
  const items = await listWorkItems(userId, {
    start_date: params.start_date,
    end_date: params.end_date,
    project_id: params.project_id,
    source_type: params.source_type,
    category_id: params.category_id,
    category: params.category,
    status: params.status,
    is_pinned: params.is_pinned,
    q: params.q,
    prioritize_pinned: true,
    limit: 200,
  });

  const dateRange = {
    start_date: params.start_date || null,
    end_date: params.end_date || null,
  };

  if (items.length === 0) {
    return {
      summary_markdown: 'ไม่พบรายการงานในช่วงเวลาและตัวกรองที่เลือกครับ',
      item_count: 0,
      date_range: dateRange,
    };
  }

  const client = await getUserGeminiClient(userId, aiClient);
  const tone = params.tone || 'executive';
  const compactItems = formatItemsForPrompt(items);
  const systemNames = extractSystemNames(items);
  const shortToday = formatThaiShortDate(new Date());
  const rangeText =
    dateRange.start_date || dateRange.end_date
      ? `${dateRange.start_date || '...'} ถึง ${dateRange.end_date || '...'}`
      : shortToday;

  const [primaryModels, persona] = await Promise.all([
    resolveUserAiModels(userId, 'primary'),
    getUserAiPersona(userId),
  ]);
  const userStyleBlock = buildUserStylePromptBlock(persona);

  const systemInstruction = buildSummarySystemInstruction({
    headerLine: `📊 สรุปความคืบหน้าการทำงาน (${rangeText})`,
    systemNames,
    tone,
    userStyleBlock,
  });

  const prompt = [
    `ช่วงวันที่: ${dateRange.start_date || 'ทั้งหมด'} ถึง ${dateRange.end_date || 'ทั้งหมด'} (จำนวน ${items.length} รายการ)`,
    `หมายเหตุ: รายการที่ is_pinned = true คืองานสำคัญ ให้เน้นเป็นพิเศษ`,
    `ข้อมูลงาน (JSON):`,
    JSON.stringify(compactItems),
  ].join('\n\n');

  const { response, modelUsed, usage } = await generateWithModels(
    client,
    primaryModels,
    {
      contents: prompt,
      config: { systemInstruction },
    },
    { userId, feature: 'summarize', step: tone }
  );

  return {
    summary_markdown: response.text || 'ไม่สามารถสร้างสรุปได้ในขณะนี้',
    item_count: items.length,
    date_range: dateRange,
    model_used: modelUsed,
    usage,
  };
}

const THAI_WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

function buildCalendarReference(todayIso, daysAhead = 14) {
  const base = new Date(`${todayIso}T12:00:00`);
  if (Number.isNaN(base.getTime())) return todayIso;
  const lines = [];
  for (let offset = -2; offset <= daysAhead; offset += 1) {
    const d = new Date(base.getTime() + offset * 86400000);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    const wd = THAI_WEEKDAYS[d.getDay()];
    const rel =
      offset === 0
        ? ' (วันนี้)'
        : offset === 1
          ? ' (พรุ่งนี้)'
          : offset === 2
            ? ' (มะรืนนี้)'
            : offset === -1
              ? ' (เมื่อวาน)'
              : '';
    lines.push(`- ${iso}: วัน${wd}${rel}`);
  }
  return lines.join('\n');
}

const CHAT_STEP1_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    intent: {
      type: Type.STRING,
      enum: ['QUERY', 'LOG_WORK', 'LOG_LEAVE', 'CANCEL_LEAVE', 'QUERY_LEAVE', 'LOG_HOLIDAY', 'CANCEL_HOLIDAY', 'QUERY_HOLIDAY'],
    },
    query_filters: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        start_date: { type: Type.STRING, nullable: true },
        end_date: { type: Type.STRING, nullable: true },
        project_slugs: { type: Type.ARRAY, items: { type: Type.STRING }, nullable: true },
        categories: { type: Type.ARRAY, items: { type: Type.STRING }, nullable: true },
        keywords: { type: Type.ARRAY, items: { type: Type.STRING }, nullable: true },
        output_style: {
          type: Type.STRING,
          enum: ['executive', 'technical', 'line', 'default'],
          nullable: true,
        },
      },
    },
    log_items: {
      type: Type.ARRAY,
      nullable: true,
      items: {
        type: Type.OBJECT,
        properties: {
          work_date: { type: Type.STRING },
          started_date: { type: Type.STRING, nullable: true },
          project_slug: { type: Type.STRING, nullable: true },
          category_name: { type: Type.STRING },
          is_new_category: { type: Type.BOOLEAN },
          title: { type: Type.STRING },
          summary: { type: Type.STRING },
          status: { type: Type.STRING, enum: ['done', 'in_progress', 'blocker'] },
        },
        required: ['work_date', 'category_name', 'is_new_category', 'title', 'summary', 'status'],
      },
    },
    leave_items: {
      type: Type.ARRAY,
      nullable: true,
      items: {
        type: Type.OBJECT,
        properties: {
          leave_date: { type: Type.STRING },
          leave_type: { type: Type.STRING, enum: LEAVE_TYPES },
          scope: { type: Type.STRING, enum: LEAVE_SCOPES },
          start_time: { type: Type.STRING, nullable: true },
          end_time: { type: Type.STRING, nullable: true },
          note: { type: Type.STRING, nullable: true },
        },
        required: ['leave_date', 'leave_type', 'scope'],
      },
    },
    cancel_leaves: {
      type: Type.ARRAY,
      nullable: true,
      items: {
        type: Type.OBJECT,
        properties: {
          leave_date: { type: Type.STRING },
          scope: { type: Type.STRING, enum: LEAVE_SCOPES, nullable: true },
        },
        required: ['leave_date'],
      },
    },
    holiday_items: {
      type: Type.ARRAY,
      nullable: true,
      items: {
        type: Type.OBJECT,
        properties: {
          holiday_date: { type: Type.STRING },
          name: { type: Type.STRING },
          holiday_type: { type: Type.STRING, enum: HOLIDAY_TYPES },
          note: { type: Type.STRING, nullable: true },
        },
        required: ['holiday_date', 'name', 'holiday_type'],
      },
    },
    cancel_holidays: {
      type: Type.ARRAY,
      nullable: true,
      items: {
        type: Type.OBJECT,
        properties: {
          holiday_date: { type: Type.STRING },
        },
        required: ['holiday_date'],
      },
    },
  },
  required: ['intent'],
};

export async function handleAiChat(userId, message, { aiClient = null, today = getTodayIso() } = {}) {
  const client = await getUserGeminiClient(userId, aiClient);
  const [projects, categories] = await Promise.all([
    listProjects(userId, { includeInactive: false }),
    listCategories(userId),
  ]);

  const projectListText =
    projects.map((p) => `- slug: "${p.slug}", name: "${p.name}"`).join('\n') || '(ยังไม่มีโปรเจกต์)';
  const categoryListText = categories.map((c) => `- "${c.name}"`).join('\n');

  const calendarRef = buildCalendarReference(today, 14);
  const step1Prompt = `คุณคือระบบ Router และ Extractor สำหรับ Worklog Hub
วันที่ปัจจุบันคือ: ${today}

ตารางอ้างอิงวันในปฏิทิน (ใช้แปลงคำว่า พรุ่งนี้ / มะรืน / วันศุกร์นี้ / จันทร์หน้า ให้แม่นยำ):
${calendarRef}

รายชื่อโปรเจกต์ที่มีในระบบ:
${projectListText}

รายชื่อหัวข้องาน (categories) ที่มีอยู่แล้วในระบบ:
${categoryListText}

กฎสำคัญมากสำหรับ intent = "LOG_LEAVE" (เมื่อผู้ใช้แจ้งลางาน / ขอลา / WFH / ออกไปธุระ):
1. เลือก leave_type ให้ตรงที่สุด: "annual" (ลาพักร้อน), "sick" (ลาป่วย/หาหมอ), "personal" (ลากิจ/ธุระส่วนตัว), "wfh" (WFH/ทำงานที่บ้าน/ออกนอกสถานที่), "other" (อื่นๆ)
2. เลือก scope และช่วงเวลา (HH:MM):
   - "full_day": ทั้งวัน (start_time="08:00", end_time="17:00")
   - "morning": ครึ่งเช้า (start_time="08:00", end_time="12:00")
   - "afternoon": ครึ่งบ่าย (start_time="13:00", end_time="17:00")
   - "hourly": ลาเป็นชั่วโมง เช่น "15:00-17:00" หรือ "บ่าย 3 ถึง 5 โมง" (ระบุ start_time และ end_time เป็น HH:MM)
3. หากลาหลายวันติดกัน (เช่น 25-26 ธ.ค.) ให้แตกออกเป็นวันละ 1 object ใน leave_items
4. ใส่เหตุผลหรือหมายเหตุสั้นๆ ใน note (ถ้ามี)

กฎสำหรับ intent = "CANCEL_LEAVE" (เมื่อผู้ใช้ขอยกเลิก/ลบวันลาที่บันทึกไว้):
1. ระบุวันที่ต้องการยกเลิกใน cancel_leaves (YYYY-MM-DD) และใส่ scope เฉพาะเมื่อผู้ใช้ระบุชัดเจน (เช่น ยกเลิกลาครึ่งบ่าย) หากไม่ระบุให้ scope เป็น null เพื่อยกเลิกวันลาทั้งหมดของวันนั้น

กฎสำหรับ intent = "QUERY_LEAVE" (เมื่อผู้ใช้ถามดูประวัติวันลา เช่น เดือนนี้ลาไปกี่วัน / ลาวันไหนบ้าง):
1. แปลงช่วงเวลาที่ถามเป็น query_filters.start_date และ query_filters.end_date (YYYY-MM-DD)

กฎสำคัญสำหรับ intent = "LOG_HOLIDAY" (เมื่อผู้ใช้แจ้ง "วันหยุด" เช่น วันหยุดนักขัตฤกษ์ / วันหยุดบริษัท / หยุดปีใหม่ / หยุดกะก่อน / หยุดกะหลัง — ไม่ใช่วันลาส่วนตัว!):
1. เลือก holiday_type ให้ตรงที่สุด: "public" (วันหยุดนักขัตฤกษ์/ราชการ), "company" (วันหยุดพิเศษบริษัท/หยุดสิ้นปี), "shift_off" (วันหยุดกะสลับ เช่น กะหยุดก่อน/กะหยุดหลัง/หยุดชดเชยสลับเวร)
2. หากหยุดหลายวันติดกัน (เช่น 31 ธ.ค. - 2 ม.ค.) ให้แตกออกเป็นวันละ 1 object ใน holiday_items โดยระบุ holiday_date (YYYY-MM-DD), name (ชื่อวันหยุดสั้นกระชับ) และ note (ถ้ามี)
3. หมายเหตุ: หากผู้ใช้บอกว่า "ลาพักร้อน/ลาป่วย/ลากิจ/WFH" ให้ใช้ LOG_LEAVE แทนเสมอ (ห้ามปนกับ LOG_HOLIDAY)

กฎสำหรับ intent = "CANCEL_HOLIDAY" (เมื่อผู้ใช้ขอยกเลิก/ลบวันหยุดที่บันทึกไว้):
1. ระบุวันที่ต้องการยกเลิกใน cancel_holidays (YYYY-MM-DD)

กฎสำหรับ intent = "QUERY_HOLIDAY" (เมื่อผู้ใช้ถามดูวันหยุด เช่น ปีนี้มีวันหยุดอะไรบ้าง / เดือนหน้าหยุดวันไหน):
1. แปลงช่วงเวลาที่ถามเป็น query_filters.start_date และ query_filters.end_date (YYYY-MM-DD)

กฎสำคัญมากสำหรับ intent = "LOG_WORK":
1. หากข้อความของผู้ใช้มีหลายงาน ให้แยกออกมาเป็นหลาย object ใน log_items
2. สำหรับ category_name: **ต้องเลือกใช้ชื่อหัวข้อที่มีอยู่แล้วด้านบนให้ตรงเป๊ะก่อนเสมอ** ห้ามสร้างหัวข้อใหม่มั่วๆ
3. จะตั้งค่า is_new_category = true และสร้างชื่อหัวข้อใหม่ได้เฉพาะกรณีที่เป็นเรื่องใหม่จริงๆ ที่ไม่เข้ากับหัวข้อเดิมข้อใดเลยเท่านั้น
4. แปลงคำบอกเวลา เช่น "วันนี้", "เมื่อวาน", "วันจันทร์ที่แล้ว" ให้เป็นวันที่ YYYY-MM-DD โดยอ้างอิงจากวันที่ปัจจุบัน (${today}) และหากผู้ใช้ระบุว่าเริ่มทำตั้งแต่วันไหน ให้ใส่ started_date เป็นวันเริ่มทำด้วย
5. จับคู่ project_slug จากรายชื่อโปรเจกต์ด้านบนเท่านั้น หากไม่ระบุให้เป็น null

กฎสำหรับ intent = "QUERY":
1. แปลงช่วงเวลาที่ถาม เป็น start_date และ end_date (YYYY-MM-DD) โดยอ้างอิงจาก ${today}
2. ระบุ project_slugs / categories / keywords เฉพาะที่เกี่ยวข้องกับคำถาม

ข้อความจากผู้ใช้:
"""
${sanitizeText(message)}
"""`;

  const [liteModels, primaryModels, persona] = await Promise.all([
    resolveUserAiModels(userId, 'lite'),
    resolveUserAiModels(userId, 'primary'),
    getUserAiPersona(userId),
  ]);

  const { response: step1Res, usage: step1Usage } = await generateWithModels(
    client,
    liteModels,
    {
      contents: step1Prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: CHAT_STEP1_SCHEMA,
        temperature: 0.1,
      },
    },
    { userId, feature: 'ai_chat', step: 'route_extract' }
  );

  let parsed;
  try {
    parsed = JSON.parse(step1Res.text);
  } catch {
    const err = new Error('AI returned invalid structured output.');
    err.statusCode = 502;
    throw err;
  }

  if (parsed.intent === 'LOG_LEAVE') {
    const rawLeaves = Array.isArray(parsed.leave_items) ? parsed.leave_items : [];
    if (rawLeaves.length === 0) {
      return {
        intent: 'LOG_LEAVE',
        created_leaves: [],
        answer_markdown:
          'ยังไม่พบวันที่หรือช่วงเวลาที่ต้องการลาครับ ลองระบุสั้นๆ เช่น "พรุ่งนี้ลาพักร้อนทั้งวัน" หรือ "วันนี้ลากิจครึ่งบ่าย" ได้เลย',
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const createdLeaves = [];
    for (const entry of rawLeaves) {
      const leaveDate = /^\d{4}-\d{2}-\d{2}$/.test(entry.leave_date || '')
        ? entry.leave_date
        : today;
      const { leave } = await createLeave(userId, {
        leave_date: leaveDate,
        leave_type: entry.leave_type || 'personal',
        scope: entry.scope || 'full_day',
        start_time: entry.start_time || null,
        end_time: entry.end_time || null,
        note: entry.note || null,
        source: 'chat',
        mute_attendance_alerts: true,
      });
      createdLeaves.push(leave);
    }

    const lines = createdLeaves.map((lv, idx) => `${idx + 1}. ${formatLeaveSummaryLine(lv)}`);
    return {
      intent: 'LOG_LEAVE',
      created_leaves: createdLeaves,
      answer_markdown: `บันทึกวันลาลงปฏิทินเรียบร้อยแล้ว ${createdLeaves.length} รายการ (ไม่นับรวมในสถิติงาน):\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  if (parsed.intent === 'CANCEL_LEAVE') {
    const targets = Array.isArray(parsed.cancel_leaves) ? parsed.cancel_leaves : [];
    const deletedLeaves = [];
    for (const t of targets) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t.leave_date || '')) continue;
      const removed = await deleteLeavesByDate(userId, t.leave_date, {
        scope: t.scope || null,
      });
      deletedLeaves.push(...removed);
    }

    if (deletedLeaves.length === 0) {
      return {
        intent: 'CANCEL_LEAVE',
        deleted_leaves: [],
        answer_markdown: 'ไม่พบรายการวันลาในวันที่ระบุครับ',
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const lines = deletedLeaves.map((lv, idx) => `${idx + 1}. ${formatLeaveSummaryLine(lv)}`);
    return {
      intent: 'CANCEL_LEAVE',
      deleted_leaves: deletedLeaves,
      answer_markdown: `ยกเลิกวันลาเรียบร้อยแล้ว ${deletedLeaves.length} รายการ:\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  if (parsed.intent === 'QUERY_LEAVE') {
    const startDate = parsed.query_filters?.start_date || `${today.slice(0, 7)}-01`;
    const endDate = parsed.query_filters?.end_date || null;
    const leaves = await listLeaves(userId, {
      start_date: startDate,
      end_date: endDate,
      limit: 100,
    });

    if (leaves.length === 0) {
      return {
        intent: 'QUERY_LEAVE',
        queried_leaves: [],
        answer_markdown: `ไม่พบรายการวันลาในช่วง ${startDate}${endDate ? ` ถึง ${endDate}` : ' เป็นต้นไป'} ครับ`,
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const lines = leaves.map((lv, idx) => `${idx + 1}. ${formatLeaveSummaryLine(lv)}`);
    return {
      intent: 'QUERY_LEAVE',
      queried_leaves: leaves,
      answer_markdown: `พบประวัติวันลา ${leaves.length} รายการ (${startDate}${endDate ? ` → ${endDate}` : ' เป็นต้นไป'}):\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  if (parsed.intent === 'LOG_HOLIDAY') {
    const rawHolidays = Array.isArray(parsed.holiday_items) ? parsed.holiday_items : [];
    if (rawHolidays.length === 0) {
      return {
        intent: 'LOG_HOLIDAY',
        created_holidays: [],
        answer_markdown:
          'ยังไม่พบวันที่หรือชื่อวันหยุดที่ต้องการบันทึกครับ ลองพิมพ์เช่น "31 ธ.ค. - 2 ม.ค. หยุดปีใหม่ (กะหยุดก่อน)" หรือ "พรุ่งนี้หยุดนักขัตฤกษ์" ได้เลย',
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const createdHolidays = [];
    for (const entry of rawHolidays) {
      const hDate = /^\d{4}-\d{2}-\d{2}$/.test(entry.holiday_date || '')
        ? entry.holiday_date
        : today;
      const { holiday } = await createHoliday(userId, {
        holiday_date: hDate,
        name: entry.name || 'วันหยุด',
        holiday_type: entry.holiday_type || 'company',
        note: entry.note || null,
        source: 'chat',
      });
      createdHolidays.push(holiday);
    }

    const lines = createdHolidays.map((h, idx) => `${idx + 1}. ${formatHolidaySummaryLine(h)}`);
    return {
      intent: 'LOG_HOLIDAY',
      created_holidays: createdHolidays,
      answer_markdown: `บันทึกวันหยุดลงปฏิทินบัญชีของคุณเรียบร้อยแล้ว ${createdHolidays.length} วัน (แยกจากวันลาส่วนตัว):\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  if (parsed.intent === 'CANCEL_HOLIDAY') {
    const targets = Array.isArray(parsed.cancel_holidays) ? parsed.cancel_holidays : [];
    const deletedHolidays = [];
    for (const t of targets) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(t.holiday_date || '')) continue;
      const removed = await deleteHolidaysByDate(userId, t.holiday_date);
      deletedHolidays.push(...removed);
    }

    if (deletedHolidays.length === 0) {
      return {
        intent: 'CANCEL_HOLIDAY',
        deleted_holidays: [],
        answer_markdown: 'ไม่พบรายการวันหยุดในวันที่ระบุครับ',
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const lines = deletedHolidays.map((h, idx) => `${idx + 1}. ${formatHolidaySummaryLine(h)}`);
    return {
      intent: 'CANCEL_HOLIDAY',
      deleted_holidays: deletedHolidays,
      answer_markdown: `ยกเลิกวันหยุดเรียบร้อยแล้ว ${deletedHolidays.length} วัน:\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  if (parsed.intent === 'QUERY_HOLIDAY') {
    const startDate = parsed.query_filters?.start_date || `${today.slice(0, 7)}-01`;
    const endDate = parsed.query_filters?.end_date || null;
    const holidays = await listHolidays(userId, {
      start_date: startDate,
      end_date: endDate,
      limit: 100,
    });

    if (holidays.length === 0) {
      return {
        intent: 'QUERY_HOLIDAY',
        queried_holidays: [],
        answer_markdown: `ไม่พบรายการวันหยุดในช่วง ${startDate}${endDate ? ` ถึง ${endDate}` : ' เป็นต้นไป'} ครับ`,
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const lines = holidays.map((h, idx) => `${idx + 1}. ${formatHolidaySummaryLine(h)}`);
    return {
      intent: 'QUERY_HOLIDAY',
      queried_holidays: holidays,
      answer_markdown: `พบรายการวันหยุด ${holidays.length} วัน (${startDate}${endDate ? ` → ${endDate}` : ' เป็นต้นไป'}):\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  if (parsed.intent === 'LOG_WORK') {
    const rawItems = Array.isArray(parsed.log_items) ? parsed.log_items : [];
    if (rawItems.length === 0) {
      return {
        intent: 'LOG_WORK',
        created_items: [],
        created_item: null,
        category_created: false,
        categories_created: [],
        answer_markdown: 'ยังไม่พบรายละเอียดงานที่ชัดเจนพอจะบันทึกได้ ลองระบุชื่องานหรือรายละเอียดเพิ่มอีกนิดนะครับ',
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const createdItems = [];
    const createdCategories = [];

    for (const entry of rawItems) {
      const matchedProject = entry.project_slug ? await getProjectBySlug(userId, entry.project_slug) : null;
      const workDate = /^\d{4}-\d{2}-\d{2}$/.test(entry.work_date || '') ? entry.work_date : today;
      const startedDate = /^\d{4}-\d{2}-\d{2}$/.test(entry.started_date || '') ? entry.started_date : null;
      const { item, category_created } = await createWorkItem(userId, {
        project_id: matchedProject ? matchedProject.id : null,
        work_date: workDate,
        started_date: startedDate,
        source_type: 'manual',
        source_ref: `ai_chat:${crypto.randomUUID()}`,
        category_name: entry.category_name,
        title: entry.title,
        summary: entry.summary,
        status: ['done', 'in_progress', 'blocker'].includes(entry.status) ? entry.status : 'done',
      });
      createdItems.push({ ...item, category_created });
      if (category_created && !createdCategories.includes(item.category_name)) {
        createdCategories.push(item.category_name);
      }
    }

    const lines = createdItems.map(
      (it, idx) =>
        `${idx + 1}. **${it.title}** (${it.work_date}) — หมวดหมู่: \`${it.category_name}\`${
          it.category_created ? ' *(หัวข้อใหม่)*' : ''
        }${it.project_name ? ` • โปรเจกต์: ${it.project_name}` : ''}`
    );

    return {
      intent: 'LOG_WORK',
      created_items: createdItems,
      created_item: createdItems[0],
      category_created: createdCategories.length > 0,
      categories_created: createdCategories,
      answer_markdown: `บันทึกงานเรียบร้อยแล้ว ${createdItems.length} รายการ:\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  const appliedFilters = {
    start_date: parsed.query_filters?.start_date || null,
    end_date: parsed.query_filters?.end_date || null,
    project_slugs: parsed.query_filters?.project_slugs?.filter(Boolean) || [],
    categories: parsed.query_filters?.categories?.filter(Boolean) || [],
    keywords: parsed.query_filters?.keywords?.filter(Boolean) || [],
    output_style: parsed.query_filters?.output_style || 'default',
  };

  const matched = await listWorkItems(userId, {
    start_date: appliedFilters.start_date,
    end_date: appliedFilters.end_date,
    project_slugs: appliedFilters.project_slugs,
    categories: appliedFilters.categories,
    keywords: appliedFilters.keywords,
    prioritize_pinned: true,
    limit: 200,
  });

  if (matched.length === 0) {
    return {
      intent: 'QUERY',
      answer_markdown: 'ไม่พบรายการงานที่ตรงกับเงื่อนไขที่ค้นหาครับ ลองขยายช่วงเวลาหรือเปลี่ยนคำค้นหาดูได้นะครับ',
      applied_filters: appliedFilters,
      matched_count: 0,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  const compactItems = formatItemsForPrompt(matched, 150);
  const systemNames = extractSystemNames(matched);
  const userStyleBlock = buildUserStylePromptBlock(persona);
  const systemInstruction = buildChatQuerySystemInstruction({
    systemNames,
    outputStyle: appliedFilters.output_style || 'default',
    userStyleBlock,
  });

  const step2Prompt = [
    `คำถามของผู้ใช้: ${sanitizeText(message)}`,
    `พบข้อมูลทั้งหมด ${matched.length} รายการ (รายการที่ is_pinned = true คืองานสำคัญ):`,
    JSON.stringify(compactItems),
  ].join('\n\n');

  const { response: step2Res, usage: step2Usage } = await generateWithModels(
    client,
    primaryModels,
    {
      contents: step2Prompt,
      config: { systemInstruction },
    },
    { userId, feature: 'ai_chat', step: 'synthesize' }
  );

  return {
    intent: 'QUERY',
    answer_markdown: step2Res.text || 'ไม่สามารถสรุปคำตอบได้ในขณะนี้',
    applied_filters: appliedFilters,
    matched_count: matched.length,
    usage: aggregateUsageSummaries([step1Usage, step2Usage]),
  };
}

export async function listChatMessages(userId, limit = 100) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
  const { rows } = await query(
    `SELECT id, role, message, metadata_json, is_error, created_at
     FROM (
       SELECT id, role, message, metadata_json, is_error, created_at
       FROM ai_chat_messages
       WHERE user_id = $1
       ORDER BY id DESC
       LIMIT $2
     ) sub
     ORDER BY id ASC`,
    [Number(userId), safeLimit]
  );

  return rows.map((row) => {
    let data = null;
    if (row.metadata_json) {
      try {
        data = JSON.parse(row.metadata_json);
      } catch {
        data = null;
      }
    }
    return {
      id: row.id,
      role: row.role,
      text: row.message,
      data,
      error: Boolean(row.is_error),
      created_at: row.created_at,
    };
  });
}

export async function saveChatMessage(userId, { role, message, data = null, is_error = false }) {
  const metadataJson = data ? JSON.stringify(data) : null;
  const row = await queryOne(
    `INSERT INTO ai_chat_messages (user_id, role, message, metadata_json, is_error)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, created_at`,
    [Number(userId), role, String(message || ''), metadataJson, Boolean(is_error)]
  );

  return {
    id: Number(row.id),
    role,
    text: String(message || ''),
    data,
    error: Boolean(is_error),
    created_at: row.created_at,
  };
}

export async function clearChatMessages(userId) {
  await query('DELETE FROM ai_chat_messages WHERE user_id = $1', [Number(userId)]);
}

export async function previewUserAiStyle(
  userId,
  { ai_primary_model = null, ai_style_preset = 'default', ai_custom_instructions = '' } = {},
  { aiClient = null } = {}
) {
  const client = await getUserGeminiClient(userId, aiClient);
  const models = await resolveUserAiModels(userId, 'primary', {
    overrideModel: ai_primary_model || null,
  });
  const userStyleBlock = buildUserStylePromptBlock({
    ai_style_preset,
    ai_custom_instructions,
    ai_apply_to_commit_review: false,
  });

  const systemInstruction = [
    'คุณคือผู้ช่วยสรุปงานของ Worklog Hub ให้ตอบเป็นภาษาไทยสั้นๆ ประมาณ 3-5 บรรทัด เพื่อสาธิตสไตล์การตอบตามการตั้งค่าของผู้ใช้',
    userStyleBlock,
  ]
    .filter(Boolean)
    .join('\n\n');

  const samplePrompt = `ช่วยสรุปงานตัวอย่าง 2 รายการนี้ให้ดูหน่อย:
1. [Backend API] แก้บั๊ก timeout ตอนดึงรายงานประจำเดือน (เสร็จแล้ว)
2. [Mobile App] ปรับหน้าตั้งค่าบน iPhone ให้กดง่ายขึ้นและเพิ่มปุ่มทดสอบแจ้งเตือน (กำลังทดสอบ)`;

  const { response, modelUsed, usage } = await generateWithModels(
    client,
    models,
    {
      contents: samplePrompt,
      config: { systemInstruction, temperature: 0.3 },
    },
    { userId, feature: 'ai_style_preview', step: ai_style_preset || 'default' }
  );

  return {
    preview_text: (response.text || '').trim(),
    model_used: modelUsed,
    usage,
  };
}
