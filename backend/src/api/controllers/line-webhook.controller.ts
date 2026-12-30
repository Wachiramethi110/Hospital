/**
 * @file backend/src/api/controllers/line-webhook.controller.ts
 * @description Controller รับและประมวลผลเหตุการณ์จาก LINE Messaging API Webhook แบบรองรับแชทพร้อมกันจำนวนมาก:
 *   1. ตรวจสอบลายเซ็น HMAC-SHA256 จาก Raw Bytes ป้องกันคำสั่งปลอมแปลง
 *   2. ป้องกันการตอบซ้ำทันทีด้วย webhookEventId Idempotency Check
 *   3. ส่งงานเข้า WebhookConcurrencyPool (สูงสุด 32 ช่องทางขนาน ล็อกลำดับรายบุคคล)
 *      และตอบ 200 OK กลับให้ LINE ทันทีใน < 2ms (โหมดใช้งานจริง) ป้องกัน LINE Timeout/Retry ตอนคนทักพร้อมกัน
 *   4. ดึงและแคชชื่อ/รูปโปรไฟล์ LINE แบบไม่หน่วงเวลาตอบกลับ พร้อมระบบ Fallback ข้อความปลอดภัย
 */

import { LINE_SIGNATURE_HTTP_HEADER_NAME } from '@line/bot-sdk';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { renderPlanToLineMessages } from '../../line-messaging/line-card-templates.js';
import type { ApiContext } from '../api-shared-context.js';

interface LineWebhookEvent {
  type: string;
  webhookEventId?: string;
  replyToken?: string;
  source?: {
    userId?: string;
    groupId?: string;
    roomId?: string;
  };
  message?: {
    type?: string;
    text?: string;
  };
  postback?: {
    data?: string;
  };
}

interface LineWebhookBody {
  destination?: string;
  events?: LineWebhookEvent[];
}

export class WebhookController {
  constructor(
    private readonly ctx: Pick<ApiContext, 'env' | 'db' | 'engine' | 'lineClient' | 'webhookPool'>,
  ) {}

  /** POST /webhook/line — จุดรับข้อความและ Postback ทั้งหมดจาก LINE Platform */
  public handleLineWebhook = async (request: FastifyRequest, reply: FastifyReply) => {
    const signatureHeader = request.headers[LINE_SIGNATURE_HTTP_HEADER_NAME] as string | undefined;
    const payload = request.body as { raw: Buffer; json: LineWebhookBody } | undefined;

    if (!this.ctx.lineClient.isConfigured()) {
      request.log.warn('LINE webhook received but LINE credentials are not configured');
      return reply.code(503).send({ error: 'LINE credentials are not configured on this server' });
    }

    if (!payload?.raw || !signatureHeader) {
      return reply.code(401).send({ error: 'Missing LINE signature' });
    }

    if (!this.ctx.lineClient.verifySignature(payload.raw, signatureHeader)) {
      request.log.warn('Invalid LINE webhook signature rejected');
      return reply.code(401).send({ error: 'Invalid LINE signature' });
    }

    const events = Array.isArray(payload.json?.events) ? payload.json.events : [];
    // กรณี LINE Developers กดปุ่ม Verify (events เป็นอาร์เรย์ว่าง) ให้ตอบ 200 OK ทันที
    if (events.length === 0) {
      return reply.code(200).send({ ok: true, processed: 0 });
    }

    let accepted = 0;
    let deduplicated = 0;
    const enqueuedJobs: Array<Promise<void>> = [];

    const safeReply = async (
      replyToken: string,
      plan: Parameters<typeof renderPlanToLineMessages>[0],
    ): Promise<void> => {
      const rendered = renderPlanToLineMessages(plan);
      try {
        await this.ctx.lineClient.replyMessage(replyToken, rendered);
      } catch (replyErr) {
        request.log.warn(
          { err: replyErr },
          'LINE replyMessage failed; falling back to minimal plain text reply',
        );
        await this.ctx.lineClient.replyMessage(replyToken, [
          {
            type: 'text',
            text: (plan.plainText || 'โรงพยาบาลกาฬสินธุ์ โทร 043-810299').slice(0, 4500),
          },
        ]);
      }
    };

    const processEvent = async (event: LineWebhookEvent, userId: string): Promise<void> => {
      // แคชชื่อและรูปโปรไฟล์ LINE แบบเบื้องหลังโดยไม่หน่วงเวลาตอบกลับ
      if (event.source?.userId) {
        const existingSession = this.ctx.db.handover.getSession(event.source.userId);
        if (!existingSession?.display_name) {
          const targetUid = event.source.userId;
          void this.ctx.lineClient
            .getUserProfile(targetUid)
            .then((profile) => {
              if (profile) {
                this.ctx.db.handover.updateUserProfile(
                  targetUid,
                  profile.displayName,
                  profile.pictureUrl ?? '',
                );
              }
            })
            .catch(() => {});
        }
      }

      try {
        if (event.type === 'follow') {
          const result = await this.ctx.engine.handleInput({
            channel: 'line',
            userId,
            eventType: 'follow',
          });
          if (!result.suppressReply) await safeReply(event.replyToken!, result.plan);
        } else if (event.type === 'postback' && event.postback?.data) {
          const result = await this.ctx.engine.handleInput({
            channel: 'line',
            userId,
            eventType: 'postback',
            postbackData: event.postback.data,
          });
          if (!result.suppressReply) await safeReply(event.replyToken!, result.plan);
        } else if (event.type === 'message' && event.message?.type === 'text') {
          const result = await this.ctx.engine.handleInput({
            channel: 'line',
            userId,
            eventType: 'message',
            text: event.message.text ?? '',
            onAiThinking: () => {
              void this.ctx.lineClient.showLoadingAnimation?.(userId, 5);
            },
          });
          if (!result.suppressReply) await safeReply(event.replyToken!, result.plan);
        } else if (event.type === 'message') {
          if (this.ctx.db.handover.isHumanMode(userId)) {
            this.ctx.db.handover.appendMessage(
              userId,
              'user',
              `[ส่ง${event.message?.type || 'ไฟล์สื่อ'}]`,
              { incrementUnread: true },
            );
          } else {
            await this.ctx.lineClient.replyMessage(event.replyToken!, [
              {
                type: 'text',
                text: 'ขออภัยครับ ขณะนี้ระบบรับคำถามแบบข้อความหรือปุ่มเมนูครับ ลองพิมพ์ถามเช่น "ตอนนี้เปิดไหม" หรือกดปุ่มคุยกับเจ้าหน้าที่หากต้องการส่งรูปภาพครับ',
              },
            ]);
          }
        }
      } catch (err) {
        request.log.error(
          { err, eventType: event.type, webhookEventId: event.webhookEventId },
          'Failed handling LINE webhook event',
        );
      }
    };

    for (const event of events) {
      // กันการตอบซ้ำทันทีตั้งแต่ชั้นรับ Webhook ก่อนเข้าคิวขนาน
      if (event.webhookEventId) {
        const claimed = this.ctx.db.analytics.claimWebhookEvent(event.webhookEventId);
        if (!claimed) {
          deduplicated += 1;
          continue;
        }
      }

      if (
        !event.replyToken ||
        event.replyToken === '00000000000000000000000000000000' ||
        event.replyToken === 'ffffffffffffffffffffffffffffffff'
      ) {
        continue;
      }

      const userId =
        event.source?.userId || event.source?.groupId || event.source?.roomId || 'anonymous';

      accepted += 1;
      enqueuedJobs.push(
        this.ctx.webhookPool.enqueue(userId, () => processEvent(event, userId)),
      );
    }

    // โหมดทดสอบรอจนตอบครบเพื่อความแม่นยำของชุดเทส ส่วนโหมดใช้งานจริงตอบ 200 OK ทันทีใน < 2ms แล้วให้ Worker Pool ตอบขนานเบื้องหลัง
    if (this.ctx.env.NODE_ENV === 'test') {
      await Promise.allSettled(enqueuedJobs);
      return reply.code(200).send({ ok: true, processed: accepted, deduplicated });
    }

    return reply.code(200).send({
      ok: true,
      processed: accepted,
      deduplicated,
      queued: this.ctx.webhookPool.getStats().queuedEvents,
    });
  };
}
