-- ============================================================================
-- โรงพยาบาลกาฬสินธุ์ LINE OA Chatbot — โครงสร้างฐานข้อมูล PostgreSQL 17 (13 ตารางอ่านเข้าใจง่าย)
-- สร้างอัตโนมัติจากฐานข้อมูลสด (./data/hospital.sqlite)
-- วันเวลาส่งออก: 2026-12-30T04:42:48.828Z
-- ============================================================================

BEGIN;

-- 0. ลบชื่อตารางรุ่นเก่า (ที่เคยใช้ศัพท์เทคนิคอ่านยาก) เพื่อไม่ให้ค้างซ้ำซ้อนใน DBeaver
DROP VIEW IF EXISTS v_active_human_chats CASCADE;
DROP VIEW IF EXISTS v_clinic_weekly_hours CASCADE;
DROP TABLE IF EXISTS
  hospital_settings,
  clinic_schedules,
  holidays,
  schedule_overrides,
  announcements,
  unanswered_logs,
  faqs,
  processed_events,
  interaction_logs,
  chat_messages,
  chat_sessions
CASCADE;

-- 1. ตารางทั้ง 13 ตาราง (ตั้งชื่อให้อ่านง่าย เข้าใจทันที + คำอธิบายภาษาไทยใน DBeaver)

-- [ตารางที่ 1] admins: บัญชีผู้ใช้งานและรหัสผ่านแอดมิน (เพิ่มแถวหรือเปลี่ยนรหัสผ่านใน DBeaver ได้โดยตรง!)
CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'staff')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE admins IS 'บัญชีผู้ใช้และรหัสผ่านแอดมิน/เจ้าหน้าที่ (แก้รหัสหรือเพิ่มผู้ใช้ในตารางนี้ได้โดยตรง)';
CREATE INDEX IF NOT EXISTS idx_admins_active_username ON admins (is_active, username);

-- [ตารางที่ 2] hospital_info: ข้อมูลพื้นฐานโรงพยาบาล (ชื่อ, เบอร์โทร, ที่อยู่, แผนที่)
CREATE TABLE IF NOT EXISTS hospital_info (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE hospital_info IS 'ข้อมูลพื้นฐานโรงพยาบาล (ชื่อ รพ., เบอร์โทร, ที่อยู่, แผนที่, ข้อความต้อนรับ)';

-- [ตารางที่ 3] clinics: รายชื่อคลินิกและแผนกให้บริการทั้งหมด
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
COMMENT ON TABLE clinics IS 'รายชื่อคลินิกและแผนกให้บริการทั้งหมด 19 หน่วยบริการ';
CREATE INDEX IF NOT EXISTS idx_clinics_active_sort ON clinics (is_active, sort_order, name_th);

-- [ตารางที่ 4] clinic_open_hours: วันและเวลาเปิด-ปิดของแต่ละคลินิก
CREATE TABLE IF NOT EXISTS clinic_open_hours (
  id SERIAL PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 7),
  session_label TEXT NOT NULL DEFAULT '',
  open_time TEXT NOT NULL,
  close_time TEXT NOT NULL,
  last_reg_time TEXT,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE
);
COMMENT ON TABLE clinic_open_hours IS 'ตารางวันและเวลาเปิด-ปิดรายสัปดาห์ของแต่ละคลินิก';
CREATE INDEX IF NOT EXISTS idx_clinic_open_hours_lookup ON clinic_open_hours (clinic_id, day_of_week);

-- [ตารางที่ 5] public_holidays: ปฏิทินวันหยุดราชการและวันนักขัตฤกษ์
CREATE TABLE IF NOT EXISTS public_holidays (
  date DATE PRIMARY KEY,
  name_th TEXT NOT NULL,
  is_official_holiday BOOLEAN NOT NULL DEFAULT TRUE,
  notes_th TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE public_holidays IS 'ปฏิทินวันหยุดราชการและวันนักขัตฤกษ์';

-- [ตารางที่ 6] clinic_special_hours: แจ้งปิดคลินิกพิเศษ หรือเปิดเวลาพิเศษเฉพาะวัน
CREATE TABLE IF NOT EXISTS clinic_special_hours (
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
COMMENT ON TABLE clinic_special_hours IS 'รายการแจ้งปิดคลินิกพิเศษ หรือเปิดเวลาพิเศษเฉพาะวัน';
CREATE INDEX IF NOT EXISTS idx_clinic_special_hours_date ON clinic_special_hours (date, clinic_id);

-- [ตารางที่ 7] hospital_announcements: ประกาศแจ้งเตือนผู้ป่วยหน้าแชท LINE
CREATE TABLE IF NOT EXISTS hospital_announcements (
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
COMMENT ON TABLE hospital_announcements IS 'ประกาศแจ้งเตือนผู้ป่วยที่แสดงบนการ์ด LINE OA';
CREATE INDEX IF NOT EXISTS idx_hospital_announcements_dates ON hospital_announcements (is_active, start_date, end_date);

-- [ตารางที่ 8] faq_questions_answers: คลังคำถาม-คีย์เวิร์ด-คำตอบ 27 หมวดบริการ
CREATE TABLE IF NOT EXISTS faq_questions_answers (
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
COMMENT ON TABLE faq_questions_answers IS 'คลังคำถาม-คีย์เวิร์ด-คำตอบ 27 หมวดบริการโรงพยาบาล';
CREATE INDEX IF NOT EXISTS idx_faq_questions_answers_cat ON faq_questions_answers (is_active, category);
CREATE INDEX IF NOT EXISTS idx_faq_questions_answers_verified ON faq_questions_answers (verified);

-- [ตารางที่ 9] patient_chat_rooms: ห้องแชทผู้ป่วยรายบุคคลและสถานะโหมดบอท/พนักงาน
CREATE TABLE IF NOT EXISTS patient_chat_rooms (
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
COMMENT ON TABLE patient_chat_rooms IS 'ห้องแชทผู้ป่วยรายบุคคลและสถานะโหมดบอท/พนักงาน';
CREATE INDEX IF NOT EXISTS idx_patient_chat_rooms_mode ON patient_chat_rooms (mode, last_message_at DESC);

-- [ตารางที่ 10] patient_chat_messages: ข้อความสนทนาในห้องแชทผู้ป่วย
CREATE TABLE IF NOT EXISTS patient_chat_messages (
  id SERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES patient_chat_rooms(user_id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('user', 'bot', 'staff')),
  message_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE patient_chat_messages IS 'ข้อความสนทนาระหว่างผู้ป่วย บอท และเจ้าหน้าที่';
CREATE INDEX IF NOT EXISTS idx_patient_chat_messages_user ON patient_chat_messages (user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_patient_chat_messages_sender ON patient_chat_messages (sender, id DESC);

-- [ตารางที่ 11] bot_answer_history: ประวัติการตอบคำถามของบอทและความเร็ว
CREATE TABLE IF NOT EXISTS bot_answer_history (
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
COMMENT ON TABLE bot_answer_history IS 'ประวัติการตอบคำถามของบอท ความมั่นใจ และความเร็ว (ms)';
CREATE INDEX IF NOT EXISTS idx_bot_answer_history_created ON bot_answer_history (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bot_answer_history_unanswered ON bot_answer_history (is_unanswered, resolved_faq_id);

-- [ตารางที่ 12] unanswered_questions: คำถามที่บอทยังตอบไม่ได้ รอนำมาสอนเพิ่ม (ตามหลัก PDPA)
CREATE TABLE IF NOT EXISTS unanswered_questions (
  id SERIAL PRIMARY KEY,
  sanitized_query TEXT NOT NULL,
  source_stage TEXT NOT NULL DEFAULT 'AI_UNKNOWN',
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'DISMISSED')),
  resolved_faq_id INTEGER REFERENCES faq_questions_answers(id) ON DELETE SET NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE unanswered_questions IS 'คำถามที่บอทยังตอบไม่ได้ รอแอดมินสอนเป็น FAQ (ไม่เก็บ userId ตามหลัก PDPA)';
CREATE INDEX IF NOT EXISTS idx_unanswered_questions_status ON unanswered_questions (status, occurrence_count DESC, last_seen_at DESC);

-- [ตารางที่ 13] line_webhook_events: รหัสข้อความจาก LINE สำหรับกันบอทตอบซ้ำ
CREATE TABLE IF NOT EXISTS line_webhook_events (
  event_id TEXT PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE line_webhook_events IS 'รหัส Webhook Event จาก LINE เพื่อป้องกันบอทตอบข้อความซ้ำ';
CREATE INDEX IF NOT EXISTS idx_line_webhook_events_time ON line_webhook_events (received_at);

-- 2. มุมมองข้อมูลสำเร็จรูป (SQL Views) สำหรับเปิดดูรายงานใน DBeaver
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
LEFT JOIN clinic_open_hours s ON s.clinic_id = c.id
WHERE c.is_active = TRUE
ORDER BY c.sort_order, s.day_of_week, s.open_time;

CREATE OR REPLACE VIEW v_active_patient_chats AS
SELECT user_id, display_name, mode, unread_count, last_message, last_message_at, expires_at
FROM patient_chat_rooms
WHERE mode = 'HUMAN' OR unread_count > 0
ORDER BY unread_count DESC, last_message_at DESC;

-- 3. ซิงก์ข้อมูลล่าสุดเข้าตารางทั้ง 13 ตาราง
TRUNCATE TABLE clinic_open_hours, clinic_special_hours, hospital_announcements, unanswered_questions, faq_questions_answers RESTART IDENTITY CASCADE;

-- ซิงก์ตาราง admins (ใช้ ON CONFLICT เพื่อรักษาข้อมูลและรหัสผ่านล่าสุด)
INSERT INTO admins (id, username, password, display_name, role, is_active, last_login_at, created_at, updated_at) VALUES (1, 'Admin', '1234', 'ผู้ดูแลระบบหลัก', 'admin', TRUE, NULL, '2026-12-30T04:42:45.448Z', '2026-12-30T04:42:45.448Z') ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password, display_name = EXCLUDED.display_name, role = EXCLUDED.role, is_active = EXCLUDED.is_active, last_login_at = EXCLUDED.last_login_at, updated_at = EXCLUDED.updated_at;
SELECT setval(pg_get_serial_sequence('admins', 'id'), COALESCE((SELECT MAX(id) FROM admins), 1), true);

-- ซิงก์ตาราง hospital_info
INSERT INTO hospital_info (key, value) VALUES ('hospital_name', 'โรงพยาบาลกาฬสินธุ์') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('hospital_short_name', 'รพ.กาฬสินธุ์') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('address', '283 ถนนกาฬสินธุ์ ตำบลกาฬสินธุ์ อำเภอเมือง จังหวัดกาฬสินธุ์ 46000') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('main_phone', '043-810299') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('alt_phone', '043-811299') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('smc_phone', '043-810299 ต่อ 2812 หรือ 095-8897822') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('emergency_phone', '1669') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('website', 'https://www.klsh.go.th') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('maps_url', 'https://www.google.com/maps/search/?api=1&query=%E0%B9%82%E0%B8%A3%E0%B8%87%E0%B8%9E%E0%B8%A2%E0%B8%B2%E0%B8%9A%E0%B8%B2%E0%B8%A5%E0%B8%81%E0%B8%B2%E0%B8%AC%E0%B8%AA%E0%B8%B4%E0%B8%99%E0%B8%98%E0%B8%B8%E0%B9%8C+283+%E0%B8%96%E0%B8%99%E0%B8%99%E0%B8%81%E0%B8%B2%E0%B8%AC%E0%B8%AA%E0%B8%B4%E0%B8%99%E0%B8%98%E0%B8%B8%E0%B9%8C') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
INSERT INTO hospital_info (key, value) VALUES ('welcome_notice', 'สวัสดีค่ะ ขอบคุณที่ติดต่อโรงพยาบาลกาฬสินธุ์ ขณะนี้ระบบให้ข้อมูลบริการทั่วไปเท่านั้น กรุณาอย่าส่งเลขบัตรประชาชน HN ภาพบัตรประชาชน หรือข้อมูลสุขภาพส่วนบุคคลในห้องแชท (ข้อมูลต้นแบบรอหน่วยงานยืนยัน โทร 043-810299 • หากฉุกเฉินโทร 1669)') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();

-- ซิงก์ตาราง clinics และ clinic_open_hours
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('er', 'ER', 'ห้องอุบัติเหตุและฉุกเฉิน (ER)', 'ฉุกเฉิน 24 ชม.', 'emergency', '["ฉุกเฉิน","ห้องฉุกเฉิน","อุบัติเหตุ","er","24 ชั่วโมง","รถพยาบาล","1669"]'::jsonb, 'อาคารอุบัติเหตุและฉุกเฉิน ชั้น 1', '', '1669', TRUE, 'open_24h', 'เปิดให้บริการตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุดราชการ สำหรับผู้ป่วยอุบัติเหตุและภาวะฉุกเฉินวิกฤต หากมีอาการรุนแรงโทร 1669 ทันที (เจ้าของข้อมูลที่ควรตรวจสอบ: ห้องฉุกเฉิน • รอหน่วยงานยืนยัน)', FALSE, TRUE, 10) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('opd-general', 'OPD', 'แผนกผู้ป่วยนอกทั่วไป (OPD ในเวลาราชการ)', 'OPD ในเวลา', 'general', '["opd","ผู้ป่วยนอก","ตรวจโรคทั่วไป","ตรวจทั่วไป","ในเวลา","ในเวลาราชการ","โรงพยาบาล","รพ","หาหมอ","ตรวจโรค"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '', '043-810299', FALSE, 'closed', 'กรุณานำบัตรประชาชนตัวจริงมาติดต่อจุดคัดกรอง/ห้องบัตร ปิดรับบัตรคิวในเวลาราชการเวลา 15:30 น. (เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • รอหน่วยงานยืนยัน)', FALSE, TRUE, 20) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-general', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('opd-afterhours', 'OPD-AH', 'คลินิกตรวจโรคทั่วไปนอกเวลาราชการ', 'ตรวจนอกเวลาทั่วไป', 'general', '["นอกเวลาทั่วไป","ตรวจนอกเวลา","บริการนอกเวลา","คลินิกนอกเวลาทั่วไป","ตรวจโรคทั่วไปนอกเวลา","ตรวจเย็น"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '', '043-810299', FALSE, 'weekend_hours', 'ให้บริการตรวจโรคทั่วไปนอกเวลาราชการ (จ.–ศ. 16:00–20:00 น.) และวันเสาร์–อาทิตย์/วันหยุดนักขัตฤกษ์ (08:00–12:00 น.) ส่วนคลินิกพิเศษเฉพาะทางนอกเวลา (SMC) เปิด จ.–ศ. 16:30–20:30 น. และ ส.–อา. 08:30–12:30 น. โทร 043-810299 ต่อ 2812 (เจ้าของข้อมูลที่ควรตรวจสอบ: ประชาสัมพันธ์/งานผู้ป่วยนอก • รอหน่วยงานยืนยัน)', FALSE, TRUE, 30) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 0, 'วันเสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', '11:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 1, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 2, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 3, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 4, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 5, 'นอกเวลาราชการ (ช่วงเย็น)', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('opd-afterhours', 6, 'วันเสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', '11:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('smc', 'SMC', 'คลินิกพิเศษเฉพาะทางนอกเวลาราชการ (SMC)', 'คลินิกนอกเวลา (SMC)', 'smc', '["smc","คลินิกพิเศษ","คลินิกพิเศษนอกเวลา","คลินิกนอกเวลา","เฉพาะทางนอกเวลา","คลินิกเย็น","หมอเฉพาะทางนอกเวลา"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '2812', '095-8897822', FALSE, 'closed', 'แพทย์เฉพาะทางหลายสาขาหมุนเวียนออกตรวจ งดให้บริการวันหยุดนักขัตฤกษ์ แนะนำโทรตรวจสอบตารางแพทย์ล่วงหน้า 043-810299 ต่อ 2812 หรือ 095-8897822 (เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • รอหน่วยงานยืนยัน)', FALSE, TRUE, 40) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 0, 'รอบเช้า (ส.–อา.)', '08:30', '12:30', '11:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 1, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 2, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 3, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 4, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 5, 'รอบเย็น (จ.–ศ.)', '16:30', '20:30', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('smc', 6, 'รอบเช้า (ส.–อา.)', '08:30', '12:30', '11:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('medical-records', 'MRD', 'ห้องบัตรและงานเวชระเบียน', 'ห้องบัตร / เวชระเบียน', 'support', '["ห้องบัตร","เวชระเบียน","ทำบัตรผู้ป่วย","ลงทะเบียนผู้ป่วย"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '', '043-810299', FALSE, 'weekend_hours', 'จุดทำบัตรและลงทะเบียนผู้ป่วยนอกเปิดตามเวลา OPD (จ.–ศ. ในเวลา 07:30–16:00 น., นอกเวลา 16:00–20:00 น. และ ส.–อา./วันหยุดราชการ เปิดจุดลงทะเบียนตรวจนอกเวลาช่วงเช้า 08:00–12:00 น.) ส่วนงานขอสำเนาเวชระเบียน/เอกสารรับรองเปิดเฉพาะ จ.–ศ. ในเวลาราชการ และผู้ป่วยฉุกเฉินลงทะเบียนที่ห้องฉุกเฉิน ER ได้ตลอด 24 ชม. (เจ้าของข้อมูลที่ควรตรวจสอบ: เวชระเบียน • รอหน่วยงานยืนยัน)', FALSE, TRUE, 45) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 0, 'เสาร์-อาทิตย์ / วันหยุดราชการ (จุดตรวจนอกเวลา)', '08:00', '12:00', '11:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 1, 'ในเวลาราชการ (เปิดรับคิวเช้า)', '07:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 1, 'จุดลงทะเบียนนอกเวลาราชการ', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 2, 'ในเวลาราชการ (เปิดรับคิวเช้า)', '07:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 2, 'จุดลงทะเบียนนอกเวลาราชการ', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 3, 'ในเวลาราชการ (เปิดรับคิวเช้า)', '07:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 3, 'จุดลงทะเบียนนอกเวลาราชการ', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 4, 'ในเวลาราชการ (เปิดรับคิวเช้า)', '07:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 4, 'จุดลงทะเบียนนอกเวลาราชการ', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 5, 'ในเวลาราชการ (เปิดรับคิวเช้า)', '07:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 5, 'จุดลงทะเบียนนอกเวลาราชการ', '16:00', '20:00', '19:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medical-records', 6, 'เสาร์-อาทิตย์ / วันหยุดราชการ (จุดตรวจนอกเวลา)', '08:00', '12:00', '11:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('dental', 'DENT', 'คลินิกทันตกรรม', 'ทันตกรรม', 'specialty', '["ทันตกรรม","คลินิกทันตกรรม","คลินิกทำฟัน","ทำฟัน","หมอฟัน","ถอนฟัน","อุดฟัน","ขูดหินปูน","ปวดฟัน","คลินิกแข่ว","ปวดแข่ว","หลกแข่ว","ทำแข่ว"]'::jsonb, 'กลุ่มงานทันตกรรม อาคารผู้ป่วยนอก', '', '043-810299', FALSE, 'closed', 'เปิดให้บริการในเวลาราชการ จ.–ศ. (พักกลางวัน 12:00–13:00 น. ปิดวันเสาร์–อาทิตย์และวันหยุดราชการ) บางหัตถการจำกัดคิวต่อวัน แนะนำจองคิวหรือมารับบัตรคิวช่วงเช้า (เจ้าของข้อมูลที่ควรตรวจสอบ: ทันตกรรม • รอหน่วยงานยืนยัน)', FALSE, TRUE, 50) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 1, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 1, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 2, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 2, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 3, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 3, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 4, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 4, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 5, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('dental', 5, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('anc', 'ANC', 'คลินิกฝากครรภ์ (ANC) และสูติ-นรีเวชกรรม', 'ฝากครรภ์ / สูติฯ', 'specialty', '["ฝากครรภ์","คลินิกฝากครรภ์","ฝากท้อง","anc","สูติ","สูติกรรม","สูตินรีเวช","นรีเวช","ตั้งครรภ์","ตรวจครรภ์"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกสูติ-นรีเวชกรรม', '', '043-810299', FALSE, 'closed', 'ให้บริการฝากครรภ์และตรวจหลังคลอดในเวลาราชการ จ.–ศ. กรุณานำสมุดสีชมพูและบัตรประชาชนมาด้วย กรณีเจ็บครรภ์คลอดหรือน้ำเดินติดต่อห้องคลอด/ห้องฉุกเฉินได้ตลอด 24 ชม. (เจ้าของข้อมูลที่ควรตรวจสอบ: สูติกรรม/กุมารเวชกรรม • รอหน่วยงานยืนยัน)', FALSE, TRUE, 60) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('anc', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('pediatrics', 'PED', 'คลินิกกุมารเวชกรรม คลินิกเด็กดี และวัคซีนเด็ก', 'กุมารเวช / เด็กดี', 'specialty', '["กุมาร","กุมารเวช","คลินิกเด็ก","คลินิกเด็กดี","คลินิกวัคซีน","หมอเด็ก"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกกุมารเวชกรรม', '', '043-810299', FALSE, 'closed', 'ตรวจรักษาเด็กทั่วไปในเวลาราชการ จ.–ศ. สำหรับคลินิกเด็กดี (ฉีดวัคซีนเด็กและตรวจพัฒนาการ) จะแยกวันให้บริการเฉพาะในเวลาราชการ แนะนำดูวันนัดในสมุดสีชมพูหรือโทรสอบถาม 043-810299 ก่อนเดินทาง (เจ้าของข้อมูลที่ควรตรวจสอบ: สูติกรรม/กุมารเวชกรรม & งานสร้างเสริมภูมิคุ้มกัน • รอหน่วยงานยืนยัน)', FALSE, TRUE, 70) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pediatrics', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('medicine', 'MED', 'คลินิกอายุรกรรมและเฉพาะทางอายุรศาสตร์ (เบาหวาน/ความดัน/หัวใจ/ประสาท/ผิวหนัง)', 'อายุรกรรม / เฉพาะทาง', 'specialty', '["อายุรกรรม","คลินิกอายุรกรรม","อายุรแพทย์","คลินิกเบาหวาน","เบาหวาน","คลินิกความดัน","ความดัน","คลินิกหัวใจ","คลินิกระบบประสาท","คลินิกผิวหนัง","โรคเรื้อรัง"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกอายุรกรรม', '', '043-810299', FALSE, 'closed', 'คลินิกอายุรกรรมทั่วไปเปิด จ.–ศ. 08:00–16:00 น. ส่วนคลินิกเฉพาะทางย่อย (เบาหวาน ความดัน โรคหัวใจ ระบบประสาท โรคไต ผิวหนัง) ออกตรวจแยกตามตารางแพทย์ในแต่ละวัน แนะนำตรวจสอบวันในใบนัดหรือโทรสอบถามงานผู้ป่วยนอก 043-810299 (เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • รอหน่วยงานยืนยัน)', FALSE, TRUE, 80) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('medicine', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('surgery', 'SURG', 'คลินิกศัลยกรรมทั่วไป', 'ศัลยกรรม', 'specialty', '["ศัลยกรรม","คลินิกศัลยกรรม","ผ่าตัด","ทำแผล","ตัดไหม","ศัลยแพทย์"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกศัลยกรรม', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจติดตามอาการ ผ่าตัด ทำแผล ตัดไหม ในเวลาราชการ จ.–ศ. (มีแพทย์ออกตรวจนอกเวลา SMC บางวัน) โทร 043-810299 (เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • รอหน่วยงานยืนยัน)', FALSE, TRUE, 90) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('surgery', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('ortho', 'ORTHO', 'คลินิกศัลยกรรมกระดูกและข้อ (ออร์โธปิดิกส์)', 'กระดูกและข้อ', 'specialty', '["กระดูก","คลินิกกระดูก","หมอกระดูก","กระดูกและข้อ","ออร์โธ","ออร์โธปิดิกส์","ใส่เฝือก","ถอดเฝือก"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกออร์โธปิดิกส์', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจโรคกระดูกและข้อ เฝือก และติดตามหลังผ่าตัด ในเวลาราชการ จ.–ศ. (สามารถสอบถามรอบแพทย์เฉพาะทางนอกเวลา SMC ต่อ 2812) (เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • รอหน่วยงานยืนยัน)', FALSE, TRUE, 100) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('ortho', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('eye-ent', 'EYE-ENT', 'คลินิกจักษุ (ตา) และ คลินิกหู คอ จมูก (ENT)', 'จักษุ / หู คอ จมูก', 'specialty', '["คลินิกจักษุ","จักษุ","คลินิกตา","หมอตา","วัดสายตา","ต้อกระจก","คลินิกหูคอจมูก","หูคอจมูก","ent","โสตศอนาสิก"]'::jsonb, 'อาคารผู้ป่วยนอก แผนกจักษุ / โสต ศอ นาสิก', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจจักษุ (ตา) และหู คอ จมูก ในเวลาราชการ จ.–ศ. หากมีการหยอดยาขยายม่านตาควรงดขับรถและมีญาติพามาด้วย (เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • รอหน่วยงานยืนยัน)', FALSE, TRUE, 110) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('eye-ent', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('psychiatry', 'PSYCH', 'คลินิกจิตเวชและสุขภาพจิต', 'จิตเวช / สุขภาพจิต', 'specialty', '["คลินิกจิตเวช","คลินิกสุขภาพจิต","จิตเวช","สุขภาพจิต","จิตแพทย์"]'::jsonb, 'อาคารผู้ป่วยนอก คลินิกจิตเวชและสุขภาพจิต', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจและให้คำปรึกษาโดยจิตแพทย์ นักจิตวิทยา และทีมสหวิชาชีพ ในเวลาราชการ จ.–ศ. (สายด่วนสุขภาพจิตกรมสุขภาพจิต โทร 1323 ตลอด 24 ชม.) แนะนำโทรนัดหมายล่วงหน้าที่ 043-810299 (เจ้าของข้อมูลที่ควรตรวจสอบ: จิตเวช/สุขภาพจิต • รอหน่วยงานยืนยัน)', FALSE, TRUE, 115) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('psychiatry', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('psychiatry', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('psychiatry', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('psychiatry', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('psychiatry', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('thai-med', 'TTM-PT', 'คลินิกเวชศาสตร์ฟื้นฟู กายภาพบำบัด และแพทย์แผนไทย', 'กายภาพ / แพทย์แผนไทย', 'specialty', '["กายภาพบำบัด","กายภาพ","เวชศาสตร์ฟื้นฟู","คลินิกฟื้นฟู","ห้องกายภาพ","แพทย์แผนไทย","แผนไทย","นวดไทย","ประคบ","ฝังเข็ม"]'::jsonb, 'อาคารเวชศาสตร์ฟื้นฟู กายภาพบำบัด และแพทย์แผนไทย', '', '043-810299', FALSE, 'closed', 'ให้บริการกายภาพบำบัด กิจกรรมบำบัด เวชศาสตร์ฟื้นฟู และแพทย์แผนไทย ในเวลาราชการ จ.–ศ. (พักกลางวัน 12:00–13:00 น.) แนะนำโทรนัดหมายคิวล่วงหน้า 043-810299 (เจ้าของข้อมูลที่ควรตรวจสอบ: เวชศาสตร์ฟื้นฟู • รอหน่วยงานยืนยัน)', FALSE, TRUE, 120) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 1, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 1, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 2, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 2, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 3, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 3, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 4, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 4, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 5, 'ช่วงเช้า', '08:00', '12:00', '11:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('thai-med', 5, 'ช่วงบ่าย', '13:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('checkup', 'CHK', 'คลินิกตรวจสุขภาพและขอใบรับรองแพทย์', 'ตรวจสุขภาพ / ใบรับรอง', 'support', '["ตรวจสุขภาพ","คลินิกตรวจสุขภาพ","ใบรับรองแพทย์","ตรวจร่างกาย"]'::jsonb, 'อาคารผู้ป่วยนอก จุดบริการตรวจสุขภาพ', '', '043-810299', FALSE, 'closed', 'ให้บริการตรวจสุขภาพและขอใบรับรองแพทย์ในเวลาราชการ จ.–ศ. กรณีตรวจเลือดที่ต้องงดน้ำงดอาหาร (8–12 ชม.) แนะนำมารับบริการช่วงเช้าก่อน 10:00 น. พร้อมนำบัตรประชาชนตัวจริง (เจ้าของข้อมูลที่ควรตรวจสอบ: งานตรวจสุขภาพ • รอหน่วยงานยืนยัน)', FALSE, TRUE, 130) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('checkup', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:00', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('pharmacy', 'PHARM', 'ห้องจ่ายยาผู้ป่วยนอก (งานเภสัชกรรม)', 'ห้องยาผู้ป่วยนอก', 'support', '["ห้องยา","ห้องจ่ายยา","จ่ายยา","รับยา","เภสัช","เภสัชกรรม"]'::jsonb, 'อาคารผู้ป่วยนอก ชั้น 1', '', '043-810299', FALSE, 'weekend_hours', 'ห้องจ่ายยาผู้ป่วยนอกเปิดตามเวลาคลินิก OPD (จ.–ศ. 08:00–20:00 น., ส.–อา./วันหยุดราชการ 08:00–12:00 น.) ส่วนห้องจ่ายยาผู้ป่วยในและฉุกเฉินเปิดบริการตลอด 24 ชั่วโมง (เจ้าของข้อมูลที่ควรตรวจสอบ: งานเภสัชกรรม • รอหน่วยงานยืนยัน)', FALSE, TRUE, 140) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 0, 'เสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', NULL, FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 1, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 2, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 3, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 4, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 5, 'ในเวลาและนอกเวลา', '08:00', '20:00', NULL, FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('pharmacy', 6, 'เสาร์-อาทิตย์ / วันหยุด', '08:00', '12:00', NULL, FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('lab', 'LAB', 'ห้องปฏิบัติการทางการแพทย์ (ห้องแล็บ / เจาะเลือด)', 'ห้องแล็บ / เจาะเลือด', 'support', '["ห้องแล็บ","ห้องแลป","ห้องเจาะเลือด","ห้องปฏิบัติการ"]'::jsonb, 'อาคารผู้ป่วยนอก จุดเจาะเลือด / กลุ่มงานเทคนิคการแพทย์', '', '043-810299', FALSE, 'closed', 'จุดเจาะเลือดผู้ป่วยนอกเปิดรับคิวตั้งแต่ช่วงเช้าในวันราชการ จ.–ศ. 07:00–16:00 น. (ผู้ป่วยนัดเจาะเลือดงดอาหารแนะนำมา 07:00–10:00 น.) ส่วนห้องแล็บผู้ป่วยฉุกเฉินและผู้ป่วยในเปิดตลอด 24 ชม. (เจ้าของข้อมูลที่ควรตรวจสอบ: ห้องปฏิบัติการ • รอหน่วยงานยืนยัน)', FALSE, TRUE, 150) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('lab', 1, 'จุดเจาะเลือดผู้ป่วยนอก (จ.–ศ.)', '07:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('lab', 2, 'จุดเจาะเลือดผู้ป่วยนอก (จ.–ศ.)', '07:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('lab', 3, 'จุดเจาะเลือดผู้ป่วยนอก (จ.–ศ.)', '07:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('lab', 4, 'จุดเจาะเลือดผู้ป่วยนอก (จ.–ศ.)', '07:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('lab', 5, 'จุดเจาะเลือดผู้ป่วยนอก (จ.–ศ.)', '07:00', '16:00', '15:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('radiology', 'RAD', 'แผนกรังสีวิทยาและการตรวจพิเศษ (เอกซเรย์ / CT / MRI / อัลตราซาวด์)', 'รังสีวิทยา / เอกซเรย์', 'support', '["รังสีวิทยา","ห้องเอกซเรย์","แผนกเอกซเรย์","ห้องอัลตราซาวด์"]'::jsonb, 'กลุ่มงานรังสีวิทยา อาคารผู้ป่วยนอก/อาคารวินิจฉัย', '', '043-810299', FALSE, 'closed', 'บริการเอกซเรย์ผู้ป่วยนอกในเวลาราชการ จ.–ศ. 08:00–16:00 น. (กรณีอุบัติเหตุ/ฉุกเฉินให้บริการเอกซเรย์ตลอด 24 ชม.) การตรวจพิเศษ เช่น อัลตราซาวด์, CT Scan, MRI ต้องนัดคิวล่วงหน้าตามใบสั่งแพทย์ (เจ้าของข้อมูลที่ควรตรวจสอบ: รังสีวิทยา/ตรวจพิเศษ • รอหน่วยงานยืนยัน)', FALSE, TRUE, 160) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('radiology', 1, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('radiology', 2, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('radiology', 3, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('radiology', 4, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('radiology', 5, 'ในเวลาราชการ', '08:00', '16:00', '15:30', FALSE);
INSERT INTO clinics (id, code, name_th, short_name_th, category, aliases_json, building, phone_ext, direct_phone, is_24h, holiday_policy, notes_th, verified, is_active, sort_order) VALUES ('blood-bank', 'BLOOD', 'งานธนาคารเลือด (รับบริจาคโลหิต)', 'ธนาคารเลือด', 'support', '["ธนาคารเลือด","บริจาคเลือด","บริจาคโลหิต","จุดรับบริจาคโลหิต"]'::jsonb, 'งานธนาคารเลือด กลุ่มงานเทคนิคการแพทย์', '', '043-810299', FALSE, 'closed', 'เปิดรับบริจาคโลหิตในวันและเวลาราชการ จ.–ศ. 08:30–16:00 น. (สำหรับวันเสาร์–อาทิตย์หรือวันหยุดพิเศษ แนะนำโทรตรวจสอบรอบเปิดรับบริจาคที่ 043-810299 ก่อนเดินทาง) กรุณาพักผ่อนให้เพียงพออย่างน้อย 6 ชม. และนำบัตรประชาชนมาด้วย (เจ้าของข้อมูลที่ควรตรวจสอบ: งานธนาคารเลือด/ประชาสัมพันธ์ • รอหน่วยงานยืนยัน)', FALSE, TRUE, 170) ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_th = EXCLUDED.name_th, short_name_th = EXCLUDED.short_name_th, category = EXCLUDED.category, aliases_json = EXCLUDED.aliases_json, building = EXCLUDED.building, phone_ext = EXCLUDED.phone_ext, direct_phone = EXCLUDED.direct_phone, is_24h = EXCLUDED.is_24h, holiday_policy = EXCLUDED.holiday_policy, notes_th = EXCLUDED.notes_th, verified = EXCLUDED.verified, is_active = EXCLUDED.is_active, sort_order = EXCLUDED.sort_order, updated_at = NOW();
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('blood-bank', 1, 'ในเวลาราชการ', '08:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('blood-bank', 2, 'ในเวลาราชการ', '08:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('blood-bank', 3, 'ในเวลาราชการ', '08:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('blood-bank', 4, 'ในเวลาราชการ', '08:30', '16:00', '15:30', FALSE);
INSERT INTO clinic_open_hours (clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed) VALUES ('blood-bank', 5, 'ในเวลาราชการ', '08:30', '16:00', '15:30', FALSE);

-- ซิงก์ตาราง public_holidays
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-01-01', 'วันขึ้นปีใหม่', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-01-02', 'วันหยุดราชการเพิ่มเติมช่วงปีใหม่', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-03-03', 'วันมาฆบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-06', 'วันจักรี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-13', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-14', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-04-15', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-05-04', 'วันฉัตรมงคล', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-05-31', 'วันวิสาขบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-06-01', 'วันหยุดชดเชยวันวิสาขบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-07-28', 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-07-29', 'วันอาสาฬหบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-07-30', 'วันเข้าพรรษา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-08-12', 'วันแม่แห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-10-13', 'วันนวมินทรมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-10-23', 'วันปิยมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-05', 'วันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-07', 'วันหยุดชดเชยวันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-10', 'วันรัฐธรรมนูญ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2026-12-31', 'วันสิ้นปี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-01-01', 'วันขึ้นปีใหม่', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-02-21', 'วันมาฆบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-02-22', 'วันหยุดชดเชยวันมาฆบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-06', 'วันจักรี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-13', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-14', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-04-15', 'วันสงกรานต์', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-05-04', 'วันฉัตรมงคล', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-05-20', 'วันวิสาขบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-06-03', 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-18', 'วันอาสาฬหบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-19', 'วันเข้าพรรษา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-20', 'วันหยุดชดเชยวันอาสาฬหบูชา', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-07-28', 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-08-12', 'วันแม่แห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-10-13', 'วันนวมินทรมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-10-23', 'วันปิยมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-10-25', 'วันหยุดชดเชยวันปิยมหาราช', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-05', 'วันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-06', 'วันหยุดชดเชยวันพ่อแห่งชาติ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-10', 'วันรัฐธรรมนูญ', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();
INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th) VALUES ('2027-12-31', 'วันสิ้นปี', TRUE, '') ON CONFLICT (date) DO UPDATE SET name_th = EXCLUDED.name_th, is_official_holiday = EXCLUDED.is_official_holiday, notes_th = EXCLUDED.notes_th, updated_at = NOW();

-- ซิงก์ตาราง clinic_special_hours

-- ซิงก์ตาราง hospital_announcements

-- ซิงก์ตาราง faq_questions_answers
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('general', 'สอบถามครับ', '[]'::jsonb, 'สอบถามเรื่องอะไรครับ', NULL, TRUE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('general', '[หมวด 01] สอบถามข้อมูลทั่วไปและบริการของโรงพยาบาลกาฬสินธุ์ได้ที่ช่องทางไหนบ้าง?', '["สอบถามข้อมูล","ข้อมูลทั่วไป","บริการโรงพยาบาล","อยากสอบถาม","ขอข้อมูล","แนะนำบริการ","มีบริการอะไรบ้าง","บริการอะไรบ้าง","ข้อมูลสำหรับผู้มารับบริการ","ผู้มารับบริการ","สอบถามข้อมูลโรงพยาบาล"]'::jsonb, 'โรงพยาบาลกาฬสินธุ์ให้บริการตรวจรักษาครบวงจร ได้แก่ แผนกผู้ป่วยนอกทั่วไป (OPD), คลินิกแพทย์เฉพาะทาง, คลินิกพิเศษนอกเวลา (SMC), อุบัติเหตุ-ฉุกเฉิน 24 ชม., ทันตกรรม, ฝากครรภ์-กุมารเวช, กายภาพบำบัด, จิตเวช, ห้องยา, ห้องแล็บ, รังสีวิทยา และตรวจสุขภาพ

• เวลาให้บริการหลัก: ในเวลาราชการ จ.–ศ. 08:00–16:00 น. (ปิดรับบัตร 15:30 น.) | นอกเวลาทั่วไป จ.–ศ. 16:00–20:00 น. และ ส.–อา./วันหยุด 08:00–12:00 น. | ฉุกเฉิน ER 24 ชม.
• จุดติดต่อ: จุดประชาสัมพันธ์และคัดกรอง อาคารผู้ป่วยนอก ชั้น 1
• เอกสารที่ต้องนำมา: บัตรประชาชนตัวจริง ใบนัด และยาเดิม (ถ้ามี)
• โทรศัพท์: 043-810299 หรือ 043-811299 | เว็บไซต์: https://www.klsh.go.th
• คุยกับเจ้าหน้าที่ในแชท: กดปุ่ม "ฉุกเฉิน / เจ้าหน้าที่" ที่เมนูด้านล่าง (กรุณางดส่งเลขบัตรประชาชน/HN ในแชท หากฉุกเฉินโทร 1669)

(เจ้าของข้อมูลที่ควรตรวจสอบ: ประชาสัมพันธ์ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'opd-general', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('hours', '[หมวด 02] เวลาเปิดให้บริการในเวลา นอกเวลาราชการ (SMC) และวันหยุดราชการของโรงพยาบาลเป็นอย่างไร?', '["เวลาทำการ","เปิดกี่โมง","ปิดกี่โมง","เวลาเปิดบริการ","วันเปิดทำการ","วันหยุดราชการ","เปิดวันเสาร์ไหม","เปิดวันอาทิตย์ไหม","วันหยุดนักขัตฤกษ์","บริการนอกเวลา","ตรวจนอกเวลา","เปิดวันนี้ไหม","โรงพยาบาลเปิดไหม","smc","คลินิกพิเศษ","ค่าบริการนอกเวลา","แพงไหม","เบิกได้ไหม"]'::jsonb, 'สรุปเวลาเปิดให้บริการโรงพยาบาลกาฬสินธุ์:
1. แผนกผู้ป่วยนอกทั่วไป (OPD ในเวลา): จ.–ศ. 08:00–16:00 น. (ปิดรับบัตร 15:30 น. หยุดเสาร์–อาทิตย์และวันหยุดราชการ)
2. คลินิกตรวจโรคทั่วไปนอกเวลา: จ.–ศ. 16:00–20:00 น. และ ส.–อา./วันหยุดนักขัตฤกษ์ 08:00–12:00 น.
3. คลินิกพิเศษเฉพาะทางนอกเวลาราชการ (SMC): จ.–ศ. 16:30–20:30 น. และ ส.–อา. 08:30–12:30 น. (งดวันหยุดนักขัตฤกษ์ มีค่าธรรมเนียมแพทย์นอกเวลาตามระเบียบ สธ. โทร 043-810299 ต่อ 2812 หรือ 095-8897822)
4. ห้องบัตร/ลงทะเบียน: เปิดตามเวลาคลินิก OPD และเปิดจุดลงทะเบียนตรวจนอกเวลาช่วงเช้าวันหยุดราชการ 08:00–12:00 น.
5. ห้องอุบัติเหตุและฉุกเฉิน (ER): เปิดตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุด (โทร 1669)

• เว็บไซต์ทางการ: https://www.klsh.go.th | โทรกลาง: 043-810299
(เจ้าของข้อมูลที่ควรตรวจสอบ: ประชาสัมพันธ์ / งานผู้ป่วยนอก • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'smc', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('hours', '[หมวด 03] ตรวจสอบตารางคลินิกและตารางแพทย์เฉพาะทางออกตรวจ (เบาหวาน ความดัน หัวใจ กระดูก อายุรกรรม ฯลฯ) ได้อย่างไร?', '["ตารางคลินิก","ตารางแพทย์","ตารางแพทย์เดือนนี้","ตารางตรวจ","คลินิกเฉพาะทาง","หมอเฉพาะทาง","แพทย์ออกตรวจ","วันตรวจ","คลินิกเบาหวาน","คลินิกความดัน","คลินิกหัวใจ","ตรวจโรคหัวใจ","โรคหัวใจ","ไปคลินิกไหน","คลินิกกระดูก","คลินิกศัลยกรรม","คลินิกอายุรกรรม","คลินิกผิวหนัง","คลินิกหูคอจมูก","คลินิกจักษุ","คลินิกระบบประสาท"]'::jsonb, 'การเข้ารับบริการคลินิกและแพทย์เฉพาะทาง โรงพยาบาลกาฬสินธุ์:
• เวลาออกตรวจหลัก: วันจันทร์–ศุกร์ 08:00–16:00 น. (ปิดรับบัตร 15:00–15:30 น. ยกเว้นวันหยุดราชการ)
• การเลือกคลินิก: โรคหัวใจ เบาหวาน ความดัน ระบบประสาท ผิวหนัง สังกัดกลุ่มคลินิกอายุรกรรม (อาคารผู้ป่วยนอก) โดยคัดกรองอาการเบื้องต้นที่จุดคัดกรอง ชั้น 1 ก่อนส่งเข้าคลินิกเฉพาะทาง
• ตารางแพทย์รายเดือน: ตารางแพทย์เฉพาะทางแต่ละสาขาอาจปรับเปลี่ยนตามเดือน แนะนำตรวจสอบจากใบนัด เว็บไซต์ https://www.klsh.go.th หรือโทรสอบถามก่อนเดินทาง
• เอกสารและใบส่งตัว: นำบัตรประชาชน ใบนัด และยาเดิมมาด้วย (กรณีสิทธิบัตรทอง/ประกันสังคมนอกเขต ควรมีใบส่งตัวจาก รพ.ต้นสังกัด)
• โทรสอบถามตารางตรวจ: งานผู้ป่วยนอก 043-810299 (นอกเวลา SMC ต่อ 2812 หรือ 095-8897822)

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'medicine', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('appointments', '[หมวด 04] การนัดหมาย จองคิว เลื่อนนัด ลืมใบนัด หรือมาผิดวันนัด ต้องทำอย่างไร?', '["นัดหมาย","จองคิว","จองคิวพบแพทย์","จองนัด","ทำนัด","เลื่อนนัด","ยกเลิกนัด","ตรวจสอบนัด","ตรวจสอบวันนัด","วันนัด","ใบนัด","ใบนัดหาย","ลืมใบนัด","ผิดนัด","ผิดวันนัด","ขาดนัด","นัดซ้ำ","นัดติดตาม","นัดหมอ","นัดออนไลน์","เช็คคิว"]'::jsonb, 'แนวทางการจัดการนัดหมายตรวจรักษา โรงพยาบาลกาฬสินธุ์:
• ต้องการเลื่อนนัด / ยกเลิกนัด: กรุณาโทรแจ้งคลินิกที่นัดตรวจผ่านเบอร์กลาง 043-810299 ในวันและเวลาราชการ (จ.–ศ. 08:30–15:30 น.) ล่วงหน้าก่อนถึงวันนัด
• ลืมใบนัด / ทำใบนัดหาย: ยังสามารถมารับบริการในวันนัดได้ตามปกติ โดยนำ "บัตรประชาชนตัวจริง" แจ้งจุดคัดกรอง/ห้องบัตร อาคารผู้ป่วยนอก ชั้น 1 เพื่อค้นหาข้อมูลนัดในระบบคอมพิวเตอร์
• มาผิดวันนัด / ขาดนัด: ติดต่อจุดคัดกรองผู้ป่วยนอกพร้อมบัตรประชาชนและยาเดิมที่เหลืออยู่ เพื่อให้พยาบาลประเมินอาการและประสานคลินิกทำนัดใหม่หรือจัดคิวตรวจตามความจำเป็น
• ตรวจสอบวันนัด & จองคิวล่วงหน้า: ตรวจสอบวันนัดได้ในแอป "หมอพร้อม" หรือโทรสอบถาม 043-810299 และเช็คสถานะคิวผ่าน https://www.klsh.go.th (งดส่งเลขบัตรประชาชน/HN ทางแชทสาธารณะ)

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยนอก • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'opd-general', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('appointments', '[หมวด 05] มาตรวจครั้งแรก ทำบัตรผู้ป่วยใหม่ แก้ไขประวัติ หรือขอสำเนาเวชระเบียน ต้องติดต่อที่ไหนและใช้เอกสารอะไร?', '["ห้องบัตร","ทำบัตรผู้ป่วย","ผู้ป่วยใหม่","ตรวจครั้งแรก","มาตรวจครั้งแรก","ลงทะเบียนผู้ป่วย","เวชระเบียน","ทำประวัติ","ประวัติผู้ป่วย","เคยมีประวัติ","ทำบัตรใหม่","แก้ไขชื่อ","เปลี่ยนชื่อ","เปลี่ยนชื่อในประวัติ","เปลี่ยนที่อยู่","เปลี่ยนเบอร์โทร","บัตรโรงพยาบาล","บัตรหาย","ขอสำเนาประวัติ","สำเนาเวชระเบียน","ขอประวัติรักษา"]'::jsonb, 'บริการห้องบัตรและงานเวชระเบียน (อาคารผู้ป่วยนอก ชั้น 1):
• ผู้ป่วยใหม่ / มาตรวจครั้งแรก: ใช้ "บัตรประชาชนตัวจริง" (เด็กใช้สูติบัตรหรือทะเบียนบ้านพร้อมบัตรประชาชนผู้ปกครอง; ต่างชาติใช้ Passport)
• เคยมีประวัติแล้ว / บัตร รพ. หาย: ไม่ต้องทำประวัติใหม่ เพียงยื่นบัตรประชาชนตัวจริงที่ตู้คีออสหรือเคาน์เตอร์ห้องบัตรได้ทันที
• แก้ไขชื่อ-สกุล ที่อยู่ เบอร์โทร: นำบัตรประชาชนตัวจริงและใบสำคัญการเปลี่ยนชื่อ-สกุล (ถ้ามี) ติดต่อเคาน์เตอร์ห้องบัตรในเวลาราชการ
• ขอสำเนาเวชระเบียน / ประวัติการรักษา: ติดต่อ "งานเวชระเบียน" วันจันทร์–ศุกร์ 08:00–16:00 น. ใช้บัตรประชาชนตัวจริงของผู้ป่วย (กรณีญาติขอแทน ต้องมีหนังสือมอบอำนาจและสำเนาบัตรประชาชนทั้งสองฝ่าย)
• โทรศัพท์สอบถาม: 043-810299 | เว็บไซต์: https://www.klsh.go.th

(เจ้าของข้อมูลที่ควรตรวจสอบ: เวชระเบียน • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'medical-records', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('rights', '[หมวด 06] โรงพยาบาลรับสิทธิการรักษาอะไรบ้าง (บัตรทอง 30 บาท ประกันสังคม ข้าราชการ) และตรวจสอบ/ย้ายสิทธิอย่างไร?', '["สิทธิรักษา","สิทธิ","สิทธิบัตรทอง","บัตรทอง","30 บาท","บัตร 30 บาท","สามสิบบาท","ประกันสังคม","ข้าราชการ","เบิกตรง","กรมบัญชีกลาง","สิทธิประกันสุขภาพ","ย้ายสิทธิ","เปลี่ยนหน่วยบริการ","เปลี่ยนโรงพยาบาลตามสิทธิ","ตรวจสอบสิทธิ","สิทธิฉุกเฉิน","สิทธิต่างด้าว","สิทธิเด็ก","ไม่มีสิทธิรักษา","เสียเงินไหม","เอกสาร","บัตรประชาชน"]'::jsonb, 'สิทธิการรักษาพยาบาลที่โรงพยาบาลกาฬสินธุ์รองรับ:
1. สิทธิบัตรทอง (สปสช. 30 บาท): ใช้บัตรประชาชนตัวจริง (เด็กใช้สูติบัตร) หากหน่วยบริการประจำอยู่นอกเขต ต้องมีใบส่งตัว ยกเว้นกรณีอุบัติเหตุ/ฉุกเฉิน
2. สิทธิประกันสังคม: ใช้บัตรประชาชนตัวจริง หากขึ้นทะเบียน รพ.กาฬสินธุ์ ใช้สิทธิได้ทันที (หากอยู่ รพ.อื่น ต้องมีใบส่งตัว ยกเว้นฉุกเฉินวิกฤต UCEP 72 ชม.)
3. สิทธิข้าราชการ / เบิกตรงกรมบัญชีกลาง / อปท. / รัฐวิสาหกิจ: ใช้บัตรประชาชนตรวจสอบสิทธิเบิกตรงผู้ป่วยนอกได้ทันที
4. สิทธิแรงงานต่างด้าว / พ.ร.บ.รถ / ชำระเงินเอง: กรณีไม่มีสิทธิเบิกหรืออยู่นอกเงื่อนไขสิทธิ จะมีค่าบริการตามอัตราโรงพยาบาลรัฐ

• ตรวจสอบสิทธิ / ย้ายสิทธิ: ตรวจสอบผ่านแอป สปสช. (สายด่วน 1330), แอป SSO Connect ประกันสังคม (สายด่วน 1506) หรือจุดตรวจสอบสิทธิ อาคารผู้ป่วยนอก ชั้น 1 จ.–ศ. 08:00–16:00 น. โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานสิทธิและประกันสุขภาพ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'opd-general', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('rights', '[หมวด 07] มาตรวจต้องใช้ใบส่งตัว (Refer) หรือไม่ ใบส่งตัวหมดอายุหรือถูกส่งต่อต้องเตรียมเอกสารอะไร?', '["ใบส่งตัว","ส่งตัว","ส่งต่อ","ถูกส่งต่อ","รับส่งต่อ","refer","รีเฟอร์","ใบรีเฟอร์","เอกสารส่งต่อ","ส่งต่อโรงพยาบาล","ต่อใบส่งตัว","หมดอายุใบส่งตัว","ใบส่งตัวหมดอายุ","โรงพยาบาลต้นทาง","โรงพยาบาลปลายทาง","โรงพยาบาลใกล้บ้าน","ติดตามเรื่องส่งต่อ"]'::jsonb, 'แนวทางการใช้ใบส่งตัวและการส่งต่อผู้ป่วย (Refer):
• ต้องมีใบส่งตัวไหม?: ผู้ใช้สิทธิบัตรทองหรือประกันสังคมที่มีหน่วยบริการประจำอยู่โรงพยาบาลอื่น/รพ.ใกล้บ้าน หากไม่ใช่ภาวะฉุกเฉิน ควรขอใบส่งตัวจากโรงพยาบาลต้นทางมาก่อนเพื่อใช้สิทธิเบิกค่ารักษา (สิทธิข้าราชการเบิกตรงผู้ป่วยนอกไม่ต้องใช้ใบส่งตัว)
• ใบส่งตัวหมดอายุ: กรุณาตรวจสอบวันหมดอายุในใบส่งตัวและติดต่อโรงพยาบาลต้นทางเพื่อขอต่ออายุใบส่งตัวก่อนวันนัดตรวจ
• เอกสารเมื่อถูกส่งต่อมา รพ.กาฬสินธุ์: 1) บัตรประชาชนตัวจริง 2) หนังสือส่งตัว (Refer) และผลแล็บ/ฟิล์มเอกซเรย์จาก รพ.ต้นทาง 3) ยาเดิมที่รับประทานอยู่
• จุดติดต่อ: ศูนย์ส่งต่อ/งานประสานสิทธิ อาคารผู้ป่วยนอก ชั้น 1 ในเวลาราชการ จ.–ศ. 08:00–16:00 น. โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานส่งต่อ/ประสานสิทธิ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'opd-general', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('rights', '[หมวด 08] อัตราค่าบริการ ค่าห้องพิเศษ การชำระเงินด้วย QR Code และการขอใบเสร็จย้อนหลัง ติดต่ออย่างไร?', '["ค่ารักษา","ราคา","ค่าใช้จ่าย","ค่าตรวจ","ค่าบริการ","ค่าห้อง","ค่าห้องพิเศษ","ค่าเตียง","ชำระเงิน","จ่ายเงิน","จ่ายเงินด้วย qr","สแกนจ่าย","ห้องการเงิน","ใบเสร็จ","ใบเสร็จหาย","ใบเสร็จย้อนหลัง","ชำระผ่านบัตร","ชำระออนไลน์","ค่ามัดจำ","ร่วมจ่าย"]'::jsonb, 'ข้อมูลการเงิน ค่าใช้จ่าย และการชำระเงิน โรงพยาบาลกาฬสินธุ์:
• ช่องทางชำระเงิน: รองรับเงินสด และสแกนชำระผ่าน QR Code (Mobile Banking) ณ เคาน์เตอร์การเงิน (สำหรับการชำระผ่านบัตรเครดิต/เงื่อนไขค่ามัดจำ กรุณาสอบถามที่ห้องการเงิน)
• ค่าตรวจสุขภาพ & ค่าห้องพิเศษ: อัตราค่าบริการขึ้นอยู่กับรายการตรวจและประเภทห้องพัก (ห้องพิเศษเดี่ยว/รวม และสิทธิเบิกส่วนเกินค่าห้อง) กรุณาตรวจสอบอัตราปัจจุบันที่งานการเงินหรือเว็บไซต์ https://www.klsh.go.th
• การร่วมจ่าย: ยานอกบัญชียาหลัก ค่าธรรมเนียมคลินิกพิเศษนอกเวลา (SMC) หรือส่วนเกินค่าห้องพิเศษ อาจมีส่วนต่างที่ผู้ป่วยต้องร่วมจ่ายตามระเบียบสิทธิ
• ขอสำเนาใบเสร็จย้อนหลัง / ใบเสร็จหาย: นำบัตรประชาชนตัวจริงติดต่อ "งานการเงินและบัญชี" อาคารผู้ป่วยนอก ชั้น 1 ในวันและเวลาราชการ จ.–ศ. 08:00–16:00 น. โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานการเงิน • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('pharmacy_lab', '[หมวด 09] ยาโรคประจำตัวหมดก่อนนัด รับยาต่อเนื่อง ลืมวิธีกินยา หรือสงสัยแพ้ยา ต้องทำอย่างไร?', '["รับยากลับบ้าน","ยาหมด","ยาเดิม","ยาโรคประจำตัว","ขาดยา","ยาเหลือ","เภสัชกร","ปรึกษาเภสัช","ยาแพ้","แพ้ยา","สงสัยแพ้ยา","กินยายังไง","วิธีกินยา","ลืมวิธีกินยา","ต่อยา","รับยาต่อเนื่อง","รับยาทางไปรษณีย์"]'::jsonb, 'คำแนะนำจากงานเภสัชกรรม (ห้องจ่ายยาผู้ป่วยนอก อาคารผู้ป่วยนอก ชั้น 1):
• ยาโรคประจำตัวหมดก่อนวันนัด: นำบัตรประชาชน ใบนัด และซองยา/ยาเดิมที่เหลือทั้งหมด มาติดต่อจุดคัดกรองผู้ป่วยนอกในเวลาราชการ จ.–ศ. เพื่อพบแพทย์ตรวจสั่งยาต่อเนื่อง
• รับยาต่อเนื่อง / รับยาทางไปรษณีย์ / ร้านยาใกล้บ้าน: ผู้ป่วยโรคเรื้อรังที่อาการคงที่สามารถสอบถามเงื่อนไขบริการจัดส่งยาหรือรับยาใกล้บ้านได้ที่คลินิกที่รักษาและห้องยา
• ลืมวิธีกินยา / ปรึกษาเรื่องยา: โทรสอบถามเภสัชกรห้องยาผ่านเบอร์กลาง 043-810299 ในเวลาทำการ (งดส่งภาพข้อมูลส่วนบุคคลในแชทสาธารณะ)
• สงสัยอาการแพ้ยา: หยุดยาที่สงสัยชั่วคราว นำซองยาทั้งหมดและบัตรประชาชนมาพบแพทย์/เภสัชกรทันที (หากมีผื่นรุนแรง หน้าบวม หายใจลำบาก โทร 1669 หรือมาห้องฉุกเฉิน ER 24 ชม. ทันที)
• เวลาเปิดห้องยาผู้ป่วยนอก: จ.–ศ. 08:00–20:00 น., ส.–อา./วันหยุด 08:00–12:00 น. (ห้องยาใน/ฉุกเฉิน 24 ชม.)

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานเภสัชกรรม • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'pharmacy', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('pharmacy_lab', '[หมวด 10] เจาะเลือดตรวจน้ำตาล/ไขมันต้องงดอาหารกี่ชั่วโมง ห้องเจาะเลือดอยู่ที่ไหน และผลเลือดออกเมื่อไร?', '["ห้องแล็บ","ห้องแลป","ห้องเจาะเลือด","เจาะเลือด","ใบนัดเจาะเลือด","ตรวจเลือด","ตรวจปัสสาวะ","ตรวจอุจจาระ","ตรวจน้ำตาล","ตรวจไขมัน","ผลเลือด","ผลแล็บ","ผลแลป","ผลตรวจ","อดอาหารเจาะเลือด","งดน้ำงดอาหาร","งดอาหารกี่ชั่วโมง","ห้องปฏิบัติการ"]'::jsonb, 'การเตรียมตัวเจาะเลือดและตรวจทางห้องปฏิบัติการ (ห้องแล็บ):
• การงดอาหารก่อนเจาะเลือด:
  - ตรวจระดับน้ำตาลในเลือด (FBS): งดอาหารและเครื่องดื่มทุกชนิดอย่างน้อย 8 ชั่วโมง (จิบน้ำเปล่าได้เล็กน้อย)
  - ตรวจไขมันในเลือด (Lipid Profile): งดอาหารและเครื่องดื่มอย่างน้อย 10–12 ชั่วโมง (จิบน้ำเปล่าได้)
  - ตรวจความสมบูรณ์ของเม็ดเลือด (CBC) / ค่าไต / ปัสสาวะทั่วไป: ไม่ต้องงดอาหาร เว้นแต่แพทย์สั่งตรวจร่วมกับน้ำตาล/ไขมัน
• จุดติดต่อ & เวลาบริการ: ห้องเจาะเลือดผู้ป่วยนอก อาคารผู้ป่วยนอก วันจันทร์–ศุกร์ ตั้งแต่ 07:00–16:00 น. (ผู้ที่งดอาหารแนะนำมาเจาะเลือดช่วงเช้า 07:00–09:30 น.)
• เอกสารที่ต้องนำมา: บัตรประชาชนตัวจริง และใบสั่งเจาะเลือด/ใบนัดตรวจ
• ระยะเวลารอผลเลือด: ผลตรวจทั่วไปออกภายในวันตรวจประมาณ 1–2 ชั่วโมง เพื่อเข้าพบแพทย์ตามนัด (การตรวจพิเศษบางรายการใช้เวลาหลายวันตามที่เจ้าหน้าที่แจ้ง) โทรสอบถาม 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: ห้องปฏิบัติการ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'lab', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('pharmacy_lab', '[หมวด 11] การตรวจเอกซเรย์ อัลตราซาวด์ CT Scan MRI และตรวจคลื่นหัวใจ (EKG) ต้องนัดก่อนและเตรียมตัวอย่างไร?', '["เอกซเรย์","เอ็กซเรย์","เอ็กซ์เรย์","xray","x-ray","ซีทีสแกน","ct scan","ตรวจ ct","ct","mri","เอ็มอาร์ไอ","ผล mri","อัลตราซาวด์","ห้องอัลตราซาวด์","ultrasound","ตรวจคลื่นหัวใจ","ekg","ecg","ส่องกล้อง","ตรวจพิเศษ","ผลเอกซเรย์"]'::jsonb, 'บริการแผนกรังสีวิทยาและการตรวจพิเศษ โรงพยาบาลกาฬสินธุ์:
• เอกซเรย์ทั่วไป (X-ray) & ตรวจคลื่นไฟฟ้าหัวใจ (EKG/ECG): เข้ารับบริการได้ในวันตรวจตามใบสั่งแพทย์โดยไม่ต้องนัดล่วงหน้า (ตรวจคลื่นหัวใจใช้เวลาประมาณ 10–15 นาที)
• อัลตราซาวด์ (Ultrasound), ซีทีสแกน (CT Scan), เอ็มอาร์ไอ (MRI) และการส่องกล้อง: ต้องพบแพทย์เพื่อประเมินและนัดคิวล่วงหน้า
• การเตรียมตัวเบื้องต้น: อัลตราซาวด์ช่องท้องส่วนบนหรืองานฉีดสารทึบรังสี (CT) มักต้องงดน้ำ-อาหาร 6–8 ชม. และตรวจค่าไตตามใบนัด; ตรวจ MRI ต้องถอดโลหะทุกชนิดและแจ้งหากมีเครื่องกระตุ้นหัวใจ/โลหะในร่างกาย
• การรับผลตรวจ: ผลเอกซเรย์ทั่วไปส่งเข้าระบบให้แพทย์ดูในวันตรวจ ส่วนผลอ่าน CT / MRI โดยรังสีแพทย์จะรับฟังผลตามวันนัดของคลินิกที่ส่งตรวจ
• จุดติดต่อ: แผนกรังสีวิทยา อาคารผู้ป่วยนอก/อาคารวินิจฉัย จ.–ศ. 08:00–16:00 น. (ฉุกเฉิน 24 ชม.) โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: รังสีวิทยา/ตรวจพิเศษ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'radiology', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('documents', '[หมวด 12] ขอใบรับรองแพทย์ (สมัครงาน ขับรถ เรียนต่อ) และตรวจสุขภาพประจำปี ราคาเท่าไร ต้องงดอาหารหรือจองคิวไหม?', '["ตรวจสุขภาพ","ตรวจสุขภาพประจำปี","ตรวจสุขภาพก่อนทำงาน","ตรวจสุขภาพก่อนเข้างาน","ตรวจสุขภาพสมัครงาน","แพ็กเกจสุขภาพ","ใบรับรองแพทย์","ขอใบรับรองแพทย์","ใบรับรองสุขภาพ","ตรวจสุขภาพขับรถ","ใบขับขี่","ตรวจสุขภาพเรียน","ตรวจสุขภาพต่างประเทศ","ตรวจร่างกาย","จองคิวตรวจสุขภาพ"]'::jsonb, 'บริการตรวจสุขภาพและขอใบรับรองแพทย์ โรงพยาบาลกาฬสินธุ์:
• วันและเวลาให้บริการ: วันจันทร์–ศุกร์ เวลา 08:00–16:00 น. (ปิดรับบัตร 15:00 น. งดวันหยุดราชการ) แนะนำมาช่วงเช้าก่อน 10:00 น. เพื่อรอรับผลได้ภายในวันเดียว
• จุดติดต่อ: จุดคัดกรอง / คลินิกตรวจสุขภาพ อาคารผู้ป่วยนอก ชั้น 1
• เอกสารที่ใช้: บัตรประชาชนตัวจริง (และแบบฟอร์มตรวจสุขภาพของหน่วยงาน/บริษัท หากมีรายการตรวจเฉพาะ)
• ต้องงดอาหารไหม?: ขอใบรับรองแพทย์ทั่วไป/ใบขับขี่ 5 โรค "ไม่ต้องงดอาหาร" แต่หากเป็นแพ็กเกจตรวจสุขภาพประจำปีหรือก่อนเข้างานที่มีตรวจน้ำตาล/ไขมันในเลือด ควรงดอาหาร 8–12 ชม. (จิบน้ำเปล่าได้)
• ค่าใช้จ่าย & การจองคิว: ราคาขึ้นอยู่กับรายการตรวจที่หน่วยงานกำหนด (ชำระเงินเองตามเรต รพ.รัฐ) กรณีตรวจรายบุคคลติดต่อหน้างานได้เลย หากตรวจเป็นหมู่คณะโทรนัดล่วงหน้าที่ 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานตรวจสุขภาพ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'checkup', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('clinical', '[หมวด 13] ห้องอุบัติเหตุและฉุกเฉิน (ER) เปิดตลอด 24 ชั่วโมงไหม และมีรถพยาบาลฉุกเฉินรับผู้ป่วยหรือไม่?', '["ฉุกเฉิน","ห้องฉุกเฉิน","อุบัติเหตุ","er","รถพยาบาล","มีรถพยาบาล","เรียกรถพยาบาล","1669","อาการหนัก","ช่วยชีวิต","กู้ชีพ","ผู้ป่วยวิกฤต"]'::jsonb, '🚨 บริการอุบัติเหตุ ฉุกเฉิน และรถพยาบาล โรงพยาบาลกาฬสินธุ์:
• เวลาเปิดบริการ: ห้องอุบัติเหตุและฉุกเฉิน (ER) เปิดให้บริการตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุดราชการ
• บริการรถพยาบาลฉุกเฉิน: หากพบผู้ป่วยวิกฤต อุบัติเหตุรุนแรง หมดสติ เจ็บหน้าอกรุนแรง หายใจลำบาก หรือเลือดออกมาก โทรสายด่วน "1669" ฟรีตลอด 24 ชั่วโมง เพื่อประสานชุดปฏิบัติการฉุกเฉิน/รถพยาบาลออกรับผู้ป่วยทันที อย่ารอคำตอบในแชท
• สถานที่: อาคารอุบัติเหตุและฉุกเฉิน ชั้น 1 โรงพยาบาลกาฬสินธุ์
• โทรศัพท์โรงพยาบาล: 043-810299 (ฉุกเฉินกู้ชีพโทร 1669)

(เจ้าของข้อมูลที่ควรตรวจสอบ: ห้องฉุกเฉิน • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'er', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('visiting', '[หมวด 14] เวลาเข้าเยี่ยมผู้ป่วยใน (IPD / ICU) เฝ้าไข้ได้กี่คน และการจองห้องพิเศษต้องติดต่ออย่างไร?', '["ผู้ป่วยใน","นอนโรงพยาบาล","นอนรักษาอยู่","แอดมิท","admit","ipd","หอผู้ป่วย","ตึกผู้ป่วย","เยี่ยมผู้ป่วย","เยี่ยมไข้","เข้าเยี่ยม","เวลาเยี่ยม","เฝ้าไข้","ญาติเฝ้าไข้","ห้องพิเศษ","จองห้องพิเศษ","เยี่ยม icu","ห้อง icu","หอผู้ป่วยวิกฤต","ย้ายหอผู้ป่วย"]'::jsonb, 'ระเบียบการเข้าเยี่ยม เฝ้าไข้ และหอผู้ป่วยใน (IPD) โรงพยาบาลกาฬสินธุ์:
• เวลาเยี่ยมและจำนวนญาติเฝ้าไข้: หอผู้ป่วยสามัญและห้องพิเศษกำหนดช่วงเวลาเยี่ยมและจำนวนผู้เฝ้าไข้ตามมาตรการควบคุมการติดเชื้อของแต่ละหอผู้ป่วย (โดยทั่วไปอนุญาตญาติเฝ้าได้ตามความจำเป็นไม่เกิน 1–2 คน และงดเด็กเล็กเข้าเยี่ยม)
• หอผู้ป่วยวิกฤต (ICU): จำกัดเวลาเยี่ยมเฉพาะรอบที่หอผู้ป่วยกำหนดอย่างเคร่งครัด เพื่อความปลอดภัยของผู้ป่วยวิกฤต
• การจองห้องพิเศษ: แจ้งความประสงค์จองคิวห้องพิเศษได้ที่พยาบาลประจำหอผู้ป่วยที่ผู้ป่วยนอนรักษาอยู่เมื่อแพทย์สั่งรับเป็นผู้ป่วยใน (Admit)
• สอบถามหอผู้ป่วยที่ผู้ป่วยพักรักษา: ติดต่อประชาสัมพันธ์หรือโอนสายไปยังหอผู้ป่วยผ่านเบอร์กลาง 043-810299 (เพื่อคุ้มครองข้อมูลส่วนบุคคล PDPA ไม่เปิดเผยข้อมูลผู้ป่วยทางแชทสาธารณะ)

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานผู้ป่วยใน • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('clinical', '[หมวด 15] ฝากครรภ์ครั้งแรกใช้เอกสารอะไร เจ็บท้องคลอดไปอาคารไหน ตรวจหลังคลอดและตรวจพัฒนาการเด็กติดต่ออย่างไร?', '["ฝากครรภ์","ฝากครรภ์ครั้งแรก","anc","ตรวจครรภ์","คลินิกฝากครรภ์","คลอด","เจ็บท้องคลอด","ห้องคลอด","สูติกรรม","หลังคลอด","ตรวจหลังคลอด","เด็กแรกเกิด","กุมารเวช","คลินิกเด็ก","ตรวจพัฒนาการเด็ก","พัฒนาการเด็ก","ทารก","นมแม่","คลินิกเด็กดี"]'::jsonb, 'บริการสุขภาพแม่และเด็ก โรงพยาบาลกาฬสินธุ์:
• ฝากครรภ์ครั้งแรก (ANC): ให้บริการวันจันทร์–ศุกร์ 08:00–16:00 น. ณ คลินิกฝากครรภ์ อาคารผู้ป่วยนอก เตรียมบัตรประชาชนตัวจริงของหญิงตั้งครรภ์ (และสำเนาบัตรประชาชนสามีสำหรับการตรวจคัดกรองเลือดตามเกณฑ์) พร้อมสมุดสีชมพู (ถ้าเคยฝากที่อื่นมาก่อน)
• เจ็บท้องคลอด / น้ำเดิน / เลือดออกทางช่องคลอด: นำบัตรประชาชนและสมุดฝากครรภ์สีชมพู เข้ารับบริการที่ "ห้องคลอด / อาคารอุบัติเหตุและฉุกเฉิน" ได้ทันทีตลอด 24 ชั่วโมง
• ตรวจหลังคลอด & คลินิกนมแม่: มารับบริการตามใบนัดที่แผนกสูติ-นรีเวชกรรม อาคารผู้ป่วยนอก ในเวลาราชการ
• คลินิกเด็กดี & ตรวจพัฒนาการเด็ก: ให้บริการประเมินพัฒนาการและฉีดวัคซีนเด็กตามนัดในสมุดสีชมพู ณ แผนกกุมารเวชกรรม โทรสอบถามวันเปิดคลินิกเด็กดี/นัดหมายที่ 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: สูติกรรม/กุมารเวชกรรม • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'anc', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('clinical', '[หมวด 16] บริการฉีดวัคซีนเด็ก วัคซีนไข้หวัดใหญ่ ถูกสุนัขกัด (พิษสุนัขบ้า/บาดทะยัก) และกรณีสมุดวัคซีนหายต้องทำอย่างไร?', '["วัคซีน","ฉีดวัคซีน","วัคซีนเด็ก","เด็กต้องฉีดวัคซีน","วัคซีนไข้หวัดใหญ่","วัคซีนพิษสุนัขบ้า","สุนัขกัด","ถูกสุนัขกัด","หมากัด","วัคซีนบาดทะยัก","วัคซีนโควิด","ฉีดเข็มกระตุ้น","สมุดวัคซีน","สมุดวัคซีนหาย","ประวัติวัคซีน","คลินิกวัคซีน","ป้องกันโรค","วัคซีนเดินทาง","จองคิววัคซีน"]'::jsonb, 'บริการวัคซีนและงานสร้างเสริมภูมิคุ้มกันโรค โรงพยาบาลกาฬสินธุ์:
• ถูกสุนัขกัด / แมวกัดข่วน (วัคซีนพิษสุนัขบ้า & บาดทะยัก): ล้างแผลด้วยน้ำสะอาดและสบู่ทันที แล้วมารับบริการได้ทันที (ในเวลาราชการติดต่อจุดคัดกรอง OPD / นอกเวลาและวันหยุดติดต่อห้องฉุกเฉิน ER ตลอด 24 ชม.)
• วัคซีนเด็กตามเกณฑ์: ให้บริการที่คลินิกเด็กดี แผนกกุมารเวชกรรม ตามวันนัดในสมุดสีชมพู (ในเวลาราชการ จ.–ศ.)
• วัคซีนไข้หวัดใหญ่ / วัคซีนผู้ใหญ่ / วัคซีนเดินทาง: วัคซีนไข้หวัดใหญ่ตามสิทธิ สปสช. เปิดฉีดตามช่วงรณรงค์ประจำปี (จองผ่านแอปหมอพร้อมหรือจุดบริการ รพ.) ส่วนวัคซีนทางเลือกกรุณาโทรเช็คสต็อกและคิวก่อนเข้ารับบริการ
• สมุดวัคซีนหาย: นำบัตรประชาชนหรือสูติบัตรเด็กติดต่อคลินิกที่เคยรับวัคซีน/เวชระเบียนในเวลาราชการ เพื่อค้นประวัติหรือตรวจสอบในแอปหมอพร้อม โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานสร้างเสริมภูมิคุ้มกัน • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'pediatrics', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('clinical', '[หมวด 17] ทำฟัน ขูดหินปูน ถอนฟัน อุดฟัน ต้องจองคิวไหม ใช้สิทธิบัตรทองได้หรือไม่ และเตรียมเอกสารอะไร?', '["ทันตกรรม","ทำฟัน","ถอนฟัน","ถอนฟันใช้สิทธิบัตรทอง","อุดฟัน","ขูดหินปูน","ฟันคุด","ปวดฟัน","คลินิกทันตกรรม","หมอฟัน","ตรวจฟัน","ฟันปลอม","รักษารากฟัน","จัดฟัน","สุขภาพช่องปาก"]'::jsonb, 'บริการกลุ่มงานทันตกรรม โรงพยาบาลกาฬสินธุ์ (อาคารผู้ป่วยนอก):
• เวลาให้บริการ: วันจันทร์–ศุกร์ ช่วงเช้า 08:00–12:00 น. (ปิดรับบัตร 11:00 น.) และช่วงบ่าย 13:00–16:00 น. (ปิดรับบัตร 15:00 น.) ปิดวันเสาร์–อาทิตย์และวันหยุดราชการ
• การจองคิว & อาการปวดฟัน: หัตถการทั่วไป เช่น ขูดหินปูน อุดฟัน ผ่าฟันคุด ฟันปลอม รักษารากฟัน มีโควตาคิวต่อวัน แนะนำจองคิวล่วงหน้าหรือมารับคิวช่วงเช้า ส่วนกรณี "ปวดฟันเฉียบพลัน/เหงือกบวมติดเชื้อ" สามารถติดต่อคัดกรองทันตกรรมในเวลาราชการ (หรือห้องฉุกเฉินกรณีรุนแรงนอกเวลา)
• สิทธิการรักษา: สิทธิบัตรทอง 30 บาท (ตามหน่วยบริการสิทธิ), ประกันสังคม (วงเงินทันตกรรมตามเกณฑ์ สปส.) และข้าราชการ ใช้สิทธิตรวจ ถอน อุด ขูดหินปูนได้ตามเงื่อนไขสิทธิ
• เอกสารที่ต้องเตรียม: บัตรประชาชนตัวจริง ใบนัดทันตกรรม และรายการยาโรคประจำตัว (โดยเฉพาะยาละลายลิ่มเลือด) โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: ทันตกรรม • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'dental', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('clinical', '[หมวด 18] ทำกายภาพบำบัด ฟื้นฟูผู้ป่วยหลอดเลือดสมอง และขออุปกรณ์ช่วยเดิน ติดต่อที่ไหน ต้องนัดหรือมีใบส่งตัวไหม?', '["กายภาพบำบัด","กายภาพ","ทำกายภาพ","ห้องกายภาพ","นัดกายภาพ","ฟื้นฟู","เวชศาสตร์ฟื้นฟู","ฝึกเดิน","ฝึกกล้ามเนื้อ","กิจกรรมบำบัด","เครื่องช่วยเดิน","อุปกรณ์ช่วยเดิน","ปวดหลัง","ข้อเข่า","อัมพฤกษ์","หลอดเลือดสมอง","ฟื้นฟูผู้ป่วยหลอดเลือดสมอง","คลินิกฟื้นฟู"]'::jsonb, 'บริการกลุ่มงานเวชศาสตร์ฟื้นฟูและกายภาพบำบัด โรงพยาบาลกาฬสินธุ์:
• บริการที่เปิดรับ: กายภาพบำบัดลดปวด (ปวดหลัง ข้อเข่า), กิจกรรมบำบัด, ฟื้นฟูผู้ป่วยโรคหลอดเลือดสมอง (อัมพฤกษ์/อัมพาต ฝึกเดิน ฝึกกล้ามเนื้อ) และประเมินกายอุปกรณ์/อุปกรณ์ช่วยเดินตามสิทธิ
• สถานที่ & เวลาบริการ: อาคารเวชศาสตร์ฟื้นฟูและกายภาพบำบัด วันจันทร์–ศุกร์ 08:00–12:00 น. และ 13:00–16:00 น. (งดวันหยุดราชการ)
• การนัดหมาย & ใบส่งตัว: ผู้ป่วยใหม่ต้องผ่านการตรวจประเมินจากแพทย์เวชศาสตร์ฟื้นฟูหรือแพทย์เจ้าของไข้ก่อนนัดคิวนักกายภาพบำบัด (กรณีใช้สิทธิบัตรทอง/ประกันสังคมข้ามเขต ต้องมีใบส่งตัวจาก รพ.ต้นทาง)
• การขออุปกรณ์ช่วยเดิน: นำบัตรประชาชน (และบัตรประจำตัวคนพิการ ถ้ามี) เข้ารับการประเมินโดยแพทย์เวชศาสตร์ฟื้นฟู โทรนัดหมาย/สอบถาม 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: เวชศาสตร์ฟื้นฟู • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'thai-med', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('clinical', '[หมวด 19] อยากพบจิตแพทย์หรือนักจิตวิทยา (เครียด ซึมเศร้า นอนไม่หลับ) ต้องนัดไหม และผู้ป่วยเก่ารับยาต่ออย่างไร?', '["สุขภาพจิต","จิตเวช","พบจิตแพทย์","จิตแพทย์","นักจิตวิทยา","เครียด","วิตกกังวล","นอนไม่หลับ","ซึมเศร้า","ปรึกษาสุขภาพจิต","คลินิกจิตเวช","คลินิกสุขภาพจิต","สายด่วนสุขภาพจิต","1323","ปรึกษาครอบครัว","ติดสารเสพติด","ผู้ป่วยเก่า"]'::jsonb, 'บริการคลินิกจิตเวชและสุขภาพจิต โรงพยาบาลกาฬสินธุ์:
• บริการตรวจและให้คำปรึกษา: มีทั้งจิตแพทย์ พยาบาลจิตเวช และนักจิตวิทยา ให้คำปรึกษาภาวะเครียด วิตกกังวล นอนไม่หลับ ซึมเศร้า ปัญหาครอบครัว และการบำบัดฟื้นฟูผู้ติดสารเสพติด
• วัน-เวลา & การนัดหมาย: เปิดในเวลาราชการ วันจันทร์–ศุกร์ 08:00–16:00 น. (ปิดรับบัตร 15:00 น.) ณ อาคารผู้ป่วยนอก แนะนำโทรตรวจสอบวันออกตรวจจิตแพทย์หรือนัดคิวล่วงหน้าที่ 043-810299
• ผู้ป่วยเก่ารับยาต่อเนื่อง: นำบัตรประชาชน ใบนัด และยาเดิมที่เหลือมาติดต่อคลินิกตามวันนัด (หากมาไม่ได้ตามนัด โทรปรึกษาคลินิกเพื่อเลื่อนนัดก่อนยาหมด)
• ช่องทางด่วน 24 ชม.: หากมีความเครียดรุนแรงต้องการผู้รับฟังทันที โทรสายด่วนสุขภาพจิต 1323 (ฟรี 24 ชม.) หรือกรณีฉุกเฉินเสี่ยงอันตรายติดต่อห้องฉุกเฉิน ER / โทร 1669 ได้ตลอด 24 ชม.

(เจ้าของข้อมูลที่ควรตรวจสอบ: จิตเวช/สุขภาพจิต • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'psychiatry', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('location', '[หมวด 20] ที่ตั้งโรงพยาบาล อาคารผู้ป่วยนอก ห้องบัตรอยู่ชั้นอะไร ที่จอดรถ และจุดจอดรถผู้พิการอยู่ตรงไหน?', '["แผนที่","ที่ตั้งโรงพยาบาล","เดินทาง","เส้นทาง","พิกัด","gps","จอดรถ","ที่จอดรถ","ที่จอดรถสำหรับผู้พิการ","ที่จอดรถผู้พิการ","ลานจอดรถ","อาคาร","อาคารผู้ป่วยนอก","ตึก","ทางเข้า","ประตูเข้า","จุดบริการ","ห้องบัตรอยู่ชั้นอะไร","อยู่ชั้นอะไร","แผนผังโรงพยาบาล","แผนผังอาคาร","ลิฟต์","ห้องน้ำผู้พิการ"]'::jsonb, 'ข้อมูลสถานที่ อาคาร แผนผัง และที่จอดรถ โรงพยาบาลกาฬสินธุ์:
• ที่ตั้ง: 283 ถนนกาฬสินธุ์ ตำบลกาฬสินธุ์ อำเภอเมือง จังหวัดกาฬสินธุ์ 46000
• อาคารผู้ป่วยนอก & ห้องบัตร: จุดคัดกรอง ประชาสัมพันธ์ ห้องบัตร/เวชระเบียน ห้องการเงิน และห้องจ่ายยาผู้ป่วยนอก ตั้งอยู่ที่ "ชั้น 1 อาคารผู้ป่วยนอก" (มีป้ายบอกทาง แผนผังอาคารหน้าโถงประชาสัมพันธ์ ลิฟต์โดยสาร และห้องน้ำสำหรับผู้พิการ/ผู้สูงอายุทุกชั้นบริการหลัก)
• ที่จอดรถ & จุดส่งผู้ป่วย: มีจุดรับ-ส่งผู้ป่วยด้านหน้าอาคารผู้ป่วยนอกและอาคารอุบัติเหตุฉุกเฉิน พร้อมช่องจอดรถสำรองสำหรับผู้พิการ/วีลแชร์ใกล้ทางลาดเข้าอาคาร และลานจอดรถสำหรับผู้มาติดต่อ
• แผนที่นำทาง Google Maps: ดูได้จากเมนู "เบอร์โทร & แผนที่" หรือเว็บไซต์ https://www.klsh.go.th | โทรสอบถามจุดอาคาร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: ประชาสัมพันธ์/อาคารสถานที่ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('contact', '[หมวด 21] เบอร์โทรศัพท์ติดต่อประชาสัมพันธ์ ห้องบัตร ห้องยา หน่วยงานสิทธิรักษา และคลินิกนัดหมาย ติดต่อเบอร์อะไร?', '["เบอร์ติดต่อ","เบอร์โทร","โทรศัพท์","ติดต่อโรงพยาบาล","ประชาสัมพันธ์","เบอร์ภายใน","เบอร์ห้องยา","ติดต่อห้องยาเบอร์อะไร","เบอร์ห้องบัตร","เบอร์ห้องตรวจ","เบอร์คลินิก","เบอร์หน่วยงานสิทธิรักษา","ติดต่อหน่วยงาน","โทรไปสอบถามการนัด","สอบถามการนัด"]'::jsonb, 'หมายเลขโทรศัพท์ติดต่อหน่วยงาน โรงพยาบาลกาฬสินธุ์:
• โทรศัพท์กลาง / ประชาสัมพันธ์ (โอนสายภายในทุกแผนก): 043-810299 หรือ 043-811299
  - ติดต่อห้องบัตร / งานเวชระเบียน / งานสิทธิการรักษา / ห้องยา / ห้องตรวจคลินิกและการนัดหมาย: โทร 043-810299 แล้วแจ้งโอเปอเรเตอร์ให้โอนสายไปยังแผนกที่ต้องการ (ในเวลาราชการ จ.–ศ. 08:00–16:00 น.)
• คลินิกพิเศษเฉพาะทางนอกเวลาราชการ (SMC): 043-810299 ต่อ 2812 หรือ 095-8897822
• สายด่วนอุบัติเหตุ-ฉุกเฉิน 24 ชม.: โทร 1669
• ติดต่อเจ้าหน้าที่ผ่านแชท LINE นี้: พิมพ์ "ติดต่อเจ้าหน้าที่" หรือกดเมนู "ฉุกเฉิน / เจ้าหน้าที่" ด้านล่าง เพื่อให้เจ้าหน้าที่เข้ามาตอบกลับ (กรุณางดส่งเลขบัตรประชาชน/HN ในแชท)

(เจ้าของข้อมูลที่ควรตรวจสอบ: ประชาสัมพันธ์ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('contact', '[หมวด 22] แจ้งเรื่องร้องเรียน ปัญหาคิวตรวจ ข้อเสนอแนะ แบบประเมินความพึงพอใจ หรือส่งคำชมเชยเจ้าหน้าที่ได้ที่ช่องทางไหน?', '["ร้องเรียน","แจ้งเรื่องร้องเรียน","ร้องทุกข์","ข้อเสนอแนะ","แสดงความคิดเห็น","แจ้งปัญหา","ปัญหาเรื่องคิวตรวจ","ปัญหาการบริการ","เจ้าหน้าที่บริการ","ชมเชย","ส่งคำชม","คำชม","ข้อคิดเห็น","แจ้งเหตุ","ช่องทางร้องเรียน","ประเมินความพึงพอใจ","แบบประเมินความพึงพอใจ","ติดตามเรื่องร้องเรียน"]'::jsonb, 'ช่องทางรับฟังความคิดเห็น คำชมเชย ข้อเสนอแนะ และเรื่องร้องเรียน โรงพยาบาลกาฬสินธุ์:
1. ติดต่อด้วยตนเอง: ศูนย์รับเรื่องร้องเรียน / จุดประชาสัมพันธ์ อาคารผู้ป่วยนอก ชั้น 1 ในวันและเวลาราชการ จ.–ศ. 08:00–16:00 น.
2. กล่องรับความคิดเห็น & QR Code ประเมินความพึงพอใจ: ติดตั้งบริเวณจุดรอรับบริการหน้าห้องตรวจและห้องจ่ายยา
3. ทางโทรศัพท์ & เว็บไซต์ทางการ: โทร 043-810299 (แจ้งติดต่อศูนย์รับเรื่องร้องเรียน/ติดตามผลเรื่องร้องเรียน) หรือผ่านช่องทางรับเรื่องหน้าเว็บไซต์ https://www.klsh.go.th
4. ผ่านแชทเจ้าหน้าที่: กดปุ่ม "คุยกับเจ้าหน้าที่" เพื่อฝากข้อเสนอแนะหรือคำชมเชยถึงบุคลากร (กรุณาระบุวัน-เวลาและจุดบริการโดยไม่ส่งเลขบัตรประชาชน/ข้อมูลสุขภาพส่วนบุคคลในแชทสาธารณะ)

(เจ้าของข้อมูลที่ควรตรวจสอบ: ศูนย์รับเรื่องร้องเรียน • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('general', '[หมวด 23] การสมัครและยืนยันตัวตน "หมอพร้อม" ดูประวัติสุขภาพออนไลน์ หรือกรณีเข้าใช้งานไม่ได้ ต้องทำอย่างไร?', '["หมอพร้อม","สมัครหมอพร้อม","mohpromt","moh prompt","moph","แอปหมอพร้อม","ไลน์หมอพร้อม","line หมอพร้อม","บริการออนไลน์","ระบบออนไลน์","ประวัติสุขภาพออนไลน์","ข้อมูลสุขภาพผ่านหมอพร้อม","ใบรับรองดิจิทัล","เข้าใช้งานไม่ได้","ยืนยันตัวตนหมอพร้อม","ลงทะเบียนหมอพร้อม"]'::jsonb, 'การใช้งานหมอพร้อมและบริการดิจิทัลสุขภาพ โรงพยาบาลกาฬสินธุ์:
• บริการออนไลน์ที่มีให้ใช้: ตรวจสอบวันนัดหมาย ประวัติการรับบริการ/ผลแล็บเบื้องต้น ประวัติวัคซีน ใบรับรองแพทย์ดิจิทัล (ผ่านแอป/LINE หมอพร้อม) และระบบตรวจสอบสถานะคิวผ่านเว็บไซต์ https://www.klsh.go.th
• วิธีสมัคร & ยืนยันตัวตนหมอพร้อม: ดาวน์โหลดแอป "หมอพร้อม" หรือเพิ่มเพื่อน LINE Official "หมอพร้อม" กรอกข้อมูลตามบัตรประชาชน หรือยืนยันตัวตนด้วยแอป "ThaID" (หากเบอร์โทรในระบบโรงพยาบาลไม่ตรงกับเบอร์ปัจจุบัน สามารถนำบัตรประชาชนตัวจริงมาอัปเดตเบอร์โทรและยืนยันตัวตน Health ID ได้ที่จุดบริการดิจิทัลสุขภาพ/ห้องบัตร อาคารผู้ป่วยนอก ชั้น 1)
• กรณีเข้า LINE/แอปหมอพร้อมไม่ได้: ลองอัปเดตแอปเป็นเวอร์ชันล่าสุด หรือนำบัตรประชาชนและโทรศัพท์มือถือมาให้เจ้าหน้าที่จุดบริการหมอพร้อม รพ.กาฬสินธุ์ ช่วยตรวจสอบในเวลาราชการ จ.–ศ. 08:00–16:00 น. โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานดิจิทัลสุขภาพ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('documents', '[หมวด 24] ขอหนังสือรับรองการนอนโรงพยาบาล เอกสารเคลมประกัน ใบรับรองแพทย์ย้อนหลัง/หาย หรือรับเอกสารแทนญาติ ต้องใช้เอกสารอะไร?', '["ใบรับรองแพทย์ย้อนหลัง","หนังสือรับรอง","หนังสือรับรองการนอนโรงพยาบาล","ใบรับรองการรักษา","ใบรับรองการนอนโรงพยาบาล","ใบรับรองการตาย","ใบมรณบัตร","สำเนาเอกสาร","ขอเอกสาร","ขอประวัติ","ใบรับรองแพทย์หาย","เอกสารเบิกประกัน","เอกสารเคลม","เอกสารเคลมประกัน","เคลมประกัน","เอกสารประกัน","รับเอกสารแทนญาติ","รับเอกสารแทน"]'::jsonb, 'การขอเอกสารการแพทย์ หนังสือรับรองการรักษา และเอกสารเคลมประกัน:
• จุดติดต่อ & เวลาบริการ: งานเวชระเบียน (เคาน์เตอร์ขอเอกสารทางการแพทย์/ประกันชีวิต) อาคารผู้ป่วยนอก ชั้น 1 วันจันทร์–ศุกร์ 08:00–16:00 น. (หยุดวันเสาร์–อาทิตย์และวันหยุดราชการ)
• เอกสารที่ขอได้: หนังสือรับรองการนอนโรงพยาบาล (IPD), ใบรับรองแพทย์ย้อนหลัง/คัดสำเนาทดแทนใบเดิมที่หาย, แบบฟอร์มเคลมบริษัทประกัน และหนังสือรับรองการเสียชีวิต
• เอกสารที่ต้องเตรียม:
  1. เจ้าของประวัติมาขอเอง: บัตรประชาชนตัวจริง + แบบฟอร์มบริษัทประกัน (ถ้ามี)
  2. ญาติยื่นขอ/รับเอกสารแทน: หนังสือให้ความยินยอม/มอบอำนาจจากผู้ป่วย + สำเนาบัตรประชาชนผู้ป่วยและผู้รับมอบอำนาจพร้อมเซ็นรับรองสำเนาถูกต้อง (กรณีผู้เยาว์ใช้สูติบัตรและบัตรประชาชนบิดา/มารดา)
• ระยะเวลาดำเนินการ: เอกสารเคลมประกันที่ต้องให้แพทย์เจ้าของไข้กรอกรายละเอียดใช้เวลาดำเนินการตามขั้นตอนงานเวชระเบียน โทรสอบถามความคืบหน้าที่ 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: เวชระเบียน/ธุรการ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'medical-records', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('visiting', '[หมวด 25] มีรถเข็น (วีลแชร์) ให้ยืมไหม ทางลาด ช่องบริการผู้สูงอายุ/ผู้พิการ และการติดต่อนักสังคมสงเคราะห์หรือปรึกษาผู้ป่วยติดเตียงทำอย่างไร?', '["ผู้พิการ","ผู้สูงอายุ","ช่องบริการพิเศษ","รถเข็น","รถเข็นให้ยืม","วีลแชร์","wheelchair","จุดบริการผู้พิการ","ทางลาด","ทางลาดสำหรับรถเข็น","สังคมสงเคราะห์","นักสังคมสงเคราะห์","ผู้ป่วยติดเตียง","ผู้ป่วยพึ่งพิง","ผู้ดูแล","ช่วยเหลือผู้ป่วย","สิทธิผู้พิการ","ขอความช่วยเหลือ"]'::jsonb, 'บริการอำนวยความสะดวกผู้พิการ ผู้สูงอายุ และงานสังคมสงเคราะห์ โรงพยาบาลกาฬสินธุ์:
• บริการยืมรถเข็นนั่ง (Wheelchair) & ทางลาด: มีจุดบริการรถเข็นให้ยืมฟรีบริเวณจุดรับ-ส่งผู้ป่วยด้านหน้าอาคารผู้ป่วยนอกและอาคารฉุกเฉิน (ใช้บัตรประชาชนหรือบัตรที่ทางราชการออกให้แลกยืม) พร้อมทางลาดสำหรับรถเข็น ลิฟต์ และห้องน้ำผู้พิการ
• ช่องบริการผู้สูงอายุ & ผู้พิการ: จุดคัดกรอง ห้องบัตร และการเงิน มีช่องทางอำนวยความสะดวกสำหรับผู้สูงอายุ ผู้พิการ และผู้ป่วยที่มีข้อจำกัดในการเคลื่อนไหว
• สิทธิคนพิการ & ผู้ป่วยติดเตียง: ปรึกษาการออกเอกสารรับรองความพิการ (ท.74) หรือแนวทางดูแลต่อเนื่องที่บ้าน (Home Ward / เยี่ยมบ้านผู้ป่วยติดเตียง) ได้ที่คลินิกเวชศาสตร์ฟื้นฟู/กลุ่มงานเวชกรรมสังคม
• ขอพบนักสังคมสงเคราะห์: ผู้ป่วยที่มีปัญหาด้านสิทธิหรือความยากลำบากทางสังคม ติดต่อ "งานสังคมสงเคราะห์ทางการแพทย์" อาคารผู้ป่วยนอก จ.–ศ. 08:00–16:00 น. โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานบริการผู้ป่วย/สังคมสงเคราะห์ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('visiting', '[หมวด 26] บริจาคโลหิตต้องนัดก่อนหรือเตรียมตัวอย่างไร ธนาคารเลือดอยู่ที่ไหน และสามารถบริจาคเงินหรือสิ่งของสนับสนุนโรงพยาบาลได้ไหม?', '["บริจาคเลือด","บริจาคโลหิต","นัดบริจาคโลหิต","ธนาคารเลือด","ให้เลือด","ขาดเลือด","คุณสมบัติผู้บริจาค","บริจาคอวัยวะ","บริจาคดวงตา","บริจาคเงิน","บริจาคสิ่งของ","สนับสนุนโรงพยาบาล","จุดรับบริจาค"]'::jsonb, 'การบริจาคโลหิต อวัยวะ ดวงตา และการบริจาคสนับสนุนโรงพยาบาลกาฬสินธุ์:
• การบริจาคโลหิต (ธนาคารเลือด): เปิดรับบริจาคในวันจันทร์–ศุกร์ เวลา 08:30–16:00 น. ณ งานธนาคารเลือด กลุ่มงานเทคนิคการแพทย์ โดยสามารถ Walk-in เข้าบริจาคได้เลยไม่ต้องนัดล่วงหน้า (กรณีมาเป็นหมู่คณะหรือมาในวันหยุด แนะนำโทรเช็ครอบเปิดบริการที่ 043-810299 ก่อนเดินทาง)
• การเตรียมตัวก่อนบริจาคโลหิต: อายุ 17–70 ปี น้ำหนัก 45 กก. ขึ้นไป นอนหลับพักผ่อนอย่างน้อย 6 ชม. รับประทานอาหารมื้อหลัก (หลีกเลี่ยงอาหารไขมันสูง) งดแอลกอฮอล์ 24 ชม. และนำ "บัตรประชาชนตัวจริง" มาด้วย
• แสดงความจำนงบริจาคอวัยวะ/ดวงตา & บริจาคเงิน/สิ่งของ: ติดต่อจุดประชาสัมพันธ์ / งานรับบริจาคฝ่ายบริหารทั่วไป อาคารผู้ป่วยนอก ชั้น 1 ในเวลาราชการ จ.–ศ. 08:00–16:00 น. (ออกใบเสร็จลดหย่อนภาษีตามระเบียบราชการ) โทร 043-810299

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานธนาคารเลือด/ประชาสัมพันธ์ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', 'blood-bank', FALSE, TRUE);
INSERT INTO faq_questions_answers (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active) VALUES ('general', '[หมวด 27] ดูประกาศรับสมัครงาน ตำแหน่งว่าง ผลสอบ การขอฝึกงาน/สหกิจศึกษา และติดต่อฝ่ายบุคคลหรือธุรการราชการได้ที่ไหน?', '["สมัครงาน","รับสมัครงาน","งานโรงพยาบาล","ตำแหน่งว่าง","ประกาศรับสมัคร","สอบแข่งขัน","ผลสอบ","ติดตามผลสอบ","ฝึกงาน","ขอฝึกงาน","นักศึกษาฝึกงาน","สหกิจศึกษา","ติดต่อราชการ","หนังสือราชการ","ฝ่ายบุคคล","จัดซื้อจัดจ้าง"]'::jsonb, 'การรับสมัครงาน ขอฝึกงาน และติดต่อราชการ โรงพยาบาลกาฬสินธุ์:
• ประกาศรับสมัครงาน & ผลสอบคัดเลือก: ติดตามประกาศรับสมัครบุคลากร ตำแหน่งว่าง ตารางสอบ และประกาศรายชื่อผู้ผ่านการคัดเลือกอย่างเป็นทางการได้ที่เว็บไซต์โรงพยาบาลกาฬสินธุ์ https://www.klsh.go.th (หมวดข่าวรับสมัครงาน/จัดซื้อจัดจ้าง)
• นักศึกษาขอฝึกงาน / สหกิจศึกษา: ให้สถาบันการศึกษาทำหนังสือราชการเรียนผู้อำนวยการโรงพยาบาลกาฬสินธุ์ ส่งที่กลุ่มงานทรัพยากรบุคคล/งานพัฒนาบุคลากร เพื่อพิจารณาโควตาตามสาขาวิชาชีพ
• ติดต่อราชการ / ยื่นหนังสือราชการ / พัสดุจัดซื้อจัดจ้าง: ติดต่อกลุ่มงานบริหารทั่วไป (ธุรการสารบรรณ / ฝ่ายบุคคล / กลุ่มงานพัสดุ) ในวันและเวลาราชการ วันจันทร์–ศุกร์ เวลา 08:30–16:30 น. (พักเที่ยง 12:00–13:00 น.)
• โทรศัพท์ติดต่อฝ่ายบุคคล/ธุรการ: โทรเบอร์กลาง 043-810299 แจ้งต่อกลุ่มงานทรัพยากรบุคคล หรือกลุ่มงานบริหารทั่วไป

(เจ้าของข้อมูลที่ควรตรวจสอบ: งานทรัพยากรบุคคล/ธุรการ • สถานะ: รอหน่วยงานยืนยัน | อัปเดต 29 ธ.ค. 2569)', NULL, FALSE, TRUE);

-- ซิงก์ตาราง patient_chat_rooms
INSERT INTO patient_chat_rooms (user_id, display_name, picture_url, mode, reason, unread_count, last_message, last_message_at, updated_at) VALUES ('U4d33f7bd75965d66eb925c72eb8caeb1', 'K6mttrz', 'https://sprofile.line-scdn.net/0hr9nf4AOsLRZDHz-72r9TaTNPLnxgbnQEPX8wdXAWeyN2ezhAbnpmeCVMcHF3KG1IaS5ndXUecCFPDFpwXUnRIkQvcCd-LWlJa3Fi8g', 'BOT', '', 0, '👤 จะไปกาดยิง', '2026-12-29T09:12:24.930Z', '2026-12-29T09:12:24.930Z') ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, picture_url = EXCLUDED.picture_url, mode = EXCLUDED.mode, reason = EXCLUDED.reason, unread_count = EXCLUDED.unread_count, last_message = EXCLUDED.last_message, last_message_at = EXCLUDED.last_message_at, updated_at = EXCLUDED.updated_at;
INSERT INTO patient_chat_rooms (user_id, display_name, picture_url, mode, reason, unread_count, last_message, last_message_at, updated_at) VALUES ('U78558d06f58f047a0792bda860997991', 'JAYjay💪🦾', 'https://sprofile.line-scdn.net/0hNcoZYg4IEUxCIw0pn_dvcjJzEiZhUkhePkxdKnZ3GHl6QVBKaxUNfScjR39-GlFNPkFXKH9zHXhgFDVqHjYafwF8MB4bYyBoPQYGTyRfSH4tDx9EZzcYTwdgTwcbTjIcNisnehdQDCUUVwtgDSJcKX5ULAA6WD5oanR9GkcRf88tIWYZb0VcKX4nR3z9', 'BOT', 'เจ้าหน้าที่ปิดเคส คืนให้บอทดูแลต่อ', 0, '👤 ป่วยต้องเเจ้งตรงไหน', '2026-12-29T09:03:09.559Z', '2026-12-29T09:03:09.559Z') ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, picture_url = EXCLUDED.picture_url, mode = EXCLUDED.mode, reason = EXCLUDED.reason, unread_count = EXCLUDED.unread_count, last_message = EXCLUDED.last_message, last_message_at = EXCLUDED.last_message_at, updated_at = EXCLUDED.updated_at;
INSERT INTO patient_chat_rooms (user_id, display_name, picture_url, mode, reason, unread_count, last_message, last_message_at, updated_at) VALUES ('Ua8281cef52f684e119e55d36fd43e6cb', 'Nid 🍋', 'https://sprofile.line-scdn.net/0heWqYGZB9OnhcICq8USVEByxwORJ_UWNqckR8H28jNE5lQHgseRN8Hj51ZxtjF3p6d0MnSmxwbR1QM00eQnbGTFsQZ0lhEn4ndE51nA', 'BOT', 'เจ้าหน้าที่กำลังดูแลแชท', 0, '👩‍⚕️ hello', '2026-12-19T10:15:54.603Z', '2026-12-19T15:56:57.150Z') ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, picture_url = EXCLUDED.picture_url, mode = EXCLUDED.mode, reason = EXCLUDED.reason, unread_count = EXCLUDED.unread_count, last_message = EXCLUDED.last_message, last_message_at = EXCLUDED.last_message_at, updated_at = EXCLUDED.updated_at;

-- ซิงก์ตาราง unanswered_questions
INSERT INTO unanswered_questions (sanitized_query, source_stage, occurrence_count, status, resolved_faq_id, first_seen_at, last_seen_at) VALUES ('มีคนชื่อเจไหม', 'UNANSWERED_FALLBACK', 1, 'OPEN', NULL, '2026-12-29T09:10:22.114Z', '2026-12-29T09:10:22.114Z');
INSERT INTO unanswered_questions (sanitized_query, source_stage, occurrence_count, status, resolved_faq_id, first_seen_at, last_seen_at) VALUES ('ปวดหำทำไง', 'AI_UNKNOWN_LOGGED', 1, 'OPEN', NULL, '2026-12-29T09:09:03.636Z', '2026-12-29T09:09:03.636Z');

COMMIT;
