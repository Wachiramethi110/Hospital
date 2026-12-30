/**
 * @file backend/src/api/security/admin-login-guard.ts
 * @description ระบบรักษาความปลอดภัยสำหรับ Admin API:
 *   1. ลงนามและตรวจสอบคุกกี้เซสชันด้วย HMAC-SHA256 (Stateless Cookie Session)
 *   2. ป้องกันการโจมตีข้ามโดเมน (CSRF Same-Origin Guard)
 *   3. ป้องกันการสุ่มรหัสผ่าน (Brute-Force Lockout: ผิดครบ 5 ครั้ง ล็อก IP นาน 15 นาที)
 */

import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../../settings/env-config.js';
import type { AdminRole } from '../../database/database-types.js';
import type { DatabaseContext } from '../../database/index.js';
import { SlidingWindowRateLimiter } from '../../chatbot/safety/spam-protection.js';

export const SESSION_COOKIE_NAME = 'kalasin_admin_session';
export const SESSION_TTL_MS = 24 * 3600 * 1000; // อายุเซสชัน 24 ชั่วโมง

/** เปรียบเทียบข้อความแบบ Timing-Safe ป้องกัน Timing Side-Channel Attack */
export function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** สร้างโทเคนเซสชันที่ลงนามด้วย HMAC-SHA256 (แนบระดับสิทธิ์ role ไว้ด้วย) */
export function signSessionToken(
  username: string,
  secret: string,
  role: AdminRole = 'admin',
): string {
  const payload = JSON.stringify({
    u: username,
    r: role,
    exp: Date.now() + SESSION_TTL_MS,
  });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

/** ตรวจสอบความถูกต้องและวันหมดอายุของโทเคนเซสชัน */
export function verifySessionToken(
  token: string | undefined,
  secret: string,
): { username: string; role: AdminRole } | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!safeCompare(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      u?: string;
      r?: string;
      exp?: number;
    };
    if (!parsed.u || !parsed.exp || Date.now() > parsed.exp) return null;
    const role: AdminRole =
      parsed.r === 'superadmin' ? 'superadmin' : parsed.r === 'staff' ? 'staff' : 'admin';
    return { username: parsed.u, role };
  } catch {
    return null;
  }
}

/** ตรวจสอบว่าคำสั่งแก้ไขข้อมูล (POST/PUT/PATCH/DELETE) มาจากโดเมนเดียวกัน (CSRF Guard) */
export function isSameOriginSafe(request: FastifyRequest): boolean {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') {
    return true;
  }
  const origin = request.headers.origin;
  if (!origin) return true; // รองรับคำสั่งจาก CLI / Server-to-Server ที่ไม่มี Origin header
  const host = request.headers.host;
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/** ตัวควบคุมการล็อกอินผิดซ้ำต่อ IP (สูงสุด 5 ครั้งใน 15 นาที) */
export class LoginBruteForceGuard {
  private readonly limiter = new SlidingWindowRateLimiter(5, 15 * 60_000);
  private readonly lockouts = new Map<string, number>();

  /** ตรวจสอบว่า IP นี้ถูกล็อกชั่วคราวอยู่หรือไม่ คืนเวลาที่เหลือเป็นวินาที */
  public getLockoutSeconds(ip: string, nowMs = Date.now()): number {
    const lockedUntil = this.lockouts.get(ip);
    if (!lockedUntil) return 0;
    if (nowMs >= lockedUntil) {
      this.lockouts.delete(ip);
      return 0;
    }
    return Math.max(1, Math.ceil((lockedUntil - nowMs) / 1000));
  }

  /** บันทึกการกรอกรหัสผิด คืน true หากเพิ่งครบโควตาและถูกล็อกทันที */
  public recordFailure(ip: string, nowMs = Date.now()): boolean {
    const rl = this.limiter.check(ip, nowMs);
    if (!rl.allowed || rl.remaining === 0) {
      this.lockouts.set(ip, nowMs + 15 * 60_000);
    }
    return !rl.allowed;
  }

  /** ล้างประวัติการล็อกเมื่อเข้าสู่ระบบสำเร็จ */
  public clear(ip: string): void {
    this.lockouts.delete(ip);
  }
}

/** Fastify preHandler Hook สำหรับป้องกันทุก Endpoint ภายใต้ /admin/api/* (ตรวจสถานะบัญชีสดจาก DB ด้วย) */
export function createRequireAdminAuth(env: AppEnv, db?: DatabaseContext) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!isSameOriginSafe(request)) {
      return reply.code(403).send({ error: 'Forbidden: Cross-origin write blocked (CSRF guard)' });
    }
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const session = verifySessionToken(token, env.SESSION_SECRET);
    if (!session) {
      return reply.code(401).send({ error: 'Unauthorized: กรุณาเข้าสู่ระบบผู้ดูแลก่อน' });
    }
    if (db) {
      const liveUser = db.admins.getByUsername(session.username);
      if (!liveUser || !liveUser.is_active) {
        return reply.code(401).send({ error: 'Unauthorized: บัญชีผู้ใช้นี้ถูกระงับหรือถูกลบออกจากระบบแล้ว' });
      }
    }
  };
}

/** Fastify preHandler Hook สำหรับเส้นทางระดับสูงสุด (Superadmin เท่านั้น: ทดสอบ/ตั้งค่า/จัดการบัญชี Admin/ฐานข้อมูล) */
export function createRequireSuperadmin(env: AppEnv, db: DatabaseContext) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const session = verifySessionToken(token, env.SESSION_SECRET);
    if (!session) {
      return reply.code(401).send({ error: 'Unauthorized: กรุณาเข้าสู่ระบบก่อน' });
    }
    const liveUser = db.admins.getByUsername(session.username);
    if (!liveUser || !liveUser.is_active) {
      return reply.code(401).send({ error: 'Unauthorized: บัญชีผู้ใช้นี้ถูกระงับหรือถูกลบออกจากระบบแล้ว' });
    }
    if (liveUser.role !== 'superadmin') {
      return reply.code(403).send({
        error: 'Forbidden: สงวนสิทธิ์เฉพาะ Superadmin เท่านั้น หากมีปัญหาหรือต้องการแก้ไขระบบกรุณาติดต่อ Superadmin',
      });
    }
  };
}
