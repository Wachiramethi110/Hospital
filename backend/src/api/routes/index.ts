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
  // 1. Health & Readiness Probes (/health, /ready)
  registerHealthRoutes(app, ctx);

  // 2. LINE Messaging API Webhook (/webhook/line — Scoped Raw-Body HMAC Verification)
  await app.register(webhookRoutesPlugin, ctx);

  // 3. Admin Control Center REST API (/admin/api/* — Cookie Auth + CSRF + Controllers)
  await app.register(adminRoutesPlugin, ctx);
}
