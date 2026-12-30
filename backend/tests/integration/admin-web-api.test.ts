import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { buildApp, type BuiltApp } from '../../src/create-server-app.js';
import { loadEnv } from '../../src/settings/env-config.js';
import { createDatabase } from '../../src/database/index.js';

describe('Admin REST API & Simulator (/admin/api/*)', () => {
  let built: BuiltApp;
  let sessionCookie: string;
  let regularAdminCookie: string;

  beforeEach(async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      DB_PATH: ':memory:',
      SUPERADMIN_USERNAME: 'Superadmin',
      SUPERADMIN_PASSWORD: 'super-password-999',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'test-password-123',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      GEMINI_API_KEY: '',
    });

    built = await buildApp({
      env,
      db: createDatabase(':memory:', true),
      logger: false,
    });

    // ล็อกอินด้วย Superadmin สำหรับทดสอบฟีเจอร์ทั้งหมดรวมถึงเมนูระบบ (#system)
    const superLoginRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'Superadmin', password: 'super-password-999' },
    });
    expect(superLoginRes.statusCode).toBe(200);
    expect(superLoginRes.json().role).toBe('superadmin');
    const superCookieHeader = superLoginRes.headers['set-cookie'];
    sessionCookie = Array.isArray(superCookieHeader)
      ? superCookieHeader[0]!
      : String(superCookieHeader);

    // ล็อกอินด้วย Admin (พนักงานทั่วไป) สำหรับทดสอบการจำกัดสิทธิ์ RBAC
    const adminLoginRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'admin', password: 'test-password-123' },
    });
    expect(adminLoginRes.statusCode).toBe(200);
    expect(adminLoginRes.json().role).toBe('admin');
    const adminCookieHeader = adminLoginRes.headers['set-cookie'];
    regularAdminCookie = Array.isArray(adminCookieHeader)
      ? adminCookieHeader[0]!
      : String(adminCookieHeader);
  });

  afterEach(async () => {
    await built.closeAll();
    built.db.client.close();
  });

  it('protects admin routes with 401 when unauthenticated', async () => {
    const res = await built.app.inject({
      method: 'GET',
      url: '/admin/api/overview',
    });
    expect(res.statusCode).toBe(401);
  });

  it('serves /health and /ready endpoints cleanly', async () => {
    const health = await built.app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');

    const ready = await built.app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().database).toBe('ok');
  });

  it('supports Time-Travel simulation and live override reflection', async () => {
    // 1) Simulate Monday 10:00 -> dental is OPEN
    const simOpen = await built.app.inject({
      method: 'POST',
      url: '/admin/api/simulate',
      headers: { cookie: sessionCookie },
      payload: {
        message: 'ตอนนี้ทำฟันเปิดไหม',
        simulatedTime: '2026-12-21T10:00',
      },
    });
    expect(simOpen.statusCode).toBe(200);
    expect(simOpen.json().plan.plainText).toContain('เปิดให้บริการอยู่');

    // 2) Add a special closure override for dental on 2026-12-21 via Admin API
    const ovRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/overrides',
      headers: { cookie: sessionCookie },
      payload: {
        clinic_id: 'dental',
        date: '2026-12-21',
        is_closed: true,
        reason_th: 'ปิดล้างทำความสะอาดยูนิตทำฟัน',
      },
    });
    expect(ovRes.statusCode).toBe(201);

    // 3) Re-simulate immediately without restart -> dental is CLOSED with exact reason!
    const simClosed = await built.app.inject({
      method: 'POST',
      url: '/admin/api/simulate',
      headers: { cookie: sessionCookie },
      payload: {
        message: 'ตอนนี้ทำฟันเปิดไหม',
        simulatedTime: '2026-12-21T10:00',
      },
    });
    expect(simClosed.statusCode).toBe(200);
    expect(simClosed.json().plan.plainText).toContain('ปิดล้างทำความสะอาดยูนิตทำฟัน');
  });

  it('converts an unanswered user query into a live searchable FAQ in 1 click', async () => {
    // 1) Ask an unknown question -> logged to unanswered inbox
    const simUnknown = await built.app.inject({
      method: 'POST',
      url: '/admin/api/simulate',
      headers: { cookie: sessionCookie },
      payload: { message: 'ร้านค้าสวัสดิการในโรงพยาบาลมีเมนูอาหารเจขายไหม' },
    });
    expect(simUnknown.statusCode).toBe(200);
    expect(simUnknown.json().isUnanswered).toBe(true);
    const logId = simUnknown.json().logId;

    // 2) Convert unanswered log into verified FAQ
    const convertRes = await built.app.inject({
      method: 'POST',
      url: `/admin/api/unanswered/${logId}/convert-faq`,
      headers: { cookie: sessionCookie },
      payload: {
        category: 'general',
        question_th: 'ศูนย์อาหารและร้านค้าสวัสดิการของโรงพยาบาลมีอาหารเจจำหน่ายหรือไม่?',
        keywords: ['ร้านค้าสวัสดิการ', 'อาหารเจ', 'ศูนย์อาหาร'],
        answer_th: 'ศูนย์อาหารและร้านค้าสวัสดิการเปิดบริการทุกวัน และมีเมนูอาหารเจจำหน่ายตามช่วงเทศกาลครับ',
      },
    });
    expect(convertRes.statusCode).toBe(201);

    // 3) Ask the same question again -> immediately answered at Stage 2 FAQ!
    const simAnswered = await built.app.inject({
      method: 'POST',
      url: '/admin/api/simulate',
      headers: { cookie: sessionCookie },
      payload: { message: 'ร้านค้าสวัสดิการมีอาหารเจขายไหมครับ' },
    });
    expect(simAnswered.statusCode).toBe(200);
    expect(simAnswered.json().stage).toBe('STAGE_2_FAQ');
    expect(simAnswered.json().plan.plainText).toContain('ร้านค้าสวัสดิการ');

    // 4) Dismissing an unanswered query via DELETE with Content-Type: application/json and empty body succeeds (no 400 Bad Request!)
    const simUnknown2 = await built.app.inject({
      method: 'POST',
      url: '/admin/api/simulate',
      headers: { cookie: sessionCookie },
      payload: { message: 'มีบริการซักอบรีดเสื้อผ้าญาติผู้ป่วยไหม' },
    });
    const dismissRes = await built.app.inject({
      method: 'DELETE',
      url: `/admin/api/unanswered/${simUnknown2.json().logId}`,
      headers: {
        cookie: sessionCookie,
        'content-type': 'application/json',
      },
    });
    expect(dismissRes.statusCode).toBe(200);
    expect(dismissRes.json()).toEqual({ ok: true });
  });

  it('exports and restores full JSON backup cleanly', async () => {
    const backupRes = await built.app.inject({
      method: 'GET',
      url: '/admin/api/backup',
      headers: { cookie: sessionCookie },
    });
    expect(backupRes.statusCode).toBe(200);
    const backup = backupRes.json();
    expect(backup.version).toBe(1);
    expect(backup.clinics.length).toBeGreaterThanOrEqual(10);

    const restoreRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/restore',
      headers: { cookie: sessionCookie },
      payload: backup,
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(restoreRes.json()).toEqual({ ok: true });
  });

  it('supports 1-click clinic/FAQ verification and 24/7 runtime status endpoint', async () => {
    const toggleClinic = await built.app.inject({
      method: 'PATCH',
      url: '/admin/api/clinics/dental/verify',
      headers: { cookie: sessionCookie },
      payload: {},
    });
    expect(toggleClinic.statusCode).toBe(200);
    expect(toggleClinic.json().verified).toBe(true);

    const verifyAllClinics = await built.app.inject({
      method: 'POST',
      url: '/admin/api/clinics/verify-all',
      headers: { cookie: sessionCookie },
      payload: {},
    });
    expect(verifyAllClinics.statusCode).toBe(200);
    expect(verifyAllClinics.json().ok).toBe(true);

    const verifyAllFaqs = await built.app.inject({
      method: 'POST',
      url: '/admin/api/faqs/verify-all',
      headers: { cookie: sessionCookie },
      payload: {},
    });
    expect(verifyAllFaqs.statusCode).toBe(200);
    expect(verifyAllFaqs.json().ok).toBe(true);

    const rt = await built.app.inject({
      method: 'GET',
      url: '/admin/api/runtime',
      headers: { cookie: sessionCookie },
    });
    expect(rt.statusCode).toBe(200);
    expect(typeof rt.json().supervisorActive).toBe('boolean');
  });

  it('exposes database health stats and 1-click SQLite optimizer cleanly', async () => {
    const statsRes = await built.app.inject({
      method: 'GET',
      url: '/admin/api/db/stats',
      headers: { cookie: sessionCookie },
    });
    expect(statsRes.statusCode).toBe(200);
    const stats = statsRes.json();
    expect(stats.tableCounts.clinics).toBeGreaterThanOrEqual(10);
    expect(stats.tableCounts.admins).toBeGreaterThanOrEqual(1);
    expect(stats.tableCounts.faq_questions_answers).toBeGreaterThanOrEqual(20);
    expect(stats.totalRows).toBeGreaterThan(50);

    const optRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/db/optimize',
      headers: { cookie: sessionCookie },
      payload: { vacuum: false },
    });
    expect(optRes.statusCode).toBe(200);
    expect(optRes.json().ok).toBe(true);
    expect(optRes.json().report.integrityOk).toBe(true);
    expect(optRes.json().report.foreignKeyViolations).toBe(0);
  });

  it('supports adding users, changing password directly in admins table or via API, and blocks deleting last admin', async () => {
    // 1) Create a second staff account via API
    const createRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/admins',
      headers: { cookie: sessionCookie },
      payload: {
        username: 'nurse01',
        password: 'nurse-pass-99',
        display_name: 'พยาบาลห้องบัตร',
        role: 'staff',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const nurseId = createRes.json().id;

    // 2) Login directly with the newly added account
    const nurseLogin = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'nurse01', password: 'nurse-pass-99' },
    });
    expect(nurseLogin.statusCode).toBe(200);
    expect(nurseLogin.json().display_name).toBe('พยาบาลห้องบัตร');

    // 3) Simulate direct database edit in DBeaver/SQLite: UPDATE admins SET password = '...'
    built.db.client.db
      .prepare('UPDATE admins SET password = ? WHERE username = ?')
      .run('direct-db-pass-777', 'nurse01');

    const oldPassTry = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'nurse01', password: 'nurse-pass-99' },
    });
    expect(oldPassTry.statusCode).toBe(401);

    const newPassTry = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'nurse01', password: 'direct-db-pass-777' },
    });
    expect(newPassTry.statusCode).toBe(200);

    // 4) Delete nurse01 -> allowed because primary 'admin' is still active
    const delNurse = await built.app.inject({
      method: 'DELETE',
      url: `/admin/api/admins/${nurseId}`,
      headers: { cookie: sessionCookie },
    });
    expect(delNurse.statusCode).toBe(200);

    // 5) Trying to delete or demote the last active Superadmin is strictly blocked with 400
    const listRes = await built.app.inject({
      method: 'GET',
      url: '/admin/api/admins',
      headers: { cookie: sessionCookie },
    });
    const superRow = listRes.json().find((u: { role: string }) => u.role === 'superadmin');
    expect(superRow).toBeTruthy();

    const delLastSuper = await built.app.inject({
      method: 'DELETE',
      url: `/admin/api/admins/${superRow.id}`,
      headers: { cookie: sessionCookie },
    });
    expect(delLastSuper.statusCode).toBe(400);

    const demoteLastSuper = await built.app.inject({
      method: 'PUT',
      url: `/admin/api/admins/${superRow.id}`,
      headers: { cookie: sessionCookie },
      payload: { role: 'admin' },
    });
    expect(demoteLastSuper.statusCode).toBe(400);
  });

  it('enforces Superadmin-only RBAC on #system routes (403 for regular admin) and allows Superadmin to reset admin passwords & suspend sessions live', async () => {
    // 1) Admin ทั่วไปเข้าหน้างานประจำได้ปกติ (ภาพรวม, คลินิก, แชทสด)
    const allowedOverview = await built.app.inject({
      method: 'GET',
      url: '/admin/api/overview',
      headers: { cookie: regularAdminCookie },
    });
    expect(allowedOverview.statusCode).toBe(200);

    // 2) Admin ทั่วไปต้องถูกบล็อก (403 Forbidden) ทุกเส้นทางในหมวด #system (ทดสอบ/ตั้งค่า/ฐานข้อมูล/บัญชี Admin)
    const forbiddenChecks = [
      { method: 'GET' as const, url: '/admin/api/admins' },
      { method: 'POST' as const, url: '/admin/api/admins', payload: { username: 'hacker', password: '123' } },
      { method: 'GET' as const, url: '/admin/api/settings' },
      { method: 'PUT' as const, url: '/admin/api/settings', payload: { main_phone: '000' } },
      { method: 'POST' as const, url: '/admin/api/simulate', payload: { message: 'เปิดไหม' } },
      { method: 'GET' as const, url: '/admin/api/runtime' },
      { method: 'GET' as const, url: '/admin/api/db/stats' },
      { method: 'GET' as const, url: '/admin/api/backup' },
    ];
    for (const req of forbiddenChecks) {
      const res = await built.app.inject({
        ...req,
        headers: { cookie: regularAdminCookie },
      });
      expect(res.statusCode).toBe(403);
    }

    // 3) Superadmin เปลี่ยนรหัสผ่านของ Admin และระงับบัญชีได้ทันที (คุกกี้เดิมของ Admin ถูกตัดสิทธิ์ 401 ทันที)
    const listAdmins = await built.app.inject({
      method: 'GET',
      url: '/admin/api/admins',
      headers: { cookie: sessionCookie },
    });
    const adminRow = listAdmins.json().find((u: { username: string }) => u.username === 'admin');
    expect(adminRow).toBeTruthy();

    const resetPass = await built.app.inject({
      method: 'PUT',
      url: `/admin/api/admins/${adminRow.id}`,
      headers: { cookie: sessionCookie },
      payload: { password: 'new-admin-pass-2026' },
    });
    expect(resetPass.statusCode).toBe(200);

    const loginNewPass = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'admin', password: 'new-admin-pass-2026' },
    });
    expect(loginNewPass.statusCode).toBe(200);

    // ระงับบัญชี Admin -> คุกกี้เดิมต้องใช้ไม่ได้ทันที (401)
    const suspendRes = await built.app.inject({
      method: 'PUT',
      url: `/admin/api/admins/${adminRow.id}`,
      headers: { cookie: sessionCookie },
      payload: { is_active: false },
    });
    expect(suspendRes.statusCode).toBe(200);

    const revokedCheck = await built.app.inject({
      method: 'GET',
      url: '/admin/api/overview',
      headers: { cookie: regularAdminCookie },
    });
    expect(revokedCheck.statusCode).toBe(401);
  });
});
