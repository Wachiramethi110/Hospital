/**
 * @file backend/src/api/controllers/login.controller.ts
 * @description Controller จัดการการเข้าสู่ระบบ ออกจากระบบ และตรวจสอบเซสชันผู้ดูแล
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  isSameOriginSafe,
  LoginBruteForceGuard,
  safeCompare,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  signSessionToken,
  verifySessionToken,
} from '../security/admin-login-guard.js';
import type { ApiContext } from '../api-shared-context.js';
import { loginBodySchema } from '../validation/input-data-rules.js';

export class AuthController {
  private readonly bruteForceGuard = new LoginBruteForceGuard();

  constructor(private readonly ctx: Pick<ApiContext, 'env'>) {}

  /** POST /admin/api/login — ตรวจสอบชื่อผู้ใช้/รหัสผ่านและออกคุกกี้เซสชัน HMAC */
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

    const validUser = safeCompare(parsed.data.username, this.ctx.env.ADMIN_USERNAME);
    const validPass = safeCompare(parsed.data.password, this.ctx.env.ADMIN_PASSWORD);
    if (!validUser || !validPass) {
      const lockedNow = this.bruteForceGuard.recordFailure(ip);
      if (lockedNow) {
        return reply.code(429).send({
          error: 'กรอกรหัสผ่านผิดเกินกำหนด ระบบล็อกชั่วคราว 15 นาทีเพื่อความปลอดภัย',
          retryAfterSeconds: 900,
        });
      }
      return reply.code(401).send({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
    }

    this.bruteForceGuard.clear(ip);
    const token = signSessionToken(parsed.data.username, this.ctx.env.SESSION_SECRET);
    const isHttps =
      this.ctx.env.NODE_ENV === 'production' || request.headers['x-forwarded-proto'] === 'https';

    reply.setCookie(SESSION_COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

    return { ok: true, username: parsed.data.username };
  };

  /** POST /admin/api/logout — ล้างคุกกี้เซสชันออกจากเบราว์เซอร์ */
  public logout = async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { ok: true };
  };

  /** GET /admin/api/me — ตรวจสอบสถานะล็อกอินปัจจุบันของ Frontend */
  public getSession = async (request: FastifyRequest) => {
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const session = verifySessionToken(token, this.ctx.env.SESSION_SECRET);
    if (!session) return { authenticated: false };
    return { authenticated: true, username: session.username };
  };
}
