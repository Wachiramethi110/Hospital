import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseContext } from '../../src/database/index.js';
import {
  stripUnknownTag,
  type AiResponder,
  type GroundedAiRequest,
} from '../../src/chatbot/ai-assistant/gemini-ai-helper.js';
import { HybridBotEngine } from '../../src/chatbot/chatbot-main-brain.js';

describe('AI Processing, Isan Triage & PDPA Active Learning Loop (Steps 2-5)', () => {
  let db: DatabaseContext;

  beforeEach(() => {
    db = createDatabase(':memory:', true);
  });

  afterEach(() => {
    db.client.close();
  });

  it('Step 2A: intercepts Isan & Thai medical emergencies immediately (<5ms) without calling AI', async () => {
    let aiCalled = false;
    const mockAi: AiResponder = {
      isConfigured: () => true,
      getCircuitStatus: () => ({ state: 'CLOSED', failureCount: 0, lastFailureAt: null, openedUntil: null }),
      answerGrounded: async () => {
        aiCalled = true;
        return null;
      },
    };

    const engine = new HybridBotEngine(db, mockAi);
    const out = await engine.handleInput({
      channel: 'line',
      userId: 'U-isan-er',
      text: 'ซ่อยแหน่ อีพ่อเจ็บเอิก หายใจบ่ออก',
    });

    expect(aiCalled).toBe(false);
    expect(out.stage).toBe('STAGE_0_EMERGENCY');
    expect(out.plan.plainText).toContain('1669');
    expect(out.plan.plainText).toContain('ซองยาประจำตัว');
  });

  it('Step 2B: understands Isan clinic schedule queries ("มื้ออื่นคลินิกแข่วเปิดจักโมง") deterministically', async () => {
    const mockAi: AiResponder = {
      isConfigured: () => false,
      getCircuitStatus: () => ({ state: 'CLOSED', failureCount: 0, lastFailureAt: null, openedUntil: null }),
      answerGrounded: async () => null,
    };

    const engine = new HybridBotEngine(db, mockAi);
    const mon10 = new Date('2026-12-21T10:00:00+07:00');
    const out = await engine.handleInput({
      channel: 'simulator',
      userId: 'U-isan-dent',
      text: 'มื้ออื่นคลินิกแข่วเปิดจักโมง',
      nowOverride: mon10,
    });

    expect(out.stage).toBe('STAGE_1_SCHEDULE');
    expect(out.plan.clinicResult?.clinic.id).toBe('dental');
    expect(out.plan.plainText).toContain('ทันตกรรม');
  });

  it('Step 2C & Step 3: sends Top 8 Keyword-Scored FAQs to Gemini and returns doctor-assisting prep guidance', async () => {
    let capturedReq: GroundedAiRequest | null = null;
    const mockAi: AiResponder = {
      isConfigured: () => true,
      getActiveModel: () => 'gemini-3.5-flash-lite',
      getCircuitStatus: () => ({ state: 'CLOSED', failureCount: 0, lastFailureAt: null, openedUntil: null }),
      answerGrounded: async (req) => {
        capturedReq = req;
        return {
          answer:
            'สำหรับอาการจุกเสียดแสบท้องหลายวัน แนะนำติดต่อจุดคัดกรองเพื่อส่งตรวจคลินิกอายุรกรรม (อาคารผู้ป่วยนอก ชั้น 1 จ.–ศ. 08:00–16:00 น.) สิ่งที่ควรเตรียมมาแจ้งแพทย์: บัตรประชาชน ซองยาเดิมทั้งหมด ประวัติแพ้ยา และจดระยะเวลาที่มีอาการค่ะ',
          isUnknown: false,
          confidence: 0.91,
          citedSources: ['clinic:medicine'],
          relatedClinicId: 'medicine',
          needsHumanHandover: false,
          suggestedFollowups: ['เช็คเวลาอายุรกรรม'],
        };
      },
    };

    const engine = new HybridBotEngine(db, mockAi);
    const out = await engine.handleInput({
      channel: 'line',
      userId: 'U-symptom-prep',
      text: 'พ่อแสบท้องจุกเสียดมาหลายมื้อ ควรไปตรวจแผนกใด๋ ต้องเตรียมหยังไปพบหมอแหน่',
    });

    expect(capturedReq).not.toBeNull();
    expect(capturedReq!.relevantFaqsText.length).toBeGreaterThan(100);
    expect(out.stage).toBe('STAGE_3_AI');
    expect(out.plan.kind).toBe('AI_ANSWER');
    expect(out.plan.relatedClinic?.id).toBe('medicine');
    expect(out.plan.plainText).toContain('ซองยาเดิม');
  });

  it('Step 4: strips [UNKNOWN] tag before replying to LINE and logs PDPA-sanitized query into unanswered_logs without userId', async () => {
    expect(stripUnknownTag('[UNKNOWN] ขออภัยค่ะ ไม่มีข้อมูลส่วนนี้')).toEqual({
      hasUnknownTag: true,
      cleanAnswer: 'ขออภัยค่ะ ไม่มีข้อมูลส่วนนี้',
    });

    const mockAi: AiResponder = {
      isConfigured: () => true,
      getCircuitStatus: () => ({ state: 'CLOSED', failureCount: 0, lastFailureAt: null, openedUntil: null }),
      answerGrounded: async () => {
        const stripped = stripUnknownTag(
          '[UNKNOWN] ขออภัยค่ะ ระบบยังไม่มีข้อมูลร้านตัดผมในโรงพยาบาล แนะนำติดต่อประชาสัมพันธ์ 043-810299 ค่ะ',
        );
        return {
          answer: stripped.cleanAnswer,
          isUnknown: stripped.hasUnknownTag,
          confidence: 0.2,
          citedSources: [],
          relatedClinicId: null,
          needsHumanHandover: true,
          suggestedFollowups: [],
        };
      },
    };

    const engine = new HybridBotEngine(db, mockAi);

    // ผู้ป่วยเผลอพิมพ์เบอร์โทรศัพท์ส่วนตัวมาในคำถามที่ตอบไม่ได้
    const q = 'ในโรงพยาบาลมีร้านตัดผมเปิดไหม โทรบอกผมที่ 089-123-4567 แหน่';
    const out1 = await engine.handleInput({
      channel: 'line',
      userId: 'U-secret-line-user-999',
      text: q,
    });

    // 1) ข้อความตอบกลับ LINE ต้องไม่มีคำว่า [UNKNOWN] หลุดไปเด็ดขาด
    expect(out1.plan.plainText).not.toContain('[UNKNOWN]');
    expect(out1.stage).toBe('FALLBACK');
    expect(out1.intent).toBe('AI_UNKNOWN_LOGGED');
    expect(out1.isUnanswered).toBe(true);

    // 2) ถามซ้ำอีกครั้งจากผู้ป่วยอีกคน -> นับความถี่ occurrence_count = 2 โดยไม่สร้างแถวซ้ำซ้อน
    await engine.handleInput({
      channel: 'line',
      userId: 'U-another-patient-888',
      text: q,
    });

    const pdpaLogs = db.analytics.listPdpaUnansweredLogs(10);
    expect(pdpaLogs).toHaveLength(1);
    expect(pdpaLogs[0]?.occurrence_count).toBe(2);
    expect(pdpaLogs[0]?.sanitized_query).toContain('[REDACTED_PHONE]');
    expect(pdpaLogs[0]?.sanitized_query).not.toContain('089-123-4567');
    expect(JSON.stringify(pdpaLogs[0])).not.toContain('U-secret-line-user-999');

    // 3) แอดมินนำคำถามมาสอนเพิ่มเข้าคลัง FAQ -> สถานะใน unanswered_logs เปลี่ยนเป็น RESOLVED ทันที
    const newFaq = db.knowledge.createFaq({
      category: 'general',
      question_th: 'ภายในโรงพยาบาลมีร้านตัดผมให้บริการหรือไม่?',
      keywords: ['ร้านตัดผม'],
      answer_th: 'กรุณาสอบถามจุดบริการร้านค้าสวัสดิการที่ประชาสัมพันธ์ โทร 043-810299 ครับ',
      verified: true,
    });
    db.analytics.markUnansweredResolved(out1.logId, newFaq.id);
    expect(db.analytics.listPdpaUnansweredLogs(10)).toHaveLength(0);
  });
});
