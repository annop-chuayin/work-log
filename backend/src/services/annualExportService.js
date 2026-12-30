import { query } from '../db/index.js';

function getQuarter(dateStr) {
  const m = Number(String(dateStr || '').slice(5, 7));
  if (m >= 1 && m <= 3) return 'Q1';
  if (m >= 4 && m <= 6) return 'Q2';
  if (m >= 7 && m <= 9) return 'Q3';
  return 'Q4';
}

function normalizeYear(rawYear) {
  const n = Number(rawYear);
  if (Number.isInteger(n) && n >= 2000 && n <= 2100) return n;
  return new Date().getFullYear();
}

function buildExecutivePrompt(year) {
  return `> **คำสั่งสำหรับ AI Pro (คัดลอกทั้งไฟล์นี้ไปวางในแชทได้เลย)**
> คุณคือผู้เชี่ยวชาญด้านการสรุปผลงานระดับผู้บริหาร (Executive Communications)
> จากข้อมูลการทำงานจริงตลอดปี ${year} ด้านล่างนี้ กรุณาช่วยจัดทำ **"สรุปผลงานประจำปี ${year} สำหรับนำเสนอฝ่ายบริหาร"** เป็นภาษาไทยที่อ่านง่าย กระชับ คมชัด และแปลศัพท์เทคนิคเป็นผลลัพธ์ทางธุรกิจ โดยจัดโครงสร้าง 3 ชั้นดังนี้:
>
> 1. **Executive Snapshot (ภาพรวมหน้าเดียว / อ่านจบใน 1 นาที)**
>    - ใช้ตัวเลข KPI จริงจากข้อมูลด้านล่าง (ห้ามแต่งตัวเลขเพิ่ม)
>    - **Top 5 ผลงานเด่นระดับธุรกิจ (Flagship Wins)** เล่าด้วยสูตร: *ปัญหาเดิม → สิ่งที่ทำ → ผลลัพธ์ที่ได้* (ให้น้ำหนักพิเศษกับรายการที่มีเครื่องหมาย 📌 ปักหมุด)
> 2. **สรุปผลงานแยกตามโปรเจกต์ (ไม่แยกตามวัน)**
>    - โปรเจกต์ละ 3–5 bullet เน้นผลลัพธ์สำคัญที่ทำให้ระบบหรือทีมทำงานดีขึ้น
>    - งานแก้ไขบั๊กเล็กน้อยหรืองานดูแลระบบต่อเนื่องให้รวบเป็นตัวเลขรวมแทนการไล่ทีละข้อ
> 3. **ภาพรวมรายไตรมาส (Q1–Q4) และข้อเสนอแนะสำหรับปี ${year + 1}**
>    - สรุปไตรมาสละ 2–3 บรรทัด + แนวทางต่อยอดปีหน้า 3–4 ข้อ

---
`;
}

function buildMarkdownReport({ year, projectFilterName, kpis, byProject, byCategory, byQuarter, items, includePrompt }) {
  const lines = [];
  if (includePrompt) {
    lines.push(buildExecutivePrompt(year));
  }

  lines.push(`# รายงานข้อมูลดิบการทำงานประจำปี ${year}`);
  if (projectFilterName) {
    lines.push(`**ขอบเขตโปรเจกต์:** ${projectFilterName}`);
  }
  lines.push(`**ช่วงวันที่:** ${year}-01-01 ถึง ${year}-12-31`);
  lines.push(`**ส่งออกเมื่อ:** ${new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`);
  lines.push('');

  lines.push('## 1. สถิติภาพรวมจริง (Real KPIs)');
  lines.push('| ตัวชี้วัด | จำนวน |');
  lines.push('| --- | ---: |');
  lines.push(`| รายการงานทั้งหมด | ${kpis.total_items} |`);
  lines.push(`| งานสำคัญที่ปักหมุด (📌) | ${kpis.pinned_count} |`);
  lines.push(`| จาก Git Commit | ${kpis.git_count} |`);
  lines.push(`| บันทึกเอง (Manual) | ${kpis.manual_count} |`);
  lines.push(`| วันที่มีผลงาน (Active Days) | ${kpis.active_days} |`);
  lines.push(`| จำนวนโปรเจกต์ | ${byProject.length} |`);
  lines.push(`| งานที่ติด Blocker | ${kpis.blocker_count} |`);
  lines.push('');

  lines.push('## 2. สรุปตามไตรมาส (Q1–Q4)');
  lines.push('| ไตรมาส | จำนวนงาน | วันที่มีผลงาน |');
  lines.push('| --- | ---: | ---: |');
  for (const q of byQuarter) {
    lines.push(`| ${q.quarter} | ${q.count} | ${q.active_days} |`);
  }
  lines.push('');

  lines.push('## 3. สัดส่วนตามประเภทงาน (Categories)');
  lines.push('| ประเภท | จำนวน | สัดส่วน |');
  lines.push('| --- | ---: | ---: |');
  for (const c of byCategory) {
    lines.push(`| ${c.name} | ${c.count} | ${c.pct}% |`);
  }
  lines.push('');

  lines.push('## 4. รายละเอียดงานแยกตามโปรเจกต์');
  if (items.length === 0) {
    lines.push(`_ไม่พบรายการงานในปี ${year}_`);
  } else {
    const groupedByProject = new Map();
    for (const item of items) {
      const pName = item.project_name || 'General (ไม่ระบุโปรเจกต์)';
      if (!groupedByProject.has(pName)) groupedByProject.set(pName, []);
      groupedByProject.get(pName).push(item);
    }

    for (const projStat of byProject) {
      const pName = projStat.name;
      const pItems = groupedByProject.get(pName) || [];
      lines.push('');
      lines.push(`### ${pName} (${projStat.count} รายการ • ${projStat.pct}% • 📌 ${projStat.pinned_count})`);

      const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];
      for (const q of quarters) {
        const qItems = pItems.filter((it) => getQuarter(it.work_date) === q);
        if (qItems.length === 0) continue;

        lines.push(`#### ${q} (${qItems.length} รายการ)`);
        // Sort pinned items first, then chronological
        qItems.sort((a, b) => {
          if (Boolean(a.is_pinned) !== Boolean(b.is_pinned)) return a.is_pinned ? -1 : 1;
          return String(a.work_date || '').localeCompare(String(b.work_date || ''));
        });

        for (const it of qItems) {
          const pin = it.is_pinned ? '📌 ' : '';
          const statusTag = it.status && it.status !== 'done' ? ` | ${it.status}` : '';
          const cat = it.category_name || 'general';
          const cleanTitle = String(it.title || '').replace(/\s+/g, ' ').trim();
          const cleanSummary = it.summary
            ? String(it.summary).replace(/\s+/g, ' ').trim()
            : '';
          const summaryPart = cleanSummary && cleanSummary !== cleanTitle ? ` — ${cleanSummary}` : '';
          lines.push(`- ${pin}[${it.work_date}] (${cat}${statusTag}) ${cleanTitle}${summaryPart}`);
        }
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

export async function exportAnnualWorkData(
  userId,
  { year = new Date().getFullYear(), projectId = null, format = 'markdown', includePrompt = true } = {}
) {
  const targetYear = normalizeYear(year);
  const startDate = `${targetYear}-01-01`;
  const endDate = `${targetYear}-12-31`;

  const params = [Number(userId), startDate, endDate];
  let projectClause = '';
  if (projectId && Number(projectId) > 0) {
    params.push(Number(projectId));
    projectClause = `AND wi.project_id = $${params.length}`;
  }

  const { rows: items } = await query(
    `SELECT wi.id,
            wi.work_date,
            wi.started_date,
            wi.work_time,
            wi.source_type,
            wi.title,
            wi.summary,
            wi.status,
            wi.is_pinned,
            p.id AS project_id,
            p.name AS project_name,
            c.name AS category_name
     FROM work_items wi
     LEFT JOIN projects p ON p.id = wi.project_id
     LEFT JOIN categories c ON c.id = wi.category_id
     WHERE wi.user_id = $1
       AND wi.work_date >= $2
       AND wi.work_date <= $3
       ${projectClause}
     ORDER BY COALESCE(p.name, 'General'), wi.work_date ASC, wi.work_time ASC NULLS LAST, wi.id ASC`,
    params
  );

  const totalItems = items.length;
  const activeDaySet = new Set();
  let gitCount = 0;
  let manualCount = 0;
  let pinnedCount = 0;
  let blockerCount = 0;

  const projectMap = new Map();
  const categoryMap = new Map();
  const quarterMap = new Map([
    ['Q1', { quarter: 'Q1', count: 0, days: new Set() }],
    ['Q2', { quarter: 'Q2', count: 0, days: new Set() }],
    ['Q3', { quarter: 'Q3', count: 0, days: new Set() }],
    ['Q4', { quarter: 'Q4', count: 0, days: new Set() }],
  ]);

  for (const it of items) {
    if (it.work_date) activeDaySet.add(it.work_date);
    if (it.source_type === 'git') gitCount += 1;
    else manualCount += 1;
    if (it.is_pinned) pinnedCount += 1;
    if (it.status === 'blocker') blockerCount += 1;

    const pName = it.project_name || 'General (ไม่ระบุโปรเจกต์)';
    if (!projectMap.has(pName)) {
      projectMap.set(pName, { name: pName, count: 0, pinned_count: 0 });
    }
    const pEntry = projectMap.get(pName);
    pEntry.count += 1;
    if (it.is_pinned) pEntry.pinned_count += 1;

    const cName = it.category_name || 'general';
    categoryMap.set(cName, (categoryMap.get(cName) || 0) + 1);

    const qEntry = quarterMap.get(getQuarter(it.work_date));
    if (qEntry) {
      qEntry.count += 1;
      if (it.work_date) qEntry.days.add(it.work_date);
    }
  }

  const byProject = Array.from(projectMap.values())
    .sort((a, b) => b.count - a.count)
    .map((p) => ({
      ...p,
      pct: totalItems > 0 ? Math.round((p.count / totalItems) * 100) : 0,
    }));

  const byCategory = Array.from(categoryMap.entries())
    .map(([name, count]) => ({
      name,
      count,
      pct: totalItems > 0 ? Math.round((count / totalItems) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const byQuarter = Array.from(quarterMap.values()).map((q) => ({
    quarter: q.quarter,
    count: q.count,
    active_days: q.days.size,
  }));

  const kpis = {
    total_items: totalItems,
    git_count: gitCount,
    manual_count: manualCount,
    pinned_count: pinnedCount,
    blocker_count: blockerCount,
    active_days: activeDaySet.size,
  };

  const projectFilterName =
    projectId && Number(projectId) > 0 && byProject.length > 0 ? byProject[0].name : null;

  const safeFormat = String(format || 'markdown').toLowerCase() === 'json' ? 'json' : 'markdown';
  const slugSuffix = projectId && Number(projectId) > 0 ? `-project-${Number(projectId)}` : '';

  if (safeFormat === 'json') {
    const payload = {
      year: targetYear,
      range: { start_date: startDate, end_date: endDate },
      exported_at: new Date().toISOString(),
      project_filter: projectFilterName,
      kpis,
      by_quarter: byQuarter,
      by_project: byProject,
      by_category: byCategory,
      items: items.map((it) => ({
        date: it.work_date,
        quarter: getQuarter(it.work_date),
        project: it.project_name || 'General',
        category: it.category_name || 'general',
        source: it.source_type,
        status: it.status,
        is_pinned: Boolean(it.is_pinned),
        title: it.title,
        summary: it.summary || null,
      })),
    };
    return {
      filename: `worklog-annual-${targetYear}${slugSuffix}.json`,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(payload, null, 2),
      item_count: totalItems,
    };
  }

  return {
    filename: `worklog-annual-${targetYear}${slugSuffix}.md`,
    contentType: 'text/markdown; charset=utf-8',
    content: buildMarkdownReport({
      year: targetYear,
      projectFilterName,
      kpis,
      byProject,
      byCategory,
      byQuarter,
      items,
      includePrompt: Boolean(includePrompt),
    }),
    item_count: totalItems,
  };
}
