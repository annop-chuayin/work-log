# Worklog Hub (v2 — Multi-User Edition)

**Self-Hosted Multi-User Worklog, AI Engineering Assistant, AI Gateway, In-App Scheduler & Commit Risk Review Hub**  
ระบบรวมประวัติการทำงานประจำวันทั้งจาก **Git Repositories**, **งาน Non-Code** และ **วันลา** แบบ **Multi-User แยกข้อมูลส่วนตัว 100%** ขับเคลื่อนด้วย **Fastify 5 + PostgreSQL + React/Vite/Tailwind + Gemini AI (BYOK)** ออกแบบให้ใช้งานลื่นไหลทั้งบน **iPhone (PWA)** และ **Desktop** พร้อม **หน้าตั้งค่าแยกตามหมวดหมู่**, **In-App Automation Scheduler**, **Generic Loki Log Monitors**, **AI Gateway**, **วิเคราะห์ความเสี่ยงราย Commit** และ **Kubernetes (K3s) Production Manifests**

---

## ฟีเจอร์หลัก

### 1. Multi-User Architecture, Session Security & BYOK
* **แยกข้อมูลส่วนตัวเต็มรูปแบบ (Strict Isolation):** ทุกโปรเจกต์, หัวข้องาน, Git Repository, รายการงาน, วันลา, ประวัติ AI Chat, AI Usage, การตั้งค่าอัตโนมัติ, Notification และ Webhook Key ถูกผูกและแยกสิทธิ์ตาม `user_id` ใน PostgreSQL
* **BYOK Personal Gemini API Key:** ผู้ใช้แต่ละคนกรอก **Gemini API Key ส่วนตัว** ในหน้าตั้งค่าบัญชี (เข้ารหัสด้วย `AES-256-GCM` และไม่มีการใช้คีย์ส่วนกลางปนกัน)
* **Sliding Idle Session & Device Management:** ระบบ Session แบบ Sliding TTL (ค่าเริ่มต้น 7 วัน / `SESSION_TTL_HOURS=168`) พร้อมหน้าจัดการอุปกรณ์ที่ล็อกอินอยู่ (ดูรายการอุปกรณ์, เตะออกทีละเครื่อง หรือออกจากระบบทุกเครื่องอื่น) และปุ่มออกจากระบบพร้อมกล่องยืนยันในหน้าตั้งค่าบัญชี
* **Onboarding & Quick Guide (iPhone/PWA-First):**
  * การ์ด **4-Step Onboarding Checklist** บนหน้า Dashboard ติดตามสถานะอัตโนมัติ (ตั้งค่า Gemini Key, สร้างโปรเจกต์แรก, เชื่อม Git/บันทึกงานแรก และติดตั้ง PWA Push พร้อมคำแนะนำสำหรับ Safari บน iPhone)
  * ปุ่ม **`? คู่มือ`** ฉบับย่อบนแถบด้านบน แบ่ง 4 หมวดใช้งานด่วน และปุ่ม **Quick Prompt Chips** ใน AI Chat

### 2. Unified Worklog Timeline (Git + Non-Code) & Smart Auto-Sync
* **เชื่อมต่อ Git หลายโปรเจกต์จากหน้าเว็บ:** รองรับ Public/None, HTTPS Token (GitHub/GitLab), HTTPS Username/Password (เว็บ Git ภายใน), SSH Password และ SSH Key พร้อมปุ่ม **Test Connection**, **Sync ราย Repo** และ **Sync All**
* **Smart Auto-Sync:** ตรวจสอบการเปลี่ยนแปลงด้วย `git ls-remote` ก่อนดึงข้อมูลจริง เพื่อลดภาระเครือข่ายและดิสก์ รองรับทั้ง **Background Auto-Sync Scheduler** และ **Sync-on-Focus** เมื่อกลับมาเปิดหน้าเว็บ
* **กรองเฉพาะงานของคุณและกันซ้ำอัตโนมัติ:** ดึง Commit ตาม `Author Emails` (`--author`) ทำให้สมาชิกหลายคนเชื่อม Repository เดียวกันได้โดยข้อมูลไม่ปนกัน, ตัด Merge Commit (`--no-merges`), เก็บวัน-เวลา (`work_date`, `work_time`, `started_date`) และกันซ้ำด้วย `UNIQUE(user_id, source_ref)`
* **จัดการงาน Non-Code & หัวข้องาน (`categories`):** เพิ่ม/แก้ไขงานประชุมหรือหน้างาน, ปักหมุดงานสำคัญ, สลับสถานะ (`Done` / `In Progress` / `Blocker`), และรวมหัวข้อที่คล้ายกัน (Merge Categories) ผ่าน Transaction

### 3. Leave Tracking (ระบบบันทึกวันลา)
* **บันทึกและยกเลิกวันลาผ่าน AI Chat หรือหน้าเว็บ:** พิมพ์สั่งภาษาธรรมชาติใน AI Chat ได้ทันที (เช่น ลากิจ/ลาป่วย/ลาพักร้อน เต็มวัน ครึ่งวัน หรือระบุช่วงเวลา) พร้อมเก็บแยกตาม `user_id` ในตาราง `user_leaves`
* **แสดงผลร่วมกับงานอย่างเป็นระเบียบ:**
  * แสดงบน **ปฏิทินการทำงาน (Work Calendar)** และ **ภาพรวมรายสัปดาห์ + รูป PNG** โดยแสดงเฉพาะประเภทและช่วงเวลา (ไม่เปิดเผยหมายเหตุส่วนตัว `note`) พร้อมปุ่มสลับซ่อน/แสดงป้ายวันลา
  * เรียงลำดับรายการงานและวันลาตามเวลาจริง (เช้าไปเย็น) ในรายงาน ปฏิทิน และ AI Chat

### 4. AI Worklog Assistant, Personal AI Persona & Admin Model Policy
* **Multi-Intent AI Chat พร้อมประวัติแชต (`ai_chat_messages`):**
  * **โหมดบันทึกงาน (`LOG_WORK`):** พิมพ์เล่าภาษาธรรมชาติได้ทันที รองรับหลายงานในข้อความเดียว แกะ `started_date` อัตโนมัติ เลือกหัวข้อเดิมก่อนเสมอ พร้อม Action Card แก้ไขหรือ Undo ด่วน
  * **โหมดบันทึก/ยกเลิกวันลา (`LOG_LEAVE` / `CANCEL_LEAVE`):** จัดการวันลาผ่านแชตได้โดยตรง
  * **โหมดถามสรุปย้อนหลัง (`QUERY`):** 2-Step Parameterized Query แปลงคำถามเป็นตัวกรองไปดึงข้อมูลจริงจาก PostgreSQL แล้วเรียบเรียงคำตอบโดยไม่แต่งชื่อระบบเอง
* **ปุ่มสรุปรายงาน 3 โทน:** สรุปตามตัวกรองปัจจุบันในโทน **Executive**, **Technical** หรือ **LINE** พร้อมปุ่ม Copy
* **ตั้งค่าโมเดล AI & สไตล์การตอบรายบุคคล (AI Preferences):**
  * ผู้ใช้เลือก **โมเดลหลัก** (Chat / สรุปงาน / ตรวจ Commit / สรุปรายสัปดาห์) และ **โมเดลเบา** (แยกหมวดหมู่ / เกลาข้อความ) ได้เอง หรือใช้ **Auto**
  * ปรับสไตล์ด้วย **Preset 5 แบบ** (*สมดุล*, *กระชับเป็นข้อๆ*, *ทางการ/ส่งรายงาน*, *เป็นกันเอง*, *สายเทคนิค*) และพิมพ์ **คำสั่งเพิ่มเติม / ข้อห้ามส่วนตัว** ผ่าน **Layered Prompt** (ไม่กระทบ JSON Schema) พร้อมปุ่ม **ทดสอบสไตล์การตอบ**
* **Admin Model Policy (`system_settings`):** ผู้ดูแลระบบสามารถเปิด/ปิดรุ่นโมเดลที่อนุญาต (Allowlist), เพิ่ม Custom Model ID ใหม่เองได้โดยไม่ต้องแก้โค้ด, กำหนดโมเดลเริ่มต้น (Auto) และจำกัดความยาวคำสั่ง AI ของผู้ใช้

### 5. AI Usage Analytics & Personal AI Gateway
* **ติดตามการใช้งาน AI รายบุคคล (`AI Usage`):** สรุปจำนวน Request, Prompt/Output/Thoughts/Cached Tokens และประมาณการค่าใช้จ่าย (USD / THB) แยกตามฟีเจอร์, โมเดล และรายวัน
* **AI Gateway Keys (`wl_gw_...`):** ออกคีย์ให้สคริปต์หรือบอทภายนอกเรียกใช้งาน Gemini ผ่าน Worklog Hub (`/api/ai-gateway/v1beta/models/:model:generateContent`) โดยใช้ Personal Gemini Key ของเจ้าของคีย์, รองรับการตั้งเพดานงบรายเดือน (`monthly_budget_usd`) และมีตัวอย่างโค้ด `Node.js`, `Python`, `cURL` พร้อมคัดลอก

### 6. On-Demand AI Commit Risk Review
* **กดวิเคราะห์ความเสี่ยงราย Commit (`LOW` / `MEDIUM` / `HIGH` / `CRITICAL`):** ดึง `git diff` จาก Bare Cache มาวิเคราะห์ Logic, Security, Breaking Changes, Performance และ Deploy Impact เก็บแคชใน `commit_risk_reviews`
* **Anti-Hallucination Guardrails:** แนบ 5 Commit ก่อนหน้า + เวอร์ชัน Runtime/Package จริง (`package.json`, `Dockerfile`) เพื่อลดคำเตือนหลอก พร้อมเช็กลิสต์ก่อน Deploy แบบติ๊กได้, ปุ่ม **Copy Markdown** และ **ส่งเข้า Telegram**

### 7. Analytics, Activity Heatmap, Hybrid Calendar & Weekly PNG Export
* **KPI & Activity Heatmap:** แสดงสัดส่วน Git vs Non-Code, Active Days, งานสำคัญ/Blocker และ Heatmap รายวันสไตล์ GitHub
* **ปฏิทินการทำงานแบบ Hybrid (Option C):** แสดงช่วงงานต่อเนื่องตาม `started_date` จริง พร้อมโหมด **Smart Auto-Span** (นับต่อจากงานล่าสุด ข้ามเสาร์-อาทิตย์ สูงสุด 7 วันทำการ) และแสดงวันลาร่วมในปฏิทิน
* **Weekly Overview & PNG Export:** สรุปงานรายสัปดาห์แบบภาพรวมพร้อมป้ายวันลา ให้ AI เกลาข้อความ (Polished Report) และส่งออกเป็นรูปภาพ **PNG** สำหรับส่งต่อในแชตกลุ่มได้ทันที

### 8. Per-Topic Settings, In-App Scheduler, Generic Loki Monitors & PWA Push
* **หน้าตั้งค่าแยกตามหมวดหมู่ (Full-Page Settings):** แบ่งชัดเจนระหว่าง **ตั้งค่าส่วนตัว** (บัญชีและความปลอดภัย, โมเดลและสไตล์ AI, ระบบอัตโนมัติ & สรุปรายสัปดาห์, Webhook Keys, AI Gateway Keys) และ **ผู้ดูแลระบบ** (จัดการผู้ใช้, นโยบายโมเดล AI, Loki Log Monitors)
* **In-App Automation Scheduler (60s Tick, `Asia/Bangkok`):** ทำงานอัตโนมัติในตัวแอป ไม่ต้องตั้ง K3s `CronJob` แยก:
  * **สรุปรายสัปดาห์รายบุคคล (`user_automation_settings`):** ผู้ใช้แต่ละคนเปิด/ปิด เลือกวัน-เวลาส่งสรุปรายสัปดาห์ และกำหนดช่วงเวลาทำงานเองได้ พร้อมปุ่ม **ทดสอบส่งตอนนี้**
  * **Generic Loki Log Monitors (`log_monitors` — Admin):** ตั้งค่าการเชื่อมต่อ Loki พร้อมปุ่ม **ทดสอบการเชื่อมต่อ**, เพิ่ม/แก้ไข/ลบ Monitor ด้วย LogQL Query เองได้ตามต้องการ (รองรับ Preset `app_php`, `os_linux`, `generic` และ Grafana enrichment), กำหนดเวลาและผู้รับแจ้งเตือน พร้อมปุ่ม **รันทันที**
* **Per-User Webhook Keys (`wl_wh_...`):** ผู้ใช้แต่ละคนออก Webhook Key ส่วนตัวเพื่อรับแจ้งเตือนจาก CI/CD, Cronjob, Backup Script หรือ Grafana Alert (`POST /api/webhooks/notify`, `POST /api/webhooks/grafana`) พร้อมปุ่ม **ทดสอบส่งแจ้งเตือน** และตัวอย่าง `cURL`, `Node.js`, `Python`, `Grafana`
* **Runtime-Configurable PWA Push (FCM) & Telegram:** ตั้งค่า Firebase Web Config ผ่าน `FIREBASE_WEB_CONFIG_JSON` + `FIREBASE_VAPID_PUBLIC_KEY` (โหลดผ่าน `GET /api/notifications/fcm-web-config` โดยไม่ฝังค่าส่วนตัวในโค้ด) เพื่อแจ้งเตือนเข้ามือถือ iPhone/Android (PWA), Desktop Browser และ Telegram

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | Node.js (ESM), Fastify 5, PostgreSQL (`pg`), Zod 4 |
| **AI & Messaging** | `@google/genai`, `firebase-admin` (FCM), Telegram Bot API |
| **Frontend** | React 18, Vite 5, TypeScript, Tailwind CSS, Lucide Icons, PWA (`sw.js`) |
| **Container & Infra** | Multi-stage Docker (`node:26-bookworm-slim`), Docker Compose, Kubernetes (K3s) |

---

## โครงสร้างโปรเจกต์

```text
work-log/
├── Dockerfile                  # Multi-stage build (Frontend + Backend ใน Container เดียว)
├── docker-compose.yml          # รันแบบ self-hosted พร้อม PostgreSQL และ Git Cache Volume
├── .env.example                # ตัวอย่างตัวแปรระบบทั้งหมด (พร้อมใช้งานแบบ Open-Source)
├── backend/
│   ├── src/
│   │   ├── app.js              # Fastify setup, Auth middleware, SPA static serving
│   │   ├── server.js           # Entry point + Auto-Sync & In-App Automation Schedulers
│   │   ├── config/env.js       # โหลดและตรวจสอบ Environment Variables
│   │   ├── db/index.js         # PostgreSQL schema + auto-migrations + initial admin seed
│   │   ├── jobs/               # CLI jobs (weeklyDigest.js, dailyEqmLokiSummary.js, dailyOsLokiSummary.js, dailyLogNote.js)
│   │   ├── routes/             # auth, users, settings, projects, categories, repositories, workItems, leaves, ai, aiGateway, analytics, notifications, webhooks, health
│   │   ├── services/           # user, settings, automationScheduler, autoSyncScheduler, logMonitorRunner, aiPolicy, ai, aiPrompts, aiGateway, aiUsage, gitSync, analytics, commitRisk, leave, weeklyDigest, weeklyPolish, eqmLokiSummary, osLokiSummary, grafanaLokiEnrichment, notification, webhook, auth
│   │   └── utils/              # crypto.js (AES-256-GCM), sanitize.js
│   └── test/                   # e2e.test.js, eqmLokiSummary.test.js, osLokiSummary.test.js, grafanaLokiEnrichment.test.js
├── frontend/
│   ├── public/                 # manifest.webmanifest, sw.js, PWA icons
│   └── src/
│       ├── api/client.ts       # Typed API client
│       ├── lib/firebase.ts     # Runtime-loaded FCM web push client
│       ├── components/         # AccountSettingsModal, AiPreferencesTab, AutomationSettingsTab, LokiMonitorsTab, AdminAiPolicySection, GatewayKeysModal, OnboardingChecklist, QuickGuideModal, FilterBar, WorkItemCard, WorkItemModal, AiChatPanel, AiSummaryModal, CommitRiskModal, ActivityHeatmap, WorkCalendarView, WeeklyOverviewView, NotificationDrawer
│       └── pages/              # DashboardPage, AnalyticsPage, AiUsagePage, RepositoriesPage, ProjectsPage, LoginPage
└── kubernetes/                 # postgres.yaml, pvc.yaml, deployment.yaml, service.yaml, networkpolicy.yaml, cronjob-*.yaml (optional/legacy), create-secret.sh, update-versioned.sh
```

---

## การตั้งค่าตัวแปรระบบ (`.env`)

คัดลอกไฟล์ `.env.example` เป็น `.env` แล้วกำหนดค่าสำคัญ:

| ตัวแปร | จำเป็น | คำอธิบาย |
| :--- | :---: | :--- |
| `DATABASE_URL` | ใช่ | PostgreSQL Connection String เช่น `postgresql://worklog:pass@localhost:5432/worklog_hub` |
| `APP_ENCRYPTION_KEY` | ใช่ | คีย์ 64-char hex (`openssl rand -hex 32`) สำหรับเข้ารหัส Gemini Key และ Git Credentials ด้วย AES-256-GCM |
| `AUTH_USERNAME` / `AUTH_PASSWORD` | ใช่ | บัญชี Admin เริ่มต้น (ใช้สร้างครั้งเดียวเมื่อตาราง `users` ยังว่างอยู่) |
| `AUTH_SECRET` | แนะนำ | คีย์สำหรับเซ็น Signed HttpOnly Session Cookie |
| `SESSION_TTL_HOURS` | ไม่บังคับ | อายุ Sliding Idle Session เป็นชั่วโมง (ค่าเริ่มต้น `168` = 7 วัน) |
| `GEMINI_MODEL` / `GEMINI_LITE_MODEL` | ไม่บังคับ | โมเดลหลักและโมเดลเบาเริ่มต้นของระบบ (Admin ปรับแต่งเพิ่มเติมได้จากหน้าเว็บ) |
| `USD_TO_THB_RATE` | ไม่บังคับ | อัตราแลกเปลี่ยนสำหรับแสดงค่าใช้จ่าย AI เป็นเงินบาท (ค่าเริ่มต้น `35`) |
| `NOTIFY_CHANNELS` | ไม่บังคับ | ช่องทางแจ้งเตือน เช่น `fcm` หรือ `fcm,telegram` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | ไม่บังคับ | Service Account JSON สำหรับส่ง FCM Push Notification จากฝั่ง Backend |
| `FIREBASE_WEB_CONFIG_JSON` / `FIREBASE_VAPID_PUBLIC_KEY` | ไม่บังคับ | Firebase Web Config JSON และ VAPID Public Key สำหรับเปิดใช้งาน Web/PWA Push ฝั่ง Frontend (หากไม่ตั้งค่า ระบบจะปิด Push โดยอัตโนมัติ) |
| `TELEGRAM_BOT_TOKEN` | ไม่บังคับ | สำหรับส่งแจ้งเตือน/ผลวิเคราะห์ Commit เข้า Telegram |
| `LOKI_BASE_URL` / `LOKI_TARGET_USERNAME` | ไม่บังคับ | ค่าเริ่มต้นของ Loki (แนะนำให้ตั้งค่าและจัดการผ่านหน้า **ตั้งค่า → Loki Monitors** แทน) |
| `COOKIE_SECURE` | ไม่บังคับ | ตั้ง `false` เมื่อใช้ HTTP ภายใน LAN และตั้ง `true` เมื่อใช้งานหลัง HTTPS |

---

## วิธีเริ่มต้นใช้งาน

### 1. รันด้วย Docker Compose (แนะนำสำหรับ Self-Hosted)
```bash
cp .env.example .env
# แก้ไขค่าใน .env (สร้าง key ด้วย: openssl rand -hex 32)
docker compose up -d --build
```
เปิดเบราว์เซอร์ไปที่ `http://localhost:3001` แล้วล็อกอินด้วยบัญชี Admin จากนั้นเปิดหน้า **ตั้งค่า** (มุมขวาบน) เพื่อกรอก **Personal Gemini API Key**, เปิด **สรุปรายสัปดาห์อัตโนมัติ** และตั้งค่า **Loki Monitors** (ถ้าใช้งาน)

### 2. รันแบบ Development บนเครื่อง
```bash
cp .env.example .env

# Terminal 1: Backend (Port 3001)
cd backend && npm install && npm run dev

# Terminal 2: Frontend (Port 5173, proxy /api -> 3001)
cd frontend && npm install && npm run dev
```

### 3. Deploy บน Kubernetes (K3s)
ไฟล์ในโฟลเดอร์ `kubernetes/` ตั้งค่า Production Hardening ไว้แล้ว (`readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `drop: ALL`, และ Egress `NetworkPolicy`):

```bash
# 1. สร้าง/อัปเดต Secret จากไฟล์ .env
./kubernetes/create-secret.sh

# 2. Apply PostgreSQL, PVC, Deployment, Service และ NetworkPolicy
kubectl apply -f kubernetes/postgres.yaml
kubectl apply -f kubernetes/pvc.yaml
kubectl apply -f kubernetes/deployment.yaml
kubectl apply -f kubernetes/service.yaml
kubectl apply -f kubernetes/networkpolicy.yaml

# 3. อัปเดตเวอร์ชันครั้งถัดไป (Build + Import เข้า k3s + Rolling Update)
sudo -v && bash kubernetes/update-versioned.sh
```
> **หมายเหตุ:** ระบบ **In-App Automation Scheduler** ทำงานในตัว Deployment โดยตรงแล้ว ไม่จำเป็นต้อง apply ไฟล์ `kubernetes/cronjob-*.yaml` เพิ่มเติม (ไฟล์ดังกล่าวเก็บไว้เป็นทางเลือกแบบ Legacy เท่านั้น หากเคย apply ไว้ก่อนหน้า แนะนำให้ suspend เพื่อป้องกันการแจ้งเตือนซ้ำ)

---

## คำสั่งทดสอบและงานเบื้องหลัง

```bash
# รัน Automated Integration & Unit Tests
cd backend && npm test

# ทดสอบรัน Weekly Digest ผ่าน CLI ให้ผู้ใช้ทุกคนที่มี Gemini Key
cd backend && npm run digest:weekly
```

---

## ภาพรวม API Endpoints หลัก

| กลุ่ม | Endpoints |
| :--- | :--- |
| **Auth & Health** | `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| **Profile, Sessions & Admin** | `GET/PATCH /api/profile`, `PATCH /api/profile/ai-preferences`, `POST /api/profile/change-password`, `GET/DELETE /api/profile/sessions/:id`, `POST /api/profile/sessions/revoke-others`, `GET /api/ai/policy`, `POST /api/ai/style-preview`, `GET/PUT /api/admin/ai-policy`, `GET/POST/PATCH/DELETE /api/admin/users` |
| **Automation & Loki Monitors** | `GET/PUT /api/settings/automation`, `POST /api/settings/automation/weekly-digest/run`, `GET/PUT /api/settings/integrations/loki`, `POST /api/settings/integrations/loki/test`, `GET/POST/PUT/DELETE /api/settings/log-monitors/:id`, `POST /api/settings/log-monitors/:id/run` |
| **Projects & Categories** | `GET/POST /api/projects`, `PATCH/DELETE /api/projects/:id`, `GET/POST /api/categories`, `PATCH/DELETE /api/categories/:id`, `POST /api/categories/merge` |
| **Git Repositories** | `GET/POST /api/repositories`, `PATCH/DELETE /api/repositories/:id`, `POST /api/repositories/test-connection`, `POST /api/repositories/:id/sync`, `POST /api/repositories/sync-all` |
| **Work Items, Leaves & Risk Review** | `GET/POST /api/work-items`, `PATCH/DELETE /api/work-items/:id`, `GET/POST/PATCH/DELETE /api/leaves/:id`, `GET /api/work-items/:id/risk-review`, `POST /api/work-items/:id/analyze-risk`, `PATCH /api/work-items/:id/risk-review/checklist`, `POST /api/work-items/:id/risk-review/telegram` |
| **AI, Usage & Gateway** | `POST /api/ai/summarize`, `POST /api/ai/chat`, `GET/DELETE /api/ai/chat/history`, `GET/DELETE /api/ai/usage`, `GET/POST/PATCH/DELETE /api/ai-gateway/keys`, `POST /api/ai-gateway/v1beta/models/:model:generateContent` |
| **Analytics & Calendar** | `GET /api/analytics/overview`, `GET /api/analytics/calendar`, `GET/POST/PATCH/DELETE /api/analytics/weekly/polish` |
| **Notifications & Webhooks** | `GET /api/notifications/fcm-web-config`, `GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`, `DELETE /api/notifications/:id`, `POST /api/notifications/delete-batch`, `POST/DELETE /api/notifications/fcm-token`, `POST /api/notifications/test`, `GET/POST/PATCH/DELETE /api/profile/webhook-keys`, `POST /api/profile/webhook-keys/test`, `POST /api/webhooks/notify`, `POST /api/webhooks/grafana` |
