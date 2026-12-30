/**
 * @file backend/src/api/controllers/faqs-and-announcements.controller.ts
 * @description Controller จัดการคลังความรู้ FAQ, ประกาศแจ้งเตือนผู้ป่วย (Announcements)
 *   และกล่องคำถามรอนำเข้า (Unanswered Inbox -> สอนเป็น FAQ ใหม่ใน 1 คลิก)
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiContext } from '../api-shared-context.js';
import { announcementSchema, faqSchema } from '../validation/input-data-rules.js';

export class KnowledgeController {
  constructor(private readonly ctx: Pick<ApiContext, 'db' | 'engine'>) {}

  // ─── Announcements ──────────────────────────────────────────────────────────

  /** GET /admin/api/announcements — รายการประกาศแจ้งเตือนทั้งหมด */
  public listAnnouncements = async () => this.ctx.db.knowledge.listAnnouncements(true);

  /** POST /admin/api/announcements — สร้างประกาศแจ้งเตือนใหม่ */
  public createAnnouncement = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = announcementSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return reply.code(201).send(this.ctx.db.knowledge.createAnnouncement(parsed.data));
  };

  /** PUT /admin/api/announcements/:id — แก้ไขประกาศแจ้งเตือน */
  public updateAnnouncement = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = announcementSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const updated = this.ctx.db.knowledge.updateAnnouncement(Number(id), {
      ...parsed.data,
      clinic_id: parsed.data.clinic_id ?? null,
      is_active: parsed.data.is_active ?? true,
    });
    if (!updated) return reply.code(404).send({ error: 'Announcement not found' });
    return updated;
  };

  /** DELETE /admin/api/announcements/:id — ลบประกาศแจ้งเตือน */
  public deleteAnnouncement = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!this.ctx.db.knowledge.deleteAnnouncement(Number(id))) {
      return reply.code(404).send({ error: 'Announcement not found' });
    }
    return { ok: true };
  };

  // ─── FAQs (BM25 Smart Search Knowledge Base) ────────────────────────────────

  /** GET /admin/api/faqs — รายการคำถามที่พบบ่อยทั้งหมด */
  public listFaqs = async () => this.ctx.db.knowledge.listFaqs(true);

  /** POST /admin/api/faqs — เพิ่มคำถาม FAQ ใหม่และรีเฟรชดัชนีค้นหา BM25 ทันที */
  public createFaq = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = faqSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const created = this.ctx.db.knowledge.createFaq(parsed.data);
    this.ctx.engine.refreshKnowledgeIndex();
    return reply.code(201).send(created);
  };

  /** PUT /admin/api/faqs/:id — แก้ไขคำถาม FAQ */
  public updateFaq = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = faqSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const updated = this.ctx.db.knowledge.updateFaq(Number(id), {
      ...parsed.data,
      verified: parsed.data.verified ?? true,
      is_active: parsed.data.is_active ?? true,
    });
    if (!updated) return reply.code(404).send({ error: 'FAQ not found' });

    this.ctx.engine.refreshKnowledgeIndex();
    return updated;
  };

  /** PATCH /admin/api/faqs/:id/verify — สลับสถานะยืนยันความถูกต้องของ FAQ */
  public toggleFaqVerify = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const faq = this.ctx.db.knowledge.getFaqById(Number(id));
    if (!faq) return reply.code(404).send({ error: 'FAQ not found' });

    const body = (request.body as { verified?: boolean } | undefined) ?? {};
    const nextVerified = typeof body.verified === 'boolean' ? body.verified : !faq.verified;
    const updated = this.ctx.db.knowledge.updateFaq(faq.id, { ...faq, verified: nextVerified });
    this.ctx.engine.refreshKnowledgeIndex();
    return updated;
  };

  /** POST /admin/api/faqs/verify-all — ยืนยัน FAQ ทั้งหมดในคลิกเดียว */
  public verifyAllFaqs = async () => {
    const nowIso = new Date().toISOString();
    const res = this.ctx.db.client.db
      .prepare('UPDATE faq_questions_answers SET verified = 1, updated_at = ? WHERE verified = 0')
      .run(nowIso);
    this.ctx.engine.refreshKnowledgeIndex();
    return { ok: true, updatedCount: Number(res.changes) };
  };

  /** DELETE /admin/api/faqs/:id — ลบคำถาม FAQ และอัปเดตดัชนีค้นหา */
  public deleteFaq = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!this.ctx.db.knowledge.deleteFaq(Number(id))) {
      return reply.code(404).send({ error: 'FAQ not found' });
    }
    this.ctx.engine.refreshKnowledgeIndex();
    return { ok: true };
  };

  // ─── Unanswered Queries Inbox (Active Learning Loop & PDPA) ────────────────

  /** GET /admin/api/unanswered — รายการคำถามที่บอท/AI ติดแท็ก [UNKNOWN] พร้อมนับความถี่ซ้ำ */
  public listUnanswered = async () => {
    const logs = this.ctx.db.analytics.listUnanswered(100);
    const pdpaSummary = this.ctx.db.analytics.listPdpaUnansweredLogs(200);
    const countMap = new Map(
      pdpaSummary.map((item) => [item.sanitized_query.toLowerCase(), item.occurrence_count]),
    );
    return logs.map((l) => ({
      ...l,
      occurrence_count: countMap.get(l.query_text.toLowerCase()) ?? 1,
    }));
  };

  /** GET /admin/api/unanswered/pdpa-summary — ตาราง unanswered_logs ล้วน (ไร้ userId 100%) */
  public listPdpaUnansweredSummary = async () =>
    this.ctx.db.analytics.listPdpaUnansweredLogs(100);

  /** POST /admin/api/unanswered/:id/convert-faq — แปลงคำถามค้างเป็น FAQ ที่พร้อมค้นหาทันที */
  public convertUnansweredToFaq = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = faqSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const faq = this.ctx.db.knowledge.createFaq({
      ...parsed.data,
      verified: true,
      is_active: true,
    });
    this.ctx.db.analytics.markUnansweredResolved(Number(id), faq.id);
    this.ctx.engine.refreshKnowledgeIndex();
    return reply.code(201).send({ ok: true, faq });
  };

  /** DELETE /admin/api/unanswered/:id — ปิดรายการคำถามค้างโดยไม่ต้องสร้าง FAQ */
  public dismissUnanswered = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!this.ctx.db.analytics.dismissUnanswered(Number(id))) {
      return reply.code(404).send({ error: 'Log entry not found' });
    }
    return { ok: true };
  };
}
