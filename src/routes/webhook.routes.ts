import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { LINE_SIGNATURE_HTTP_HEADER_NAME } from '@line/bot-sdk';
import type { DatabaseContext } from '../db/index.js';
import type { HybridBotEngine } from '../domain/bot/hybrid.engine.js';
import { renderPlanToLineMessages } from '../line/flex.builders.js';
import type { LineReplySender } from '../line/line.client.js';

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
  deliveryContext?: {
    isRedelivery?: boolean;
  };
}

interface LineWebhookBody {
  destination?: string;
  events?: LineWebhookEvent[];
}

export interface WebhookRouteDeps {
  db: DatabaseContext;
  engine: HybridBotEngine;
  lineClient: LineReplySender;
}

export const webhookPlugin: FastifyPluginAsync<WebhookRouteDeps> = async (
  app: FastifyInstance,
  deps: WebhookRouteDeps,
) => {
  // Scoped raw-body JSON parser to preserve exact bytes for LINE HMAC-SHA256 verification
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (_req, body, done) => {
      try {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
        const text = buf.toString('utf8');
        const parsed = text.trim() ? JSON.parse(text) : {};
        done(null, { raw: buf, json: parsed });
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  app.post('/webhook/line', async (request, reply) => {
    const signatureHeader = request.headers[LINE_SIGNATURE_HTTP_HEADER_NAME] as string | undefined;
    const payload = request.body as { raw: Buffer; json: LineWebhookBody } | undefined;

    if (!deps.lineClient.isConfigured()) {
      request.log.warn('LINE webhook received but LINE credentials are not configured');
      return reply.code(503).send({
        error: 'LINE credentials are not configured on this server',
      });
    }

    if (!payload?.raw || !signatureHeader) {
      return reply.code(401).send({ error: 'Missing LINE signature' });
    }

    const valid = deps.lineClient.verifySignature(payload.raw, signatureHeader);
    if (!valid) {
      request.log.warn('Invalid LINE webhook signature rejected');
      return reply.code(401).send({ error: 'Invalid LINE signature' });
    }

    const events = Array.isArray(payload.json?.events) ? payload.json.events : [];
    // Handle LINE "Verify" button (empty events array) gracefully with 200 OK
    if (events.length === 0) {
      return reply.code(200).send({ ok: true, processed: 0 });
    }

    let processed = 0;
    let deduplicated = 0;

    async function safeReply(
      replyToken: string,
      plan: Parameters<typeof renderPlanToLineMessages>[0],
    ): Promise<void> {
      const rendered = renderPlanToLineMessages(plan);
      try {
        await deps.lineClient.replyMessage(replyToken, rendered);
      } catch (flexErr) {
        // Automatic plain-text fallback if a Flex payload ever violates a LINE constraint
        request.log.warn(
          { err: flexErr },
          'Flex replyMessage failed; falling back to plain text reply',
        );
        await deps.lineClient.replyMessage(replyToken, [
          {
            type: 'text',
            text: (plan.plainText || 'โรงพยาบาลกาฬสินธุ์ โทร 043-810299').slice(0, 4500),
          },
        ]);
      }
    }

    const handleSingleEvent = async (event: LineWebhookEvent): Promise<void> => {
      // Idempotency guard via webhookEventId
      if (event.webhookEventId) {
        const claimed = deps.db.analytics.claimWebhookEvent(event.webhookEventId);
        if (!claimed) {
          deduplicated += 1;
          request.log.info(
            { webhookEventId: event.webhookEventId },
            'Skipping duplicate LINE webhook event',
          );
          return;
        }
      }

      if (!event.replyToken) return;
      // LINE Verify dummy tokens should not be sent back to Reply API
      if (
        event.replyToken === '00000000000000000000000000000000' ||
        event.replyToken === 'ffffffffffffffffffffffffffffffff'
      ) {
        return;
      }

      const userId =
        event.source?.userId || event.source?.groupId || event.source?.roomId || 'anonymous';

      // Opportunistically cache LINE user's display name for Staff Live Chat UI
      if (event.source?.userId) {
        const existingSession = deps.db.handover.getSession(event.source.userId);
        if (!existingSession?.display_name) {
          void deps.lineClient
            .getUserProfile(event.source.userId)
            .then((profile) => {
              if (profile) {
                deps.db.handover.updateUserProfile(
                  event.source!.userId!,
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
          const result = await deps.engine.handleInput({
            channel: 'line',
            userId,
            eventType: 'follow',
          });
          if (!result.suppressReply) {
            await safeReply(event.replyToken, result.plan);
          }
          processed += 1;
        } else if (event.type === 'postback' && event.postback?.data) {
          const result = await deps.engine.handleInput({
            channel: 'line',
            userId,
            eventType: 'postback',
            postbackData: event.postback.data,
          });
          if (!result.suppressReply) {
            await safeReply(event.replyToken, result.plan);
          }
          processed += 1;
        } else if (event.type === 'message' && event.message?.type === 'text') {
          const result = await deps.engine.handleInput({
            channel: 'line',
            userId,
            eventType: 'message',
            text: event.message.text ?? '',
          });
          if (!result.suppressReply) {
            await safeReply(event.replyToken, result.plan);
          }
          processed += 1;
        } else if (event.type === 'message') {
          // If user is in HUMAN mode, stay silent & log non-text notice for staff
          if (deps.db.handover.isHumanMode(userId)) {
            deps.db.handover.appendMessage(
              userId,
              'user',
              `[ส่ง${event.message?.type || 'ไฟล์สื่อ'}]`,
              { incrementUnread: true },
            );
          } else {
            await deps.lineClient.replyMessage(event.replyToken, [
              {
                type: 'text',
                text: 'ขออภัยครับ ขณะนี้บอทรับคำถามแบบข้อความหรือปุ่มเมนูครับ ลองพิมพ์ถามเช่น "ตอนนี้เปิดไหม" หรือกดปุ่มคุยกับเจ้าหน้าที่หากต้องการส่งรูปภาพครับ',
              },
            ]);
          }
          processed += 1;
        }
      } catch (err) {
        request.log.error(
          { err, eventType: event.type, webhookEventId: event.webhookEventId },
          'Failed handling LINE webhook event',
        );
      }
    };

    // Process webhook batch concurrently so one slow event never expires another event's replyToken
    await Promise.allSettled(events.map((ev) => handleSingleEvent(ev)));

    return reply.code(200).send({ ok: true, processed, deduplicated });
  });
};
