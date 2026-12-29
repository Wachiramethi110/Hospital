/**
 * @file backend/src/api/controllers/database-and-backup.controller.ts
 * @description Controller ดูแลฐานข้อมูล: ตรวจสอบขนาด/จำนวนแถวทั้ง 11 ตาราง,
 *   จัดระเบียบ SQLite WAL & Indexes ออนไลน์, สำรองข้อมูล (.json) และกู้คืนข้อมูล (Restore)
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiContext } from '../api-shared-context.js';
import { backupRestoreSchema } from '../validation/input-data-rules.js';

export class DatabaseController {
  constructor(private readonly ctx: Pick<ApiContext, 'db' | 'engine'>) {}

  /** GET /admin/api/db/stats — ดูขนาดไฟล์ SQLite WAL และจำนวนแถวทั้ง 11 ตาราง */
  public getStats = async () => this.ctx.db.client.getStats();

  /** POST /admin/api/db/optimize — ตรวจ Integrity, ทำ WAL Checkpoint, ANALYZE และ VACUUM */
  public optimize = async (request: FastifyRequest) => {
    const body = (request.body as { vacuum?: boolean } | undefined) ?? {};
    const report = this.ctx.db.client.optimize({ vacuum: Boolean(body.vacuum) });
    return {
      ok: report.integrityOk && report.foreignKeyViolations === 0,
      report,
      stats: this.ctx.db.client.getStats(),
    };
  };

  /** GET /admin/api/backup — ดาวน์โหลดไฟล์สำรองฐานข้อมูลฉบับเต็ม (.json) */
  public downloadBackup = async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.header(
      'Content-Disposition',
      'attachment; filename="kalasin-hospital-bot-backup.json"',
    );
    return this.ctx.db.exportBackup();
  };

  /** POST /admin/api/restore — กู้คืนฐานข้อมูลจากไฟล์ .json แบบ Atomic Transaction */
  public restoreBackup = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = backupRestoreSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'รูปแบบไฟล์สำรองข้อมูลไม่ถูกต้องหรือไม่ผ่านการตรวจสอบโครงสร้าง',
        details: parsed.error.flatten(),
      });
    }

    const data = parsed.data;
    const nowIso = new Date().toISOString();
    this.ctx.db.restoreBackup({
      version: 1,
      exported_at: data.exported_at ?? nowIso,
      settings: data.settings,
      clinics: data.clinics.map((c) => ({
        ...c,
        updated_at: c.updated_at ?? nowIso,
        schedules: c.schedules.map((s, idx) => ({
          id: s.id ?? idx + 1,
          clinic_id: c.id,
          day_of_week: s.day_of_week,
          session_label: s.session_label,
          open_time: s.open_time,
          close_time: s.close_time,
          last_reg_time: s.last_reg_time ?? null,
          is_closed: s.is_closed ?? false,
        })),
      })),
      holidays: data.holidays.map((h) => ({ ...h, updated_at: h.updated_at ?? nowIso })),
      overrides: data.overrides.map((o, idx) => ({
        id: o.id ?? idx + 1,
        clinic_id: o.clinic_id ?? null,
        date: o.date,
        is_closed: o.is_closed,
        open_time: o.open_time ?? null,
        close_time: o.close_time ?? null,
        last_reg_time: o.last_reg_time ?? null,
        reason_th: o.reason_th,
        created_at: o.created_at ?? nowIso,
      })),
      announcements: data.announcements.map((a, idx) => ({
        id: a.id ?? idx + 1,
        title_th: a.title_th,
        body_th: a.body_th,
        severity: a.severity,
        clinic_id: a.clinic_id ?? null,
        start_date: a.start_date,
        end_date: a.end_date,
        is_active: a.is_active ?? true,
        updated_at: a.updated_at ?? nowIso,
      })),
      faqs: data.faqs.map((f, idx) => ({
        id: f.id ?? idx + 1,
        category: f.category,
        question_th: f.question_th,
        keywords: f.keywords,
        answer_th: f.answer_th,
        related_clinic_id: f.related_clinic_id ?? null,
        verified: f.verified ?? false,
        is_active: f.is_active ?? true,
        updated_at: f.updated_at ?? nowIso,
      })),
    });

    this.ctx.engine.refreshKnowledgeIndex();
    return { ok: true };
  };
}
