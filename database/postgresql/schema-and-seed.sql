-- ============================================================================
-- Kalasin Hospital LINE OA Chatbot — PostgreSQL 17 Enterprise Schema & Sync
-- Generated automatically from live SQLite (./data/hospital.sqlite)
-- Exported at: 2026-12-27T15:05:56.131Z
-- ============================================================================

BEGIN;

-- 1. Core Tables (11 Normalized Tables)
CREATE TABLE IF NOT EXISTS hospital_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name_th TEXT NOT NULL,
  short_name_th TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('emergency', 'general', 'smc', 'specialty', 'support')),
  aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  building TEXT NOT NULL DEFAULT '',
  phone_ext TEXT NOT NULL DEFAULT '',
  direct_phone TEXT NOT NULL DEFAULT '',
  is_24h BOOLEAN NOT NULL DEFAULT FALSE,
  holiday_policy TEXT NOT NULL DEFAULT 'closed' CHECK (holiday_policy IN ('closed', 'open_24h', 'weekend_hours', 'custom')),
  notes_th TEXT NOT NULL DEFAULT '',
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clinics_active_sort ON clinics (is_active, sort_order, name_th);

CREATE TABLE IF NOT EXISTS clinic_schedules (
  id SERIAL PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 7),
  session_label TEXT NOT NULL DEFAULT '',
  open_time TEXT NOT NULL,
  close_time TEXT NOT NULL,
  last_reg_time TEXT,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_clinic_schedules_lookup ON clinic_schedules (clinic_id, day_of_week);

CREATE TABLE IF NOT EXISTS holidays (
  date DATE PRIMARY KEY,
  name_th TEXT NOT NULL,
  is_official_holiday BOOLEAN NOT NULL DEFAULT TRUE,
  notes_th TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS schedule_overrides (
  id SERIAL PRIMARY KEY,
  clinic_id TEXT REFERENCES clinics(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  is_closed BOOLEAN NOT NULL DEFAULT TRUE,
  open_time TEXT,
  close_time TEXT,
  last_reg_time TEXT,
  reason_th TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_overrides_date ON schedule_overrides (date, clinic_id);

CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  title_th TEXT NOT NULL,
  body_th TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'urgent')),
  clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_announcements_dates ON announcements (is_active, start_date, end_date);

CREATE TABLE IF NOT EXISTS faqs (
  id SERIAL PRIMARY KEY,
  category TEXT NOT NULL,
  question_th TEXT NOT NULL,
  keywords_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer_th TEXT NOT NULL,
  related_clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_faqs_active_cat ON faqs (is_active, category);
CREATE INDEX IF NOT EXISTS idx_faqs_verified ON faqs (verified);

CREATE TABLE IF NOT EXISTS processed_events (
  event_id TEXT PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_processed_events_time ON processed_events (received_at);

CREATE TABLE IF NOT EXISTS interaction_logs (
  id SERIAL PRIMARY KEY,
  channel TEXT NOT NULL,
  user_hash TEXT NOT NULL,
  query_text TEXT NOT NULL,
  stage_used TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 1.0,
  latency_ms INTEGER NOT NULL,
  is_unanswered BOOLEAN NOT NULL DEFAULT FALSE,
  helpful BOOLEAN,
  resolved_faq_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interaction_logs_created ON interaction_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_interaction_logs_unanswered ON interaction_logs (is_unanswered, resolved_faq_id);

CREATE TABLE IF NOT EXISTS chat_sessions (
  user_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  picture_url TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'BOT' CHECK (mode IN ('BOT', 'HUMAN')),
  reason TEXT NOT NULL DEFAULT '',
  requested_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  unread_count INTEGER NOT NULL DEFAULT 0,
  last_message TEXT NOT NULL DEFAULT '',
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_mode ON chat_sessions (mode, last_message_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES chat_sessions(user_id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('user', 'bot', 'staff')),
  message_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_user ON chat_messages (user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_sender_id ON chat_messages (sender, id DESC);

-- 2. Ready-to-Query Analytical Views for DBeaver / BI Reporting
CREATE OR REPLACE VIEW v_clinic_weekly_hours AS
SELECT
  c.id AS clinic_id,
  c.code,
  c.name_th,
  c.category,
  c.building,
  c.is_24h,
  s.day_of_week,
  CASE s.day_of_week
    WHEN 0 THEN 'อาทิตย์' WHEN 1 THEN 'จันทร์' WHEN 2 THEN 'อังคาร' WHEN 3 THEN 'พุธ'
    WHEN 4 THEN 'พฤหัสบดี' WHEN 5 THEN 'ศุกร์' WHEN 6 THEN 'เสาร์' ELSE 'วันหยุดพิเศษ'
  END AS day_name_th,
  s.session_label,
  s.open_time,
  s.close_time,
  s.last_reg_time
FROM clinics c
LEFT JOIN clinic_schedules s ON s.clinic_id = c.id
WHERE c.is_active = TRUE
ORDER BY c.sort_order, s.day_of_week, s.open_time;

CREATE OR REPLACE VIEW v_active_human_chats AS
SELECT user_id, display_name, mode, unread_count, last_message, last_message_at, expires_at
FROM chat_sessions
WHERE mode = 'HUMAN' OR unread_count > 0
ORDER BY unread_count DESC, last_message_at DESC;

-- 3. Clean Upsert Synchronization from Live SQLite
TRUNCATE TABLE clinic_schedules, schedule_overrides, announcements, faqs RESTART IDENTITY;

-- Sync hospital_settings
INSERT INTO hospital_settings (key, value) VALUES ('hospital_name', 'โรงพยาบาลกาฬสินธุ์') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('hospital_short_name', 'รพ.กาฬสินธุ์') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('address', '283 ถนนกาฬสินธุ์ ตำบลกาฬสินธุ์ อำเภอเมือง จังหวัดกาฬสินธุ์ 46000') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('main_phone', '043-810299') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('alt_phone', '043-811299') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('smc_phone', '043-810299 ต่อ 2812 หรือ 095-8897822') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('emergency_phone', '1669') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('website', 'https://www.klsh.go.th') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('maps_url', 'https://www.google.com/maps/search/?api=1&query=%E0%B9%82%E0%B8%A3%E0%B8%87%E0%B8%9E%E0%B8%A2%E0%B8%B2%E0%B8%9A%E0%B8%B2%E0%B8%A5%E0%B8%81%E0%B8%B2%E0%B8%AC%E0%B8%AA%E0%B8%B4%E0%B8%99%E0%B8%98%E0%B8%B8%E0%B9%8C+283+%E0%B8%96%E0%B8%99%E0%B8%99%E0%B8%81%E0%B8%B2%E0%B8%AC%E0%B8%AA%E0%B8%B4%E0%B8%99%E0%B8%98%E0%B8%B8%E0%B9%8C') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_settings (key, value) VALUES ('welcome_notice', 'เวลาทำการอ้างอิงจากตารางมาตรฐานของโรงพยาบาล หากเป็นคลินิกแพทย์เฉพาะทางหรือวันหยุดพิเศษ แนะนำตรวจสอบหรือโทร 043-810299 ก่อนเดินทาง') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();

-- Sync clinics & clinic_schedules
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('er', 'ER', 'ห้องอุบัติเหตุและฉุกเฉิน (ER)', 'ฉุกเฉิน 24 ชม.', 'emergency', '["ฉุกเฉิน","ห้องฉุกเฉิน","อุบัติเหตุ","er","24 ชั่วโมง","รถพยาบาล","1669"]'::jsonb, 'อาคารอุบัติเหตุและฉุกเฉิน ชั้น 1', '', '1669', TRUE, 'open_24h', 'เปิดให้บริการตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุดราชการ สำหรับผู้ป่วยอุบัติเหตุและฉุกเฉินวิกฤต', FALSE, TRUE, 10) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('opd-general', 'OPD', 'แผนกผู้ป่วยนอกทั่วไป (OPD ในเวลาราชการ)', 'OPD ในเวลา', 'general', '["opd","ผู้ป่วยนอก","ตรวจโรคทั่วไป","ตรวจทั่วไป","ในเวลา","ในเวลาราชการ","โรงพยาบาล","รพ","หาหมอ","ตรวจโรค"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '', '043-810299', FALSE, 'closed', 'กรุณานำบัตรประชาชนมาติดต่อจุดคัดกรอง/ทำบัตร ปิดรับบัตรคิวในเวลาราชการเวลา 15:30 น.', FALSE, TRUE, 20) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('opd-afterhours', 'OPD-AH', 'คลินิกตรวจโรคทั่วไปนอกเวลาราชการ', 'ตรวจนอกเวลาทั่วไป', 'general', '["นอกเวลาทั่วไป","ตรวจนอกเวลา","คลินิกนอกเวลาทั่วไป","ตรวจโรคทั่วไปนอกเวลา","ตรวจเย็น"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '', '043-810299', FALSE, 'weekend_hours', 'ให้บริการตรวจโรคทั่วไปนอกเวลาราชการและวันเสาร์-อาทิตย์/วันหยุดนักขัตฤกษ์ (ช่วงเช้า 08:00–12:00 น.) มีค่าบริการนอกเวลาตามระเบียบกระทรวงสาธารณสุข', FALSE, TRUE, 30) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 0, 'วันเสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', '11:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 1, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 2, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 3, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 4, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 5, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 6, 'วันเสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', '11:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('smc', 'SMC', 'คลินิกพิเศษเฉพาะทางนอกเวลาราชการ (SMC)', 'คลินิกนอกเวลา (SMC)', 'smc', '["smc","คลินิกพิเศษ","คลินิกพิเศษนอกเวลา","คลินิกนอกเวลา","เฉพาะทางนอกเวลา","คลินิกเย็น","หมอเฉพาะทางนอกเวลา"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '2812', '095-8897822', FALSE, 'closed', 'แพทย์เฉพาะทางหลายสาขาหมุนเวียนออกตรวจ (อายุรกรรม ศัลยกรรม กระดูกและข้อ สูติ-นรีเวช กุมารเวช ฯลฯ) งดให้บริการวันหยุดนักขัตฤกษ์ แนะนำโทรตรวจสอบตารางแพทย์ล่วงหน้า 043-810299 ต่อ 2812', FALSE, TRUE, 40) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 0, 'รอบเช้า (ส.–อา.)', '08:30', '12:30', '11:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 1, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 2, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 3, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 4, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 5, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 6, 'รอบเช้า (ส.–อา.)', '08:30', '12:30', '11:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('dental', 'DENT', 'คลินิกทันตกรรม', 'ทันตกรรม', 'specialty', '["ทันตกรรม","ทำฟัน","หมอฟัน","ถอนฟัน","อุดฟัน","ขูดหินปูน","ฟัน","ปวดฟัน"]'::jsonb, 'กลุ่มงานทันตกรรม อาคารผู้ป่วยนอก', '', '043-810299', FALSE, 'closed', 'เปิดให้บริการในเวลาราชการ (พักกลางวัน 12:00–13:00 น.) บางหัตถการจำกัดคิวต่อวัน แนะนำมารับบัตรคิวช่วงเช้าหรือจองนัดหมายล่วงหน้า', FALSE, TRUE, 50) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 1, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 1, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 2, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 2, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 3, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 3, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 4, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 4, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 5, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 5, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('anc', 'ANC', 'คลินิกฝากครรภ์ (ANC) และสูติ-นรีเวชกรรม', 'ฝากครรภ์ / สูติฯ', 'specialty', '["ฝากครรภ์","ฝากท้อง","anc","สูติ","สูตินรีเวช","นรีเวช","ตั้งครรภ์","คนท้อง","ตรวจภายใน"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกสูติ-นรีเวชกรรม', '', '043-810299', FALSE, 'closed', 'ให้บริการในเวลาราชการ กรุณานำสมุดบันทึกสุขภาพแม่และเด็ก (สมุดสีชมพู) และบัตรประชาชนมาด้วย กรณีเจ็บครรภ์คลอดหรือน้ำเดินมาที่ห้องคลอด/ฉุกเฉินได้ตลอด 24 ชม.', FALSE, TRUE, 60) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('pediatrics', 'PED', 'คลินิกกุมารเวชกรรม (ตรวจเด็ก)', 'กุมารเวช (เด็ก)', 'specialty', '["กุมาร","กุมารเวช","เด็ก","หมอเด็ก","วัคซีนเด็ก","ลูกป่วย"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกกุมารเวชกรรม', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจรักษาเด็กในเวลาราชการ กรณีเด็กมีไข้สูง ชัก หรือซึมผิดปกติสามารถเข้ารับบริการที่ห้องฉุกเฉินได้ตลอด 24 ชม.', FALSE, TRUE, 70) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('medicine', 'MED', 'คลินิกอายุรกรรม / โรคเรื้อรัง', 'อายุรกรรม', 'specialty', '["อายุรกรรม","อายุรแพทย์","เบาหวาน","ความดัน","โรคเรื้อรัง","หัวใจ","ไต","ระบบประสาท","ทางเดินอาหาร"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกอายุรกรรม', '', '043-810299', FALSE, 'closed', 'ผู้ป่วยนัดเจาะเลือด/ตรวจตามนัดกรุณามาตามเวลานัดและนำใบนัดพร้อมยาเดิมมาด้วย', FALSE, TRUE, 80) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('surgery', 'SURG', 'คลินิกศัลยกรรมทั่วไป', 'ศัลยกรรม', 'specialty', '["ศัลยกรรม","ผ่าตัด","ทำแผล","ตัดไหม","ศัลยแพทย์"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกศัลยกรรม', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจติดตามอาการ ผ่าตัด ทำแผล ตัดไหม ในเวลาราชการ (มีรอบเฉพาะทางนอกเวลา SMC บางวัน)', FALSE, TRUE, 90) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('ortho', 'ORTHO', 'คลินิกศัลยกรรมกระดูกและข้อ (ออร์โธปิดิกส์)', 'กระดูกและข้อ', 'specialty', '["กระดูก","ข้อ","กระดูกและข้อ","ออร์โธ","ออร์โธปิดิกส์","ปวดหลัง","ปวดเข่า","ใส่เฝือก","ถอดเฝือก"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกออร์โธปิดิกส์', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจโรคกระดูกและข้อ เฝือก และติดตามหลังผ่าตัด ในเวลาราชการ', FALSE, TRUE, 100) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('eye-ent', 'EYE-ENT', 'คลินิกตา (จักษุ) และ หู คอ จมูก (ENT)', 'ตา / หู คอ จมูก', 'specialty', '["ตา","จักษุ","หมอตา","วัดสายตา","ต้อกระจก","หู","คอ","จมูก","หูคอจมูก","ent","โสตศอนาสิก"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกจักษุ / โสต ศอ นาสิก', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจตาและหู คอ จมูก ในเวลาราชการ หากมีการขยายม่านตาแนะนำให้มีญาติพามาด้วย', FALSE, TRUE, 110) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('thai-med', 'TTM-PT', 'คลินิกแพทย์แผนไทยและกายภาพบำบัด', 'แพทย์แผนไทย / กายภาพ', 'specialty', '["แพทย์แผนไทย","แผนไทย","นวด","นวดไทย","ประคบ","ฝังเข็ม","กายภาพ","กายภาพบำบัด","เวชศาสตร์ฟื้นฟู"]'::jsonb, 'อาคารบริการแพทย์แผนไทยและเวชศาสตร์ฟื้นฟู', '', '043-810299', FALSE, 'closed', 'ให้บริการในเวลาราชการ พักกลางวัน 12:00–13:00 น. แนะนำโทรนัดหมายคิวล่วงหน้า', FALSE, TRUE, 120) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 1, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 1, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 2, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 2, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 3, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 3, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 4, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 4, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 5, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 5, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('checkup', 'CHK', 'คลินิกตรวจสุขภาพและขอใบรับรองแพทย์', 'ตรวจสุขภาพ / ใบรับรองแพทย์', 'support', '["ตรวจสุขภาพ","ใบรับรองแพทย์","ใบขับขี่","ตรวจร่างกาย","สมัครงาน","ตรวจเลือด"]'::jsonb, 'อาคารผู้ป่วยนอก จุดบริการตรวจสุขภาพ', '', '043-810299', FALSE, 'closed', 'กรณีตรวจเลือดที่ต้องงดน้ำงดอาหาร (8–12 ชม.) แนะนำมารับบริการช่วงเช้าก่อน 10:00 น. พร้อมนำบัตรประชาชนตัวจริง', FALSE, TRUE, 130) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('pharmacy', 'PHARM', 'ห้องจ่ายยาผู้ป่วยนอก', 'ห้องยาผู้ป่วยนอก', 'support', '["ห้องยา","จ่ายยา","รับยา","เภสัช","เภสัชกรรม","ยา"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '', '043-810299', FALSE, 'weekend_hours', 'ห้องจ่ายยาผู้ป่วยนอกเปิดตามเวลา OPD (จ.–ศ. 08:00–20:00 น., ส.–อา./วันหยุด 08:00–12:00 น.) ส่วนห้องจ่ายยาผู้ป่วยในและฉุกเฉินเปิดบริการ 24 ชั่วโมง', FALSE, TRUE, 140) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 0, 'เสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', NULL, FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 1, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 2, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 3, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 4, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 5, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_schedules (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 6, 'เสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', NULL, FALSE);

-- Sync Thai Public Holidays
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-01-01', 'วันขึ้นปีใหม่', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-01-02', 'วันหยุดราชการเพิ่มเติมช่วงปีใหม่', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-03-03', 'วันมาฆบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-06', 'วันจักรี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-13', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-14', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-15', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-05-04', 'วันฉัตรมงคล', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-05-31', 'วันวิสาขบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-06-01', 'วันหยุดชดเชยวันวิสาขบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-07-28', 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-07-29', 'วันอาสาฬหบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-07-30', 'วันเข้าพรรษา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-08-12', 'วันแม่แห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-10-13', 'วันนวมินทรมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-10-23', 'วันปิยมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-05', 'วันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-07', 'วันหยุดชดเชยวันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-10', 'วันรัฐธรรมนูญ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-31', 'วันสิ้นปี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-01-01', 'วันขึ้นปีใหม่', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-02-21', 'วันมาฆบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-02-22', 'วันหยุดชดเชยวันมาฆบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-06', 'วันจักรี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-13', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-14', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-15', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-05-04', 'วันฉัตรมงคล', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-05-20', 'วันวิสาขบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-18', 'วันอาสาฬหบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-19', 'วันเข้าพรรษา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-20', 'วันหยุดชดเชยวันอาสาฬหบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-28', 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-08-12', 'วันแม่แห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-10-13', 'วันนวมินทรมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-10-23', 'วันปิยมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-10-25', 'วันหยุดชดเชยวันปิยมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-05', 'วันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-06', 'วันหยุดชดเชยวันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-10', 'วันรัฐธรรมนูญ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-31', 'วันสิ้นปี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();

-- Sync Special Overrides

-- Sync Announcements

-- Sync FAQs
INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('general', 'สอบถามครับ', '[]'::jsonb, 'สอบถามเรื่องอะไรครับ', NULL, TRUE, TRUE);
INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('location', 'โรงพยาบาลกาฬสินธุ์ตั้งอยู่ที่ไหน เบอร์โทรติดต่ออะไร?', '["ที่อยู่","แผนที่","อยู่ไหน","ไปยังไง","เบอร์โทร","เบอร์ติดต่อ","ติดต่อโรงพยาบาล","ติดต่อรพ","เว็บไซต์"]'::jsonb, 'โรงพยาบาลกาฬสินธุ์
• ที่อยู่: 283 ถนนกาฬสินธุ์ ตำบลกาฬสินธุ์ อำเภอเมือง จังหวัดกาฬสินธุ์ 46000
• โทรศัพท์กลาง: 043-810299 หรือ 043-811299
• คลินิกพิเศษนอกเวลา (SMC): ต่อ 2812 หรือ 095-8897822
• ฉุกเฉินเรียกรถพยาบาล: 1669 (ตลอด 24 ชม.)
• เว็บไซต์: https://www.klsh.go.th', NULL, FALSE, TRUE);
INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('general', 'เช็คคิวตรวจหรือเลื่อนนัดแพทย์ได้ช่องทางไหนบ้าง?', '["เช็คคิว","จองคิว","เลื่อนนัด","หมอพร้อม","ใบนัด","คิวตรวจ"]'::jsonb, 'ผู้ป่วยสามารถตรวจสอบคิวและติดตามสถานะห้องตรวจได้ผ่านเว็บไซต์ทางการของโรงพยาบาลกาฬสินธุ์ (https://www.klsh.go.th) หรือระบบนัดหมายผ่านแอปพลิเคชันหมอพร้อม

หากต้องการเลื่อนนัดหรือสอบถามใบนัดเฉพาะคลินิก กรุณาโทรติดต่อโรงพยาบาลที่เบอร์ 043-810299 ในวันและเวลาราชการครับ', NULL, FALSE, TRUE);
INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('documents', 'ขอใบรับรองแพทย์ (สมัครงาน / ทำใบขับขี่) ต้องทำอย่างไร?', '["ใบรับรองแพทย์","ใบขับขี่","สมัครงาน","ตรวจสุขภาพ"]'::jsonb, 'การขอใบรับรองแพทย์ (สมัครงาน / ทำใบขับขี่ / เรียนต่อ):
• ให้บริการในเวลาราชการ วันจันทร์–ศุกร์ 08:00–16:00 น. (ปิดรับบัตร 15:00 น.)
• เตรียมบัตรประชาชนตัวจริงมาติดต่อจุดคัดกรอง/ห้องบัตร อาคารผู้ป่วยนอก
• หากเป็นใบรับรองแพทย์ที่ต้องเจาะเลือดหรือเอกซเรย์ แนะนำมาช่วงเช้า (ก่อน 10:00 น.) เพื่อให้ได้รับผลภายในวันเดียวครับ', 'checkup', FALSE, TRUE);
INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('hours', 'คลินิกพิเศษเฉพาะทางนอกเวลา (SMC) ต่างจากตรวจปกติอย่างไร ต้องเสียค่าใช้จ่ายเพิ่มไหม?', '["smc","คลินิกพิเศษ","นอกเวลา","ค่าบริการนอกเวลา","แพงไหม","เบิกได้ไหม"]'::jsonb, 'คลินิกพิเศษเฉพาะทางนอกเวลาราชการ (SMC) เป็นบริการตรวจโดยแพทย์เฉพาะทางในช่วงเย็นวันธรรมดา (16:30–20:30 น.) และช่วงเช้าวันเสาร์–อาทิตย์ (08:30–12:30 น.) ณ อาคารผู้ป่วยนอก ชั้น 1

• สะดวก รอคิวสั้นกว่าช่วงในเวลาราชการ
• มีค่าบริการแพทย์เฉพาะทางนอกเวลาเพิ่มเติมตามระเบียบกระทรวงสาธารณสุข (บางสิทธิไม่สามารถเบิกค่าธรรมเนียมแพทย์นอกเวลาได้)
• งดให้บริการในวันหยุดนักขัตฤกษ์

สอบถามตารางแพทย์และนัดหมาย: 043-810299 ต่อ 2812 หรือ 095-8897822', 'smc', FALSE, TRUE);
INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('rights', 'มาโรงพยาบาลกาฬสินธุ์ต้องเตรียมเอกสารอะไรบ้าง และใช้สิทธิอะไรได้บ้าง?', '["เอกสาร","บัตรประชาชน","สิทธิ","บัตรทอง","30 บาท","ประกันสังคม","ข้าราชการ","ใบส่งตัว","ทำบัตรใหม่"]'::jsonb, 'เอกสารหลักที่ต้องนำมาทุกครั้ง:
1. บัตรประชาชนตัวจริง (หรือสูติบัตรสำหรับเด็ก)
2. ใบนัดตรวจ และยาเดิมที่รับประทานอยู่ (ถ้ามี)
3. ใบส่งตัว (กรณีสิทธิบัตรทอง/ประกันสังคมที่สถานพยาบาลหลักอยู่นอก รพ.กาฬสินธุ์ และไม่ใช่กรณีฉุกเฉินวิกฤต)

โรงพยาบาลรองรับสิทธิหลักประกันสุขภาพแห่งชาติ (บัตรทอง 30 บาท), ประกันสังคม, สิทธิข้าราชการ/รัฐวิสาหกิจ, พ.ร.บ. และชำระเงินเอง สามารถตรวจสอบสิทธิได้ที่จุดคัดกรอง/ห้องบัตรครับ', NULL, FALSE, TRUE);
INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('visiting', 'เวลาเยี่ยมไข้ผู้ป่วยใน (IPD) กี่โมงถึงกี่โมง?', '["เยี่ยมไข้","เยี่ยมผู้ป่วย","เวลาเยี่ยม","หอผู้ป่วย","ipd","ตึกผู้ป่วยใน","ไปเยี่ยม"]'::jsonb, 'ระเบียบและช่วงเวลาเยี่ยมไข้ของแต่ละหอผู้ป่วยใน (Ward) โดยเฉพาะหอผู้ป่วยวิกฤต (ICU) และหอผู้ป่วยเด็ก อาจปรับตามมาตรการควบคุมการติดเชื้อในช่วงเวลานั้นๆ

แนะนำโทรสอบถามเวลาเยี่ยมของหอผู้ป่วยที่ต้องการก่อนเดินทางได้ที่เบอร์กลาง รพ.กาฬสินธุ์ 043-810299 และปฏิบัติตามมาตรการสวมหน้ากาก/ล้างมืออย่างเคร่งครัดครับ', NULL, FALSE, TRUE);

-- Sync Live Chat Sessions
INSERT INTO chat_sessions (user_id, display_name, picture_url, mode, reason, unread_count, last_message, last_message_at, updated_at) VALUES ('U78558d06f58f047a0792bda860997991', 'JAYjay💪🦾', 'https://sprofile.line-scdn.net/0hNcoZYg4IEUxCIw0pn_dvcjJzEiZhUkhePkxdKnZ3GHl6QVBKaxUNfScjR39-GlFNPkFXKH9zHXhgFDVqHjYafwF8MB4bYyBoPQYGTyRfSH4tDx9EZzcYTwdgTwcbTjIcNisnehdQDCUUVwtgDSJcKX5ULAA6WD5oanR9GkcRf88tIWYZb0VcKX4nR3z9', 'BOT', 'หมดเวลาอัตโนมัติ (คืนให้บอทดูแลต่อ)', 0, '👩‍⚕️ เทส', '2026-12-27T14:41:58.855Z', '2026-12-27T14:41:58.855Z') ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, picture_url = EXCLUDED.picture_url, mode = EXCLUDED.mode, reason = EXCLUDED.reason, unread_count = EXCLUDED.unread_count, last_message = EXCLUDED.last_message, last_message_at = EXCLUDED.last_message_at, updated_at = EXCLUDED.updated_at;
INSERT INTO chat_sessions (user_id, display_name, picture_url, mode, reason, unread_count, last_message, last_message_at, updated_at) VALUES ('Ua8281cef52f684e119e55d36fd43e6cb', 'Nid 🍋', 'https://sprofile.line-scdn.net/0heWqYGZB9OnhcICq8USVEByxwORJ_UWNqckR8H28jNE5lQHgseRN8Hj51ZxtjF3p6d0MnSmxwbR1QM00eQnbGTFsQZ0lhEn4ndE51nA', 'BOT', 'เจ้าหน้าที่กำลังดูแลแชท', 0, '👩‍⚕️ hello', '2026-12-19T10:15:54.603Z', '2026-12-19T15:56:57.150Z') ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, picture_url = EXCLUDED.picture_url, mode = EXCLUDED.mode, reason = EXCLUDED.reason, unread_count = EXCLUDED.unread_count, last_message = EXCLUDED.last_message, last_message_at = EXCLUDED.last_message_at, updated_at = EXCLUDED.updated_at;

COMMIT;
