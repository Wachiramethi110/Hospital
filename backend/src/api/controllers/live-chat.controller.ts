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
import { renderPlanToLineMessages } from '../../line-messaging/line-card-templates.js';
import type { ApiContext } from '../api-shared-context.js';
import {
  handoverModeSchema,
  handoverReplySchema,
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
  constructor(private readonly ctx: Pick<ApiContext, 'db' | 'engine' | 'lineClient'>) {}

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

  /** GET /admin/api/handover/sessions — รายชื่อห้องแชทผู้ป่วยพร้อมตัวเลขแจ้งเตือนสด */
  public listSessions = async () => ({
    waitingCount: this.ctx.db.handover.countActiveHumanSessions(),
    totalUnread: this.ctx.db.handover.countTotalUnread(),
    latestUserMsgId: this.ctx.db.handover.getLatestUserMessageId(),
    lineConfigured: this.ctx.lineClient.isConfigured(),
    sessions: this.ctx.db.handover.listSessions(60),
  });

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

    const outgoingMessages: ReturnType<typeof renderPlanToLineMessages> = [];
    const loggedParts: string[] = [];

    if (parsed.data.text?.trim()) {
      const cleanText = parsed.data.text.trim();
      outgoingMessages.push({
        type: 'text',
        text: `👩‍⚕️ [เจ้าหน้าที่ รพ.กาฬสินธุ์]\n${cleanText}`,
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
        `[ส่งการ์ดข้อมูลคลินิก: ${clinic.short_name_th} — ${clinicResult.statusBadgeTh}]`,
      );
    }

    if (parsed.data.closeAndReturnToBot) {
      outgoingMessages.push({
        type: 'text',
        text: '✅ เจ้าหน้าที่จบการสนทนาแล้วครับ หากต้องการเช็คเวลาเปิด-ปิดหรือข้อมูลคลินิก สามารถพิมพ์ถามบอทได้ตลอด 24 ชม. ครับ',
      });
    }

    await this.ctx.lineClient.pushMessage(userId, outgoingMessages.slice(0, 5));

    const nextMode = parsed.data.closeAndReturnToBot ? 'BOT' : 'HUMAN';
    this.ctx.db.handover.setMode(userId, nextMode, {
      reason: parsed.data.closeAndReturnToBot
        ? 'เจ้าหน้าที่ส่งข้อความและปิดเคสคืนบอท'
        : 'เจ้าหน้าที่กำลังดูแลแชท',
      ttlMinutes: 120,
    });

    const saved = this.ctx.db.handover.appendMessage(userId, 'staff', loggedParts.join('\n'));
    return reply.code(201).send({
      ok: true,
      message: saved,
      session: this.ctx.db.handover.getSession(userId),
    });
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
          ? '✅ เจ้าหน้าที่จบการสนทนาแล้วครับ ระบบบอทผู้ช่วย รพ.กาฬสินธุ์ กลับมาพร้อมตอบคำถามเวลาเปิด-ปิดและข้อมูลคลินิกให้คุณตลอด 24 ชม. ครับ'
          : '👩‍⚕️ เจ้าหน้าที่รับเรื่องเข้ามาดูแลแชทนี้แล้วครับ บอทจะพักการตอบอัตโนมัติชั่วคราว สามารถพิมพ์คุยกับเจ้าหน้าที่ได้เลยครับ';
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
