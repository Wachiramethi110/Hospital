import type { DatabaseSync } from 'node:sqlite';

export function applySchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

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
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_clinics_active_sort
      ON clinics (is_active, sort_order, name_th);

    CREATE TABLE IF NOT EXISTS clinic_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL,
      session_label TEXT NOT NULL DEFAULT '',
      open_time TEXT NOT NULL,
      close_time TEXT NOT NULL,
      last_reg_time TEXT,
      is_closed INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_clinic_schedules_lookup
      ON clinic_schedules (clinic_id, day_of_week);

    CREATE TABLE IF NOT EXISTS holidays (
      date TEXT PRIMARY KEY,
      name_th TEXT NOT NULL,
      is_official_holiday INTEGER NOT NULL DEFAULT 1,
      notes_th TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedule_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clinic_id TEXT REFERENCES clinics(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      is_closed INTEGER NOT NULL DEFAULT 1,
      open_time TEXT,
      close_time TEXT,
      last_reg_time TEXT,
      reason_th TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_overrides_date
      ON schedule_overrides (date, clinic_id);

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title_th TEXT NOT NULL,
      body_th TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_announcements_dates
      ON announcements (is_active, start_date, end_date);

    CREATE TABLE IF NOT EXISTS faqs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      question_th TEXT NOT NULL,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      answer_th TEXT NOT NULL,
      related_clinic_id TEXT REFERENCES clinics(id) ON DELETE SET NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_faqs_active_cat
      ON faqs (is_active, category);

    CREATE INDEX IF NOT EXISTS idx_faqs_verified
      ON faqs (verified);

    CREATE TABLE IF NOT EXISTS processed_events (
      event_id TEXT PRIMARY KEY,
      received_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_processed_events_time
      ON processed_events (received_at);

    CREATE TABLE IF NOT EXISTS interaction_logs (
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
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_interaction_logs_created
      ON interaction_logs (created_at);

    CREATE INDEX IF NOT EXISTS idx_interaction_logs_unanswered
      ON interaction_logs (is_unanswered, resolved_faq_id);

    CREATE TABLE IF NOT EXISTS unanswered_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sanitized_query TEXT NOT NULL,
      source_stage TEXT NOT NULL DEFAULT 'AI_UNKNOWN',
      occurrence_count INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'OPEN',
      resolved_faq_id INTEGER REFERENCES faqs(id) ON DELETE SET NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_unanswered_logs_status
      ON unanswered_logs (status, occurrence_count DESC, last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS chat_sessions (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL DEFAULT '',
      picture_url TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'BOT',
      reason TEXT NOT NULL DEFAULT '',
      requested_at TEXT,
      expires_at TEXT,
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_message TEXT NOT NULL DEFAULT '',
      last_message_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_sessions_mode
      ON chat_sessions (mode, last_message_at DESC);

    CREATE INDEX IF NOT EXISTS idx_chat_sessions_last_msg
      ON chat_sessions (last_message_at DESC);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL REFERENCES chat_sessions(user_id) ON DELETE CASCADE,
      sender TEXT NOT NULL,
      message_text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_messages_user
      ON chat_messages (user_id, id DESC);

    CREATE INDEX IF NOT EXISTS idx_chat_messages_sender_id
      ON chat_messages (sender, id DESC);

    CREATE INDEX IF NOT EXISTS idx_chat_messages_created
      ON chat_messages (created_at);
  `);
}
