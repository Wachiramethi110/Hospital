/**
 * @file backend/tests/integration/patient-triage-and-admin-workflow.test.ts
 * @description ชุดทดสอบ Integration ครบ 4 เสาหลัก:
 *   1) ระบบคัดกรองอาการ 2–3 ขั้นตอน + เช็กลิสต์เตรียมตัวก่อนพบแพทย์ (PDPA, ข้ามขั้นอัตโนมัติ, ยกเลิกอัตโนมัติ, ยกระดับฉุกเฉิน 1669)
 *   2) ระบบเวลาทำการเจ้าหน้าที่แชทสดอัตโนมัติ + โหมดควบคุมโดย Superadmin (ป้องกันผู้ป่วยรอเก้อนอกเวลา)
 *   3) ระบบแท็กแผนกอัตโนมัติ + ป้ายด่วน + ล็อกเคสกันแอดมินตอบชน (409 Conflict + ปุ่ม Take Over)
 *   4) ระบบเก็บคำตอบแอดมินเป็น FAQ 1 คลิก และบอทนำมาตอบผู้ป่วยคนถัดไปได้ทันที
 */

import crypto from 'node:crypto';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { messagingApi } from '@line/bot-sdk';
import { buildApp, type BuiltApp } from '../../src/create-server-app.js';
import { loadEnv } from '../../src/settings/env-config.js';
import { createDatabase } from '../../src/database/index.js';
import type { LineReplySender } from '../../src/line-messaging/line-api-sender.js';
import {
  detectDepartmentTag,
  evaluateAdminLiveAvailability,
  TRIAGE_SESSION_TTL_MS,
} from '../../src/chatbot/triage/symptom-previsit-triage.js';
import { toBangkokDateTime } from '../../src/chatbot/thai-time/thai-clock.js';

const TEST_SECRET = 'triage-workflow-test-secret';

function signBody(body: string): string {
  return crypto.createHmac('sha256', TEST_SECRET).update(body, 'utf8').digest('base64');
}

describe('Patient Pre-Visit Triage & Admin #livechat Workflow (Integration)', () => {
  let built: BuiltApp;
  let superadminCookie: string;
  let admin1Cookie: string;
  let admin2Cookie: string;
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
      getUserProfile: async () => ({ displayName: 'ผู้ป่วยทดสอบ' }),
    };

    const env = loadEnv({
      NODE_ENV: 'test',
      DB_PATH: ':memory:',
      LINE_CHANNEL_SECRET: TEST_SECRET,
      LINE_CHANNEL_ACCESS_TOKEN: 'dummy-token',
      SUPERADMIN_USERNAME: 'Superadmin',
      SUPERADMIN_PASSWORD: 'SuperPassword123!',
      ADMIN_USERNAME: 'Admin',
      ADMIN_PASSWORD: 'AdminPassword123!',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      GEMINI_API_KEY: '',
    });

    built = await buildApp({
      env,
      db: createDatabase(':memory:', true),
      lineClient: mockLine,
      logger: false,
    });

    // สร้างบัญชีเจ้าหน้าที่คนที่ 2 เพื่อทดสอบล็อกเคสกันตอบชน (409 Conflict)
    built.db.admins.createAdmin({
      username: 'NurseA',
      password: 'NursePassword123!',
      display_name: 'พยาบาล ก.',
      role: 'admin',
      is_active: true,
    });

    const loginAs = async (username: string, password: string): Promise<string> => {
      const res = await built.app.inject({
        method: 'POST',
        url: '/admin/api/login',
        payload: { username, password },
      });
      expect(res.statusCode).toBe(200);
      const cookie = res.headers['set-cookie'];
      return Array.isArray(cookie) ? cookie[0]! : String(cookie);
    };

    superadminCookie = await loginAs('Superadmin', 'SuperPassword123!');
    admin1Cookie = await loginAs('Admin', 'AdminPassword123!');
    admin2Cookie = await loginAs('NurseA', 'NursePassword123!');
  });

  afterEach(async () => {
    await built.closeAll();
    built.db.client.close();
  });

  async function sendWebhookText(userId: string, eventId: string, text: string) {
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

  async function sendWebhookPostback(userId: string, eventId: string, data: string) {
    const body = JSON.stringify({
      events: [
        {
          type: 'postback',
          webhookEventId: eventId,
          replyToken: `tok-${eventId}`,
          source: { type: 'user', userId },
          postback: { data },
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

  it('guides patient through 2-step pre-visit triage and outputs plain-text checklist without PDPA PII', async () => {
    const uid = 'U-triage-1';
    const fixedNow = new Date('2026-07-08T10:00:00+07:00'); // วันพุธ 10:00 น.

    // ขั้นตอน 1: พิมพ์อาการปวดท้อง -> บอทถามกลุ่มผู้ป่วย
    const step1 = await built.engine.handleInput({
      channel: 'line',
      userId: uid,
      text: 'ปวดท้อง',
      nowOverride: fixedNow,
    });
    expect(step1.intent).toBe('TRIAGE_STEP_1_GROUP');
    expect(step1.plan.plainText).toContain('(1/2)');
    expect(step1.plan.quickReplies?.some((q) => q.data.includes('triage_group'))).toBe(true);

    // ขั้นตอน 2: แตะกลุ่ม "ผู้ใหญ่" -> บอทถามระยะเวลา/ความรุนแรง
    const step2 = await built.engine.handleInput({
      channel: 'line',
      userId: uid,
      postbackData: 'action=triage_group&v=adult',
      nowOverride: fixedNow,
    });
    expect(step2.intent).toBe('TRIAGE_STEP_2_DURATION');
    expect(step2.plan.plainText).toContain('(2/2)');
    expect(step2.plan.quickReplies?.some((q) => q.data.includes('triage_duration'))).toBe(true);

    // ขั้นตอน 3: แตะ "เป็นต่อเนื่องหลายวัน" -> บอทส่งเช็กลิสต์เตรียมตัวก่อนพบแพทย์
    const finalPlan = await built.engine.handleInput({
      channel: 'line',
      userId: uid,
      postbackData: 'action=triage_duration&v=ongoing',
      nowOverride: fixedNow,
    });
    expect(finalPlan.intent).toBe('TRIAGE_CHECKLIST:medicine');
    expect(finalPlan.plan.plainText).toContain('เช็กลิสต์เตรียมตัวก่อนพบแพทย์');
    expect(finalPlan.plan.plainText).toContain('อายุรกรรม');
    expect(finalPlan.plan.plainText).toContain('อย่าส่งเลขบัตรประชาชน');
    expect(finalPlan.plan.plainText).toContain('ไม่ใช่การวินิจฉัยโรค');
  });

  it('skips Step 1 automatically when group is inferred ("ลูกตัวร้อน"), auto-cancels on schedule query, and expires after 10 min', async () => {
    const uid = 'U-triage-smart';
    const fixedNow = new Date('2026-07-08T10:00:00+07:00');

    // พิมพ์ "ลูกตัวร้อน" -> ข้าม Step 1 ไปถามระยะเวลา (2/2) ทันที
    const jumpToStep2 = await built.engine.handleInput({
      channel: 'line',
      userId: uid,
      text: 'ลูกตัวร้อน',
      nowOverride: fixedNow,
    });
    expect(jumpToStep2.intent).toBe('TRIAGE_STEP_2_DURATION');
    expect(jumpToStep2.plan.plainText).toContain('เด็ก (ต่ำกว่า 15 ปี)');
    expect(jumpToStep2.plan.plainText).toContain('2/2');

    // เปลี่ยนใจพิมพ์ถามเวลาเปิดทำการกลางคัน -> ยกเลิกคัดกรองอัตโนมัติ ไม่ค้างลูป!
    const switchedTopic = await built.engine.handleInput({
      channel: 'line',
      userId: uid,
      text: 'ตอนนี้โรงพยาบาลเปิดไหม',
      nowOverride: fixedNow,
    });
    expect(switchedTopic.stage).toBe('STAGE_1_SCHEDULE');
    expect(switchedTopic.intent).not.toContain('TRIAGE');

    // ทดสอบหมดอายุ 10 นาทีอัตโนมัติ
    await built.engine.handleInput({
      channel: 'line',
      userId: uid,
      text: 'ปวดหัว',
      nowOverride: fixedNow,
    });
    const afterExpiry = new Date(fixedNow.getTime() + TRIAGE_SESSION_TTL_MS + 5_000);
    const expiredRes = await built.engine.handleInput({
      channel: 'line',
      userId: uid,
      text: 'ทำฟันเปิดกี่โมง',
      nowOverride: afterExpiry,
    });
    expect(expiredRes.stage).toBe('STAGE_1_SCHEDULE');
    expect(expiredRes.intent).not.toContain('TRIAGE');
  });

  it('escalates severe triage answer to 1669 emergency and marks chat room priority as urgent', async () => {
    const uid = 'U-triage-urgent';
    await sendWebhookText(uid, 'ev-tr-1', 'ปวดท้อง');
    await sendWebhookPostback(uid, 'ev-tr-2', 'action=triage_group&v=adult');
    await sendWebhookPostback(uid, 'ev-tr-3', 'action=triage_duration&v=severe');

    const lastReplyText = (replied[replied.length - 1]?.messages[0] as { text?: string })?.text ?? '';
    expect(lastReplyText).toContain('1669');

    const room = built.db.handover.getSession(uid);
    expect(room?.priority).toBe('urgent');
    expect(room?.department_tag).toBe('อาการป่วย/คัดกรอง');
  });

  it('enforces office hours for Live Chat (keeps BOT mode after hours) and honors Superadmin override', async () => {
    // 1. ตรวจสอบฟังก์ชันคำนวณเวลาทำการเจ้าหน้าที่
    const settings = built.db.settings.getAll();
    const weekdayMorning = evaluateAdminLiveAvailability(
      settings,
      toBangkokDateTime(new Date('2026-07-08T10:00:00+07:00')),
      built.db.holidays,
    );
    expect(weekdayMorning.isOnline).toBe(true);

    const weekdayEvening = evaluateAdminLiveAvailability(
      settings,
      toBangkokDateTime(new Date('2026-07-08T19:30:00+07:00')),
      built.db.holidays,
    );
    expect(weekdayEvening.isOnline).toBe(false);

    const sundayMorning = evaluateAdminLiveAvailability(
      settings,
      toBangkokDateTime(new Date('2026-07-12T10:00:00+07:00')),
      built.db.holidays,
    );
    expect(sundayMorning.isOnline).toBe(false);

    // 2. Superadmin ตั้งค่า live_chat_mode = 'offline' -> ผู้ป่วยขอคุยเจ้าหน้าที่ ต้องแจ้งนอกเวลาและคงโหมด BOT ไว้
    const setOffline = await built.app.inject({
      method: 'PUT',
      url: '/admin/api/settings',
      headers: { cookie: superadminCookie },
      payload: { live_chat_mode: 'offline', live_chat_start: '08:00', live_chat_end: '16:00' },
    });
    expect(setOffline.statusCode).toBe(200);

    const uid = 'U-afterhours-1';
    const rOff = await sendWebhookText(uid, 'ev-ah-1', 'ขอคุยกับเจ้าหน้าที่ครับ');
    expect(rOff.statusCode).toBe(200);
    expect(built.db.handover.isHumanMode(uid)).toBe(false); // บอทยังทำงานได้ 24 ชม.
    const offMsg = (replied[replied.length - 1]?.messages[0] as { text?: string })?.text ?? '';
    expect(offMsg).toContain('นอกเวลาทำการ');
    expect(offMsg).toContain('1669');
    expect(offMsg).toContain('2812');

    // ผู้ป่วยยังถามเวลาทำการต่อจากบอทได้ทันทีแม้ฝากข้อความไว้นอกเวลา
    const rStillBot = await sendWebhookText(uid, 'ev-ah-2', 'ทำฟันเปิดกี่โมง');
    expect(rStillBot.statusCode).toBe(200);
    expect(replied.length).toBeGreaterThanOrEqual(2);

    // 3. Superadmin สั่งเปิดแชทสดพิเศษ ('online') -> ขอคุยเจ้าหน้าที่ต้องสลับเป็น HUMAN ได้ทันที
    await built.app.inject({
      method: 'PUT',
      url: '/admin/api/settings',
      headers: { cookie: superadminCookie },
      payload: { live_chat_mode: 'online' },
    });
    await sendWebhookText(uid, 'ev-ah-3', 'ขอคุยกับเจ้าหน้าที่ครับ');
    expect(built.db.handover.isHumanMode(uid)).toBe(true);
  });

  it('auto-tags department, blocks concurrent replies with 409 Conflict until Take Over, and saves staff reply to FAQ in 1 click', async () => {
    // เปิดโหมดออนไลน์สำหรับการทดสอบ workflow แอดมิน
    built.db.settings.setMany({ live_chat_mode: 'online' });

    expect(detectDepartmentTag('ขอเลื่อนนัดหมออายุรกรรมครับ')).toBe('นัดหมาย');
    expect(detectDepartmentTag('สิทธิบัตรทองต้องใช้ใบส่งตัวไหม')).toBe('สิทธิ/ใบส่งตัว');
    expect(detectDepartmentTag('ขอทำบัตรผู้ป่วยใหม่ห้องบัตร')).toBe('ห้องบัตร');

    const uid = 'U-workflow-lock';
    await sendWebhookText(uid, 'ev-wf-1', 'ขอเลื่อนนัดหมอวันพฤหัสนี้ครับ');

    // ตรวจสอบแท็กแผนกอัตโนมัติ + liveAvailability ในรายการห้องแชท
    const listRes = await built.app.inject({
      method: 'GET',
      url: '/admin/api/handover/sessions',
      headers: { cookie: admin1Cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listJson = listRes.json();
    expect(listJson.liveAvailability.isOnline).toBe(true);
    const targetRoom = listJson.sessions.find((s: { user_id: string }) => s.user_id === uid);
    expect(targetRoom.department_tag).toBe('นัดหมาย');

    // Admin แก้ไขแท็กและตั้งความเร่งด่วนได้
    const metaRes = await built.app.inject({
      method: 'PATCH',
      url: `/admin/api/handover/sessions/${uid}/meta`,
      headers: { cookie: admin1Cookie },
      payload: { department_tag: 'นัดหมาย', priority: 'urgent' },
    });
    expect(metaRes.statusCode).toBe(200);
    expect(metaRes.json().session.priority).toBe('urgent');

    // Admin 1 (Admin) ตอบแชท -> ระบบมอบหมายเคสให้อัตโนมัติ (assigned_to = 'Admin')
    const reply1 = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/reply`,
      headers: { cookie: admin1Cookie },
      payload: { text: 'สามารถนำใบนัดเดิมติดต่อช่องเลื่อนนัด อาคารผู้ป่วยนอก ชั้น 1 ได้เลยครับ' },
    });
    expect(reply1.statusCode).toBe(201);
    expect(reply1.json().session.assigned_to).toBe('Admin');

    // Admin 2 (NurseA) พยายามพิมพ์ตอบชนโดยไม่กด Take Over -> ต้องได้ 409 Conflict!
    const conflictReply = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/reply`,
      headers: { cookie: admin2Cookie },
      payload: { text: 'กำลังเช็กให้นะคะ' },
    });
    expect(conflictReply.statusCode).toBe(409);
    expect(conflictReply.json().assigned_to).toBe('Admin');
    expect(conflictReply.json().error).toContain('รับช่วงต่อ');

    // Admin 2 กด "รับช่วงต่อ (Take Over)" -> โอนเจ้าของเคสมาเป็น NurseA แล้วตอบได้สำเร็จ
    const takeOverRes = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/assign`,
      headers: { cookie: admin2Cookie },
      payload: { release: false },
    });
    expect(takeOverRes.statusCode).toBe(200);
    expect(takeOverRes.json().session.assigned_to).toBe('NurseA');

    const reply2 = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/reply`,
      headers: { cookie: admin2Cookie },
      payload: { text: 'รับช่วงต่อแล้วค่ะ เตรียมบัตรประชาชนและใบนัดมานะคะ' },
    });
    expect(reply2.statusCode).toBe(201);

    // 1-Click "เก็บเป็น FAQ" จากแชทสด -> สร้าง FAQ สถานะรอหน่วยงานยืนยัน และบอทตอบได้ทันที!
    const saveFaqRes = await built.app.inject({
      method: 'POST',
      url: `/admin/api/handover/sessions/${uid}/save-faq`,
      headers: { cookie: admin2Cookie },
      payload: {
        category: 'location',
        question_th: 'จอดรถจักรยานยนต์ฟรีโซนไหนของโรงพยาบาลกาฬสินธุ์',
        keywords: ['จอดรถจักรยานยนต์ฟรี', 'จอดมอเตอร์ไซค์ฟรี', 'ที่จอดมอไซค์'],
        answer_th: 'สามารถจอดรถจักรยานยนต์ได้ฟรีบริเวณลานจอดด้านข้างอาคารผู้ป่วยนอก (โซนประตู 2) ครับ',
      },
    });
    expect(saveFaqRes.statusCode).toBe(201);
    expect(saveFaqRes.json().faq.verified).toBe(false);

    // ผู้ป่วยอีกคนถามคำถามที่เพิ่งเก็บเป็น FAQ -> บอทตอบได้ทันทีจากคลังความรู้ (STAGE_2_FAQ)
    const botCheck = await built.engine.handleInput({
      channel: 'line',
      userId: 'U-another-patient',
      text: 'จอดรถจักรยานยนต์ฟรีโซนไหนของโรงพยาบาลกาฬสินธุ์',
      nowOverride: new Date('2026-07-08T10:30:00+07:00'),
    });
    expect(botCheck.stage).toBe('STAGE_2_FAQ');
    expect(botCheck.plan.plainText).toContain('โซนประตู 2');
  });
});
