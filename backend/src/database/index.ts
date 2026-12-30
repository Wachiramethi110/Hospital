/**
 * @file backend/src/database/index.ts
 * @description จุดรวมการเข้าถึงฐานข้อมูลทั้งหมด (Database Facade)
 *   สร้างการเชื่อมต่อ SQLite WAL, เติมข้อมูลเริ่มต้นอัตโนมัติถ้ายังว่าง
 *   และรวม Repository ทั้ง 6 ชุด (คลินิก, วันหยุด, FAQ/ประกาศ, สถิติ/PDPA, ตั้งค่า, แชทสด)
 */

import { SqliteClient } from './sqlite-connection.js';
import { seedDatabaseIfEmpty } from './initial-hospital-data.js';
import { AdminRepository } from './queries/admin-user-queries.js';
import { AnalyticsRepository } from './queries/usage-stats-queries.js';
import { ClinicRepository } from './queries/clinic-queries.js';
import { HandoverRepository } from './queries/live-chat-queries.js';
import { HolidayRepository } from './queries/holiday-queries.js';
import { KnowledgeRepository } from './queries/faq-and-notice-queries.js';
import { SettingsRepository } from './queries/hospital-info-queries.js';
import type { FullBackupPayload } from './database-types.js';

export interface DatabaseContext {
  client: SqliteClient;
  admins: AdminRepository;
  clinics: ClinicRepository;
  holidays: HolidayRepository;
  knowledge: KnowledgeRepository;
  analytics: AnalyticsRepository;
  settings: SettingsRepository;
  handover: HandoverRepository;
  exportBackup: () => FullBackupPayload;
  restoreBackup: (payload: FullBackupPayload) => void;
}

export function createDatabase(dbPath: string, autoSeed = true): DatabaseContext {
  const client = new SqliteClient(dbPath);
  if (autoSeed) {
    seedDatabaseIfEmpty(client);
  }

  const admins = new AdminRepository(client);
  const clinics = new ClinicRepository(client);
  const holidays = new HolidayRepository(client);
  const knowledge = new KnowledgeRepository(client);
  const analytics = new AnalyticsRepository(client);
  const settings = new SettingsRepository(client);
  const handover = new HandoverRepository(client);

  const exportBackup = (): FullBackupPayload => ({
    version: 1,
    exported_at: new Date().toISOString(),
    settings: settings.getAll(),
    clinics: clinics.listAll(true),
    holidays: holidays.listAll(),
    overrides: clinics.listOverrides(),
    announcements: knowledge.listAnnouncements(true),
    faqs: knowledge.listFaqs(true),
  });

  const restoreBackup = (payload: FullBackupPayload): void => {
    const nowIso = new Date().toISOString();
    client.transaction(() => {
      client.db.exec(`
        DELETE FROM hospital_announcements;
        DELETE FROM faq_questions_answers;
        DELETE FROM clinic_special_hours;
        DELETE FROM clinic_open_hours;
        DELETE FROM clinics;
        DELETE FROM public_holidays;
        DELETE FROM hospital_info;
      `);

      const insertSetting = client.db.prepare(
        'INSERT INTO hospital_info (key, value, updated_at) VALUES (?, ?, ?)',
      );
      for (const [k, v] of Object.entries(payload.settings)) {
        insertSetting.run(k, String(v), nowIso);
      }

      const insertClinic = client.db.prepare(
        `INSERT INTO clinics (
          id, code, name_th, short_name_th, category, aliases_json,
          building, phone_ext, direct_phone, is_24h, holiday_policy,
          notes_th, verified, is_active, sort_order, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertSchedule = client.db.prepare(
        `INSERT INTO clinic_open_hours (
          clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const c of payload.clinics) {
        insertClinic.run(
          c.id,
          c.code,
          c.name_th,
          c.short_name_th,
          c.category,
          JSON.stringify(c.aliases ?? []),
          c.building ?? '',
          c.phone_ext ?? '',
          c.direct_phone ?? '',
          c.is_24h ? 1 : 0,
          c.holiday_policy ?? 'closed',
          c.notes_th ?? '',
          c.verified ? 1 : 0,
          c.is_active === false ? 0 : 1,
          c.sort_order ?? 100,
          c.updated_at || nowIso,
        );
        for (const s of c.schedules ?? []) {
          insertSchedule.run(
            c.id,
            s.day_of_week,
            s.session_label ?? '',
            s.open_time,
            s.close_time,
            s.last_reg_time ?? null,
            s.is_closed ? 1 : 0,
          );
        }
      }

      const insertHoliday = client.db.prepare(
        `INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const h of payload.holidays) {
        insertHoliday.run(
          h.date,
          h.name_th,
          h.is_official_holiday === false ? 0 : 1,
          h.notes_th ?? '',
          h.updated_at || nowIso,
        );
      }

      const insertOverride = client.db.prepare(
        `INSERT INTO clinic_special_hours (
          clinic_id, date, is_closed, open_time, close_time, last_reg_time, reason_th, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const o of payload.overrides) {
        insertOverride.run(
          o.clinic_id ?? null,
          o.date,
          o.is_closed ? 1 : 0,
          o.open_time ?? null,
          o.close_time ?? null,
          o.last_reg_time ?? null,
          o.reason_th ?? '',
          o.created_at || nowIso,
        );
      }

      const insertAnn = client.db.prepare(
        `INSERT INTO hospital_announcements (
          title_th, body_th, severity, clinic_id, start_date, end_date, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of payload.announcements) {
        insertAnn.run(
          a.title_th,
          a.body_th,
          a.severity ?? 'info',
          a.clinic_id ?? null,
          a.start_date,
          a.end_date,
          a.is_active === false ? 0 : 1,
          a.updated_at || nowIso,
        );
      }

      const insertFaq = client.db.prepare(
        `INSERT INTO faq_questions_answers (
          category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const f of payload.faqs) {
        insertFaq.run(
          f.category ?? 'general',
          f.question_th,
          JSON.stringify(f.keywords ?? []),
          f.answer_th,
          f.related_clinic_id ?? null,
          f.verified ? 1 : 0,
          f.is_active === false ? 0 : 1,
          f.updated_at || nowIso,
        );
      }
    });
  };

  return {
    client,
    admins,
    clinics,
    holidays,
    knowledge,
    analytics,
    settings,
    handover,
    exportBackup,
    restoreBackup,
  };
}
