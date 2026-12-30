/**
 * @file backend/src/database/queries/faq-and-notice-queries.ts
 * @description ชุดคำสั่งฐานข้อมูลสำหรับจัดการคลังคำถามที่พบบ่อย (FAQ 27 หมวด) และประกาศแจ้งเตือนผู้ป่วย
 */

import type { SqliteClient } from '../sqlite-connection.js';
import type {
  AnnouncementRecord,
  AnnouncementSeverity,
  FaqCategory,
  FaqRecord,
} from '../database-types.js';

interface RawAnnouncementRow {
  id: number;
  title_th: string;
  body_th: string;
  severity: string;
  clinic_id: string | null;
  start_date: string;
  end_date: string;
  is_active: number;
  updated_at: string;
}

interface RawFaqRow {
  id: number;
  category: string;
  question_th: string;
  keywords_json: string;
  answer_th: string;
  related_clinic_id: string | null;
  verified: number;
  is_active: number;
  updated_at: string;
}

function mapAnnouncement(row: RawAnnouncementRow): AnnouncementRecord {
  return {
    id: row.id,
    title_th: row.title_th,
    body_th: row.body_th,
    severity: row.severity as AnnouncementSeverity,
    clinic_id: row.clinic_id,
    start_date: row.start_date,
    end_date: row.end_date,
    is_active: row.is_active === 1,
    updated_at: row.updated_at,
  };
}

function mapFaq(row: RawFaqRow): FaqRecord {
  let keywords: string[] = [];
  try {
    const parsed = JSON.parse(row.keywords_json);
    if (Array.isArray(parsed)) keywords = parsed.map(String);
  } catch {
    keywords = [];
  }
  return {
    id: row.id,
    category: row.category as FaqCategory,
    question_th: row.question_th,
    keywords,
    answer_th: row.answer_th,
    related_clinic_id: row.related_clinic_id,
    verified: row.verified === 1,
    is_active: row.is_active === 1,
    updated_at: row.updated_at,
  };
}

export class KnowledgeRepository {
  constructor(private readonly client: SqliteClient) {}

  // --- Announcements ---
  public listAnnouncements(includeInactive = false): AnnouncementRecord[] {
    const sql = includeInactive
      ? 'SELECT * FROM hospital_announcements ORDER BY start_date DESC, id DESC'
      : 'SELECT * FROM hospital_announcements WHERE is_active = 1 ORDER BY start_date DESC, id DESC';
    return (this.client.db.prepare(sql).all() as unknown as RawAnnouncementRow[]).map(
      mapAnnouncement,
    );
  }

  public getActiveAnnouncementsForDate(
    date: string,
    clinicId?: string | null,
  ): AnnouncementRecord[] {
    const rows = this.client.db
      .prepare(
        `SELECT * FROM hospital_announcements
         WHERE is_active = 1 AND start_date <= ? AND end_date >= ?
         ORDER BY
           CASE severity WHEN 'urgent' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END ASC,
           id DESC`,
      )
      .all(date, date) as unknown as RawAnnouncementRow[];

    const mapped = rows.map(mapAnnouncement);
    if (!clinicId) return mapped;
    return mapped.filter((a) => a.clinic_id === null || a.clinic_id === clinicId);
  }

  public createAnnouncement(input: {
    title_th: string;
    body_th: string;
    severity?: AnnouncementSeverity;
    clinic_id?: string | null;
    start_date: string;
    end_date: string;
    is_active?: boolean;
  }): AnnouncementRecord {
    const nowIso = new Date().toISOString();
    const res = this.client.db
      .prepare(
        `INSERT INTO hospital_announcements (
          title_th, body_th, severity, clinic_id, start_date, end_date, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.title_th,
        input.body_th,
        input.severity ?? 'info',
        input.clinic_id ?? null,
        input.start_date,
        input.end_date,
        input.is_active === false ? 0 : 1,
        nowIso,
      );

    const row = this.client.db
      .prepare('SELECT * FROM hospital_announcements WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as unknown as RawAnnouncementRow;
    return mapAnnouncement(row);
  }

  public updateAnnouncement(
    id: number,
    input: {
      title_th: string;
      body_th: string;
      severity: AnnouncementSeverity;
      clinic_id: string | null;
      start_date: string;
      end_date: string;
      is_active: boolean;
    },
  ): AnnouncementRecord | null {
    const nowIso = new Date().toISOString();
    const res = this.client.db
      .prepare(
        `UPDATE hospital_announcements SET
          title_th = ?, body_th = ?, severity = ?, clinic_id = ?,
          start_date = ?, end_date = ?, is_active = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.title_th,
        input.body_th,
        input.severity,
        input.clinic_id,
        input.start_date,
        input.end_date,
        input.is_active ? 1 : 0,
        nowIso,
        id,
      );
    if (Number(res.changes) === 0) return null;
    const row = this.client.db
      .prepare('SELECT * FROM hospital_announcements WHERE id = ?')
      .get(id) as unknown as RawAnnouncementRow;
    return mapAnnouncement(row);
  }

  public deleteAnnouncement(id: number): boolean {
    const res = this.client.db.prepare('DELETE FROM hospital_announcements WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // --- FAQs ---
  public listFaqs(includeInactive = false): FaqRecord[] {
    const sql = includeInactive
      ? 'SELECT * FROM faq_questions_answers ORDER BY id ASC'
      : 'SELECT * FROM faq_questions_answers WHERE is_active = 1 ORDER BY id ASC';
    return (this.client.db.prepare(sql).all() as unknown as RawFaqRow[]).map(mapFaq);
  }

  public getFaqById(id: number): FaqRecord | null {
    const row = this.client.db
      .prepare('SELECT * FROM faq_questions_answers WHERE id = ?')
      .get(id) as unknown as RawFaqRow | undefined;
    return row ? mapFaq(row) : null;
  }

  public createFaq(input: {
    category: FaqCategory;
    question_th: string;
    keywords: string[];
    answer_th: string;
    related_clinic_id?: string | null;
    verified?: boolean;
    is_active?: boolean;
  }): FaqRecord {
    const nowIso = new Date().toISOString();
    const res = this.client.db
      .prepare(
        `INSERT INTO faq_questions_answers (
          category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.category,
        input.question_th,
        JSON.stringify(input.keywords),
        input.answer_th,
        input.related_clinic_id ?? null,
        input.verified ? 1 : 0,
        input.is_active === false ? 0 : 1,
        nowIso,
      );
    return this.getFaqById(Number(res.lastInsertRowid))!;
  }

  public updateFaq(
    id: number,
    input: {
      category: FaqCategory;
      question_th: string;
      keywords: string[];
      answer_th: string;
      related_clinic_id?: string | null;
      verified: boolean;
      is_active: boolean;
    },
  ): FaqRecord | null {
    const nowIso = new Date().toISOString();
    const res = this.client.db
      .prepare(
        `UPDATE faq_questions_answers SET
          category = ?, question_th = ?, keywords_json = ?, answer_th = ?,
          related_clinic_id = ?, verified = ?, is_active = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.category,
        input.question_th,
        JSON.stringify(input.keywords),
        input.answer_th,
        input.related_clinic_id ?? null,
        input.verified ? 1 : 0,
        input.is_active ? 1 : 0,
        nowIso,
        id,
      );
    if (Number(res.changes) === 0) return null;
    return this.getFaqById(id);
  }

  public deleteFaq(id: number): boolean {
    const res = this.client.db.prepare('DELETE FROM faq_questions_answers WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }
}
