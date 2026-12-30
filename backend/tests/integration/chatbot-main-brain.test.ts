import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseContext } from '../../src/database/index.js';
import type { AiResponder, GroundedAiResponse } from '../../src/chatbot/ai-assistant/gemini-ai-helper.js';
import { HybridBotEngine } from '../../src/chatbot/chatbot-main-brain.js';
import { renderPlanToLineMessages } from '../../src/line-messaging/line-card-templates.js';

function createMockAi(
  configured: boolean,
  responseFn?: () => Promise<GroundedAiResponse | null>,
): AiResponder {
  return {
    isConfigured: () => configured,
    getCircuitStatus: () => ({
      state: 'CLOSED',
      failureCount: 0,
      lastFailureAt: null,
      openedUntil: null,
    }),
    answerGrounded: async () => (responseFn ? responseFn() : null),
  };
}

describe('HybridBotEngine (Integration)', () => {
  let db: DatabaseContext;

  beforeEach(() => {
    db = createDatabase(':memory:', true);
  });

  afterEach(() => {
    db.client.close();
  });

  it('routes Stage 0 emergency immediately without calling AI', async () => {
    let aiCalled = false;
    const engine = new HybridBotEngine(
      db,
      createMockAi(true, async () => {
        aiCalled = true;
        return null;
      }),
    );

    const out = await engine.handleInput({
      channel: 'line',
      userId: 'u1',
      text: 'คุณตาเจ็บหน้าอกหายใจไม่ออก',
    });

    expect(out.stage).toBe('STAGE_0_EMERGENCY');
    expect(out.plan.kind).toBe('EMERGENCY');
    expect(out.plan.plainText).toContain('1669');
    expect(aiCalled).toBe(false);

    const msgs = renderPlanToLineMessages(out.plan);
    expect(msgs[0]?.type).toBe('text');
    expect((msgs[0] as { text?: string }).text).toContain('1669');
  });

  it('routes Stage 1 real-time schedule queries accurately and attaches active announcements', async () => {
    db.knowledge.createAnnouncement({
      title_th: 'แจ้งปรับจุดรับบัตรคิวทันตกรรม',
      body_th: 'ย้ายจุดรับบัตรคิวไปที่เคาน์เตอร์ 2 ชั่วคราว',
      severity: 'warning',
      clinic_id: 'dental',
      start_date: '2026-12-20',
      end_date: '2026-12-25',
    });

    const engine = new HybridBotEngine(db, createMockAi(false));
    const mon10 = new Date('2026-12-21T10:00:00+07:00');

    const out = await engine.handleInput({
      channel: 'simulator',
      userId: 'u1',
      text: 'ตอนนี้ทำฟันเปิดไหมครับ',
      nowOverride: mon10,
    });

    expect(out.stage).toBe('STAGE_1_SCHEDULE');
    expect(out.plan.kind).toBe('CLINIC_DETAIL');
    expect(out.plan.clinicResult?.clinic.id).toBe('dental');
    expect(out.plan.clinicResult?.status).toBe('OPEN');
    expect(out.plan.announcements).toHaveLength(1);
    expect(out.plan.announcements[0]?.title_th).toContain('ทันตกรรม');
  });

  it('routes Stage 2 FAQ search accurately without calling AI', async () => {
    let aiCalled = false;
    const engine = new HybridBotEngine(
      db,
      createMockAi(true, async () => {
        aiCalled = true;
        return null;
      }),
    );

    const out = await engine.handleInput({
      channel: 'simulator',
      userId: 'u2',
      text: 'เวลาเยี่ยมไข้ผู้ป่วยในกี่โมงคะ',
    });

    expect(out.stage).toBe('STAGE_2_FAQ');
    expect(out.plan.kind).toBe('FAQ_ANSWER');
    expect(out.plan.faq?.category).toBe('visiting');
    expect(aiCalled).toBe(false);
  });

  it('uses Stage 3 grounded AI for unrouted natural questions when confident', async () => {
    const engine = new HybridBotEngine(
      db,
      createMockAi(true, async () => ({
        answer: 'หากต้องการตรวจอาการปวดท้องเรื้อรัง แนะนำเข้ารับบริการที่คลินิกอายุรกรรม ในเวลาราชการ จ.–ศ. 08:00–16:00 น. ครับ',
        confidence: 0.86,
        citedSources: ['clinic:medicine'],
        relatedClinicId: 'medicine',
        needsHumanHandover: false,
        suggestedFollowups: ['เช็คเวลาอายุรกรรม'],
      })),
    );

    const out = await engine.handleInput({
      channel: 'simulator',
      userId: 'u3',
      text: 'มีอาการปวดท้องเรื้อรังควรไปติดต่อแผนกไหนดีครับ',
    });

    expect(out.stage).toBe('STAGE_3_AI');
    expect(out.plan.kind).toBe('AI_ANSWER');
    expect(out.plan.relatedClinic?.id).toBe('medicine');
    expect(out.isUnanswered).toBe(false);
  });

  it('gracefully falls back and logs unanswered when AI fails or is unavailable', async () => {
    const engine = new HybridBotEngine(
      db,
      createMockAi(true, async () => null), // simulates AI timeout / circuit open
    );

    const out = await engine.handleInput({
      channel: 'simulator',
      userId: 'u4',
      text: 'โรงอาหารชั้นล่างขายก๋วยเตี๋ยวเรือไหมครับ',
    });

    expect(out.stage).toBe('FALLBACK');
    expect(out.plan.kind).toBe('FALLBACK');
    expect(out.isUnanswered).toBe(true);
    expect(out.plan.plainText).toContain('043-810299');

    const unanswered = db.analytics.listUnanswered(10);
    expect(unanswered).toHaveLength(1);
    expect(unanswered[0]?.query_text).toContain('ก๋วยเตี๋ยวเรือ');
  });

  it('records user feedback via postback action', async () => {
    const engine = new HybridBotEngine(db, createMockAi(false));
    const first = await engine.handleInput({
      channel: 'line',
      userId: 'u5',
      text: 'เวลาเยี่ยมไข้กี่โมง',
    });

    const fb = await engine.handleInput({
      channel: 'line',
      userId: 'u5',
      eventType: 'postback',
      postbackData: `action=feedback&logId=${first.logId}&helpful=1`,
    });

    expect(fb.plan.kind).toBe('FEEDBACK_ACK');
    const overview = db.analytics.getOverview();
    expect(overview.helpful_yes).toBe(1);
  });
});
