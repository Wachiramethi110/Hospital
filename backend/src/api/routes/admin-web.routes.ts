/**
 * @file backend/src/api/routes/admin-web.routes.ts
 * @description ตารางเส้นทาง REST API ทั้งหมดของหน้าจัดการระบบ (/admin/api/*)
 *   จัดหมวดหมู่ตามโดเมนชัดเจน เชื่อมต่อไปยัง Controller เฉพาะทางแต่ละตัว
 */

import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { AuthController } from '../controllers/login.controller.js';
import { ClinicController } from '../controllers/clinics-and-holidays.controller.js';
import { DashboardController } from '../controllers/dashboard-and-simulator.controller.js';
import { DatabaseController } from '../controllers/database-and-backup.controller.js';
import { HandoverController } from '../controllers/live-chat.controller.js';
import { KnowledgeController } from '../controllers/faqs-and-announcements.controller.js';
import { createRequireAdminAuth } from '../security/admin-login-guard.js';
import type { ApiContext } from '../api-shared-context.js';

export const adminRoutesPlugin: FastifyPluginAsync<ApiContext> = async (
  app: FastifyInstance,
  ctx: ApiContext,
) => {
  // รองรับคำสั่ง DELETE/POST จากเบราว์เซอร์ที่ส่ง header Content-Type: application/json แต่ไม่มี body โดยไม่โยน 400 Empty JSON Body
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

  const authCtrl = new AuthController(ctx);
  const dashboardCtrl = new DashboardController(ctx);
  const clinicCtrl = new ClinicController(ctx);
  const knowledgeCtrl = new KnowledgeController(ctx);
  const handoverCtrl = new HandoverController(ctx);
  const databaseCtrl = new DatabaseController(ctx);

  // ─── 1. Public Authentication Routes (ไม่ต้องมี Cookie ล่วงหน้า) ────────────
  app.post('/admin/api/login', authCtrl.login);
  app.post('/admin/api/logout', authCtrl.logout);
  app.get('/admin/api/me', authCtrl.getSession);

  // ─── Protected Admin Routes (ต้องผ่าน Session Cookie + CSRF Guard ทุกเส้นทาง) ─
  await app.register(async (protectedApp) => {
    protectedApp.addHook('preHandler', createRequireAdminAuth(ctx.env));

    // ─── 2. Dashboard, 24/7 Runtime, Settings & LINE Simulator ───────────────
    protectedApp.get('/admin/api/overview', dashboardCtrl.getOverview);
    protectedApp.get('/admin/api/runtime', dashboardCtrl.getRuntime);
    protectedApp.post('/admin/api/runtime/sync-webhook', dashboardCtrl.syncWebhook);
    protectedApp.get('/admin/api/settings', dashboardCtrl.getSettings);
    protectedApp.put('/admin/api/settings', dashboardCtrl.updateSettings);
    protectedApp.post('/admin/api/simulate', dashboardCtrl.simulate);

    // ─── 3. Clinics, Weekly Schedules, Public Holidays & Overrides ───────────
    protectedApp.get('/admin/api/clinics', clinicCtrl.listClinics);
    protectedApp.post('/admin/api/clinics', clinicCtrl.createClinic);
    protectedApp.put('/admin/api/clinics/:id', clinicCtrl.updateClinic);
    protectedApp.put('/admin/api/clinics/:id/schedules', clinicCtrl.replaceSchedules);
    protectedApp.delete('/admin/api/clinics/:id', clinicCtrl.deleteClinic);
    protectedApp.patch('/admin/api/clinics/:id/verify', clinicCtrl.toggleVerify);
    protectedApp.post('/admin/api/clinics/verify-all', clinicCtrl.verifyAll);

    protectedApp.get('/admin/api/holidays', clinicCtrl.listHolidays);
    protectedApp.post('/admin/api/holidays', clinicCtrl.upsertHoliday);
    protectedApp.delete('/admin/api/holidays/:date', clinicCtrl.deleteHoliday);

    protectedApp.get('/admin/api/overrides', clinicCtrl.listOverrides);
    protectedApp.post('/admin/api/overrides', clinicCtrl.createOverride);
    protectedApp.delete('/admin/api/overrides/:id', clinicCtrl.deleteOverride);

    // ─── 4. Knowledge Base (Announcements, FAQs & Unanswered Inbox) ──────────
    protectedApp.get('/admin/api/announcements', knowledgeCtrl.listAnnouncements);
    protectedApp.post('/admin/api/announcements', knowledgeCtrl.createAnnouncement);
    protectedApp.put('/admin/api/announcements/:id', knowledgeCtrl.updateAnnouncement);
    protectedApp.delete('/admin/api/announcements/:id', knowledgeCtrl.deleteAnnouncement);

    protectedApp.get('/admin/api/faqs', knowledgeCtrl.listFaqs);
    protectedApp.post('/admin/api/faqs', knowledgeCtrl.createFaq);
    protectedApp.put('/admin/api/faqs/:id', knowledgeCtrl.updateFaq);
    protectedApp.patch('/admin/api/faqs/:id/verify', knowledgeCtrl.toggleFaqVerify);
    protectedApp.post('/admin/api/faqs/verify-all', knowledgeCtrl.verifyAllFaqs);
    protectedApp.delete('/admin/api/faqs/:id', knowledgeCtrl.deleteFaq);

    protectedApp.get('/admin/api/unanswered', knowledgeCtrl.listUnanswered);
    protectedApp.get('/admin/api/unanswered/pdpa-summary', knowledgeCtrl.listPdpaUnansweredSummary);
    protectedApp.post('/admin/api/unanswered/:id/convert-faq', knowledgeCtrl.convertUnansweredToFaq);
    protectedApp.delete('/admin/api/unanswered/:id', knowledgeCtrl.dismissUnanswered);

    // ─── 5. Live Chat Handover (Bot <-> Staff Real-Time Helpdesk) ────────────
    protectedApp.get('/admin/api/handover/templates', handoverCtrl.getTemplates);
    protectedApp.put('/admin/api/handover/templates', handoverCtrl.saveTemplates);
    protectedApp.get('/admin/api/handover/sessions', handoverCtrl.listSessions);
    protectedApp.get('/admin/api/handover/sessions/:userId/messages', handoverCtrl.getMessages);
    protectedApp.post('/admin/api/handover/sessions/:userId/reply', handoverCtrl.replyToPatient);
    protectedApp.post('/admin/api/handover/sessions/:userId/mode', handoverCtrl.switchMode);

    // ─── 6. Database Health, 1-Click Optimizer & JSON Backup/Restore ─────────
    protectedApp.get('/admin/api/db/stats', databaseCtrl.getStats);
    protectedApp.post('/admin/api/db/optimize', databaseCtrl.optimize);
    protectedApp.get('/admin/api/backup', databaseCtrl.downloadBackup);
    protectedApp.post('/admin/api/restore', databaseCtrl.restoreBackup);

    // ─── 7. Admin & Staff User Accounts (ตาราง admins — เปลี่ยนรหัส/เพิ่มผู้ใช้) ─
    protectedApp.get('/admin/api/admins', authCtrl.listAdmins);
    protectedApp.post('/admin/api/admins', authCtrl.createAdmin);
    protectedApp.put('/admin/api/admins/:id', authCtrl.updateAdmin);
    protectedApp.delete('/admin/api/admins/:id', authCtrl.deleteAdmin);
  });
};
