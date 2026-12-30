/**
 * @file backend/src/api/controllers/server-health.controller.ts
 * @description Controller ตรวจสอบสถานะความพร้อมของเซิร์ฟเวอร์ (Liveness & Readiness Probes)
 *   ใช้สำหรับ Docker Healthcheck, 24/7 Watchdog, Render.com และ GitHub Actions Keep-Alive
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { toBangkokDateTime } from '../../chatbot/thai-time/thai-clock.js';
import type { ApiContext } from '../api-shared-context.js';

export class HealthController {
  constructor(private readonly ctx: Pick<ApiContext, 'db' | 'lineClient' | 'ai' | 'webhookPool'>) {}

  /** GET /health — ตรวจว่า HTTP Server ตอบสนองปกติ */
  public getLiveness = async () => {
    const now = toBangkokDateTime();
    return {
      status: 'ok',
      service: 'kalasin-hospital-line-bot',
      bangkokTime: now.iso,
    };
  };

  /** GET /ready — ตรวจว่าฐานข้อมูล SQLite, LINE SDK และ AI Circuit Breaker พร้อมทำงาน */
  public getReadiness = async (_req: FastifyRequest, reply: FastifyReply) => {
    const dbOk = this.ctx.db.client.ping();
    const now = toBangkokDateTime();
    return reply.code(dbOk ? 200 : 503).send({
      status: dbOk ? 'ready' : 'degraded',
      bangkokTime: now.iso,
      database: dbOk ? 'ok' : 'error',
      lineConfigured: this.ctx.lineClient.isConfigured(),
      aiConfigured: this.ctx.ai.isConfigured(),
      aiModel: this.ctx.ai.getActiveModel?.() ?? null,
      aiCircuitBreaker: this.ctx.ai.getCircuitStatus(),
      concurrency: this.ctx.webhookPool.getStats(),
    });
  };
}
