import crypto from 'node:crypto';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { messagingApi } from '@line/bot-sdk';
import { buildApp, type BuiltApp } from '../../src/create-server-app.js';
import { loadEnv } from '../../src/settings/env-config.js';
import { createDatabase } from '../../src/database/index.js';
import type { LineReplySender } from '../../src/line-messaging/line-api-sender.js';

const TEST_SECRET = 'handover-test-secret';

function signBody(body: string): string {
  return crypto.createHmac('sha256', TEST_SECRET).update(body, 'utf8').digest('base64');
}

describe('Bot + Human Staff Handover Mode (Integration)', () => {
  let built: BuiltApp;
  let sessionCookie: string;
  let replied: Array<{ replyToken: string; messages: messagingApi.Message[] }>;
  let pushed: Array<{ to: string; messages: messagingApi.Message[] }>;

  beforeEach(async () => {
    replied = [];
    pushed = [];

    const mockLine: LineReplySender = {
      isConfigured: () => true,
      verifySignature: (raw, sig) =>
        crypto.createHmac('sha256', TEST_SECRET).update(raw).digest('base64') === sig,
      replyMessage: async (replyToken, messages) => {
        replied.push({ replyToken, messages });
      },
      pushMessage: async (to, messages) => {
        pushed.push({ to, messages });
      },
      getUserProfile: async () => ({ displayName: 'สมชาย ใจดี' }),
    };

    const env = loadEnv({
      NODE_ENV: 'test',
      DB_PATH: ':memory:',
      LINE_CHANNEL_SECRET: TEST_SECRET,
      LINE_CHANNEL_ACCESS_TOKEN: 'dummy-token',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'test-password-123',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      GEMINI_API_KEY: '',
    });

    built = await buildApp({
      env,
      db: createDatabase(':memory:', true),
      lineClient: mockLine,
      logger: false,
    });
    // เปิดสถานะเจ้าหน้าที่ออนไลน์ในเทสนี้เพื่อให้ทดสอบโหมด HUMAN ได้ทุกช่วงเวลา
    built.db.settings.setMany({ live_chat_mode: 'online' });

    const loginRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'admin', password: 'test-password-123' },
    });
    const cookieHeader = loginRes.headers['set-cookie'];
    sessionCookie = Array.isArray(cookieHeader) ? cookieHeader[0]! : String(cookieHeader);
  });

  afterEach(async () => {
    await built.closeAll();
    built.db.client.close();
  });

  async function sendLineText(userId: string, eventId: string, text: string) {
    const body = JSON.stringify({
      events: [
        {
          type: 'message',
          webhookEventId: eventId,
          replyToken: `tok-${eventId}`,
          source: { type: 'user', userId },
          message: { type: 'text', id: `m-${eventId}`, text },
        },
      ],
    });
    return built.app.inject({
      method: 'POST',
      url: '/webhook/line',
      headers: { 'content-type': 'application/json', 'x-line-signature': signBody(body) },
      payload: body,
    });
  }

  it('silences bot during HUMAN mode, still guards 1669 emergency, lets staff reply, and resumes bot', async () => {
    const uid = 'U-patient-handover-1';

    // 1. User requests human staff -> bot switches to HUMAN mode and sends confirmation card
    const r1 = await sendLineText(uid, 'e1', 'ขอคุยกับเจ้าหน้าที่ครับ');
    expect(r1.statusCode).toBe(200);
    expect(replied).toHaveLength(1);
    expect(built.db.handover.isHumanMode(uid)).toBe(true);

    // 2. User sends follow-up question while in HUMAN mode -> bot stays SILENT (0 new replies!)
    const r2 = await sendLineText(uid, 'e2', 'อยากสอบถามเรื่องเลื่อนนัดหมอสมชายครับ');
    expect(r2.statusCode).toBe(200);
    expect(replied).toHaveLength(1); // still 1 — bot did NOT interrupt!

    // 3. Emergency Red-Flag MUST still reply immediately even during HUMAN mode!
    const r3 = await sendLineText(uid, 'e3', 'ตอนนี้เจ็บหน้าอกหายใจไม่ออก');
    expect(r3.statusCode).toBe(200);
    expect(replied).toHaveLength(2);
    expect((replied[1]?.messages[0] as { text?: string }).text).toContain('1669');

    // 4. Staff inspects sessions & sends reply via Admin Live Chat API
    const sessionsRes = await built.app.inject({
      method: 'GET',
      url: '/admin/api/handover/sessions',
      headers: { cookie: sessionCookie },
    });
    expect(sessionsRes.statusCode).toBe(200);
    expect(sessionsRes.json().waitingCount).toBe(1);

    const staffReply = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/reply`,
      headers: { cookie: sessionCookie },
      payload: { text: 'สวัสดีครับ เจ้าหน้าที่ตรวจสอบคิวนัดให้แล้ว สามารถเลื่อนเป็นวันพุธ 09:00 น. ได้ครับ' },
    });
    expect(staffReply.statusCode).toBe(201);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]?.to).toBe(uid);

    // 5. Staff closes case and hands back to Bot
    const closeRes = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/mode`,
      headers: { cookie: sessionCookie },
      payload: { mode: 'BOT', notifyUser: true },
    });
    expect(closeRes.statusCode).toBe(200);
    expect(built.db.handover.isHumanMode(uid)).toBe(false);
    expect(pushed).toHaveLength(2);

    // 6. User asks normal schedule question again -> Bot answers immediately!
    const r4 = await sendLineText(uid, 'e4', 'พรุ่งนี้ทำฟันเปิดกี่โมง');
    expect(r4.statusCode).toBe(200);
    expect(replied).toHaveLength(3);

    // 7. Staff fetches quick templates, pushes a live Clinic Flex Card + closes & returns to bot in 1 click!
    const tplRes = await built.app.inject({
      method: 'GET',
      url: '/admin/api/handover/templates',
      headers: { cookie: sessionCookie },
    });
    expect(tplRes.statusCode).toBe(200);
    expect(tplRes.json().templates.length).toBeGreaterThanOrEqual(5);

    const cardPushRes = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/reply`,
      headers: { cookie: sessionCookie },
      payload: {
        text: 'ส่งตารางทันตกรรมให้นะครับ',
        clinicId: 'dental',
        closeAndReturnToBot: true,
      },
    });
    expect(cardPushRes.statusCode).toBe(201);
    expect(cardPushRes.json().session.mode).toBe('BOT');
    expect(
      pushed[pushed.length - 1]?.messages.some(
        (m) => m.type === 'text' && (m as { text?: string }).text?.includes('ทันตกรรม'),
      ),
    ).toBe(true);
  });
});
