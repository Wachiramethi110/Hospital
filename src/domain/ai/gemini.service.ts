import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { CircuitBreaker, type CircuitBreakerSnapshot } from './circuit-breaker.js';

export interface GroundedAiRequest {
  userQuery: string;
  nowBangkokLabel: string;
  hospitalProfileText: string;
  liveScheduleSummary: string;
  activeAnnouncementsText: string;
  relevantFaqsText: string;
  availableClinicIds: string[];
}

export interface GroundedAiResponse {
  answer: string;
  confidence: number;
  citedSources: string[];
  relatedClinicId: string | null;
  needsHumanHandover: boolean;
  suggestedFollowups: string[];
}

export interface AiResponder {
  isConfigured(): boolean;
  getCircuitStatus(): CircuitBreakerSnapshot;
  answerGrounded(request: GroundedAiRequest): Promise<GroundedAiResponse | null>;
}

const aiOutputSchema = z.object({
  answer: z.string().min(1).max(1200),
  confidence: z.number().min(0).max(1),
  citedSources: z.array(z.string()).default([]),
  relatedClinicId: z.string().nullable().default(null),
  needsHumanHandover: z.boolean().default(false),
  suggestedFollowups: z.array(z.string().max(40)).max(3).default([]),
});

const SYSTEM_INSTRUCTION = `คุณคือ "ผู้ช่วยตอบคำถามอัตโนมัติ โรงพยาบาลกาฬสินธุ์" บน LINE Official Account

กฎเหล็กที่ต้องปฏิบัติตามอย่างเคร่งครัด:
1. ตอบโดยอ้างอิงเฉพาะข้อมูลจริงที่ให้ไว้ใน [ข้อมูลโรงพยาบาล] [สถานะคลินิกแบบเรียลไทม์] [ประกาศ] และ [คลังคำถาม-คำตอบ] เท่านั้น ห้ามแต่งเวลาทำการ เบอร์โทร ชื่อแพทย์ ค่าบริการ หรือนโยบายขึ้นมาเองโดยเด็ดขาด
2. ตอบให้ตรงคำถามและตรงประเด็นที่สุดตั้งแต่ประโยคแรก กระชับ อ่านง่ายบนมือถือ (2-5 บรรทัด หรือข้อย่อยสั้นๆ) ใช้ภาษาไทยสุภาพ เป็นมิตร และเข้าใจง่ายสำหรับผู้ป่วยทุกวัย
3. ห้ามวินิจฉัยโรค ห้ามสั่งจ่ายยา หรือให้คำแนะนำการรักษาเฉพาะบุคคล หากผู้ใช้ถามอาการป่วย ให้แนะนำเฉพาะว่าควรติดต่อคลินิก/แผนกใด หรือหากมีอาการรุนแรงให้ไปห้องฉุกเฉิน 24 ชม. / โทร 1669
4. หากข้อมูลที่ให้มาไม่เพียงพอที่จะตอบได้อย่างมั่นใจ ให้ตั้งค่า confidence ต่ำกว่า 0.45 และตั้ง needsHumanHandover เป็น true พร้อมแจ้งอย่างตรงไปตรงมาว่ายังไม่มีข้อมูลส่วนนี้ในระบบและแนะนำให้โทรติดต่อประชาสัมพันธ์โรงพยาบาลกาฬสินธุ์ตามเบอร์ที่ระบุในข้อมูล
5. คืนผลลัพธ์เป็น JSON ตาม Schema ที่กำหนดเท่านั้น`;

export class GeminiGroundedService implements AiResponder {
  private readonly client: GoogleGenAI | null;
  private readonly breaker: CircuitBreaker;

  constructor(
    private readonly options: {
      apiKey: string;
      model: string;
      enabled: boolean;
      timeoutMs: number;
      failureThreshold?: number;
      cooldownMs?: number;
    },
  ) {
    this.client =
      options.enabled && options.apiKey.trim().length > 0
        ? new GoogleGenAI({ apiKey: options.apiKey.trim() })
        : null;
    this.breaker = new CircuitBreaker(
      options.failureThreshold ?? 3,
      options.cooldownMs ?? 60_000,
    );
  }

  public isConfigured(): boolean {
    return this.client !== null;
  }

  public getCircuitStatus(): CircuitBreakerSnapshot {
    return this.breaker.getSnapshot();
  }

  public async answerGrounded(request: GroundedAiRequest): Promise<GroundedAiResponse | null> {
    if (!this.client) return null;
    if (!this.breaker.canRequest()) return null;

    const userPrompt = [
      `เวลาปัจจุบัน (ประเทศไทย): ${request.nowBangkokLabel}`,
      '',
      '[ข้อมูลโรงพยาบาล]',
      request.hospitalProfileText,
      '',
      '[สถานะคลินิกและเวลาทำการแบบเรียลไทม์]',
      request.liveScheduleSummary,
      '',
      '[ประกาศโรงพยาบาลที่มีผลตอนนี้]',
      request.activeAnnouncementsText || 'ไม่มีประกาศพิเศษ',
      '',
      '[คลังคำถาม-คำตอบที่เกี่ยวข้อง]',
      request.relevantFaqsText || 'ไม่พบ FAQ ที่ตรงโดยตรง',
      '',
      `รหัสคลินิกที่ใช้ได้สำหรับ relatedClinicId: ${request.availableClinicIds.join(', ')}`,
      '',
      `คำถามจากผู้ใช้งาน: "${request.userQuery}"`,
    ].join('\n');

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const apiPromise = this.client.models.generateContent({
        model: this.options.model,
        contents: userPrompt,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          temperature: 0.1,
          maxOutputTokens: 600,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: {
                type: Type.STRING,
                description: 'คำตอบภาษาไทยที่กระชับ ตรงประเด็น อ้างอิงจากบริบทเท่านั้น',
              },
              confidence: {
                type: Type.NUMBER,
                description: 'ความมั่นใจ 0.0 ถึง 1.0 ว่าข้อมูลในบริบทตอบคำถามนี้ได้จริง',
              },
              citedSources: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'แหล่งข้อมูลที่ใช้อ้างอิง เช่น clinic:smc, faq:2',
              },
              relatedClinicId: {
                type: Type.STRING,
                nullable: true,
                description: 'id ของคลินิกที่เกี่ยวข้องจากรายการที่ให้ไว้ หรือ null',
              },
              needsHumanHandover: {
                type: Type.BOOLEAN,
                description: 'true หากข้อมูลไม่พอหรือเป็นเคสเฉพาะบุคคลที่ต้องให้เจ้าหน้าที่ช่วย',
              },
              suggestedFollowups: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'คำถามสั้นๆ ถัดไปที่ผู้ใช้อาจอยากกดดู (ไม่เกิน 3 ข้อ)',
              },
            },
            required: ['answer', 'confidence', 'needsHumanHandover'],
          },
        },
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Gemini timeout after ${this.options.timeoutMs}ms`));
        }, this.options.timeoutMs);
      });

      const response = await Promise.race([apiPromise, timeoutPromise]);
      const rawText = response.text?.trim();
      if (!rawText) {
        this.breaker.recordFailure();
        return null;
      }

      const jsonParsed = JSON.parse(rawText);
      const validated = aiOutputSchema.safeParse(jsonParsed);
      if (!validated.success) {
        this.breaker.recordFailure();
        return null;
      }

      this.breaker.recordSuccess();
      const data = validated.data;
      const validClinicId =
        data.relatedClinicId && request.availableClinicIds.includes(data.relatedClinicId)
          ? data.relatedClinicId
          : null;

      return {
        answer: data.answer.trim(),
        confidence: data.confidence,
        citedSources: data.citedSources,
        relatedClinicId: validClinicId,
        needsHumanHandover: data.needsHumanHandover,
        suggestedFollowups: data.suggestedFollowups,
      };
    } catch {
      this.breaker.recordFailure();
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
