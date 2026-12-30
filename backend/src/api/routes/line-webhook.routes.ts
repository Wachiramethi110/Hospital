/**
 * @file backend/src/api/routes/line-webhook.routes.ts
 * @description ลงทะเบียน POST /webhook/line พร้อม Scoped Raw-Body Parser
 *   เพื่อเก็บ Bytes ต้นฉบับไว้ตรวจลายเซ็น HMAC-SHA256 ของ LINE Messaging API
 */

import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { WebhookController } from '../controllers/line-webhook.controller.js';
import type { ApiContext } from '../api-shared-context.js';

export type WebhookRouteDeps = Pick<ApiContext, 'env' | 'db' | 'engine' | 'lineClient' | 'webhookPool'>;

export const webhookRoutesPlugin: FastifyPluginAsync<WebhookRouteDeps> = async (
  app: FastifyInstance,
  ctx: WebhookRouteDeps,
) => {
  const controller = new WebhookController(ctx);

  // Scoped Raw-Body JSON Parser เฉพาะปลั๊กอิน Webhook ไม่กระทบ Route อื่น
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    try {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
      const text = buf.toString('utf8');
      const parsed = text.trim() ? JSON.parse(text) : {};
      done(null, { raw: buf, json: parsed });
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.post('/webhook/line', controller.handleLineWebhook);
};
