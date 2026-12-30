/**
 * @file backend/src/api/routes/server-health.routes.ts
 * @description ลงทะเบียน Endpoint ตรวจสอบสุขภาพเซิร์ฟเวอร์ (/health และ /ready)
 */

import type { FastifyInstance } from 'fastify';
import { HealthController } from '../controllers/server-health.controller.js';
import type { ApiContext } from '../api-shared-context.js';

export function registerHealthRoutes(
  app: FastifyInstance,
  ctx: Pick<ApiContext, 'db' | 'lineClient' | 'ai' | 'webhookPool'>,
): void {
  const controller = new HealthController(ctx);

  app.get('/health', controller.getLiveness);
  app.get('/ready', controller.getReadiness);
}
