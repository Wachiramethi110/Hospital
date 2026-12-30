/**
 * @file backend/src/api/controllers/live-chat.controller.ts
 * @description Controller สำหรับระบบแชทสดและการส่งต่อให้เจ้าหน้าที่ดูแล (Bot <-> Human Handover):
 *   - ดึงรายชื่อห้องแชทและนับข้อความที่ยังไม่อ่าน
 *   - ดึงประวัติข้อความรายคน (รองรับโหมดอ่านเงียบ markRead=0 ไม่ล้างป้ายแจ้งเตือน)
 *   - ส่งข้อความหรือส่งการ์ดคลินิกแบบสดเข้า LINE ผู้ป่วยโดยตรงผ่าน Push API
 *   - สลับโหมด พักบอท (HUMAN) <-> คืนให้บอทดูแลต่อ (BOT)
 */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { toBangkokDateTime } from '../../chatbot/thai-time/thai-clock.js';
import { evaluateAdminLiveAvailability } from '../../chatbot/triage/symptom-previsit-triage.js';
import { renderPlanToLineMessages } from '../../line-messaging/line-card-templates.js';
import { liveChatBus, type LiveChatRealtimeEvent } from '../../line-messaging/live-chat-events.js';
import { SESSION_COOKIE_NAME, verifySessionToken } from '../security/admin-login-guard.js';
import type { ApiContext } from '../api-shared-context.js';
import {
  handoverAssignSchema,
  handoverMetaSchema,
  handoverModeSchema,
  handoverReplySchema,
  handoverSaveFaqSchema,
  staffTemplatesSchema,
} from '../validation/input-data-rules.js';

const DEFAULT_STAFF_TEMPLATES = [
  {
    id: 'greet',
    label: '👋 ทักทายรับเรื่อง',
    text: 'สวัสดีครับ/ค่ะ เจ้าหน้าที่โรงพยาบาลกาฬสินธุ์ ยินดีให้บริการครับ สอบถามเรื่องใดแจ้งรายละเอียดได้เลยนะครับ',
  },
  {
    id: 'pdpa-safe',
    label: '🔒 แจ้งงดส่งเลขบัตร/HN',
    text: 'เพื่อคุ้มครองข้อมูลส่วนบุคคล (PDPA) กรุณางดส่งเลขบัตรประชาชน เลข HN ภาพบัตรประชาชน หรือผลตรวจสุขภาพในห้องแชทนะครับ สามารถแจ้งเฉพาะหัวข้อบริการหรือคลินิกที่ต้องการสอบถาม หรือโทรติดต่อแผนกโดยตรงที่ 043-810299 ครับ',
  },
  {
    id: 'docs',
    label: '📄 เอกสารที่ต้องนำมา',
    text: 'กรุณานำบัตรประชาชนตัวจริง ใบนัดตรวจ และยาเดิมที่รับประทานอยู่ (ถ้ามี) มาติดต่อจุดคัดกรอง อาคารผู้ป่วยนอก ชั้น 1 ครับ',
  },
  {
    id: 'smc',
    label: '🌙 แนะนำนอกเวลา SMC',
    text: 'คลินิกพิเศษเฉพาะทางนอกเวลา (SMC) เปิด จ.–ศ. 16:30–20:30 น. และ ส.–อา. 08:30–12:30 น. (งดวันหยุดนักขัตฤกษ์) สอบถามตารางแพทย์โทร 043-810299 ต่อ 2812 หรือ 095-8897822 ครับ',
  },
  {
    id: 'wait',
    label: '⏳ รอสักครู่ประสานงาน',
    text: 'รับทราบครับ รอสักครู่นะครับ เจ้าหน้าที่กำลังประสานงานตรวจสอบข้อมูลกับแผนกที่เกี่ยวข้องให้ครับ',
  },
  {
    id: 'call',
    label: '📞 แนะนำโทรแผนกโดยตรง',
    text: 'เพื่อความรวดเร็วและข้อมูลที่แม่นยำ แนะนำโทรสอบถามแผนกโดยตรงที่เบอร์กลาง รพ.กาฬสินธุ์ 043-810299 ในวันและเวลาราชการครับ',
  },
  {
    id: 'done',
    label: '✅ ขอบคุณ (จบเคส)',
    text: 'ยินดีให้บริการครับ หากมีข้อสงสัยเพิ่มเติมสามารถทักมาสอบถามได้ตลอด 24 ชม. ขอให้สุขภาพแข็งแรงนะครับ',
  },
];

export class HandoverController {
  constructor(
    private readonly ctx: Pick<ApiContext, 'env' | 'db' | 'engine' | 'lineClient' | 'webhookPool'>,
  ) {}

  private getCurrentStaffUsername(request: FastifyRequest): string {
    const token = request.cookies?.[SESSION_COOKIE_NAME];
    const session = verifySessionToken(token, this.ctx.env.SESSION_SECRET);
    return session?.username || 'Admin';
  }

  /** GET /admin/api/handover/templates — ดึงปุ่มข้อความตอบด่วนของเจ้าหน้าที่ */
  public getTemplates = async () => {
    const raw = this.ctx.db.settings.getAll().staff_quick_replies;
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return { templates: parsed };
        }
      } catch {
        // fallback to defaults
      }
    }
    return { templates: DEFAULT_STAFF_TEMPLATES };
  };

  /** PUT /admin/api/handover/templates — บันทึกรายการปุ่มข้อความตอบด่วน */
  public saveTemplates = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = staffTemplatesSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    this.ctx.db.settings.setMany({
      staff_quick_replies: JSON.stringify(parsed.data.templates),
    });
    return { ok: true, templates: parsed.data.templates };
  };

  /** GET /admin/api/handover/stream — ช่องทาง Real-Time SSE ผลักข้อความใหม่ไปหน้า #livechat ทันทีใน < 50ms */
  public streamRealtimeEvents = async (request: FastifyRequest, reply: FastifyReply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, at: new Date().toISOString() })}\n\n`);

    const onUpdate = (evt: LiveChatRealtimeEvent) => {
      try {
        res.write(`event: chat_update\ndata: ${JSON.stringify(evt)}\n\n`);
      } catch {
        // ข้ามหาก client ตัดการเชื่อมต่อแล้ว
      }
    };

    const unsubscribe = liveChatBus.subscribe(onUpdate);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        unsubscribe();
      }
    }, 20_000);
    heartbeat.unref();

    request.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  };

  /** GET /admin/api/handover/sessions — รายชื่อห้องแชทผู้ป่วยพร้อมตัวเลขแจ้งเตือนสดและสถานะการตอบพร้อมกัน */
  public listSessions = async (request: FastifyRequest) => {
    const query = request.query as { limit?: string } | undefined;
    const parsedLimit = Number(query?.limit || 200);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(500, Math.max(20, Math.trunc(parsedLimit)))
      : 200;

    const now = toBangkokDateTime();
    const liveAvailability = evaluateAdminLiveAvailability(
      this.ctx.db.settings.getAll(),
      now,
      this.ctx.db.holidays,
    );

    return {
      waitingCount: this.ctx.db.handover.countActiveHumanSessions(),
      totalUnread: this.ctx.db.handover.countTotalUnread(),
      latestUserMsgId: this.ctx.db.handover.getLatestUserMessageId(),
      lineConfigured: this.ctx.lineClient.isConfigured(),
      concurrency: this.ctx.webhookPool.getStats(),
      liveAvailability,
      sessions: this.ctx.db.handover.listSessions(limit),
    };
  };

  /** POST /admin/api/handover/return-all-bot — คืนทุกห้องที่พักบอทกลับเป็นโหมดตอบอัตโนมัติพร้อมกันใน 1 คลิก */
  public returnAllToBot = async () => {
    const updatedCount = this.ctx.db.handover.returnAllHumanToBot();
    return { ok: true, updatedCount };
  };

  /** GET /admin/api/handover/sessions/:userId/messages — ประวัติแชทรายบุคคล */
  public getMessages = async (request: FastifyRequest) => {
    const { userId } = request.params as { userId: string };
    const query = request.query as { markRead?: string } | undefined;
    if (query?.markRead === '1' || query?.markRead === 'true') {
      this.ctx.db.handover.markRead(userId);
    }
    return {
      session: this.ctx.db.handover.getSession(userId),
      messages: this.ctx.db.handover.listMessages(userId, 100),
    };
  };

  /** POST /admin/api/handover/sessions/:userId/reply — เจ้าหน้าที่ส่งข้อความหรือการ์ดคลินิกเข้า LINE */
  public replyToPatient = async (request: FastifyRequest, reply: FastifyReply) => {
    const { userId } = request.params as { userId: string };
    const parsed = handoverReplySchema.safeParse(request.body);
    if (!parsed.success || (!parsed.data.text?.trim() && !parsed.data.clinicId)) {
      return reply
        .code(400)
        .send({ error: 'กรุณากรอกข้อความตอบกลับ หรือเลือกคลินิกที่ต้องการส่ง' });
    }
    if (!this.ctx.lineClient.isConfigured()) {
      return reply.code(503).send({ error: 'ยังไม่ได้ตั้งค่า LINE Token ใน .env' });
    }

    const currentStaff = this.getCurrentStaffUsername(request);
    const existingSession = this.ctx.db.handover.getSession(userId);
    if (
      existingSession?.assigned_to &&
      existingSession.assigned_to !== currentStaff &&
      !parsed.data.forceTakeOver
    ) {
      return reply.code(409).send({
        error: `เคสนี้กำลังดูแลโดย ${existingSession.assigned_to} กรุณากดปุ่ม "รับช่วงต่อ" ก่อนส่งข้อความเพื่อป้องกันการตอบชนกัน`,
        assigned_to: existingSession.assigned_to,
      });
    }

    const outgoingMessages: ReturnType<typeof renderPlanToLineMessages> = [];
    const loggedParts: string[] = [];

    if (parsed.data.text?.trim()) {
      const cleanText = parsed.data.text.trim();
      outgoingMessages.push({
        type: 'text',
        text: `เจ้าหน้าที่โรงพยาบาลกาฬสินธุ์:\n${cleanText}`,
      });
      loggedParts.push(cleanText);
    }

    if (parsed.data.clinicId) {
      const clinic = this.ctx.db.clinics.getById(parsed.data.clinicId);
      if (!clinic) return reply.code(404).send({ error: 'ไม่พบคลินิกที่เลือก' });

      const now = toBangkokDateTime();
      const clinicResult = this.ctx.engine.scheduleEngine.evaluateClinic(
        clinic,
        now,
        now.date,
        'NOW',
      );
      const announcements = this.ctx.db.knowledge.getActiveAnnouncementsForDate(now.date, clinic.id);
      const profile = this.ctx.db.settings.getProfile();
      const cardMessages = renderPlanToLineMessages({
        kind: 'CLINIC_DETAIL',
        plainText: `${clinic.name_th}: ${clinicResult.statusBadgeTh} — ${clinicResult.reasonTh}`,
        profile,
        now,
        announcements,
        clinicResult,
        dateLabelTh: `ขณะนี้ (${now.time} น.)`,
        quickReplies: [],
      });
      outgoingMessages.push(...cardMessages);
      loggedParts.push(
        `[ส่งข้อมูลคลินิก: ${clinic.short_name_th} — ${clinicResult.statusBadgeTh}]`,
      );
    }

    if (parsed.data.closeAndReturnToBot) {
      outgoingMessages.push({
        type: 'text',
        text: 'เจ้าหน้าที่จบการสนทนาแล้วครับ หากต้องการเช็คเวลาเปิด-ปิดหรือข้อมูลคลินิก สามารถพิมพ์สอบถามระบบอัตโนมัติได้ตลอด 24 ชม. ครับ',
      });
    }

    await this.ctx.lineClient.pushMessage(userId, outgoingMessages.slice(0, 5));

    const nextMode = parsed.data.closeAndReturnToBot ? 'BOT' : 'HUMAN';
    this.ctx.db.handover.setMode(userId, nextMode, {
      reason: parsed.data.closeAndReturnToBot
        ? 'เจ้าหน้าที่ส่งข้อความและปิดเคสคืนบอท'
        : `ดูแลโดย ${currentStaff}`,
      ttlMinutes: 120,
    });
    if (nextMode === 'HUMAN') {
      this.ctx.db.handover.assignSession(userId, currentStaff);
    }

    const saved = this.ctx.db.handover.appendMessage(userId, 'staff', loggedParts.join('\n'));
    return reply.code(201).send({
      ok: true,
      message: saved,
      session: this.ctx.db.handover.getSession(userId),
    });
  };

  /** POST /admin/api/handover/sessions/:userId/assign — รับเคส / รับช่วงต่อ (Take Over) หรือปล่อยเคส */
  public assignCase = async (request: FastifyRequest, reply: FastifyReply) => {
    const { userId } = request.params as { userId: string };
    const parsed = handoverAssignSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid assign payload' });

    const currentStaff = this.getCurrentStaffUsername(request);
    const session = this.ctx.db.handover.assignSession(
      userId,
      parsed.data.release ? null : currentStaff,
    );
    return { ok: true, session };
  };

  /** PATCH /admin/api/handover/sessions/:userId/meta — ปรับแท็กแผนกหรือระดับความเร่งด่วนของห้องแชท */
  public updateSessionMeta = async (request: FastifyRequest, reply: FastifyReply) => {
    const { userId } = request.params as { userId: string };
    const parsed = handoverMetaSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'ข้อมูลแท็กหรือความเร่งด่วนไม่ถูกต้อง' });

    const session = this.ctx.db.handover.updateRoomMeta(userId, parsed.data);
    return { ok: true, session };
  };

  /** POST /admin/api/handover/sessions/:userId/save-faq — เก็บคำตอบเจ้าหน้าที่เป็น FAQ ใน 1 คลิก (สถานะรอหน่วยงานยืนยัน) */
  public saveReplyAsFaq = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = handoverSaveFaqSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message || 'กรุณากรอกคำถามและคำตอบให้ครบถ้วน',
      });
    }

    const keywords =
      parsed.data.keywords.length > 0
        ? parsed.data.keywords
        : parsed.data.question_th
            .split(/[\s,/?!]+/)
            .map((w) => w.trim())
            .filter((w) => w.length >= 2)
            .slice(0, 6);

    const createdFaq = this.ctx.db.knowledge.createFaq({
      category: parsed.data.category,
      question_th: parsed.data.question_th,
      keywords,
      answer_th: parsed.data.answer_th,
      related_clinic_id: parsed.data.related_clinic_id,
      verified: false, // บันทึกสถานะ "รอหน่วยงานยืนยัน" ตามที่ตกลง และพร้อมให้บอทใช้ตอบทันที
      is_active: true,
    });
    this.ctx.engine.refreshKnowledgeIndex();

    return reply.code(201).send({ ok: true, faq: createdFaq });
  };

  /** POST /admin/api/handover/sessions/:userId/mode — สลับโหมด BOT <-> HUMAN */
  public switchMode = async (request: FastifyRequest, reply: FastifyReply) => {
    const { userId } = request.params as { userId: string };
    const parsed = handoverModeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid mode' });

    const session = this.ctx.db.handover.setMode(userId, parsed.data.mode, {
      reason:
        parsed.data.mode === 'HUMAN'
          ? 'เจ้าหน้าที่กดรับเรื่องเอง (พักบอท)'
          : 'เจ้าหน้าที่ปิดเคส คืนให้บอทดูแลต่อ',
      ttlMinutes: 120,
    });

    if (parsed.data.notifyUser && this.ctx.lineClient.isConfigured()) {
      const noticeText =
        parsed.data.mode === 'BOT'
          ? 'เจ้าหน้าที่จบการสนทนาแล้วครับ ระบบตอบอัตโนมัติโรงพยาบาลกาฬสินธุ์กลับมาพร้อมให้บริการตลอด 24 ชม. ครับ'
          : 'เจ้าหน้าที่รับเรื่องเข้ามาดูแลแชทนี้แล้วครับ ระบบตอบอัตโนมัติจะพักชั่วคราว สามารถพิมพ์คุยกับเจ้าหน้าที่ได้เลยครับ';
      try {
        await this.ctx.lineClient.pushMessage(userId, [{ type: 'text', text: noticeText }]);
        this.ctx.db.handover.appendMessage(userId, 'bot', noticeText);
      } catch {
        // กรณีผู้ใช้บล็อกบัญชี OA ไม่ต้องโยน Error
      }
    }

    return { ok: true, session };
  };
}
