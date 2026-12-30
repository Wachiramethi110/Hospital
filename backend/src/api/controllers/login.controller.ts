/**
 * @file backend/src/api/controllers/login.controller.ts
 * @description Controller จัดการการเข้าสู่ระบบ, ออกจากระบบ, ตรวจสอบเซสชัน
 *   และจัดการบัญชีผู้ใช้งานในตาราง `admins` (เพิ่มผู้ใช้ใหม่, เปลี่ยนชื่อผู้ใช้/รหัสผ่าน, เปิด-ปิดการใช้งาน, ลบบัญชี)
 *   ซิงก์สองทางอัตโนมัติทั้ง SQLite และ PostgreSQL 17 (DBeaver / pgAdmin 4)
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  isSameOriginSafe,
  LoginBruteForceGuard,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  signSessionToken,
  verifySessionToken,
} from '../security/admin-login-guard.js';
import type { ApiContext } from '../api-shared-context.js';
import {
  createAdminUserSchema,
  loginBodySchema,
  updateAdminUserSchema,
} from '../validation/input-data-rules.js';

export class AuthController {
  private readonly bruteForceGuard = new LoginBruteForceGuard();

  constructor(private readonly ctx: Pick<ApiContext, 'env' | 'db' | 'pgAdminsSync'>) {}

  /** POST /admin/api/login — ตรวจสอบชื่อผู้ใช้/รหัสผ่านจากตาราง admins (ดึงค่าล่าสุดจาก PostgreSQL ถ้าเปิดอยู่) */
  public login = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isSameOriginSafe(request)) {
      return reply.code(403).send({ error: 'Cross-origin request blocked' });
    }

    const ip = request.ip || 'unknown';
    const retrySec = this.bruteForceGuard.getLockoutSeconds(ip);
    if (retrySec > 0) {
      return reply.code(429).send({
        error: `ลองเข้าสู่ระบบผิดหลายครั้ง กรุณารอ ${Math.ceil(retrySec / 60)} นาทีแล้วลองใหม่`,
        retryAfterSeconds: retrySec,
      });
    }

    const parsed = loginBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'กรุณากรอกชื่อผู้ใช้และรหัสผ่าน' });
    }

    // ดึงข้อมูลบัญชีล่าสุดจาก PostgreSQL 17 (กรณีแก้รหัสหรือเพิ่มผู้ใช้ใน DBeaver โดยตรง) และประกันว่ามี Superadmin เสมอ
    const pulled = await this.ctx.pgAdminsSync?.pullFromPostgresToSqlite(this.ctx.db.admins);
    const ensuredSuper = this.ctx.db.admins.ensureDefaultSuperadmin(
      this.ctx.env.SUPERADMIN_USERNAME,
      this.ctx.env.SUPERADMIN_PASSWORD,
    );
    if (pulled && ensuredSuper) {
      await this.ctx.pgAdminsSync?.pushAllFromSqliteToPostgres(this.ctx.db.admins);
    }

    const matchedAdmin = this.ctx.db.admins.verifyCredentials(
      parsed.data.username,
      parsed.data.password,
    );

    if (!matchedAdmin) {
      const lockedNow = this.bruteForceGuard.recordFailure(ip);
      if (lockedNow) {
        return reply.code(429).send({
          error: 'กรอกรหัสผ่านผิดเกินกำหนด ระบบล็อกชั่วคราว 15 นาทีเพื่อความปลอดภัย',
          retryAfterSeconds: 900,
        });
      }
      return reply.code(401).send({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง (หรือบัญชีถูกระงับ)' });
    }

    this.bruteForceGuard.clear(ip);
    if (matchedAdmin.last_login_at) {
      void this.ctx.pgAdminsSync?.syncLastLogin(matchedAdmin.username, matchedAdmin.last_login_at);
    }

    const token = signSessionToken(
      matchedAdmin.username,
      this.ctx.env.SESSION_SECRET,
      matchedAdmin.role,
    );
    const isHttps =
      this.ctx.env.NODE_ENV === 'production' || request.headers['x-forwarded-proto'] === 'https';

    reply.setCookie(SESSION_COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

    return {
      ok: true,
      username: matchedAdmin.username,
      display_name: matchedAdmin.display_name,
      role: matchedAdmin.role,
    };
  };

  /** POST /admin/api/logout — ล้างคุกกี้เซสชันออกจากเบราว์เซอร์ */
  public logout = async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  };

  /** GET /admin/api/me — ตรวจสอบสถานะล็อกอินและสิทธิ์ล่าสุดจากฐานข้อมูล */
  public getSession = async (request: FastifyRequest) => {
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const session = verifySessionToken(token, this.ctx.env.SESSION_SECRET);
    if (!session) return { authenticated: false };

    const liveUser = this.ctx.db.admins.getByUsername(session.username);
    if (!liveUser || !liveUser.is_active) {
      return { authenticated: false };
    }
    return {
      authenticated: true,
      username: liveUser.username,
      display_name: liveUser.display_name,
      role: liveUser.role,
    };
  };

  // ─── การจัดการบัญชีผู้ใช้ในตาราง admins (CRUD + ซิงก์ PostgreSQL 17) ─────────

  /** GET /admin/api/admins — ดึงรายชื่อบัญชีผู้ใช้ทั้งหมดจากตาราง admins */
  public listAdmins = async () => {
    await this.ctx.pgAdminsSync?.pullFromPostgresToSqlite(this.ctx.db.admins);
    return this.ctx.db.admins.listPublic();
  };

  /** POST /admin/api/admins — เพิ่มบัญชีผู้ดูแลหรือเจ้าหน้าที่ใหม่ */
  public createAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = createAdminUserSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message || 'ข้อมูลบัญชีผู้ใช้ไม่ถูกต้อง',
      });
    }

    try {
      await this.ctx.pgAdminsSync?.pullFromPostgresToSqlite(this.ctx.db.admins);
      const created = this.ctx.db.admins.createAdmin(parsed.data);
      await this.ctx.pgAdminsSync?.pushAllFromSqliteToPostgres(this.ctx.db.admins);
      return reply.code(201).send(created);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'ไม่สามารถเพิ่มบัญชีผู้ใช้ได้',
      });
    }
  };

  /** PUT /admin/api/admins/:id — เปลี่ยนชื่อผู้ใช้ รหัสผ่าน ชื่อแสดงผล หรือสถานะเปิดใช้งาน */
  public updateAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const parsed = updateAdminUserSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message || 'ข้อมูลที่แก้ไขไม่ถูกต้อง',
      });
    }

    if (parsed.data.password !== undefined && parsed.data.password.length > 0 && parsed.data.password.length < 3) {
      return reply.code(400).send({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 3 ตัวอักษร' });
    }

    try {
      await this.ctx.pgAdminsSync?.pullFromPostgresToSqlite(this.ctx.db.admins);
      const updated = this.ctx.db.admins.updateAdmin(Number(id), parsed.data);
      if (!updated) return reply.code(404).send({ error: 'ไม่พบบัญชีผู้ใช้นี้' });
      await this.ctx.pgAdminsSync?.pushAllFromSqliteToPostgres(this.ctx.db.admins);
      return updated;
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'ไม่สามารถอัปเดตบัญชีผู้ใช้ได้',
      });
    }
  };

  /** DELETE /admin/api/admins/:id — ลบบัญชีผู้ใช้ออกจากตาราง admins */
  public deleteAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    try {
      await this.ctx.pgAdminsSync?.pullFromPostgresToSqlite(this.ctx.db.admins);
      const deleted = this.ctx.db.admins.deleteAdmin(Number(id));
      if (!deleted) return reply.code(404).send({ error: 'ไม่พบบัญชีผู้ใช้นี้' });
      await this.ctx.pgAdminsSync?.pushAllFromSqliteToPostgres(this.ctx.db.admins);
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'ไม่สามารถลบบัญชีผู้ใช้ได้',
      });
    }
  };
}
