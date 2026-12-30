import crypto from 'node:crypto';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { messagingApi } from '@line/bot-sdk';
import { buildApp, type BuiltApp } from '../../src/create-server-app.js';
import { loadEnv } from '../../src/settings/env-config.js';
import { createDatabase } from '../../src/database/index.js';
import type { LineReplySender } from '../../src/line-messaging/line-api-sender.js';

const TEST_SECRET = 'test-kalasin-line-channel-secret';

function signLineBody(body: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(body, 'utf8').digest('base64');
}

describe('LINE Webhook Route (/webhook/line)', () => {
  let built: BuiltApp;
  let sentReplies: Array<{ replyToken: string; messages: messagingApi.Message[] }>;

  beforeEach(async () => {
    sentReplies = [];
    const mockLine: LineReplySender = {
      isConfigured: () => true,
      verifySignature: (raw, sig) => {
        const expected = crypto
          .createHmac('sha256', TEST_SECRET)
          .update(raw)
          .digest('base64');
        return expected === sig;
      },
      replyMessage: async (replyToken, messages) => {
        sentReplies.push({ replyToken, messages });
      },
      pushMessage: async () => {},
      getUserProfile: async () => ({ displayName: 'Test Patient' }),
    };

    const env = loadEnv({
      NODE_ENV: 'test',
      DB_PATH: ':memory:',
      LINE_CHANNEL_SECRET: TEST_SECRET,
      LINE_CHANNEL_ACCESS_TOKEN: 'dummy-token',
      GEMINI_API_KEY: '',
    });

    built = await buildApp({
      env,
      db: createDatabase(':memory:', true),
      lineClient: mockLine,
      logger: false,
    });
  });

  afterEach(async () => {
    await built.closeAll();
    built.db.client.close();
  });

  it('rejects requests with invalid HMAC-SHA256 signature with 401', async () => {
    const body = JSON.stringify({ events: [] });
    const res = await built.app.inject({
      method: 'POST',
      url: '/webhook/line',
      headers: {
        'content-type': 'application/json',
        'x-line-signature': 'invalid-signature',
      },
      payload: body,
    });
    expect(res.statusCode).toBe(401);
  });

  it('accepts LINE Verify webhook (empty events array) with 200', async () => {
    const body = JSON.stringify({ destination: 'U1234', events: [] });
    const res = await built.app.inject({
      method: 'POST',
      url: '/webhook/line',
      headers: {
        'content-type': 'application/json',
        'x-line-signature': signLineBody(body, TEST_SECRET),
      },
      payload: body,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, processed: 0 });
  });

  it('replies with plain text message and deduplicates repeated webhookEventId retries', async () => {
    const payloadObj = {
      events: [
        {
          type: 'message',
          webhookEventId: 'evt-unique-001',
          replyToken: 'real-reply-token-abc',
          source: { type: 'user', userId: 'U-patient-1' },
          message: { type: 'text', id: 'm1', text: 'คลินิกนอกเวลา SMC เปิดกี่โมง' },
        },
      ],
    };
    const body = JSON.stringify(payloadObj);
    const sig = signLineBody(body, TEST_SECRET);

    // First delivery -> processed
    const res1 = await built.app.inject({
      method: 'POST',
      url: '/webhook/line',
      headers: { 'content-type': 'application/json', 'x-line-signature': sig },
      payload: body,
    });
    expect(res1.statusCode).toBe(200);
    expect(res1.json()).toEqual({ ok: true, processed: 1, deduplicated: 0 });
    expect(sentReplies).toHaveLength(1);
    expect(sentReplies[0]?.messages[0]?.type).toBe('text');

    // Second delivery (LINE retry with identical webhookEventId) -> deduplicated!
    const res2 = await built.app.inject({
      method: 'POST',
      url: '/webhook/line',
      headers: { 'content-type': 'application/json', 'x-line-signature': sig },
      payload: body,
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.json()).toEqual({ ok: true, processed: 0, deduplicated: 1 });
    expect(sentReplies).toHaveLength(1); // still only 1 reply sent!
  });

  it('sends calm plain text Welcome message on follow event', async () => {
    const body = JSON.stringify({
      events: [
        {
          type: 'follow',
          webhookEventId: 'evt-follow-001',
          replyToken: 'follow-token-1',
          source: { type: 'user', userId: 'U-new-user' },
        },
      ],
    });

    const res = await built.app.inject({
      method: 'POST',
      url: '/webhook/line',
      headers: {
        'content-type': 'application/json',
        'x-line-signature': signLineBody(body, TEST_SECRET),
      },
      payload: body,
    });
    expect(res.statusCode).toBe(200);
    expect(sentReplies).toHaveLength(1);
    expect(sentReplies[0]?.messages[0]?.type).toBe('text');
  });
});
