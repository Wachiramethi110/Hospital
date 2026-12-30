/**
 * @file backend/src/api/routes/index.ts
 * @description จุดรวมการลงทะเบียน API Routes ทั้งหมดของระบบ (Health + LINE Webhook + Admin API)
 */

import type { FastifyInstance } from 'fastify';
import type { ApiContext } from '../api-shared-context.js';
import { adminRoutesPlugin } from './admin-web.routes.js';
import { registerHealthRoutes } from './server-health.routes.js';
import { webhookRoutesPlugin } from './line-webhook.routes.js';

export async function registerAllApiRoutes(app: FastifyInstance, ctx: ApiContext): Promise<void> {
  // 1. เส้นทางตรวจสุขภาพเซิร์ฟเวอร์ (/health, /ready)
  registerHealthRoutes(app, ctx);

  // 2. เส้นทางรับข้อความจาก LINE Messaging API (/webhook/line — ตรวจลายเซ็น HMAC จาก Raw Body)
  await app.register(webhookRoutesPlugin, ctx);

  // 3. เส้นทาง REST API ของหน้าจัดการระบบ (/admin/api/* — ตรวจ Session Cookie + กัน CSRF)
  await app.register(adminRoutesPlugin, ctx);
}
