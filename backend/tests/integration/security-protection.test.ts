import crypto from 'node:crypto';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { messagingApi } from '@line/bot-sdk';
import { buildApp, type BuiltApp } from '../../src/create-server-app.js';
import { loadEnv } from '../../src/settings/env-config.js';
import { createDatabase } from '../../src/database/index.js';
import { safeBtnLabel } from '../../src/line-messaging/line-card-templates.js';
import type { LineReplySender } from '../../src/line-messaging/line-api-sender.js';

const SECRET = 'sec-test-secret';

function sign(body: string): string {
  return crypto.createHmac('sha256', SECRET).update(body, 'utf8').digest('base64');
}

describe('Security Hardening & Edge-Case Bug Fixes', () => {
  let built: BuiltApp;
  let sessionCookie: string;
  let sentReplies: messagingApi.Message[][];
  let failFlexOnce: boolean;

  beforeEach(async () => {
    sentReplies = [];
    failFlexOnce = false;

    const mockLine: LineReplySender = {
      isConfigured: () => true,
      verifySignature: (raw, sig) =>
        crypto.createHmac('sha256', SECRET).update(raw).digest('base64') === sig,
      replyMessage: async (_token, messages) => {
        if (failFlexOnce) {
          failFlexOnce = false;
          throw new Error('Simulated LINE 400 message error');
        }
        sentReplies.push(messages);
      },
      pushMessage: async () => {},
      getUserProfile: async () => ({ displayName: 'Patient Test' }),
    };

    const env = loadEnv({
      NODE_ENV: 'test',
      DB_PATH: ':memory:',
      LINE_CHANNEL_SECRET: SECRET,
      LINE_CHANNEL_ACCESS_TOKEN: 'dummy',
      SUPERADMIN_USERNAME: 'Superadmin',
      SUPERADMIN_PASSWORD: 'strong-super-password-999',
      ADMIN_USERNAME: 'Admin',
      ADMIN_PASSWORD: 'strong-password-999',
      SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      GEMINI_API_KEY: '',
    });

    built = await buildApp({
      env,
      db: createDatabase(':memory:', true),
      lineClient: mockLine,
      logger: false,
    });

    const loginRes = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      payload: { username: 'Superadmin', password: 'strong-super-password-999' },
    });
    expect(loginRes.statusCode).toBe(200);
    const ch = loginRes.headers['set-cookie'];
    sessionCookie = Array.isArray(ch) ? ch[0]! : String(ch);
  });

  afterEach(async () => {
    await built.closeAll();
    built.db.client.close();
  });

  it('sets defense-in-depth HTTP security headers on responses', async () => {
    const res = await built.app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it('blocks login brute-force attempts with 429 after 5 failed tries', async () => {
    for (let i = 0; i < 5; i++) {
      const fail = await built.app.inject({
        method: 'POST',
        url: '/admin/api/login',
        remoteAddress: '10.99.99.99',
        payload: { username: 'Admin', password: 'wrong-password' },
      });
      expect(fail.statusCode).toBe(401);
    }

    const locked = await built.app.inject({
      method: 'POST',
      url: '/admin/api/login',
      remoteAddress: '10.99.99.99',
      payload: { username: 'Admin', password: 'strong-password-999' },
    });
    expect(locked.statusCode).toBe(429);
  });

  it('blocks cross-origin state-changing requests (CSRF guard)', async () => {
    const res = await built.app.inject({
      method: 'POST',
      url: '/admin/api/holidays',
      headers: {
        cookie: sessionCookie,
        host: 'localhost:3000',
        origin: 'https://evil-attacker.example',
      },
      payload: { date: '2026-11-11', name_th: 'วันปลอม' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('rejects invalid schedule time ranges, invalid announcements, and malformed restore JSON', async () => {
    // close_time <= open_time
    const badSlot = await built.app.inject({
      method: 'PUT',
      url: '/admin/api/clinics/dental/schedules',
      headers: { cookie: sessionCookie },
      payload: {
        schedules: [
          { day_of_week: 1, session_label: 'ผิดพลาด', open_time: '16:00', close_time: '08:00' },
        ],
      },
    });
    expect(badSlot.statusCode).toBe(400);

    // last_reg_time > close_time
    const badCutoff = await built.app.inject({
      method: 'PUT',
      url: '/admin/api/clinics/dental/schedules',
      headers: { cookie: sessionCookie },
      payload: {
        schedules: [
          {
            day_of_week: 1,
            session_label: 'ตัดบัตรเกินปิด',
            open_time: '08:00',
            close_time: '16:00',
            last_reg_time: '17:00',
          },
        ],
      },
    });
    expect(badCutoff.statusCode).toBe(400);

    // announcement end_date < start_date
    const badAnn = await built.app.inject({
      method: 'POST',
      url: '/admin/api/announcements',
      headers: { cookie: sessionCookie },
      payload: {
        title_th: 'ประกาศ',
        body_th: 'รายละเอียด',
        start_date: '2026-12-25',
        end_date: '2026-12-20',
      },
    });
    expect(badAnn.statusCode).toBe(400);

    // malformed backup restore
    const badRestore = await built.app.inject({
      method: 'POST',
      url: '/admin/api/restore',
      headers: { cookie: sessionCookie },
      payload: {
        version: 1,
        clinics: [{ id: 'INVALID UPPERCASE ID!', code: 'X' }],
        holidays: [],
        faqs: [],
      },
    });
    expect(badRestore.statusCode).toBe(400);
  });

  it('does NOT clear unread_count during silent background polling (markRead=0)', async () => {
    const uid = 'U-unread-test';
    built.db.handover.appendMessage(uid, 'user', 'สอบถามเวลาตรวจครับ', { incrementUnread: true });
    expect(built.db.handover.getSession(uid)?.unread_count).toBe(1);

    // Background poll with markRead=0 -> unread remains 1
    const poll = await built.app.inject({
      method: 'GET',
      url: `/admin/api/handover/sessions/${uid}/messages?markRead=0`,
      headers: { cookie: sessionCookie },
    });
    expect(poll.statusCode).toBe(200);
    expect(built.db.handover.getSession(uid)?.unread_count).toBe(1);

    // Active read with markRead=1 -> unread becomes 0
    const active = await built.app.inject({
      method: 'GET',
      url: `/admin/api/handover/sessions/${uid}/messages?markRead=1`,
      headers: { cookie: sessionCookie },
    });
    expect(active.statusCode).toBe(200);
    expect(built.db.handover.getSession(uid)?.unread_count).toBe(0);
  });

  it('truncates long button labels safely and falls back to minimal plain text if initial reply fails', async () => {
    expect(safeBtnLabel('📞 โทร รพ.กาฬสินธุ์ (043-810299 / 043-811299 ต่อ 2812 ยาวมากๆ)').length).toBeLessThanOrEqual(40);

    failFlexOnce = true;
    const body = JSON.stringify({
      events: [
        {
          type: 'message',
          webhookEventId: 'evt-flex-fallback-1',
          replyToken: 'tok-fb-1',
          source: { type: 'user', userId: 'U-fb-user' },
          message: { type: 'text', id: 'm1', text: 'ทันตกรรมออกตรวจวันไหน' },
        },
      ],
    });
    const res = await built.app.inject({
      method: 'POST',
      url: '/webhook/line',
      headers: { 'content-type': 'application/json', 'x-line-signature': sign(body) },
      payload: body,
    });
    expect(res.statusCode).toBe(200);
    expect(sentReplies).toHaveLength(1);
    // Recovered cleanly with plain text message!
    expect(sentReplies[0]?.[0]?.type).toBe('text');
  });

  it('recognizes Thai colloquial schedule queries like "ตรวจถึงกี่ทุ่ม" and prunes PDPA old chats', async () => {
    const out = await built.engine.handleInput({
      channel: 'simulator',
      userId: 'sim-1',
      text: 'คลินิกนอกเวลาตรวจถึงกี่ทุ่มครับ',
    });
    expect(out.stage).toBe('STAGE_1_SCHEDULE');
    expect(out.plan.kind).toBe('CLINIC_DETAIL');

    // Insert an old chat message 45 days ago and verify PDPA retention prunes it
    const oldIso = new Date(Date.now() - 45 * 86_400_000).toISOString();
    built.db.handover.ensureSession('U-old-user');
    built.db.client.db
      .prepare('UPDATE patient_chat_rooms SET last_message_at = ? WHERE user_id = ?')
      .run(oldIso, 'U-old-user');
    built.db.client.db
      .prepare('INSERT INTO patient_chat_messages (user_id, sender, message_text, created_at) VALUES (?, ?, ?, ?)')
      .run('U-old-user', 'user', 'ข้อความเก่ามาก', oldIso);

    const pruned = built.db.handover.pruneOldChats(30);
    expect(pruned.deletedMessages).toBeGreaterThanOrEqual(1);
    expect(pruned.deletedSessions).toBeGreaterThanOrEqual(1);
  });
});
