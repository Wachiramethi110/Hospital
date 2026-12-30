/**
 * @file backend/src/chatbot/ai-assistant/gemini-ai-helper.ts
 * @description ตัวเชื่อมต่อ Google Gemini AI (Knowledge Grounding + รองรับภาษาอีสาน + Active Learning)
 *   - บังคับให้ AI ตอบเฉพาะข้อมูลจริงของโรงพยาบาลที่ส่งไปเท่านั้น (temperature = 0.1)
 *   - ห้ามวินิจฉัยโรคหรือเดาเบอร์โทร/เวลาทำการเอง แต่ช่วยแนะนำคลินิกและสิ่งที่ต้องเตรียมไปพบแพทย์
 *   - หากไม่มีข้อมูลในบริบท จะติดแท็ก [UNKNOWN] นำหน้าเพื่อนำไปบันทึกเข้าตาราง unanswered_logs
 *   - มีระบบสลับโมเดลสำรองอัตโนมัติ (Fallback Chain) และ Circuit Breaker ป้องกันระบบล่ม
 */

import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';
import { CircuitBreaker, type CircuitBreakerSnapshot } from './ai-error-shield.js';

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
  isUnknown?: boolean;
  confidence: number;
  citedSources: string[];
  relatedClinicId: string | null;
  needsHumanHandover: boolean;
  suggestedFollowups: string[];
  modelUsed?: string;
}

export interface AiResponder {
  isConfigured(): boolean;
  getActiveModel?(): string;
  getCircuitStatus(): CircuitBreakerSnapshot;
  answerGrounded(request: GroundedAiRequest): Promise<GroundedAiResponse | null>;
}

const UNKNOWN_TAG_REGEX = /^\s*\[UNKNOWN\]\s*/i;
const UNKNOWN_ANYWHERE_REGEX = /\[UNKNOWN\]/i;

/**
 * ตรวจจับและตัดแท็ก [UNKNOWN] ออกจากข้อความคำตอบของ AI ก่อนส่งกลับหาผู้ป่วยทาง LINE เสมอ
 */
export function stripUnknownTag(rawAnswer: string): {
  hasUnknownTag: boolean;
  cleanAnswer: string;
} {
  const hasUnknownTag = UNKNOWN_ANYWHERE_REGEX.test(rawAnswer);
  const cleanAnswer = rawAnswer
    .replace(UNKNOWN_TAG_REGEX, '')
    .replace(/\[UNKNOWN\]/gi, '')
    .trim();
  return { hasUnknownTag, cleanAnswer };
}

const aiOutputSchema = z.object({
  answer: z.string().min(1).max(1600),
  isUnknown: z.boolean().optional().default(false),
  confidence: z.number().min(0).max(1),
  citedSources: z.array(z.string()).default([]),
  relatedClinicId: z.string().nullable().default(null),
  needsHumanHandover: z.boolean().default(false),
  suggestedFollowups: z.array(z.string().max(40)).max(3).default([]),
});

const SYSTEM_INSTRUCTION = `คุณคือ "ผู้ช่วยอัจฉริยะ โรงพยาบาลกาฬสินธุ์" บน LINE Official Account ทำหน้าที่ให้ข้อมูลบริการโรงพยาบาลและช่วยคัดกรองเตรียมความพร้อมผู้ป่วยก่อนเข้าพบแพทย์

กฎเหล็กที่ต้องปฏิบัติตามอย่างเคร่งครัด:
1. [Knowledge Grounding เท่านั้น] ตอบโดยอ้างอิงเฉพาะข้อมูลจริงที่ส่งให้ใน [ข้อมูลโรงพยาบาล] [สถานะคลินิกแบบเรียลไทม์] [ประกาศ] และ [คลังคำถาม-คำตอบที่คัดกรองมา] เท่านั้น ห้ามเดาเวลาทำการ เบอร์โทร ชื่อแพทย์ ราคาค่ายา หรือสิทธิการรักษาขึ้นมาเองโดยเด็ดขาด
2. [รองรับภาษาพูดและภาษาอีสาน] เข้าใจคำถามภาษาพูดและภาษาถิ่นอีสานของชาวกาฬสินธุ์ได้เป็นอย่างดี (เช่น ปวดแข่ว=ปวดฟัน, ปวดแอว=ปวดหลัง/เอว, เจ็บเอิก=เจ็บหน้าอก, แม่มาน=ตั้งครรภ์, หมาขบ=สุนัขกัด, ยาเบิด=ยาหมด, อดข้าว=งดอาหาร, มื้ออื่น=พรุ่งนี้, จักโมง=กี่โมง, อยู่ไส=อยู่ที่ไหน) และตอบกลับด้วยภาษาไทยที่สุภาพ อบอุ่น เข้าใจง่าย กระชับ อ่านสบายตาบนจอมือถือ
3. [ห้ามวินิจฉัยโรค แต่ช่วยอำนวยความสะดวกแพทย์] ห้ามวินิจฉัยว่าเป็นโรคใดและห้ามสั่งยาหรือแนะนำขนาดยาเด็ดขาด แต่หากผู้ป่วยปรึกษาอาการทั่วไปที่ไม่ฉุกเฉิน ให้ช่วยลดภาระหน้าห้องตรวจของแพทย์โดย:
   - แนะนำคลินิก/แผนกที่ควรเข้ารับการตรวจ พร้อมวัน-เวลาเปิดให้บริการตามข้อมูลจริงของ รพ.กาฬสินธุ์
   - แนะนำ "สิ่งที่ควรเตรียมมาแจ้งแพทย์" สั้นๆ เช่น บัตรประชาชน, ซองยาเดิมหรือรายการยาที่ทานอยู่ทั้งหมด, ประวัติการแพ้ยา และจดบันทึกระยะเวลา/อาการสำคัญ เพื่อให้แพทย์ตรวจรักษาได้รวดเร็วและแม่นยำขึ้น
   - หากมีสัญญาณอันตรายฉุกเฉิน ให้แนะนำโทร 1669 หรือไปห้องอุบัติเหตุและฉุกเฉิน (ER) รพ.กาฬสินธุ์ (เปิด 24 ชม.) ทันที
4. [กฎแท็ก [UNKNOWN] สำหรับระบบ Active Learning] หากคำถามอยู่นอกเหนือข้อมูลที่ส่งให้ หรือไม่มีข้อมูลในบริบทเพียงพอที่จะตอบได้อย่างถูกต้องมั่นใจ:
   - บังคับให้ใส่แท็ก "[UNKNOWN] " นำหน้าข้อความในฟิลด์ answer เสมอ (เช่น "[UNKNOWN] ขออภัยค่ะ ระบบยังไม่มีข้อมูลส่วนนี้โดยตรง แนะนำติดต่อสอบถามประชาสัมพันธ์ รพ.กาฬสินธุ์ โทร 043-810299 ในวันและเวลาราชการค่ะ")
   - ตั้งค่า isUnknown = true, confidence < 0.40 และ needsHumanHandover = true
5. [คุ้มครองข้อมูลส่วนบุคคล PDPA] ห้ามขอให้ผู้ป่วยพิมพ์เลขบัตรประชาชน เลข HN หรือส่งภาพผลตรวจในห้องแชทสาธารณะ
6. คืนผลลัพธ์เป็น JSON ตาม Schema ที่กำหนดเท่านั้น`;

export class GeminiGroundedService implements AiResponder {
  private readonly client: GoogleGenAI | null;
  private readonly breaker: CircuitBreaker;
  private readonly modelChain: string[];
  private activeModel: string;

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

    // รองรับทั้งคีย์ที่เปิดใช้ gemini-2.5-flash และคีย์รุ่นใหม่ที่ Google ย้ายไป gemini-3.5-flash-lite อัตโนมัติโดยไม่ล่ม
    const candidates = [
      options.model.trim() || 'gemini-2.5-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-flash-latest',
    ];
    this.modelChain = [...new Set(candidates)];
    this.activeModel = this.modelChain[0]!;
  }

  public isConfigured(): boolean {
    return this.client !== null;
  }

  public getActiveModel(): string {
    return this.activeModel;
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
      '[ข้อมูลโรงพยาบาลกาฬสินธุ์]',
      request.hospitalProfileText,
      '',
      '[สถานะคลินิกและเวลาทำการแบบเรียลไทม์]',
      request.liveScheduleSummary,
      '',
      '[ประกาศโรงพยาบาลที่มีผลตอนนี้]',
      request.activeAnnouncementsText || 'ไม่มีประกาศพิเศษ',
      '',
      '[คลังคำถาม-คำตอบที่คัดกรองด้วย Keyword Scoring (Top 5–10)]',
      request.relevantFaqsText || 'ไม่พบ FAQ ที่ตรงโดยตรง',
      '',
      `รหัสคลินิกที่ใช้ได้สำหรับ relatedClinicId: ${request.availableClinicIds.join(', ')}`,
      '',
      `ข้อความจากผู้ป่วย: "${request.userQuery}"`,
    ].join('\n');

    // เรียงลำดับลองโมเดลที่ใช้งานสำเร็จล่าสุดขึ้นก่อน หากติด 404 (โมเดลถูกปลดสำหรับคีย์ใหม่) จะสลับไปโมเดลถัดไปทันที
    const orderedModels = [
      this.activeModel,
      ...this.modelChain.filter((m) => m !== this.activeModel),
    ];

    for (const candidateModel of orderedModels) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const apiPromise = this.client.models.generateContent({
          model: candidateModel,
          contents: userPrompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            temperature: 0.1,
            maxOutputTokens: 700,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                answer: {
                  type: Type.STRING,
                  description:
                    'คำตอบภาษาไทยสุภาพ กระชับ อ้างอิงบริบทเท่านั้น (หากไม่มีข้อมูลในบริบทต้องขึ้นต้นด้วย "[UNKNOWN] ")',
                },
                isUnknown: {
                  type: Type.BOOLEAN,
                  description: 'true หากไม่มีข้อมูลในบริบทและต้องบันทึกเข้า Active Learning',
                },
                confidence: {
                  type: Type.NUMBER,
                  description: 'ความมั่นใจ 0.0 ถึง 1.0 ว่าข้อมูลในบริบทตอบคำถามนี้ได้จริง',
                },
                citedSources: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'แหล่งข้อมูลที่ใช้อ้างอิง เช่น clinic:medicine, faq:10',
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
              required: ['answer', 'isUnknown', 'confidence', 'needsHumanHandover'],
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

        // จดจำโมเดลที่เรียกสำเร็จไว้ใช้งานในครั้งถัดไปโดยไม่ต้องเสียเวลาลองซ้ำ
        this.activeModel = candidateModel;
        this.breaker.recordSuccess();

        const data = validated.data;
        const { hasUnknownTag, cleanAnswer } = stripUnknownTag(data.answer);
        const detectedUnknown = Boolean(data.isUnknown || hasUnknownTag);

        const validClinicId =
          data.relatedClinicId && request.availableClinicIds.includes(data.relatedClinicId)
            ? data.relatedClinicId
            : null;

        return {
          answer:
            cleanAnswer ||
            'ขออภัยค่ะ ระบบยังไม่มีข้อมูลส่วนนี้โดยตรง แนะนำติดต่อสอบถามประชาสัมพันธ์ รพ.กาฬสินธุ์ โทร 043-810299 ค่ะ',
          isUnknown: detectedUnknown,
          confidence: detectedUnknown ? Math.min(data.confidence, 0.25) : data.confidence,
          citedSources: data.citedSources,
          relatedClinicId: validClinicId,
          needsHumanHandover: detectedUnknown ? true : data.needsHumanHandover,
          suggestedFollowups: data.suggestedFollowups,
          modelUsed: candidateModel,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const status = (err as { status?: number } | undefined)?.status;
        const isModelUnavailable =
          status === 404 || /no longer available|not found|not supported/i.test(msg);

        if (isModelUnavailable && candidateModel !== orderedModels[orderedModels.length - 1]) {
          // โมเดลชื่อนี้ถูกปิดสำหรับคีย์ใหม่ -> ลองโมเดลสำรองตัวถัดไปทันทีโดยไม่นับเป็นความล้มเหลวของระบบ
          continue;
        }

        this.breaker.recordFailure();
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    return null;
  }
}
