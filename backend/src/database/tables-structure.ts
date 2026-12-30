/**
 * @file backend/src/database/tables-structure.ts
 * @description กำหนดโครงสร้างตารางทั้งหมด 13 ตาราง (ใช้ชื่อตารางที่อ่านง่าย เข้าใจได้ทันทีแม้ไม่มีพื้นฐานด้านฐานข้อมูล)
 *   พร้อมระบบย้ายชื่อตารางอัตโนมัติ (Auto-Migration) จากชื่อตารางรุ่นเก่าโดยข้อมูลเดิมไม่สูญหายแม้แต่แถวเดียว:
 *   1. admins                  — บัญชีผู้ใช้งานและรหัสผ่านแอดมิน/เจ้าหน้าที่ (เพิ่ม/แก้รหัสใน DB ได้โดยตรง)
 *   2. hospital_info           — ข้อมูลพื้นฐานโรงพยาบาล (ชื่อ, เบอร์โทร, ที่อยู่, แผนที่)
 *   3. clinics                 — รายชื่อคลินิกและแผนกให้บริการ (19 แผนก)
 *   4. clinic_open_hours       — ตารางวันและเวลาเปิด-ปิดของแต่ละคลินิก
 *   5. public_holidays         — ปฏิทินวันหยุดราชการและวันนักขัตฤกษ์
 *   6. clinic_special_hours    — แจ้งปิดคลินิกพิเศษ หรือเปิดเวลาพิเศษเฉพาะวัน
 *   7. hospital_announcements  — ประกาศแจ้งเตือนผู้ป่วยหน้าแชท LINE
 *   8. faq_questions_answers   — คลังคำถาม-คีย์เวิร์ด-คำตอบ 27 หมวดบริการ
 *   9. patient_chat_rooms      — ห้องแชทผู้ป่วยรายบุคคลและสถานะโหมดบอท/พนักงาน
 *  10. patient_chat_messages   — ข้อความสนทนาในห้องแชทผู้ป่วย
 *  11. bot_answer_history      — ประวัติการตอบคำถามของบอทและความเร็ว
 *  12. unanswered_questions    — คำถามที่บอทยังตอบไม่ได้ รอนำมาสอนเพิ่ม (ตามหลัก PDPA)
 *  13. line_webhook_events     — รหัสข้อความจาก LINE สำหรับกันบอทตอบซ้ำ
 */

import type { DatabaseSync } from 'node:sqlite';

/** คู่ชื่อตารางเดิม -> ชื่อตารางใหม่ที่อ่านเข้าใจง่าย สำหรับย้ายข้อมูลอัตโนมัติ */
const LEGACY_TABLE_RENAMES: ReadonlyArray<[oldName: string, newName: string]> = [
  ['hospital_settings', 'hospital_info'],
  ['clinic_schedules', 'clinic_open_hours'],
  ['holidays', 'public_holidays'],
  ['schedule_overrides', 'clinic_special_hours'],
  ['announcements', 'hospital_announcements'],
  ['faqs', 'faq_questions_answers'],
  ['processed_events', 'line_webhook_events'],
  ['interaction_logs', 'bot_answer_history'],
  ['unanswered_logs', 'unanswered_questions'],
  ['chat_sessions', 'patient_chat_rooms'],
  ['chat_messages', 'patient_chat_messages'],
];

function tableExists(db: DatabaseSync, tableName: string): boolean {
  const row = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
    .get(tableName) as { ok?: number } | undefined;
  return row?.ok === 1;
}

/** ย้ายชื่อตารางรุ่นเก่าให้เป็นชื่อใหม่ที่อ่านง่ายโดยอัตโนมัติ (ข้อมูลเดิมอยู่ครบ 100%) */
function migrateLegacyTableNames(db: DatabaseSync): void {
  const pendingRenames = LEGACY_TABLE_RENAMES.filter(
    ([oldName, newName]) => tableExists(db, oldName) && !tableExists(db, newName),
  );
  if (pendingRenames.length === 0) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const [oldName, newName] of pendingRenames) {
      db.exec(`ALTER TABLE ${oldName} RENAME TO ${newName};`);
    }
    // ลบ Index ชื่อเก่าที่ผูกกับชื่อตารางเดิม เพื่อสร้าง Index ชื่อใหม่ที่สื่อความหมายตรงกัน
    db.exec(`
      DROP INDEX IF EXISTS idx_clinic_schedules_lookup;
      DROP INDEX IF EXISTS idx_overrides_date;
      DROP INDEX IF EXISTS idx_announcements_dates;
      DROP INDEX IF EXISTS idx_faqs_active_cat;
      DROP INDEX IF EXISTS idx_faqs_verified;
      DROP INDEX IF EXISTS idx_processed_events_time;
      DROP INDEX IF EXISTS idx_interaction_logs_created;
      DROP INDEX IF EXISTS idx_interaction_logs_unanswered;
      DROP INDEX IF EXISTS idx_unanswered_logs_status;
      DROP INDEX IF EXISTS idx_chat_sessions_mode;
      DROP INDEX IF EXISTS idx_chat_sessions_last_msg;
      DROP INDEX IF EXISTS idx_chat_messages_user;
      DROP INDEX IF EXISTS idx_chat_messages_sender_id;
      DROP INDEX IF EXISTS idx_chat_messages_created;
    `);
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function applySchema(db: DatabaseSync): void {
  // 1. ย้ายชื่อตารางเดิมเป็นชื่อใหม่ที่เข้าใจง่ายก่อน (ถ้ามีตารางเดิมอยู่)
  migrateLegacyTableNames(db);

  // 2. สร้างตารางทั้ง 13 ตารางและดัชนีค้นหาความเร็วสูง
  db.exec(`
    -- 1) ตารางบัญชีผู้ใช้งานและรหัสผ่านแอดมิน (สามารถเพิ่มผู้ใช้หรือแก้รหัสผ่านในตารางนี้ได้โดยตรง)
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'admin',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_admins_active_username
      ON admins (is_active, username);

    -- 2) ตารางข้อมูลพื้นฐานโรงพยาบาล (ชื่อ, เบอร์โทร, ที่อยู่, แผนที่)
    CREATE TABLE IF NOT EXISTS hospital_info (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 3) ตารางรายชื่อคลินิกและแผนกให้บริการ
    CREATE TABLE IF NOT EXISTS clinics (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name_th TEXT NOT NULL,
      short_name_th TEXT NOT NULL,
      category TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      building TEXT NOT NULL DEFAULT '',
      phone_ext TEXT NOT NULL DEFAULT '',
      direct_phone TEXT NOT NULL DEFAULT '',
      is_24h INTEGER NOT NULL DEFAULT 0,
      holiday_policy TEXT NOT NULL DEFAULT 'closed',
      notes_th TEXT NOT NULL DEFAULT '',
      verified INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 100,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_clinics_active_sort
      ON clinics (is_active, sort_order, name_th);

    -- 4) ตารางวันและเวลาเปิด-ปิดของแต่ละคลินิก
    CREATE TABLE IF NOT EXISTS clinic_open_hours (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL,
      session_label TEXT NOT NULL DEFAULT '',
      open_time TEXT NOT NULL,
      close_time TEXT NOT NULL,
      last_reg_time TEXT,
      is_closed INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_clinic_open_hours_lookup
      ON clinic_open_hours (clinic_id, day_of_week);

    -- 5) ตารางปฏิทินวันหยุดราชการและวันนักขัตฤกษ์
    CREATE TABLE IF NOT EXISTS public_holidays (
      date TEXT PRIMARY KEY,
      name_th TEXT NOT NULL,
      is_official_holiday INTEGER NOT NULL DEFAULT 1,
      notes_th TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 6) ตารางแจ้งปิดคลินิกพิเศษ หรือเปิดเวลาพิเศษเฉพาะวัน
    CREATE TABLE IF NOT EXISTS clinic_special_hours (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clinic_id TEXT REFERENCES clinics(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      is_closed INTEGER NOT NULL DEFAULT 1,
      open_time TEXT,
      close_time TEXT,
      last_reg_time TEXT,
      reason_th TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_clinic_special_hours_date
      ON clinic_special_hours (date, clinic_id);

    -- 7) ตารางประกาศแจ้งเตือนผู้ป่วยหน้าแชท LINE
    CREATE TABLE IF NOT EXISTS hospital_announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title_th TEXT NOT NULL,
      body_th TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_hospital_announcements_dates
      ON hospital_announcements (is_active, start_date, end_date);

    -- 8) ตารางคลังคำถาม-คีย์เวิร์ด-คำตอบ 27 หมวดบริการ
    CREATE TABLE IF NOT EXISTS faq_questions_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      question_th TEXT NOT NULL,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      answer_th TEXT NOT NULL,
      related_clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_faq_questions_answers_cat
      ON faq_questions_answers (is_active, category);

    CREATE INDEX IF NOT EXISTS idx_faq_questions_answers_verified
      ON faq_questions_answers (verified);

    -- 9) ตารางห้องแชทผู้ป่วยรายบุคคลและสถานะโหมดบอท/พนักงาน (พร้อมแท็กแผนก ความเร่งด่วน และการรับเคส)
    CREATE TABLE IF NOT EXISTS patient_chat_rooms (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL DEFAULT '',
      picture_url TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'BOT',
      reason TEXT NOT NULL DEFAULT '',
      department_tag TEXT NOT NULL DEFAULT 'ทั่วไป',
      priority TEXT NOT NULL DEFAULT 'normal',
      assigned_to TEXT NOT NULL DEFAULT '',
      assigned_at TEXT,
      requested_at TEXT,
      expires_at TEXT,
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_message TEXT NOT NULL DEFAULT '',
      last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_patient_chat_rooms_mode
      ON patient_chat_rooms (mode, last_message_at DESC);

    CREATE INDEX IF NOT EXISTS idx_patient_chat_rooms_last_msg
      ON patient_chat_rooms (last_message_at DESC);

    -- 10) ตารางข้อความสนทนาในห้องแชทผู้ป่วย
    CREATE TABLE IF NOT EXISTS patient_chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES patient_chat_rooms(user_id) ON DELETE CASCADE,
      sender TEXT NOT NULL,
      message_text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_patient_chat_messages_user
      ON patient_chat_messages (user_id, id DESC);

    CREATE INDEX IF NOT EXISTS idx_patient_chat_messages_sender
      ON patient_chat_messages (sender, id DESC);

    CREATE INDEX IF NOT EXISTS idx_patient_chat_messages_created
      ON patient_chat_messages (created_at);

    -- 11) ตารางประวัติการตอบคำถามของบอทและความเร็ว
    CREATE TABLE IF NOT EXISTS bot_answer_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      user_hash TEXT NOT NULL,
      query_text TEXT NOT NULL,
      stage_used TEXT NOT NULL,
      intent TEXT NOT NULL DEFAULT '',
      confidence REAL NOT NULL DEFAULT 1.0,
      latency_ms INTEGER NOT NULL,
      is_unanswered INTEGER NOT NULL DEFAULT 0,
      helpful INTEGER,
      resolved_faq_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_bot_answer_history_created
      ON bot_answer_history (created_at);

    CREATE INDEX IF NOT EXISTS idx_bot_answer_history_unanswered
      ON bot_answer_history (is_unanswered, resolved_faq_id);

    -- 12) ตารางคำถามที่บอทยังตอบไม่ได้ รอนำมาสอนเพิ่ม (PDPA 100% — ไม่เก็บ userId)
    CREATE TABLE IF NOT EXISTS unanswered_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sanitized_query TEXT NOT NULL,
      source_stage TEXT NOT NULL DEFAULT 'AI_UNKNOWN',
      occurrence_count INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'OPEN',
      resolved_faq_id INTEGER REFERENCES faq_questions_answers(id) ON DELETE SET NULL,
      first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_unanswered_questions_status
      ON unanswered_questions (status, occurrence_count DESC, last_seen_at DESC);

    -- 13) ตารางรหัสเหตุการณ์จาก LINE สำหรับป้องกันบอทตอบข้อความซ้ำ
    CREATE TABLE IF NOT EXISTS line_webhook_events (
      event_id TEXT PRIMARY KEY,
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_line_webhook_events_time
      ON line_webhook_events (received_at);
  `);

  // 3. อัปเกรดคอลัมน์ใหม่ให้ตาราง patient_chat_rooms เดิมอัตโนมัติ (ไม่กระทบข้อมูลแชทเก่า)
  const roomCols = db.prepare('PRAGMA table_info(patient_chat_rooms)').all() as Array<{ name: string }>;
  const existingCols = new Set(roomCols.map((c) => c.name));
  if (!existingCols.has('department_tag')) {
    db.exec("ALTER TABLE patient_chat_rooms ADD COLUMN department_tag TEXT NOT NULL DEFAULT 'ทั่วไป';");
  }
  if (!existingCols.has('priority')) {
    db.exec("ALTER TABLE patient_chat_rooms ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';");
  }
  if (!existingCols.has('assigned_to')) {
    db.exec("ALTER TABLE patient_chat_rooms ADD COLUMN assigned_to TEXT NOT NULL DEFAULT '';");
  }
  if (!existingCols.has('assigned_at')) {
    db.exec('ALTER TABLE patient_chat_rooms ADD COLUMN assigned_at TEXT;');
  }
}
