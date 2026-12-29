import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../backend/src/settings/env-config.js';
import { createDatabase } from '../../backend/src/database/index.js';

function esc(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

const env = loadEnv();
const db = createDatabase(env.DB_PATH, true);
const backup = db.exportBackup();
const sessions = db.handover.listSessions(200);
const unansweredPdpa = db.analytics.listPdpaUnansweredLogs(200);
db.client.close();

const lines: string[] = [
  '-- ============================================================================',
  '-- Kalasin Hospital LINE OA Chatbot — PostgreSQL 17 Enterprise Schema & Sync',
  `-- Generated automatically from live SQLite (${env.DB_PATH})`,
  `-- Exported at: ${new Date().toISOString()}`,
  '-- ============================================================================',
  '',
  'BEGIN;',
  '',
  '-- 1. Core Tables (11 Normalized Tables)',
  'CREATE TABLE IF NOT EXISTS hospital_settings (',
  '  key TEXT PRIMARY KEY,',
  '  value TEXT NOT NULL,',
  '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE TABLE IF NOT EXISTS clinics (',
  '  id TEXT PRIMARY KEY,',
  '  code TEXT UNIQUE NOT NULL,',
  '  name_th TEXT NOT NULL,',
  '  short_name_th TEXT NOT NULL,',
  "  category TEXT NOT NULL CHECK (category IN ('emergency', 'general', 'smc', 'specialty', 'support')),",
  "  aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb,",
  "  building TEXT NOT NULL DEFAULT '',",
  "  phone_ext TEXT NOT NULL DEFAULT '',",
  "  direct_phone TEXT NOT NULL DEFAULT '',",
  '  is_24h BOOLEAN NOT NULL DEFAULT FALSE,',
  "  holiday_policy TEXT NOT NULL DEFAULT 'closed' CHECK (holiday_policy IN ('closed', 'open_24h', 'weekend_hours', 'custom')),",
  "  notes_th TEXT NOT NULL DEFAULT '',",
  '  verified BOOLEAN NOT NULL DEFAULT FALSE,',
  '  is_active BOOLEAN NOT NULL DEFAULT TRUE,',
  '  sort_order INTEGER NOT NULL DEFAULT 100,',
  '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_clinics_active_sort ON clinics (is_active, sort_order, name_th);',
  '',
  'CREATE TABLE IF NOT EXISTS clinic_schedules (',
  '  id SERIAL PRIMARY KEY,',
  '  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,',
  '  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 7),',
  "  session_label TEXT NOT NULL DEFAULT '',",
  '  open_time TEXT NOT NULL,',
  '  close_time TEXT NOT NULL,',
  '  last_reg_time TEXT,',
  '  is_closed BOOLEAN NOT NULL DEFAULT FALSE',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_clinic_schedules_lookup ON clinic_schedules (clinic_id, day_of_week);',
  '',
  'CREATE TABLE IF NOT EXISTS holidays (',
  '  date DATE PRIMARY KEY,',
  '  name_th TEXT NOT NULL,',
  '  is_official_holiday BOOLEAN NOT NULL DEFAULT TRUE,',
  "  notes_th TEXT NOT NULL DEFAULT '',",
  '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE TABLE IF NOT EXISTS schedule_overrides (',
  '  id SERIAL PRIMARY KEY,',
  '  clinic_id TEXT REFERENCES clinics(id) ON DELETE CASCADE,',
  '  date DATE NOT NULL,',
  '  is_closed BOOLEAN NOT NULL DEFAULT TRUE,',
  '  open_time TEXT,',
  '  close_time TEXT,',
  '  last_reg_time TEXT,',
  '  reason_th TEXT NOT NULL,',
  '  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_overrides_date ON schedule_overrides (date, clinic_id);',
  '',
  'CREATE TABLE IF NOT EXISTS announcements (',
  '  id SERIAL PRIMARY KEY,',
  '  title_th TEXT NOT NULL,',
  '  body_th TEXT NOT NULL,',
  "  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'urgent')),",
  '  clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,',
  '  start_date DATE NOT NULL,',
  '  end_date DATE NOT NULL,',
  '  is_active BOOLEAN NOT NULL DEFAULT TRUE,',
  '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_announcements_dates ON announcements (is_active, start_date, end_date);',
  '',
  'CREATE TABLE IF NOT EXISTS faqs (',
  '  id SERIAL PRIMARY KEY,',
  '  category TEXT NOT NULL,',
  '  question_th TEXT NOT NULL,',
  "  keywords_json JSONB NOT NULL DEFAULT '[]'::jsonb,",
  '  answer_th TEXT NOT NULL,',
  '  related_clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,',
  '  verified BOOLEAN NOT NULL DEFAULT FALSE,',
  '  is_active BOOLEAN NOT NULL DEFAULT TRUE,',
  '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_faqs_active_cat ON faqs (is_active, category);',
  'CREATE INDEX IF NOT EXISTS idx_faqs_verified ON faqs (verified);',
  '',
  'CREATE TABLE IF NOT EXISTS processed_events (',
  '  event_id TEXT PRIMARY KEY,',
  '  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_processed_events_time ON processed_events (received_at);',
  '',
  'CREATE TABLE IF NOT EXISTS interaction_logs (',
  '  id SERIAL PRIMARY KEY,',
  '  channel TEXT NOT NULL,',
  '  user_hash TEXT NOT NULL,',
  '  query_text TEXT NOT NULL,',
  '  stage_used TEXT NOT NULL,',
  "  intent TEXT NOT NULL DEFAULT '',",
  '  confidence REAL NOT NULL DEFAULT 1.0,',
  '  latency_ms INTEGER NOT NULL,',
  '  is_unanswered BOOLEAN NOT NULL DEFAULT FALSE,',
  '  helpful BOOLEAN,',
  '  resolved_faq_id INTEGER,',
  '  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_interaction_logs_created ON interaction_logs (created_at DESC);',
  'CREATE INDEX IF NOT EXISTS idx_interaction_logs_unanswered ON interaction_logs (is_unanswered, resolved_faq_id);',
  '',
  '-- PDPA-Compliant Active Learning Table (Zero userId / Zero PII stored)',
  'CREATE TABLE IF NOT EXISTS unanswered_logs (',
  '  id SERIAL PRIMARY KEY,',
  '  sanitized_query TEXT NOT NULL,',
  "  source_stage TEXT NOT NULL DEFAULT 'AI_UNKNOWN',",
  '  occurrence_count INTEGER NOT NULL DEFAULT 1,',
  "  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'DISMISSED')),",
  '  resolved_faq_id INTEGER REFERENCES faqs(id) ON DELETE SET NULL,',
  '  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),',
  '  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_unanswered_logs_status ON unanswered_logs (status, occurrence_count DESC, last_seen_at DESC);',
  '',
  'CREATE TABLE IF NOT EXISTS chat_sessions (',
  '  user_id TEXT PRIMARY KEY,',
  "  display_name TEXT NOT NULL DEFAULT '',",
  "  picture_url TEXT NOT NULL DEFAULT '',",
  "  mode TEXT NOT NULL DEFAULT 'BOT' CHECK (mode IN ('BOT', 'HUMAN')),",
  "  reason TEXT NOT NULL DEFAULT '',",
  '  requested_at TIMESTAMPTZ,',
  '  expires_at TIMESTAMPTZ,',
  '  unread_count INTEGER NOT NULL DEFAULT 0,',
  "  last_message TEXT NOT NULL DEFAULT '',",
  '  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),',
  '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_chat_sessions_mode ON chat_sessions (mode, last_message_at DESC);',
  '',
  'CREATE TABLE IF NOT EXISTS chat_messages (',
  '  id SERIAL PRIMARY KEY,',
  '  user_id TEXT NOT NULL REFERENCES chat_sessions(user_id) ON DELETE CASCADE,',
  "  sender TEXT NOT NULL CHECK (sender IN ('user', 'bot', 'staff')),",
  '  message_text TEXT NOT NULL,',
  '  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
  ');',
  '',
  'CREATE INDEX IF NOT EXISTS idx_chat_messages_user ON chat_messages (user_id, id DESC);',
  'CREATE INDEX IF NOT EXISTS idx_chat_messages_sender_id ON chat_messages (sender, id DESC);',
  '',
  '-- 2. Ready-to-Query Analytical Views for DBeaver / BI Reporting',
  'CREATE OR REPLACE VIEW v_clinic_weekly_hours AS',
  'SELECT',
  '  c.id AS clinic_id,',
  '  c.code,',
  '  c.name_th,',
  '  c.category,',
  '  c.building,',
  '  c.is_24h,',
  '  s.day_of_week,',
  '  CASE s.day_of_week',
  "    WHEN 0 THEN 'อาทิตย์' WHEN 1 THEN 'จันทร์' WHEN 2 THEN 'อังคาร' WHEN 3 THEN 'พุธ'",
  "    WHEN 4 THEN 'พฤหัสบดี' WHEN 5 THEN 'ศุกร์' WHEN 6 THEN 'เสาร์' ELSE 'วันหยุดพิเศษ'",
  '  END AS day_name_th,',
  '  s.session_label,',
  '  s.open_time,',
  '  s.close_time,',
  '  s.last_reg_time',
  'FROM clinics c',
  'LEFT JOIN clinic_schedules s ON s.clinic_id = c.id',
  'WHERE c.is_active = TRUE',
  'ORDER BY c.sort_order, s.day_of_week, s.open_time;',
  '',
  'CREATE OR REPLACE VIEW v_active_human_chats AS',
  'SELECT user_id, display_name, mode, unread_count, last_message, last_message_at, expires_at',
  'FROM chat_sessions',
  "WHERE mode = 'HUMAN' OR unread_count > 0",
  'ORDER BY unread_count DESC, last_message_at DESC;',
  '',
  '-- 3. Clean Upsert Synchronization from Live SQLite',
  'TRUNCATE TABLE clinic_schedules, schedule_overrides, announcements, unanswered_logs, faqs RESTART IDENTITY CASCADE;',
  '',
  '-- Sync hospital_settings',
];

for (const [k, v] of Object.entries(backup.settings)) {
  lines.push(
    `INSERT INTO hospital_settings (key, value) VALUES (${esc(k)}, ${esc(v)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();`,
  );
}

lines.push('', '-- Sync clinics & clinic_schedules');
for (const c of backup.clinics) {
  lines.push(
    `INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES (${esc(c.id)}, ${esc(c.code)}, ${esc(c.name_th)}, ${esc(c.short_name_th)}, ${esc(c.category)}, ${esc(JSON.stringify(c.aliases))}::jsonb, ${esc(c.building)}, ${esc(c.phone_ext)}, ${esc(c.direct_phone)}, ${esc(c.is_24h)}, ${esc(c.holiday_policy)}, ${esc(c.notes_th)}, ${esc(c.verified)}, ${esc(c.is_active)}, ${esc(c.sort_order)}) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();`,
  );
  for (const s of c.schedules) {
    lines.push(
      `INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES (${esc(c.id)}, ${esc(s.day_of_week)}, ${esc(s.session_label)}, ${esc(s.open_time)}, ${esc(s.close_time)}, ${esc(s.last_reg_time)}, ${esc(s.is_closed)});`,
    );
  }
}

lines.push('', '-- Sync Thai Public Holidays');
for (const h of backup.holidays) {
  lines.push(
    `INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES (${esc(h.date)}, ${esc(h.name_th)}, ${esc(h.is_official_holiday)}, ${esc(h.notes_th)}) ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();`,
  );
}

lines.push('', '-- Sync Special Overrides');
for (const o of backup.overrides) {
  lines.push(
    `INSERT INTO schedule_overrides (clinic_id, date, is_closed, open_time, close_time, last_reg_time, reason_th) VALUES (${esc(o.clinic_id)}, ${esc(o.date)}, ${esc(o.is_closed)}, ${esc(o.open_time)}, ${esc(o.close_time)}, ${esc(o.last_reg_time)}, ${esc(o.reason_th)});`,
  );
}

lines.push('', '-- Sync Announcements');
for (const a of backup.announcements) {
  lines.push(
    `INSERT INTO announcements (title_th, body_th, severity, clinic_id, start_date, end_date, is_active) VALUES (${esc(a.title_th)}, ${esc(a.body_th)}, ${esc(a.severity)}, ${esc(a.clinic_id)}, ${esc(a.start_date)}, ${esc(a.end_date)}, ${esc(a.is_active)});`,
  );
}

lines.push('', '-- Sync FAQs');
for (const f of backup.faqs) {
  lines.push(
    `INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES (${esc(f.category)}, ${esc(f.question_th)}, ${esc(JSON.stringify(f.keywords))}::jsonb, ${esc(f.answer_th)}, ${esc(f.related_clinic_id)}, ${esc(f.verified)}, ${esc(f.is_active)});`,
  );
}

if (sessions.length > 0) {
  lines.push('', '-- Sync Live Chat Sessions');
  for (const s of sessions) {
    lines.push(
      `INSERT INTO chat_sessions (user_id, display_name, picture_url, mode, reason, unread_count, last_message, last_message_at, updated_at) VALUES (${esc(s.user_id)}, ${esc(s.display_name)}, ${esc(s.picture_url)}, ${esc(s.mode)}, ${esc(s.reason)}, ${esc(s.unread_count)}, ${esc(s.last_message)}, ${esc(s.last_message_at)}, ${esc(s.updated_at)}) ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, picture_url = EXCLUDED.picture_url, mode = EXCLUDED.mode, reason = EXCLUDED.reason, unread_count = EXCLUDED.unread_count, last_message = EXCLUDED.last_message, last_message_at = EXCLUDED.last_message_at, updated_at = EXCLUDED.updated_at;`,
    );
  }
}

if (unansweredPdpa.length > 0) {
  lines.push('', '-- Sync PDPA-Safe Active Learning Unanswered Logs');
  for (const u of unansweredPdpa) {
    lines.push(
      `INSERT INTO unanswered_logs (sanitized_query, source_stage, occurrence_count, status, resolved_faq_id, first_seen_at, last_seen_at) VALUES (${esc(u.sanitized_query)}, ${esc(u.source_stage)}, ${esc(u.occurrence_count)}, ${esc(u.status)}, ${esc(u.resolved_faq_id)}, ${esc(u.first_seen_at)}, ${esc(u.last_seen_at)});`,
    );
  }
}

lines.push('', 'COMMIT;', '');

const outDir = path.resolve(process.cwd(), 'database', 'postgresql');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'schema-and-seed.sql');
fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log(`✅ Exported live database to ${outPath} (${lines.length} lines)`);
