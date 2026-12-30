/**
 * @file scripts/database/export-to-postgresql.ts
 * @description สคริปต์ส่งออกโครงสร้างตารางทั้ง 13 ตาราง (ชื่อตารางใหม่อ่านง่าย + ตาราง admins)
 *   และข้อมูลสดจาก SQLite เป็นไฟล์ SQL สำหรับ PostgreSQL 17 (DBeaver / pgAdmin 4)
 *   พร้อมดึงข้อมูลตาราง admins ล่าสุดจาก PostgreSQL ก่อนส่งออก เพื่อไม่ให้เขียนทับรหัสที่ผู้ใช้แก้ใน DBeaver
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../backend/src/settings/env-config.js';
import { createDatabase } from '../../backend/src/database/index.js';
import { PostgresAdminsSync } from '../../backend/src/database/postgres-admins-sync.js';

function esc(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

async function main(): Promise<void> {
  const env = loadEnv();
  const db = createDatabase(env.DB_PATH, true);
  db.admins.ensureDefaultAdmin(env.ADMIN_USERNAME, env.ADMIN_PASSWORD);

  // ดึงบัญชีผู้ใช้/รหัสผ่านล่าสุดจาก PostgreSQL 17 ก่อน (หากผู้ใช้เคยแก้ใน DBeaver ไว้ จะไม่ถูกทับ!)
  const pgSync = new PostgresAdminsSync({ enabled: true });
  await pgSync.pullFromPostgresToSqlite(db.admins);
  db.admins.ensureDefaultSuperadmin(env.SUPERADMIN_USERNAME, env.SUPERADMIN_PASSWORD);
  await pgSync.close();

  const admins = db.admins.listFull();
  const backup = db.exportBackup();
  const sessions = db.handover.listSessions(200);
  const unansweredPdpa = db.analytics.listPdpaUnansweredLogs(200);
  db.client.close();

  const lines: string[] = [
    '-- ============================================================================',
    '-- โรงพยาบาลกาฬสินธุ์ LINE OA Chatbot — โครงสร้างฐานข้อมูล PostgreSQL 17 (13 ตารางอ่านเข้าใจง่าย)',
    `-- สร้างอัตโนมัติจากฐานข้อมูลสด (${env.DB_PATH})`,
    `-- วันเวลาส่งออก: ${new Date().toISOString()}`,
    '-- ============================================================================',
    '',
    'BEGIN;',
    '',
    '-- 0. ลบชื่อตารางรุ่นเก่า (ที่เคยใช้ศัพท์เทคนิคอ่านยาก) เพื่อไม่ให้ค้างซ้ำซ้อนใน DBeaver',
    'DROP VIEW IF EXISTS v_active_human_chats CASCADE;',
    'DROP VIEW IF EXISTS v_clinic_weekly_hours CASCADE;',
    'DROP TABLE IF EXISTS',
    '  hospital_settings,',
    '  clinic_schedules,',
    '  holidays,',
    '  schedule_overrides,',
    '  announcements,',
    '  unanswered_logs,',
    '  faqs,',
    '  processed_events,',
    '  interaction_logs,',
    '  chat_messages,',
    '  chat_sessions',
    'CASCADE;',
    '',
    '-- 1. ตารางทั้ง 13 ตาราง (ตั้งชื่อให้อ่านง่าย เข้าใจทันที + คำอธิบายภาษาไทยใน DBeaver)',
    '',
    '-- [ตารางที่ 1] admins: บัญชีผู้ใช้งานและรหัสผ่านแอดมิน (เพิ่มแถวหรือเปลี่ยนรหัสผ่านใน DBeaver ได้โดยตรง!)',
    'CREATE TABLE IF NOT EXISTS admins (',
    '  id SERIAL PRIMARY KEY,',
    '  username TEXT UNIQUE NOT NULL,',
    '  password TEXT NOT NULL,',
    "  display_name TEXT NOT NULL DEFAULT '',",
    "  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('superadmin', 'admin', 'staff')),",
    '  is_active BOOLEAN NOT NULL DEFAULT TRUE,',
    '  last_login_at TIMESTAMPTZ,',
    '  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),',
    '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    ');',
    "COMMENT ON TABLE admins IS 'บัญชีผู้ใช้และรหัสผ่านแอดมิน/เจ้าหน้าที่ (แก้รหัสหรือเพิ่มผู้ใช้ในตารางนี้ได้โดยตรง)';",
    'CREATE INDEX IF NOT EXISTS idx_admins_active_username ON admins (is_active, username);',
    '',
    '-- [ตารางที่ 2] hospital_info: ข้อมูลพื้นฐานโรงพยาบาล (ชื่อ, เบอร์โทร, ที่อยู่, แผนที่)',
    'CREATE TABLE IF NOT EXISTS hospital_info (',
    '  key TEXT PRIMARY KEY,',
    '  value TEXT NOT NULL,',
    '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    ');',
    "COMMENT ON TABLE hospital_info IS 'ข้อมูลพื้นฐานโรงพยาบาล (ชื่อ รพ., เบอร์โทร, ที่อยู่, แผนที่, ข้อความต้อนรับ)';",
    '',
    '-- [ตารางที่ 3] clinics: รายชื่อคลินิกและแผนกให้บริการทั้งหมด',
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
    "COMMENT ON TABLE clinics IS 'รายชื่อคลินิกและแผนกให้บริการทั้งหมด 19 หน่วยบริการ';",
    'CREATE INDEX IF NOT EXISTS idx_clinics_active_sort ON clinics (is_active, sort_order, name_th);',
    '',
    '-- [ตารางที่ 4] clinic_open_hours: วันและเวลาเปิด-ปิดของแต่ละคลินิก',
    'CREATE TABLE IF NOT EXISTS clinic_open_hours (',
    '  id SERIAL PRIMARY KEY,',
    '  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,',
    '  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 7),',
    "  session_label TEXT NOT NULL DEFAULT '',",
    '  open_time TEXT NOT NULL,',
    '  close_time TEXT NOT NULL,',
    '  last_reg_time TEXT,',
    '  is_closed BOOLEAN NOT NULL DEFAULT FALSE',
    ');',
    "COMMENT ON TABLE clinic_open_hours IS 'ตารางวันและเวลาเปิด-ปิดรายสัปดาห์ของแต่ละคลินิก';",
    'CREATE INDEX IF NOT EXISTS idx_clinic_open_hours_lookup ON clinic_open_hours (clinic_id, day_of_week);',
    '',
    '-- [ตารางที่ 5] public_holidays: ปฏิทินวันหยุดราชการและวันนักขัตฤกษ์',
    'CREATE TABLE IF NOT EXISTS public_holidays (',
    '  date DATE PRIMARY KEY,',
    '  name_th TEXT NOT NULL,',
    '  is_official_holiday BOOLEAN NOT NULL DEFAULT TRUE,',
    "  notes_th TEXT NOT NULL DEFAULT '',",
    '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    ');',
    "COMMENT ON TABLE public_holidays IS 'ปฏิทินวันหยุดราชการและวันนักขัตฤกษ์';",
    '',
    '-- [ตารางที่ 6] clinic_special_hours: แจ้งปิดคลินิกพิเศษ หรือเปิดเวลาพิเศษเฉพาะวัน',
    'CREATE TABLE IF NOT EXISTS clinic_special_hours (',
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
    "COMMENT ON TABLE clinic_special_hours IS 'รายการแจ้งปิดคลินิกพิเศษ หรือเปิดเวลาพิเศษเฉพาะวัน';",
    'CREATE INDEX IF NOT EXISTS idx_clinic_special_hours_date ON clinic_special_hours (date, clinic_id);',
    '',
    '-- [ตารางที่ 7] hospital_announcements: ประกาศแจ้งเตือนผู้ป่วยหน้าแชท LINE',
    'CREATE TABLE IF NOT EXISTS hospital_announcements (',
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
    "COMMENT ON TABLE hospital_announcements IS 'ประกาศแจ้งเตือนผู้ป่วยที่แสดงบนการ์ด LINE OA';",
    'CREATE INDEX IF NOT EXISTS idx_hospital_announcements_dates ON hospital_announcements (is_active, start_date, end_date);',
    '',
    '-- [ตารางที่ 8] faq_questions_answers: คลังคำถาม-คีย์เวิร์ด-คำตอบ 27 หมวดบริการ',
    'CREATE TABLE IF NOT EXISTS faq_questions_answers (',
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
    "COMMENT ON TABLE faq_questions_answers IS 'คลังคำถาม-คีย์เวิร์ด-คำตอบ 27 หมวดบริการโรงพยาบาล';",
    'CREATE INDEX IF NOT EXISTS idx_faq_questions_answers_cat ON faq_questions_answers (is_active, category);',
    'CREATE INDEX IF NOT EXISTS idx_faq_questions_answers_verified ON faq_questions_answers (verified);',
    '',
    '-- [ตารางที่ 9] patient_chat_rooms: ห้องแชทผู้ป่วยรายบุคคลและสถานะโหมดบอท/พนักงาน',
    'CREATE TABLE IF NOT EXISTS patient_chat_rooms (',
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
    "  department_tag TEXT NOT NULL DEFAULT 'ทั่วไป',",
    "  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'urgent')),",
    "  assigned_to TEXT NOT NULL DEFAULT '',",
    '  assigned_at TIMESTAMPTZ,',
    '  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    ');',
    "COMMENT ON TABLE patient_chat_rooms IS 'ห้องแชทผู้ป่วยรายบุคคล โหมดบอท/พนักงาน แท็กแผนก ความเร่งด่วน และผู้รับผิดชอบเคส';",
    'CREATE INDEX IF NOT EXISTS idx_patient_chat_rooms_mode ON patient_chat_rooms (mode, last_message_at DESC);',
    '',
    '-- [ตารางที่ 10] patient_chat_messages: ข้อความสนทนาในห้องแชทผู้ป่วย',
    'CREATE TABLE IF NOT EXISTS patient_chat_messages (',
    '  id SERIAL PRIMARY KEY,',
    '  user_id TEXT NOT NULL REFERENCES patient_chat_rooms(user_id) ON DELETE CASCADE,',
    "  sender TEXT NOT NULL CHECK (sender IN ('user', 'bot', 'staff')),",
    '  message_text TEXT NOT NULL,',
    '  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    ');',
    "COMMENT ON TABLE patient_chat_messages IS 'ข้อความสนทนาระหว่างผู้ป่วย บอท และเจ้าหน้าที่';",
    'CREATE INDEX IF NOT EXISTS idx_patient_chat_messages_user ON patient_chat_messages (user_id, id DESC);',
    'CREATE INDEX IF NOT EXISTS idx_patient_chat_messages_sender ON patient_chat_messages (sender, id DESC);',
    '',
    '-- [ตารางที่ 11] bot_answer_history: ประวัติการตอบคำถามของบอทและความเร็ว',
    'CREATE TABLE IF NOT EXISTS bot_answer_history (',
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
    "COMMENT ON TABLE bot_answer_history IS 'ประวัติการตอบคำถามของบอท ความมั่นใจ และความเร็ว (ms)';",
    'CREATE INDEX IF NOT EXISTS idx_bot_answer_history_created ON bot_answer_history (created_at DESC);',
    'CREATE INDEX IF NOT EXISTS idx_bot_answer_history_unanswered ON bot_answer_history (is_unanswered, resolved_faq_id);',
    '',
    '-- [ตารางที่ 12] unanswered_questions: คำถามที่บอทยังตอบไม่ได้ รอนำมาสอนเพิ่ม (ตามหลัก PDPA)',
    'CREATE TABLE IF NOT EXISTS unanswered_questions (',
    '  id SERIAL PRIMARY KEY,',
    '  sanitized_query TEXT NOT NULL,',
    "  source_stage TEXT NOT NULL DEFAULT 'AI_UNKNOWN',",
    '  occurrence_count INTEGER NOT NULL DEFAULT 1,',
    "  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'DISMISSED')),",
    '  resolved_faq_id INTEGER REFERENCES faq_questions_answers(id) ON DELETE SET NULL,',
    '  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),',
    '  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    ');',
    "COMMENT ON TABLE unanswered_questions IS 'คำถามที่บอทยังตอบไม่ได้ รอแอดมินสอนเป็น FAQ (ไม่เก็บ userId ตามหลัก PDPA)';",
    'CREATE INDEX IF NOT EXISTS idx_unanswered_questions_status ON unanswered_questions (status, occurrence_count DESC, last_seen_at DESC);',
    '',
    '-- [ตารางที่ 13] line_webhook_events: รหัสข้อความจาก LINE สำหรับกันบอทตอบซ้ำ',
    'CREATE TABLE IF NOT EXISTS line_webhook_events (',
    '  event_id TEXT PRIMARY KEY,',
    '  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()',
    ');',
    "COMMENT ON TABLE line_webhook_events IS 'รหัส Webhook Event จาก LINE เพื่อป้องกันบอทตอบข้อความซ้ำ';",
    'CREATE INDEX IF NOT EXISTS idx_line_webhook_events_time ON line_webhook_events (received_at);',
    '',
    '-- 2. มุมมองข้อมูลสำเร็จรูป (SQL Views) สำหรับเปิดดูรายงานใน DBeaver',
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
    'LEFT JOIN clinic_open_hours s ON s.clinic_id = c.id',
    'WHERE c.is_active = TRUE',
    'ORDER BY c.sort_order, s.day_of_week, s.open_time;',
    '',
    'CREATE OR REPLACE VIEW v_active_patient_chats AS',
    'SELECT user_id, display_name, mode, department_tag, priority, assigned_to, unread_count, last_message, last_message_at, expires_at',
    'FROM patient_chat_rooms',
    "WHERE mode = 'HUMAN' OR priority = 'urgent' OR unread_count > 0",
    "ORDER BY CASE WHEN priority = 'urgent' THEN 0 ELSE 1 END, unread_count DESC, last_message_at DESC;",
    '',
    '-- 3. ซิงก์ข้อมูลล่าสุดเข้าตารางทั้ง 13 ตาราง',
    'TRUNCATE TABLE clinic_open_hours, clinic_special_hours, hospital_announcements, unanswered_questions, faq_questions_answers RESTART IDENTITY CASCADE;',
    '',
    '-- ซิงก์ตาราง admins (ใช้ ON CONFLICT เพื่อรักษาข้อมูลและรหัสผ่านล่าสุด)',
  ];

  for (const a of admins) {
    lines.push(
      `INSERT INTO admins (id, username, password, display_name, role, is_active, last_login_at, created_at, updated_at) VALUES (${esc(a.id)}, ${esc(a.username)}, ${esc(a.password)}, ${esc(a.display_name)}, ${esc(a.role)}, ${esc(a.is_active)}, ${esc(a.last_login_at)}, ${esc(a.created_at)}, ${esc(a.updated_at)}) ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password, display_name = EXCLUDED.display_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active, last_login_at = EXCLUDED.last_login_at, updated_at = EXCLUDED.updated_at;`,
    );
  }
  lines.push(
    "SELECT setval(pg_get_serial_sequence('admins', 'id'), COALESCE((SELECT MAX(id) FROM admins), 1), true);",
  );

  lines.push('', '-- ซิงก์ตาราง hospital_info');
  for (const [k, v] of Object.entries(backup.settings)) {
    lines.push(
      `INSERT INTO hospital_info (key, value) VALUES (${esc(k)}, ${esc(v)}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();`,
    );
  }

  lines.push('', '-- ซิงก์ตาราง clinics และ clinic_open_hours');
  for (const c of backup.clinics) {
    lines.push(
      `INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES (${esc(c.id)}, ${esc(c.code)}, ${esc(c.name_th)}, ${esc(c.short_name_th)}, ${esc(c.category)}, ${esc(JSON.stringify(c.aliases))}::jsonb, ${esc(c.building)}, ${esc(c.phone_ext)}, ${esc(c.direct_phone)}, ${esc(c.is_24h)}, ${esc(c.holiday_policy)}, ${esc(c.notes_th)}, ${esc(c.verified)}, ${esc(c.is_active)}, ${esc(c.sort_order)}) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();`,
    );
    for (const s of c.schedules) {
      lines.push(
        `INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES (${esc(c.id)}, ${esc(s.day_of_week)}, ${esc(s.session_label)}, ${esc(s.open_time)}, ${esc(s.close_time)}, ${esc(s.last_reg_time)}, ${esc(s.is_closed)});`,
      );
    }
  }

  lines.push('', '-- ซิงก์ตาราง public_holidays');
  for (const h of backup.holidays) {
    lines.push(
      `INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES (${esc(h.date)}, ${esc(h.name_th)}, ${esc(h.is_official_holiday)}, ${esc(h.notes_th)}) ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();`,
    );
  }

  lines.push('', '-- ซิงก์ตาราง clinic_special_hours');
  for (const o of backup.overrides) {
    lines.push(
      `INSERT INTO clinic_special_hours (clinic_id, date, is_closed, open_time, close_time, last_reg_time, reason_th) VALUES (${esc(o.clinic_id)}, ${esc(o.date)}, ${esc(o.is_closed)}, ${esc(o.open_time)}, ${esc(o.close_time)}, ${esc(o.last_reg_time)}, ${esc(o.reason_th)});`,
    );
  }

  lines.push('', '-- ซิงก์ตาราง hospital_announcements');
  for (const a of backup.announcements) {
    lines.push(
      `INSERT INTO hospital_announcements (title_th, body_th, severity, clinic_id, start_date, end_date, is_active) VALUES (${esc(a.title_th)}, ${esc(a.body_th)}, ${esc(a.severity)}, ${esc(a.clinic_id)}, ${esc(a.start_date)}, ${esc(a.end_date)}, ${esc(a.is_active)});`,
    );
  }

  lines.push('', '-- ซิงก์ตาราง faq_questions_answers');
  for (const f of backup.faqs) {
    lines.push(
      `INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES (${esc(f.category)}, ${esc(f.question_th)}, ${esc(JSON.stringify(f.keywords))}::jsonb, ${esc(f.answer_th)}, ${esc(f.related_clinic_id)}, ${esc(f.verified)}, ${esc(f.is_active)});`,
    );
  }

  if (sessions.length > 0) {
    lines.push('', '-- ซิงก์ตาราง patient_chat_rooms');
    for (const s of sessions) {
      lines.push(
        `INSERT INTO patient_chat_rooms (user_id, display_name, picture_url, mode, reason, unread_count, last_message, last_message_at, department_tag, priority, assigned_to, assigned_at, updated_at) VALUES (${esc(s.user_id)}, ${esc(s.display_name)}, ${esc(s.picture_url)}, ${esc(s.mode)}, ${esc(s.reason)}, ${esc(s.unread_count)}, ${esc(s.last_message)}, ${esc(s.last_message_at)}, ${esc(s.department_tag)}, ${esc(s.priority)}, ${esc(s.assigned_to)}, ${esc(s.assigned_at)}, ${esc(s.updated_at)}) ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, picture_url = EXCLUDED.picture_url, mode = EXCLUDED.mode, reason = EXCLUDED.reason, unread_count = EXCLUDED.unread_count, last_message = EXCLUDED.last_message, last_message_at = EXCLUDED.last_message_at, department_tag = EXCLUDED.department_tag, priority = EXCLUDED.priority, assigned_to = EXCLUDED.assigned_to, assigned_at = EXCLUDED.assigned_at, updated_at = EXCLUDED.updated_at;`,
      );
    }
  }

  if (unansweredPdpa.length > 0) {
    lines.push('', '-- ซิงก์ตาราง unanswered_questions');
    for (const u of unansweredPdpa) {
      lines.push(
        `INSERT INTO unanswered_questions (sanitized_query, source_stage, occurrence_count, status, resolved_faq_id, first_seen_at, last_seen_at) VALUES (${esc(u.sanitized_query)}, ${esc(u.source_stage)}, ${esc(u.occurrence_count)}, ${esc(u.status)}, ${esc(u.resolved_faq_id)}, ${esc(u.first_seen_at)}, ${esc(u.last_seen_at)});`,
      );
    }
  }

  lines.push('', 'COMMIT;', '');

  const outDir = path.resolve(process.cwd(), 'database', 'postgresql');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'schema-and-seed.sql');
  fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
  console.log(`✅ Exported 13 clean tables (with admins) to ${outPath} (${lines.length} lines)`);
}

void main();
