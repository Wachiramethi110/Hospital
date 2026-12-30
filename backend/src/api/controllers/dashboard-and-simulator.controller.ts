/**
 * @file backend/src/api/controllers/dashboard-and-simulator.controller.ts
 * @description Controller สำหรับหน้าภาพรวม (Overview), สถานะบอท 24 ชม. (Runtime),
 *   ซิงค์ LINE Webhook, ตั้งค่าข้อมูลพื้นฐานโรงพยาบาล และตัวจำลองแชท LINE Simulator
 */

import fs from 'node:fs';
import { messagingApi } from '@line/bot-sdk';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRuntimeStatusFilePath,
  readRuntimeStatus,
} from '../../settings/bot-24x7-status.js';
import { toBangkokDateTime } from '../../chatbot/thai-time/thai-clock.js';
import { renderPlanToLineMessages } from '../../line-messaging/line-card-templates.js';
import type { ApiContext } from '../api-shared-context.js';
import {
  parseSimulatedDate,
  simulateSchema,
  syncWebhookSchema,
} from '../validation/input-data-rules.js';

export class DashboardController {
  constructor(private readonly ctx: ApiContext) {}

  /** GET /admin/api/overview — ดึงข้อมูลภาพรวมทั้งหมดของแดชบอร์ดในคำสั่งเดียว */
  public getOverview = async () => {
    const now = toBangkokDateTime();
    const snapshot = this.ctx.engine.scheduleEngine.evaluateHospitalSnapshot(now, now.date, 'NOW');
    const allClinics = this.ctx.db.clinics.listAll(true);
    const allFaqs = this.ctx.db.knowledge.listFaqs(true);
    const analytics = this.ctx.db.analytics.getOverview();
    const recentLogs = this.ctx.db.analytics.listRecentLogs(20);

    return {
      bangkokNow: now,
      hospitalProfile: this.ctx.db.settings.getProfile(),
      runtimeStatus: readRuntimeStatus(),
      status: {
        lineConfigured: this.ctx.lineClient.isConfigured(),
        aiConfigured: this.ctx.ai.isConfigured(),
        aiModel: this.ctx.ai.getActiveModel?.() ?? null,
        aiCircuitBreaker: this.ctx.ai.getCircuitStatus(),
      },
      counts: {
        clinicsTotal: allClinics.length,
        clinicsUnverified: allClinics.filter((c) => !c.verified).length,
        faqsTotal: allFaqs.length,
        faqsUnverified: allFaqs.filter((f) => !f.verified).length,
        openNowCount: snapshot.openNow.length,
        regClosedNowCount: snapshot.registrationClosedNow.length,
        closedNowCount: snapshot.closedNow.length,
        waitingHumanCount: this.ctx.db.handover.countActiveHumanSessions(),
        totalUnreadCount: this.ctx.db.handover.countTotalUnread(),
      },
      liveSnapshot: snapshot,
      analytics,
      recentLogs,
    };
  };

  /** GET /admin/api/runtime — อ่านสถานะล่าสุดของ 24/7 Self-Healing Supervisor */
  public getRuntime = async () => readRuntimeStatus();

  /** POST /admin/api/runtime/sync-webhook — ตั้งค่าและกด Verify LINE Webhook อัตโนมัติ */
  public syncWebhook = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = syncWebhookSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'รูปแบบ URL ไม่ถูกต้อง' });
    }
    if (!this.ctx.env.LINE_CHANNEL_ACCESS_TOKEN.trim()) {
      return reply.code(503).send({ error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน .env' });
    }

    const rt = readRuntimeStatus();
    const baseUrl = (parsed.data.publicUrl || rt.publicUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl || !baseUrl.startsWith('https://')) {
      return reply.code(400).send({
        error: 'ไม่พบลิงก์ HTTPS สาธารณะ กรุณาเปิดระบบรัน 24 ชม. หรือระบุ HTTPS URL',
      });
    }

    const endpoint = baseUrl.endsWith('/webhook/line') ? baseUrl : `${baseUrl}/webhook/line`;
    const client = new messagingApi.MessagingApiClient({
      channelAccessToken: this.ctx.env.LINE_CHANNEL_ACCESS_TOKEN.trim(),
    });

    await client.setWebhookEndpoint({ endpoint });
    const verify = await client.testWebhookEndpoint({ endpoint });

    // อัปเดตสถานะใน runtime-status.json ทันทีเพื่อให้หน้า Dashboard แสดงป้ายเชื่อมต่อสำเร็จ
    try {
      const statusFile = getRuntimeStatusFilePath();
      if (fs.existsSync(statusFile)) {
        const current = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
        current.publicUrl = endpoint.replace(/\/webhook\/line$/, '');
        current.webhookUrl = endpoint;
        current.webhookVerified = Boolean(verify.success);
        current.lastWebhookSyncAt = new Date().toISOString();
        current.lastError = verify.success ? null : String(verify.reason || verify.detail || '');
        fs.writeFileSync(statusFile, JSON.stringify(current, null, 2), 'utf8');
      }
    } catch {
      // ไม่ให้กระทบผลลัพธ์หลัก
    }

    return {
      ok: Boolean(verify.success),
      endpoint,
      verify,
    };
  };

  /** GET /admin/api/settings — อ่านข้อมูลพื้นฐานโรงพยาบาลทั้งหมด */
  public getSettings = async () => this.ctx.db.settings.getAll();

  /** PUT /admin/api/settings — บันทึกข้อมูลพื้นฐานโรงพยาบาล */
  public updateSettings = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = z.record(z.string(), z.string()).safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid settings payload' });
    }
    const updated = this.ctx.db.settings.setMany(parsed.data);
    this.ctx.engine.refreshKnowledgeIndex();
    return updated;
  };

  /** POST /admin/api/simulate — จำลองการสนทนากับบอทพร้อมโหมดข้ามวันเวลา (Time-Travel) */
  public simulate = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = simulateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const nowOverride = parseSimulatedDate(parsed.data.simulatedTime);
    const result = await this.ctx.engine.handleInput({
      channel: 'simulator',
      userId: 'admin-simulator',
      text: parsed.data.message,
      postbackData: parsed.data.postbackData,
      eventType: parsed.data.eventType ?? (parsed.data.postbackData ? 'postback' : 'message'),
      nowOverride,
    });

    const lineMessages = renderPlanToLineMessages(result.plan);
    return {
      stage: result.stage,
      intent: result.intent,
      confidence: result.confidence,
      latencyMs: result.latencyMs,
      isUnanswered: result.isUnanswered,
      suppressReply: result.suppressReply,
      sessionMode: result.sessionMode,
      logId: result.logId,
      simulatedBangkokNow: result.plan.now,
      plan: {
        kind: result.plan.kind,
        plainText: result.plan.plainText,
        quickReplies: result.plan.quickReplies,
        announcements: result.plan.announcements,
      },
      lineMessages: result.suppressReply ? [] : lineMessages,
    };
  };
}
