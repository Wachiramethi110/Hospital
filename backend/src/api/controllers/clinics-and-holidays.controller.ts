/**
 * @file backend/src/api/controllers/clinics-and-holidays.controller.ts
 * @description Controller จัดการคลินิก, ตารางเวลารายสัปดาห์, ปฏิทินวันหยุดราชการ
 *   และประกาศแจ้งปิด/เปิดเวลาพิเศษเฉพาะวัน (Special Overrides)
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiContext } from '../api-shared-context.js';
import {
  clinicSchema,
  holidaySchema,
  overrideSchema,
  schedulesBodySchema,
} from '../validation/input-data-rules.js';

export class ClinicController {
  constructor(private readonly ctx: Pick<ApiContext, 'db' | 'engine'>) {}

  // ─── Clinics & Weekly Schedules ─────────────────────────────────────────────

  /** GET /admin/api/clinics — รายชื่อคลินิกทั้งหมดพร้อมตารางเวลา */
  public listClinics = async () => this.ctx.db.clinics.listAll(true);

  /** POST /admin/api/clinics — สร้างคลินิกใหม่ */
  public createClinic = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = clinicSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const created = this.ctx.db.clinics.upsertClinic(parsed.data);
    this.ctx.engine.refreshKnowledgeIndex();
    return reply.code(201).send(created);
  };

  /** PUT /admin/api/clinics/:id — แก้ไขข้อมูลพื้นฐานของคลินิก */
  public updateClinic = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = clinicSchema.safeParse({ ...(request.body as Record<string, unknown>), id });
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const updated = this.ctx.db.clinics.upsertClinic(parsed.data);
    this.ctx.engine.refreshKnowledgeIndex();
    return updated;
  };

  /** PUT /admin/api/clinics/:id/schedules — แทนที่ตารางเวลาทำการรายสัปดาห์ของคลินิก */
  public replaceSchedules = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const clinic = this.ctx.db.clinics.getById(id);
    if (!clinic) return reply.code(404).send({ error: 'Clinic not found' });

    const parsed = schedulesBodySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const updated = this.ctx.db.clinics.replaceSchedules(id, parsed.data.schedules);
    this.ctx.engine.refreshKnowledgeIndex();
    return { clinic_id: id, schedules: updated };
  };

  /** DELETE /admin/api/clinics/:id — ลบคลินิกออกจากระบบ */
  public deleteClinic = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const deleted = this.ctx.db.clinics.deleteClinic(id);
    if (!deleted) return reply.code(404).send({ error: 'Clinic not found' });

    this.ctx.engine.refreshKnowledgeIndex();
    return { ok: true };
  };

  /** PATCH /admin/api/clinics/:id/verify — สลับสถานะยืนยันความถูกต้องของคลินิก */
  public toggleVerify = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const clinic = this.ctx.db.clinics.getById(id);
    if (!clinic) return reply.code(404).send({ error: 'Clinic not found' });

    const body = (request.body as { verified?: boolean } | undefined) ?? {};
    const nextVerified = typeof body.verified === 'boolean' ? body.verified : !clinic.verified;
    return this.ctx.db.clinics.upsertClinic({ ...clinic, verified: nextVerified });
  };

  /** POST /admin/api/clinics/verify-all — ยืนยันข้อมูลคลินิกทั้งหมดในคลิกเดียว */
  public verifyAll = async () => {
    const nowIso = new Date().toISOString();
    const res = this.ctx.db.client.db
      .prepare('UPDATE clinics SET verified = 1, updated_at = ? WHERE verified = 0')
      .run(nowIso);
    return { ok: true, updatedCount: Number(res.changes) };
  };

  // ─── Thai Public Holidays ───────────────────────────────────────────────────

  /** GET /admin/api/holidays — รายการวันหยุดราชการทั้งหมด */
  public listHolidays = async () => this.ctx.db.holidays.listAll();

  /** POST /admin/api/holidays — เพิ่มหรืออัปเดตวันหยุดราชการ */
  public upsertHoliday = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = holidaySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return reply.code(201).send(this.ctx.db.holidays.upsert(parsed.data));
  };

  /** DELETE /admin/api/holidays/:date — ลบวันหยุดราชการตามวันที่ (YYYY-MM-DD) */
  public deleteHoliday = async (request: FastifyRequest, reply: FastifyReply) => {
    const { date } = request.params as { date: string };
    if (!this.ctx.db.holidays.delete(date)) {
      return reply.code(404).send({ error: 'Holiday not found' });
    }
    return { ok: true };
  };

  // ─── Special Date Overrides ─────────────────────────────────────────────────

  /** GET /admin/api/overrides — รายการแจ้งปิดพิเศษ/เปลี่ยนเวลาเฉพาะวัน */
  public listOverrides = async () => this.ctx.db.clinics.listOverrides();

  /** POST /admin/api/overrides — สร้างรายการปิดพิเศษหรือเวลาพิเศษเฉพาะวัน */
  public createOverride = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = overrideSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
    return reply.code(201).send(this.ctx.db.clinics.createOverride(parsed.data));
  };

  /** DELETE /admin/api/overrides/:id — ลบรายการปิดพิเศษเฉพาะวัน */
  public deleteOverride = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!this.ctx.db.clinics.deleteOverride(Number(id))) {
      return reply.code(404).send({ error: 'Override not found' });
    }
    return { ok: true };
  };
}
