/**
 * @file backend/src/api/routes/admin-web.routes.ts
 * @description ลงทะเบียนเส้นทาง REST API ทั้งหมดของหน้าจัดการระบบ (/admin/api/*)
 */

import type { FastifyPluginAsync } from 'fastify';
import { AuthController } from '../controllers/login.controller.js';
import { ClinicController } from '../controllers/clinics-and-holidays.controller.js';
import { DashboardController } from '../controllers/dashboard-and-simulator.controller.js';
import { DatabaseController } from '../controllers/database-and-backup.controller.js';
import { HandoverController } from '../controllers/live-chat.controller.js';
import { KnowledgeController } from '../controllers/faqs-and-announcements.controller.js';
import {
  createRequireAdminAuth,
  createRequireSuperadmin,
} from '../security/admin-login-guard.js';
import type { ApiContext } from '../api-shared-context.js';

export const adminRoutesPlugin: FastifyPluginAsync<ApiContext> = async (app, ctx) => {
  // รองรับ DELETE/POST ที่ส่ง Content-Type: application/json แต่ไม่มี body โดยไม่โยน 400 Empty JSON Body
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const raw = typeof body === 'string' ? body.trim() : '';
    if (!raw) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  const auth = new AuthController(ctx);
  const dashboard = new DashboardController(ctx);
  const clinic = new ClinicController(ctx);
  const knowledge = new KnowledgeController(ctx);
  const handover = new HandoverController(ctx);
  const database = new DatabaseController(ctx);

  await app.register(
    async (api) => {
      // เส้นทางเข้าสู่ระบบ (Public)
      api.post('/login', auth.login);
      api.post('/logout', auth.logout);
      api.get('/me', auth.getSession);

      // เส้นทางหลังล็อกอิน (Admin / Staff / Superadmin — ตรวจ Session Cookie + CSRF Guard ทุกเส้นทาง)
      await api.register(async (r) => {
        r.addHook('preHandler', createRequireAdminAuth(ctx.env, ctx.db));

        // ภาพรวมระบบ
        r.get('/overview', dashboard.getOverview);

        // คลินิก, ตารางเวลา, วันหยุด และเวลาพิเศษ
        r.get('/clinics', clinic.listClinics);
        r.post('/clinics', clinic.createClinic);
        r.put('/clinics/:id', clinic.updateClinic);
        r.put('/clinics/:id/schedules', clinic.replaceSchedules);
        r.delete('/clinics/:id', clinic.deleteClinic);
        r.patch('/clinics/:id/verify', clinic.toggleVerify);
        r.post('/clinics/verify-all', clinic.verifyAll);

        r.get('/holidays', clinic.listHolidays);
        r.post('/holidays', clinic.upsertHoliday);
        r.delete('/holidays/:date', clinic.deleteHoliday);

        r.get('/overrides', clinic.listOverrides);
        r.post('/overrides', clinic.createOverride);
        r.delete('/overrides/:id', clinic.deleteOverride);

        // ประกาศ, คลังความรู้ FAQ และคำถามรอนำเข้า
        r.get('/announcements', knowledge.listAnnouncements);
        r.post('/announcements', knowledge.createAnnouncement);
        r.put('/announcements/:id', knowledge.updateAnnouncement);
        r.delete('/announcements/:id', knowledge.deleteAnnouncement);

        r.get('/faqs', knowledge.listFaqs);
        r.post('/faqs', knowledge.createFaq);
        r.put('/faqs/:id', knowledge.updateFaq);
        r.patch('/faqs/:id/verify', knowledge.toggleFaqVerify);
        r.post('/faqs/verify-all', knowledge.verifyAllFaqs);
        r.delete('/faqs/:id', knowledge.deleteFaq);

        r.get('/unanswered', knowledge.listUnanswered);
        r.get('/unanswered/pdpa-summary', knowledge.listPdpaUnansweredSummary);
        r.post('/unanswered/:id/convert-faq', knowledge.convertUnansweredToFaq);
        r.delete('/unanswered/:id', knowledge.dismissUnanswered);

        // แชทสดผู้ป่วยและโหมดส่งต่อเจ้าหน้าที่
        r.get('/handover/templates', handover.getTemplates);
        r.put('/handover/templates', handover.saveTemplates);
        r.get('/handover/stream', handover.streamRealtimeEvents);
        r.get('/handover/sessions', handover.listSessions);
        r.post('/handover/return-all-bot', handover.returnAllToBot);
        r.get('/handover/sessions/:userId/messages', handover.getMessages);
        r.post('/handover/sessions/:userId/reply', handover.replyToPatient);
        r.post('/handover/sessions/:userId/mode', handover.switchMode);
        r.post('/handover/sessions/:userId/assign', handover.assignCase);
        r.patch('/handover/sessions/:userId/meta', handover.updateSessionMeta);
        r.post('/handover/sessions/:userId/save-faq', handover.saveReplyAsFaq);

        // เส้นทางระดับสูงสุด (สงวนสิทธิ์เฉพาะ Superadmin เท่านั้น — ทดสอบ, ตั้งค่า, ฐานข้อมูล และจัดการบัญชี Admin)
        await r.register(async (sa) => {
          sa.addHook('preHandler', createRequireSuperadmin(ctx.env, ctx.db));

          // ทดสอบแชท LINE Simulator, สถานะ 24 ชม. และตั้งค่าข้อมูลโรงพยาบาล
          sa.get('/runtime', dashboard.getRuntime);
          sa.post('/runtime/sync-webhook', dashboard.syncWebhook);
          sa.get('/settings', dashboard.getSettings);
          sa.put('/settings', dashboard.updateSettings);
          sa.post('/simulate', dashboard.simulate);

          // สถิติ, จัดระเบียบ และสำรอง/กู้คืนฐานข้อมูล
          sa.get('/db/stats', database.getStats);
          sa.post('/db/optimize', database.optimize);
          sa.get('/backup', database.downloadBackup);
          sa.post('/restore', database.restoreBackup);

          // จัดการบัญชีและรหัสผ่านผู้ดูแลทั้งหมด (ตาราง admins)
          sa.get('/admins', auth.listAdmins);
          sa.post('/admins', auth.createAdmin);
          sa.put('/admins/:id', auth.updateAdmin);
          sa.delete('/admins/:id', auth.deleteAdmin);
        });
      });
    },
    { prefix: '/admin/api' },
  );
};
