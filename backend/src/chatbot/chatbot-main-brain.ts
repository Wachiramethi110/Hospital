/**
 * @file backend/src/chatbot/chatbot-main-brain.ts
 * @description สมองหลักของแชทบอทแบบไฮบริด 4 ชั้น (Hybrid Bot Engine):
 *   - Stage 0: ดักจับคำฉุกเฉินทางการแพทย์ (1669) และป้องกันข้อมูลส่วนบุคคล (PDPA Guard)
 *   - Stage 1: คำนวณเวลาเปิด-ปิดจริง, วันหยุดราชการ, ปุ่มเมนู และโหมดพักบอทคุยกับเจ้าหน้าที่
 *   - Stage 2: ค้นหาคำตอบจากคลังความรู้ FAQ 27 หมวดหมู่ (BM25 + คำพ้องภาษาอีสาน)
 *   - Stage 3: เรียก Google Gemini AI โดยยึดเฉพาะข้อมูลโรงพยาบาลจริง + ระบบ Active Learning ([UNKNOWN])
 */

import type { DatabaseContext } from '../database/index.js';
import type { PipelineStage } from '../database/database-types.js';
import type { AiResponder } from './ai-assistant/gemini-ai-helper.js';
import { stripUnknownTag } from './ai-assistant/gemini-ai-helper.js';
import {
  detectEmergency,
  detectPdpaSensitiveData,
} from './safety/emergency-1669-detector.js';
import { SlidingWindowRateLimiter } from './safety/spam-protection.js';
import { formatClinicWeeklySummary, ScheduleEngine } from './opening-hours/opening-hours-calculator.js';
import { KnowledgeIndex } from './faq-search/faq-search-engine.js';
import {
  formatBangkokNowLabel,
  formatThaiDate,
  toBangkokDateTime,
  type BangkokDateTime,
} from './thai-time/thai-clock.js';
import { parsePostbackData, routeTextIntent, type RoutedIntent } from './question-classifier.js';
import type { BotReplyPlan, HybridEngineOutput, QuickReplyChip } from './reply-plan-types.js';
import {
  detectDepartmentTag,
  evaluateAdminLiveAvailability,
  shouldStartGuidedTriage,
  SymptomPrevisitTriageManager,
} from './triage/symptom-previsit-triage.js';

const FAQ_HIGH_CONFIDENCE_SCORE = 3.5;
const AI_MIN_ACCEPTABLE_CONFIDENCE = 0.45;

export interface HandleMessageInput {
  channel: 'line' | 'simulator';
  userId: string;
  text?: string;
  postbackData?: string;
  eventType?: 'message' | 'postback' | 'follow';
  nowOverride?: Date;
  /** เรียกแบบไม่บล็อกทันทีเมื่อคำถามส่งต่อถึง Stage 3 AI เพื่อแสดงสถานะกำลังพิมพ์ใน LINE */
  onAiThinking?: () => void;
}

export class HybridBotEngine {
  public readonly scheduleEngine: ScheduleEngine;
  public readonly knowledgeIndex: KnowledgeIndex;
  public readonly triageManager: SymptomPrevisitTriageManager;
  private readonly rateLimiter: SlidingWindowRateLimiter;

  // แคชข้อมูลพื้นฐานและรายชื่อคลินิกใน RAM (อายุ 3 วินาที) ลดภาระการอ่าน SQLite ซ้ำเมื่อมีแชทเข้าพร้อมกันจำนวนมาก
  private cachedSnapshot: {
    profile: ReturnType<DatabaseContext['settings']['getProfile']>;
    clinics: ReturnType<DatabaseContext['clinics']['listAll']>;
    expiresAt: number;
  } | null = null;

  constructor(
    private readonly db: DatabaseContext,
    private readonly ai: AiResponder,
    options?: { rateLimitPerMin?: number },
  ) {
    this.scheduleEngine = new ScheduleEngine(db);
    this.knowledgeIndex = new KnowledgeIndex(db);
    this.triageManager = new SymptomPrevisitTriageManager();
    this.rateLimiter = new SlidingWindowRateLimiter(options?.rateLimitPerMin ?? 20, 60_000);
  }

  public refreshKnowledgeIndex(): void {
    this.cachedSnapshot = null;
    this.ai.clearCache?.();
    this.knowledgeIndex.rebuild();
  }

  private getHotContext() {
    const nowMs = Date.now();
    if (this.cachedSnapshot && this.cachedSnapshot.expiresAt > nowMs) {
      return this.cachedSnapshot;
    }
    const fresh = {
      profile: this.db.settings.getProfile(),
      clinics: this.db.clinics.listAll(false),
      expiresAt: nowMs + 3000,
    };
    this.cachedSnapshot = fresh;
    return fresh;
  }

  public async handleInput(input: HandleMessageInput): Promise<HybridEngineOutput> {
    const startedAt = performance.now();
    const now = toBangkokDateTime(input.nowOverride ?? new Date());
    const { profile, clinics } = this.getHotContext();

    // Rate limit check for live LINE users (simulator skips or uses high limit)
    if (input.channel === 'line') {
      const rl = this.rateLimiter.check(input.userId);
      if (!rl.allowed) {
        const latencyMs = Math.round(performance.now() - startedAt);
        const plan: BotReplyPlan = {
          kind: 'RATE_LIMITED',
          plainText: `ขออภัยครับ คุณส่งข้อความถี่เกินไป กรุณารอสักครู่ (${rl.retryAfterSeconds} วินาที) แล้วลองใหม่อีกครั้ง หรือหากเป็นเหตุฉุกเฉินโทร ${profile.emergency_phone} ทันทีครับ`,
          profile,
          now,
          announcements: [],
          retryAfterSeconds: rl.retryAfterSeconds,
          quickReplies: this.defaultQuickReplies(),
        };
        return {
          stage: 'FALLBACK',
          intent: 'RATE_LIMITED',
          confidence: 1,
          latencyMs,
          isUnanswered: false,
          suppressReply: false,
          sessionMode: 'BOT',
          logId: 0,
          plan,
        };
      }
    }

    // Handle Follow Event
    if (input.eventType === 'follow') {
      const plan = this.buildWelcomePlan(now, profile);
      return this.finalize(input, 'follow', 'STAGE_1_POSTBACK', 'WELCOME', 1, false, startedAt, plan);
    }

    // Handle Postback Event (Stage 1 deterministic)
    if (input.eventType === 'postback' || input.postbackData) {
      const data = input.postbackData ?? '';
      const routed = parsePostbackData(data, clinics, now, this.db.holidays);
      // หากผู้ใช้กดเมนูอื่นที่ไม่ใช่ขั้นตอนคัดกรอง ให้ล้างเซสชันคัดกรองทันทีเพื่อไม่ให้ติดลูป
      if (
        routed.type !== 'TRIAGE_START' &&
        routed.type !== 'TRIAGE_GROUP' &&
        routed.type !== 'TRIAGE_DURATION' &&
        routed.type !== 'TRIAGE_CANCEL'
      ) {
        this.triageManager.clear(input.userId);
      }
      return this.executeRoutedIntent(input, `[postback] ${data}`, routed, 'STAGE_1_POSTBACK', now, startedAt);
    }

    const queryText = (input.text ?? '').trim();
    if (!queryText) {
      const plan = this.buildWelcomePlan(now, profile);
      return this.finalize(input, '', 'STAGE_1_SCHEDULE', 'WELCOME', 1, false, startedAt, plan);
    }

    const nowMs = (input.nowOverride ?? new Date()).getTime();
    const isHumanMode = this.db.handover.isHumanMode(input.userId, nowMs);

    // STAGE 0: Emergency Red-Flag Safety Guard (<5ms, ALWAYS active even in HUMAN mode!)
    const emergency = detectEmergency(queryText);
    if (emergency.isEmergency) {
      this.triageManager.clear(input.userId);
      this.db.handover.appendMessage(input.userId, 'user', queryText, {
        incrementUnread: input.channel === 'line',
      });
      this.db.handover.updateRoomMeta(input.userId, {
        department_tag: 'อาการป่วย/คัดกรอง',
        priority: 'urgent',
      });
      const plan: BotReplyPlan = {
        kind: 'EMERGENCY',
        plainText: [
          'แจ้งเตือนภาวะฉุกเฉิน',
          `หากมีอาการรุนแรง (${emergency.matchedKeywords.join(', ')}) กรุณาโทร 1669 เรียกรถพยาบาลฉุกเฉินทันที อย่ารอคำตอบในแชท`,
          `ห้องอุบัติเหตุและฉุกเฉิน (ER) ${profile.hospital_name} เปิดให้บริการตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุด`,
          'คำแนะนำระหว่างรอรถพยาบาล: งดให้น้ำหรืออาหารทางปาก และเตรียมบัตรประชาชนพร้อมซองยาประจำตัวผู้ป่วยมาแจ้งแพทย์ห้องฉุกเฉิน',
          `โทรโรงพยาบาล: ${profile.main_phone}`,
        ].join('\n'),
        profile,
        now,
        announcements: [],
        emergencyMatched: emergency.matchedKeywords,
        quickReplies: [
          { label: 'เบอร์โทรและแผนที่', type: 'postback', data: 'action=contact' },
          { label: 'เช็คคลินิกเปิดตอนนี้', type: 'postback', data: 'action=open_now' },
        ],
      };
      return this.finalize(
        input,
        queryText,
        'STAGE_0_EMERGENCY',
        'EMERGENCY_RED_FLAG',
        1.0,
        false,
        startedAt,
        plan,
      );
    }

    // STAGE 0.5: PDPA Public Chat Safety Guard — เตือนทันทีหากผู้ใช้เผลอส่งเลขบัตรประชาชน 13 หลัก หรือเลข HN ในแชทสาธารณะ
    const pdpaCheck = detectPdpaSensitiveData(queryText);
    if (pdpaCheck.hasSensitiveData) {
      this.db.handover.appendMessage(input.userId, 'user', '[ระบบซ่อนข้อความที่มีข้อมูลส่วนบุคคล PDPA]', {
        incrementUnread: input.channel === 'line',
      });
      const plan: BotReplyPlan = {
        kind: 'WELCOME',
        plainText: [
          `คำแนะนำด้านความปลอดภัยข้อมูลส่วนบุคคล (PDPA)`,
          `ระบบตรวจพบข้อมูลที่อาจเป็น "${pdpaCheck.reasonTh}"`,
          `เพื่อความปลอดภัย กรุณาอย่าส่งเลขบัตรประชาชน เลข HN ภาพถ่ายบัตรประชาชน ผลตรวจ หรือข้อมูลสุขภาพเฉพาะบุคคลในห้องแชทสาธารณะ`,
          `- หากต้องการตรวจสอบนัดหมาย ประวัติการรักษา หรือสิทธิเฉพาะบุคคล กรุณาติดต่อหน่วยงานโดยตรง โทร ${profile.main_phone}`,
          `- หากมีอาการฉุกเฉินรุนแรง โทร ${profile.emergency_phone} ทันที`,
        ].join('\n'),
        profile,
        now,
        announcements: [],
        quickReplies: [
          { label: 'เบอร์โทรติดต่อ รพ.', type: 'postback', data: 'action=contact' },
          { label: 'เช็คเปิด-ปิดตอนนี้', type: 'postback', data: 'action=open_now' },
          { label: 'ตารางคลินิก', type: 'postback', data: 'action=clinics_menu' },
        ],
      };
      return this.finalize(
        input,
        '[PDPA_REDACTED]',
        'STAGE_0_EMERGENCY',
        'PDPA_PRIVACY_GUARD',
        1.0,
        false,
        startedAt,
        plan,
      );
    }

    // Check if user is currently in HUMAN staff handover mode
    if (isHumanMode) {
      const routedCheck = routeTextIntent(queryText, clinics, now, this.db.holidays);
      if (routedCheck.type === 'RESUME_BOT') {
        this.db.handover.appendMessage(input.userId, 'user', queryText);
        return this.executeRoutedIntent(
          input,
          queryText,
          routedCheck,
          'STAGE_1_SCHEDULE',
          now,
          startedAt,
        );
      }

      // Silence bot cleanly so hospital staff can reply via chat.line.biz or Admin Live Chat!
      this.db.handover.appendMessage(input.userId, 'user', queryText, { incrementUnread: true });
      this.db.handover.refreshHumanExpiry(input.userId, 120, nowMs);

      const silentPlan: BotReplyPlan = {
        kind: 'HUMAN_CHAT_STARTED',
        plainText: '(บอทหยุดตอบอัตโนมัติชั่วคราว — ข้อความถูกส่งถึงเจ้าหน้าที่แล้ว)',
        profile,
        now,
        announcements: [],
        quickReplies: [],
      };

      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      return {
        stage: 'HUMAN_HANDOVER',
        intent: 'HUMAN_MODE_SILENT',
        confidence: 1,
        latencyMs,
        isUnanswered: false,
        suppressReply: true,
        sessionMode: 'HUMAN',
        logId: 0,
        plan: silentPlan,
      };
    }

    // Record user message for staff visibility & Admin live notification badge + Auto-Tag department
    this.db.handover.appendMessage(input.userId, 'user', queryText, {
      incrementUnread: input.channel === 'line',
    });
    const autoDept = detectDepartmentTag(queryText);
    if (autoDept !== 'ทั่วไป') {
      this.db.handover.updateRoomMeta(input.userId, { department_tag: autoDept });
    }

    // STAGE 1: Deterministic Intent & Real-Time Schedule Engine
    const routed = routeTextIntent(queryText, clinics, now, this.db.holidays);
    if (routed.type !== 'UNROUTED') {
      this.triageManager.clear(input.userId);
      return this.executeRoutedIntent(input, queryText, routed, 'STAGE_1_SCHEDULE', now, startedAt);
    }

    // STAGE 1.5: ตรวจสอบว่ากำลังอยู่ในขั้นตอนคัดกรองอาการ 2–3 ข้อหรือไม่ (หมดอายุใน 10 นาที หรือยกเลิกเมื่อถามเรื่องอื่น)
    if (this.triageManager.getActive(input.userId, nowMs)) {
      const stepReply = this.triageManager.handleStepAnswer({
        userId: input.userId,
        answerType: 'text',
        value: queryText,
        now,
        nowMs,
        clinics,
        profile,
        scheduleEngine: this.scheduleEngine,
      });
      if (stepReply?.handled) {
        if (stepReply.isEmergencyEscalation) {
          this.db.handover.updateRoomMeta(input.userId, {
            department_tag: 'อาการป่วย/คัดกรอง',
            priority: 'urgent',
          });
        }
        const plan: BotReplyPlan = {
          kind: stepReply.isEmergencyEscalation ? 'EMERGENCY' : 'WELCOME',
          plainText: stepReply.plainText,
          profile,
          now,
          announcements: [],
          relatedClinic: stepReply.relatedClinic ?? null,
          quickReplies: stepReply.quickReplies,
        };
        return this.finalize(
          input,
          queryText,
          stepReply.isEmergencyEscalation ? 'STAGE_0_EMERGENCY' : 'STAGE_1_SCHEDULE',
          stepReply.intent,
          1,
          false,
          startedAt,
          plan,
        );
      }
      // ผู้ป่วยเปลี่ยนไปพิมพ์ถามเรื่องอื่น -> ล้างขั้นตอนคัดกรองอัตโนมัติแล้วตอบเรื่องใหม่ต่อทันที
      this.triageManager.clear(input.userId);
    }

    // STAGE 2: High-Confidence Verified FAQ Search (Thai Segmenter + BM25)
    const faqHits = this.knowledgeIndex.searchFaqs(queryText, 5);
    const topFaq = faqHits[0];
    const hasStrongFaqAnchor =
      Boolean(topFaq) &&
      (topFaq!.matchedKeywordCount >= 1 ||
        (topFaq!.questionMatchedTerms >= 3 && topFaq!.score >= 5.5));
    if (topFaq && topFaq.score >= FAQ_HIGH_CONFIDENCE_SCORE && hasStrongFaqAnchor) {
      const relatedClinic = topFaq.faq.related_clinic_id
        ? this.db.clinics.getById(topFaq.faq.related_clinic_id)
        : null;
      const announcements = this.db.knowledge.getActiveAnnouncementsForDate(
        now.date,
        topFaq.faq.related_clinic_id,
      );
      const confidence = Math.min(0.98, 0.72 + (topFaq.score - FAQ_HIGH_CONFIDENCE_SCORE) * 0.05);
      const plan: BotReplyPlan = {
        kind: 'FAQ_ANSWER',
        plainText: `${topFaq.faq.question_th}\n\n${topFaq.faq.answer_th}`,
        profile,
        now,
        announcements,
        faq: topFaq.faq,
        relatedClinic,
        quickReplies: this.faqQuickReplies(relatedClinic?.id ?? null),
      };
      return this.finalize(
        input,
        queryText,
        'STAGE_2_FAQ',
        `FAQ_${topFaq.faq.id}`,
        Number(confidence.toFixed(2)),
        false,
        startedAt,
        plan,
      );
    }

    // STAGE 2.5: เริ่มขั้นตอนคัดกรองอาการเบื้องต้น 2–3 ข้อ (พร้อมเช็กลิสต์เตรียมพบแพทย์) สำหรับคำถามอาการทั่วไป
    if (shouldStartGuidedTriage(queryText)) {
      this.db.handover.updateRoomMeta(input.userId, { department_tag: 'อาการป่วย/คัดกรอง' });
      const triageStart = this.triageManager.start(input.userId, queryText, nowMs);
      const plan: BotReplyPlan = {
        kind: 'WELCOME',
        plainText: triageStart.plainText,
        profile,
        now,
        announcements: [],
        quickReplies: triageStart.quickReplies,
      };
      return this.finalize(
        input,
        queryText,
        'STAGE_1_SCHEDULE',
        triageStart.intent,
        0.95,
        false,
        startedAt,
        plan,
      );
    }

    // STAGE 3: Strictly Grounded Gemini AI Synthesizer (Top 8 Keyword Scoring + Isan Support + [UNKNOWN] Active Learning)
    let aiMarkedUnknown = false;
    let aiCleanFallbackMessage = '';
    if (this.ai.isConfigured()) {
      // แจ้ง LINE ให้ขึ้นจุดกำลังพิมพ์ (• • •) ทันทีแบบไม่หน่วงเวลา เฉพาะคำถามที่ต้องให้ AI ช่วยเรียบเรียง
      input.onAiThinking?.();
      const todaySnapshot = this.scheduleEngine.evaluateHospitalSnapshot(now, now.date, 'NOW');
      const liveSummary = this.buildCompactLiveContext(todaySnapshot, clinics);
      const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
      const annText = announcements
        .map((a) => `- [${a.severity.toUpperCase()}] ${a.title_th}: ${a.body_th} (${a.start_date} ถึง ${a.end_date})`)
        .join('\n');
      const { formattedContextText: faqsContext } =
        this.knowledgeIndex.selectTopGroundedContext(queryText, 8);

      const aiRes = await this.ai.answerGrounded({
        userQuery: queryText,
        nowBangkokLabel: formatBangkokNowLabel(now),
        hospitalProfileText: [
          `ชื่อ: ${profile.hospital_name}`,
          `ที่อยู่: ${profile.address}`,
          `โทรกลาง: ${profile.main_phone} / ${profile.alt_phone}`,
          `คลินิกพิเศษนอกเวลา (SMC): ${profile.smc_phone}`,
          `ฉุกเฉิน: ${profile.emergency_phone}`,
          `เว็บไซต์: ${profile.website}`,
        ].join('\n'),
        liveScheduleSummary: liveSummary,
        activeAnnouncementsText: annText,
        relevantFaqsText: faqsContext,
        availableClinicIds: clinics.map((c) => c.id),
      });

      if (aiRes) {
        const { hasUnknownTag, cleanAnswer } = stripUnknownTag(aiRes.answer);
        const isUnknown = Boolean(
          aiRes.isUnknown ||
            hasUnknownTag ||
            aiRes.confidence < AI_MIN_ACCEPTABLE_CONFIDENCE ||
            aiRes.needsHumanHandover,
        );

        if (!isUnknown && cleanAnswer) {
          const relatedClinic = aiRes.relatedClinicId
            ? this.db.clinics.getById(aiRes.relatedClinicId)
            : null;
          const quickReplies: QuickReplyChip[] = aiRes.suggestedFollowups
            .slice(0, 2)
            .map((q) => ({ label: q.slice(0, 20), type: 'message', text: q }));
          quickReplies.push(...this.defaultQuickReplies().slice(0, 2));

          const plan: BotReplyPlan = {
            kind: 'AI_ANSWER',
            plainText: cleanAnswer,
            profile,
            now,
            announcements,
            relatedClinic,
            aiConfidence: aiRes.confidence,
            needsHumanHandover: false,
            quickReplies,
          };

          return this.finalize(
            input,
            queryText,
            'STAGE_3_AI',
            'AI_GROUNDED_ANSWER',
            Number(aiRes.confidence.toFixed(2)),
            false,
            startedAt,
            plan,
          );
        }

        // AI ติดแท็ก [UNKNOWN] -> ตัดแท็กออกแล้วส่งเข้าขั้นตอนที่ 4 บันทึกลง unanswered_logs แบบไร้ข้อมูลส่วนบุคคล
        aiMarkedUnknown = true;
        aiCleanFallbackMessage = cleanAnswer;
      }
    }

    // SAFE FALLBACK & ACTIVE LEARNING LOOP (บันทึกเฉพาะข้อความคำถามที่ตอบไม่ได้ลง unanswered_logs ตามหลัก PDPA)
    const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
    const nearMatchHint =
      topFaq && topFaq.score >= 1.2
        ? `\n\nหรือคุณอาจหมายถึง: "${topFaq.faq.question_th}"`
        : '';

    const fallbackLead =
      aiMarkedUnknown && aiCleanFallbackMessage
        ? aiCleanFallbackMessage
        : `สวัสดีค่ะ ขอบคุณที่ติดต่อ${profile.hospital_name} ขออภัยที่ระบบยังไม่พบคำตอบที่ตรงกับคำถามนี้โดยตรง`;

    const fallbackText = [
      fallbackLead,
      `สอบถามประชาสัมพันธ์โดยตรง: ${profile.main_phone} (คลินิกนอกเวลา SMC ต่อ 2812)`,
      `ขณะนี้ระบบให้ข้อมูลบริการทั่วไปเท่านั้น กรุณาอย่าส่งเลขบัตรประชาชน HN หรือข้อมูลสุขภาพส่วนบุคคลในห้องแชท หากฉุกเฉินโทร ${profile.emergency_phone}` +
        nearMatchHint,
    ].join('\n\n');

    const fallbackChips: QuickReplyChip[] = [];
    if (topFaq && topFaq.score >= 1.2) {
      fallbackChips.push({
        label: topFaq.faq.question_th.replace(/^\[หมวด\s*\d+\]\s*/u, '').slice(0, 18) + '..',
        type: 'postback',
        data: `action=faq&id=${topFaq.faq.id}`,
      });
    }
    fallbackChips.push(
      { label: 'คุยกับเจ้าหน้าที่', type: 'postback', data: 'action=start_human_chat' },
      { label: 'เช็คเปิด-ปิดตอนนี้', type: 'postback', data: 'action=open_now' },
      { label: 'ตารางคลินิกทั้งหมด', type: 'postback', data: 'action=clinics_menu' },
    );

    const plan: BotReplyPlan = {
      kind: 'FALLBACK',
      plainText: fallbackText,
      profile,
      now,
      announcements,
      faq: topFaq && topFaq.score >= 1.2 ? topFaq.faq : undefined,
      needsHumanHandover: true,
      quickReplies: fallbackChips.slice(0, 4),
    };

    return this.finalize(
      input,
      queryText,
      'FALLBACK',
      aiMarkedUnknown ? 'AI_UNKNOWN_LOGGED' : 'UNANSWERED_FALLBACK',
      0.2,
      true,
      startedAt,
      plan,
    );
  }

  private async executeRoutedIntent(
    input: HandleMessageInput,
    queryLabel: string,
    routed: RoutedIntent,
    stage: PipelineStage,
    now: BangkokDateTime,
    startedAt: number,
  ): Promise<HybridEngineOutput> {
    const { profile, clinics } = this.getHotContext();

    switch (routed.type) {
      case 'WELCOME': {
        const plan = this.buildWelcomePlan(now, profile);
        return this.finalize(input, queryLabel, stage, 'WELCOME', 1, false, startedAt, plan);
      }

      case 'OPEN_NOW': {
        const snapshot = this.scheduleEngine.evaluateHospitalSnapshot(now, now.date, 'NOW');
        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
        const openLines = snapshot.openNow
          .map((r) => `• ${r.clinic.short_name_th}: ${r.reasonTh}`)
          .join('\n');
        const regClosedLines = snapshot.registrationClosedNow
          .map((r) => `• ${r.clinic.short_name_th}: ${r.reasonTh}`)
          .join('\n');

        const textParts = [
          `สถานะ ${profile.hospital_name} ขณะนี้ (${formatBangkokNowLabel(now)})`,
          snapshot.holiday ? `🗓️ วันหยุด: ${snapshot.holiday.name_th}` : '',
          openLines ? `\n🟢 กำลังเปิดให้บริการ (${snapshot.openNow.length} แผนก):\n${openLines}` : '',
          regClosedLines ? `\n🟡 ปิดรับบัตรคิวแล้ว:\n${regClosedLines}` : '',
        ].filter(Boolean);

        const plan: BotReplyPlan = {
          kind: 'OPEN_NOW',
          plainText: textParts.join('\n'),
          profile,
          now,
          announcements,
          snapshot,
          quickReplies: [
            { label: 'ตารางพรุ่งนี้', type: 'postback', data: 'action=day&hint=พรุ่งนี้' },
            { label: 'คลินิกนอกเวลา SMC', type: 'postback', data: 'action=clinic&id=smc' },
            { label: 'ดูคลินิกทั้งหมด', type: 'postback', data: 'action=clinics_menu' },
            { label: 'เบอร์โทรและแผนที่', type: 'postback', data: 'action=contact' },
          ],
        };
        return this.finalize(input, queryLabel, stage, 'CHECK_OPEN_NOW', 1, false, startedAt, plan);
      }

      case 'CLINIC_SCHEDULE': {
        const result = this.scheduleEngine.evaluateClinic(
          routed.clinic,
          now,
          routed.time.targetDate,
          routed.time.mode,
        );
        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(
          routed.time.targetDate,
          routed.clinic.id,
        );
        const weeklySummary = formatClinicWeeklySummary(routed.clinic);

        const lines = [
          `${routed.clinic.name_th}`,
          `ช่วงที่สอบถาม: ${routed.time.labelTh}`,
          `สถานะ: ${result.statusBadgeTh}`,
          `รายละเอียด: ${result.reasonTh}`,
        ];
        if (result.nextOpen) {
          lines.push(
            `รอบเปิดถัดไป: ${result.nextOpen.dateLabelTh} เวลา ${result.nextOpen.open_time}–${result.nextOpen.close_time} น.`,
          );
        }
        if (routed.clinic.building) {
          lines.push(`สถานที่: ${routed.clinic.building}`);
        }
        lines.push(`\nตารางปกติ:\n${weeklySummary}`);

        const plan: BotReplyPlan = {
          kind: 'CLINIC_DETAIL',
          plainText: lines.join('\n'),
          profile,
          now,
          announcements,
          clinicResult: result,
          dateLabelTh: routed.time.labelTh,
          quickReplies: [
            { label: 'เช็คเปิด-ปิดตอนนี้', type: 'postback', data: 'action=open_now' },
            { label: 'ดูตารางพรุ่งนี้', type: 'postback', data: `action=clinic&id=${routed.clinic.id}&day=พรุ่งนี้` },
            { label: 'คลินิกอื่นทั้งหมด', type: 'postback', data: 'action=clinics_menu' },
            { label: 'เบอร์โทร รพ.', type: 'postback', data: 'action=contact' },
          ],
        };
        return this.finalize(
          input,
          queryLabel,
          stage,
          `CLINIC_SCHEDULE:${routed.clinic.id}`,
          1,
          false,
          startedAt,
          plan,
        );
      }

      case 'DAY_OVERVIEW': {
        if (routed.time.mode === 'WEEKEND' && routed.time.secondDate) {
          const satSnap = this.scheduleEngine.evaluateHospitalSnapshot(now, routed.time.targetDate, 'DATE');
          const sunSnap = this.scheduleEngine.evaluateHospitalSnapshot(now, routed.time.secondDate, 'DATE');
          const announcements = this.db.knowledge.getActiveAnnouncementsForDate(routed.time.targetDate);
          const satOpen = satSnap.openNow.map((r) => `• ${r.clinic.short_name_th}: ${r.reasonTh}`).join('\n');
          const sunOpen = sunSnap.openNow.map((r) => `• ${r.clinic.short_name_th}: ${r.reasonTh}`).join('\n');

          const plan: BotReplyPlan = {
            kind: 'WEEKEND_OVERVIEW',
            plainText: [
              `ตารางเปิดให้บริการ ${routed.time.labelTh}`,
              `\nวันเสาร์ (${formatThaiDate(routed.time.targetDate, false)}):\n${satOpen}`,
              `\nวันอาทิตย์ (${formatThaiDate(routed.time.secondDate, false)}):\n${sunOpen}`,
            ].join('\n'),
            profile,
            now,
            announcements,
            snapshot: satSnap,
            secondSnapshot: sunSnap,
            dateLabelTh: routed.time.labelTh,
            quickReplies: [
              { label: 'เปิดตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
              { label: 'รายละเอียด SMC', type: 'postback', data: 'action=clinic&id=smc' },
              { label: 'วันหยุดราชการ', type: 'postback', data: 'action=holidays' },
            ],
          };
          return this.finalize(input, queryLabel, stage, 'WEEKEND_OVERVIEW', 1, false, startedAt, plan);
        }

        const snapshot = this.scheduleEngine.evaluateHospitalSnapshot(
          now,
          routed.time.targetDate,
          routed.time.mode,
        );
        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(routed.time.targetDate);
        const openLines = snapshot.openNow
          .map((r) => `• ${r.clinic.short_name_th}: ${r.reasonTh}`)
          .join('\n');

        const plan: BotReplyPlan = {
          kind: 'DAY_OVERVIEW',
          plainText: [
            `ตารางทำการ ${profile.hospital_name}`,
            `วันที่: ${routed.time.labelTh}`,
            snapshot.holiday ? `🗓️ วันหยุดราชการ: ${snapshot.holiday.name_th}` : '',
            `\n🟢 แผนกที่เปิดให้บริการ (${snapshot.openNow.length} แผนก):\n${openLines}`,
            snapshot.closedNow.length > 0
              ? `\n🔴 ปิดทำการ: ${snapshot.closedNow.map((r) => r.clinic.short_name_th).join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
          profile,
          now,
          announcements,
          snapshot,
          dateLabelTh: routed.time.labelTh,
          quickReplies: [
            { label: 'เปิดตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
            { label: 'คลินิกนอกเวลา SMC', type: 'postback', data: 'action=clinic&id=smc' },
            { label: 'วันหยุดราชการ', type: 'postback', data: 'action=holidays' },
            { label: 'คลินิกทั้งหมด', type: 'postback', data: 'action=clinics_menu' },
          ],
        };
        return this.finalize(input, queryLabel, stage, 'DAY_OVERVIEW', 1, false, startedAt, plan);
      }

      case 'CLINICS_MENU': {
        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
        const plan: BotReplyPlan = {
          kind: 'CLINICS_MENU',
          plainText: `รายชื่อคลินิกและแผนกให้บริการ ${profile.hospital_name}:\n` +
            clinics.map((c) => `• ${c.name_th}`).join('\n'),
          profile,
          now,
          announcements,
          clinicsList: clinics,
          quickReplies: [
            { label: 'เปิดตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
            { label: 'ทันตกรรม', type: 'postback', data: 'action=clinic&id=dental' },
            { label: 'ฝากครรภ์', type: 'postback', data: 'action=clinic&id=anc' },
            { label: 'นอกเวลา SMC', type: 'postback', data: 'action=clinic&id=smc' },
          ],
        };
        return this.finalize(input, queryLabel, stage, 'CLINICS_MENU', 1, false, startedAt, plan);
      }

      case 'HOLIDAYS_LIST': {
        const upcoming = this.db.holidays.listUpcoming(now.date, 8);
        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
        const holidayLines = upcoming
          .map((h) => `• ${formatThaiDate(h.date, true)} — ${h.name_th}`)
          .join('\n');

        const plan: BotReplyPlan = {
          kind: 'HOLIDAYS_LIST',
          plainText: [
            `วันหยุดราชการที่กำลังจะถึง (${profile.hospital_name}):`,
            holidayLines || 'ยังไม่มีข้อมูลวันหยุดที่กำลังจะถึง',
            '\nนโยบายการให้บริการในวันหยุดนักขัตฤกษ์:',
            '• ห้องอุบัติเหตุและฉุกเฉิน (ER): เปิดตลอด 24 ชม. (ฉุกเฉินโทร 1669)',
            '• ตรวจโรคทั่วไปนอกเวลา, จุดลงทะเบียนห้องบัตรนอกเวลา & ห้องยาผู้ป่วยนอก: เปิดช่วงเช้า 08:00–12:00 น.',
            '• OPD ในเวลาราชการ, คลินิกเฉพาะทาง, งานขอสำเนาเวชระเบียน และ SMC: ปิดทำการ (รอหน่วยงานยืนยันตารางพิเศษ)',
          ].join('\n'),
          profile,
          now,
          announcements,
          holidays: upcoming,
          quickReplies: [
            { label: 'เช็คเปิด-ปิดตอนนี้', type: 'postback', data: 'action=open_now' },
            { label: 'ตารางพรุ่งนี้', type: 'postback', data: 'action=day&hint=พรุ่งนี้' },
            { label: 'เบอร์โทร รพ.', type: 'postback', data: 'action=contact' },
          ],
        };
        return this.finalize(input, queryLabel, stage, 'HOLIDAYS_LIST', 1, false, startedAt, plan);
      }

      case 'CONTACT': {
        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
        const plan: BotReplyPlan = {
          kind: 'CONTACT',
          plainText: [
            `ข้อมูลติดต่อ ${profile.hospital_name}`,
            `📍 ที่อยู่: ${profile.address}`,
            `📞 โทรศัพท์กลาง: ${profile.main_phone} / ${profile.alt_phone}`,
            `🌙 คลินิกพิเศษนอกเวลา (SMC): ${profile.smc_phone}`,
            `🚑 ฉุกเฉิน 24 ชม.: ${profile.emergency_phone}`,
            `🌐 เว็บไซต์: ${profile.website}`,
          ].join('\n'),
          profile,
          now,
          announcements,
          quickReplies: [
            { label: 'เปิดตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
            { label: 'ตารางคลินิก', type: 'postback', data: 'action=clinics_menu' },
            { label: 'วันหยุดราชการ', type: 'postback', data: 'action=holidays' },
          ],
        };
        return this.finalize(input, queryLabel, stage, 'CONTACT', 1, false, startedAt, plan);
      }

      case 'HANDOVER': {
        const nowMs = (input.nowOverride ?? new Date()).getTime();
        if (this.db.handover.isHumanMode(input.userId, nowMs)) {
          const plan: BotReplyPlan = {
            kind: 'HUMAN_CHAT_STARTED',
            plainText: [
              `แชทของคุณกำลังเชื่อมต่อกับเจ้าหน้าที่ ${profile.hospital_name} อยู่แล้วครับ`,
              'สามารถพิมพ์ข้อความเพิ่มเติมไว้ได้เลย เจ้าหน้าที่จะเข้ามาตอบกลับโดยตรง หรือกดปุ่มด้านล่างเพื่อกลับไปใช้ระบบตอบอัตโนมัติครับ',
            ].join('\n\n'),
            profile,
            now,
            announcements: [],
            needsHumanHandover: true,
            quickReplies: [
              { label: 'กลับไปใช้บอท', type: 'postback', data: 'action=resume_bot' },
              { label: 'เช็คเปิด-ปิดตอนนี้', type: 'postback', data: 'action=open_now' },
            ],
          };
          return this.finalize(
            input,
            queryLabel,
            'HUMAN_HANDOVER',
            'HUMAN_ALREADY_ACTIVE',
            1,
            false,
            startedAt,
            plan,
          );
        }

        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
        const plan: BotReplyPlan = {
          kind: 'HANDOVER',
          plainText: [
            `ช่องทางฉุกเฉินและติดต่อเจ้าหน้าที่ ${profile.hospital_name}`,
            [
              `- อุบัติเหตุ/ฉุกเฉินวิกฤต 24 ชม.: โทร ${profile.emergency_phone}`,
              `- ประชาสัมพันธ์/สอบถามทั่วไป: ${profile.main_phone} หรือ ${profile.alt_phone}`,
              `- คลินิกพิเศษนอกเวลา (SMC): ${profile.smc_phone}`,
            ].join('\n'),
            'หากต้องการพิมพ์สอบถามเพื่อให้เจ้าหน้าที่มาตอบในแชทนี้โดยตรง กดปุ่ม "คุยกับเจ้าหน้าที่" ด้านล่างได้เลยครับ',
          ].join('\n\n'),
          profile,
          now,
          announcements,
          needsHumanHandover: true,
          quickReplies: [
            { label: 'คุยกับเจ้าหน้าที่', type: 'postback', data: 'action=start_human_chat' },
            { label: 'เช็คเปิด-ปิดตอนนี้', type: 'postback', data: 'action=open_now' },
            { label: 'เบอร์โทรและแผนที่', type: 'postback', data: 'action=contact' },
          ],
        };
        return this.finalize(input, queryLabel, stage, 'HUMAN_HANDOVER_MENU', 1, false, startedAt, plan);
      }

      case 'START_HUMAN_CHAT': {
        const nowMs = (input.nowOverride ?? new Date()).getTime();
        const isPostback = queryLabel.startsWith('[postback]');
        const allSettings = this.db.settings.getAll();
        const liveAvail = evaluateAdminLiveAvailability(allSettings, now, this.db.holidays);

        if (isPostback) {
          this.db.handover.appendMessage(
            input.userId,
            'user',
            'ขอคุยกับเจ้าหน้าที่ในแชทนี้',
            { incrementUnread: input.channel === 'line' },
          );
        }

        // นอกเวลาทำการเจ้าหน้าที่แชทสด: แจ้งเวลาชัดเจน, เปิดรับฝากข้อความไว้ให้เจ้าหน้าที่ช่วงเช้า, และคงโหมดบอทให้ตอบคำถามทั่วไปได้ต่อ
        if (!liveAvail.isOnline) {
          const plan: BotReplyPlan = {
            kind: 'HANDOVER',
            plainText: [
              `ขณะนี้นอกเวลาทำการของเจ้าหน้าที่แชทสด ${profile.hospital_name}`,
              `${liveAvail.reasonTh}`,
              `เวลาทำการเจ้าหน้าที่แชทสด: ${liveAvail.hoursLabelTh}`,
              [
                'ช่องทางติดต่อเร่งด่วนนอกเวลา:',
                `- อุบัติเหตุ/ฉุกเฉิน 24 ชม.: โทร ${profile.emergency_phone}`,
                `- คลินิกพิเศษนอกเวลา (SMC): โทร ${profile.smc_phone}`,
                `- ประชาสัมพันธ์โรงพยาบาล: โทร ${profile.main_phone}`,
              ].join('\n'),
              'คุณสามารถพิมพ์คำถามหรือรายละเอียดฝากไว้ได้ หรือยังสามารถสอบถามเวลาเปิด-ปิด ตารางคลินิก และคัดกรองอาการเบื้องต้นกับระบบอัตโนมัติได้ตลอด 24 ชม. ครับ',
            ].join('\n\n'),
            profile,
            now,
            announcements: [],
            needsHumanHandover: false,
            quickReplies: [
              { label: 'คัดกรองอาการเบื้องต้น', type: 'postback', data: 'action=triage_start' },
              { label: 'เปิดอยู่ตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
              { label: 'คลินิกนอกเวลา SMC', type: 'postback', data: 'action=clinic&id=smc' },
              { label: 'เบอร์โทรและแผนที่', type: 'postback', data: 'action=contact' },
            ],
          };
          return this.finalize(
            input,
            queryLabel,
            'STAGE_1_SCHEDULE',
            'HUMAN_AFTER_HOURS_NOTICE',
            1,
            false,
            startedAt,
            plan,
          );
        }

        this.db.handover.setMode(input.userId, 'HUMAN', {
          reason: isPostback ? 'ผู้ใช้กดปุ่มขอคุยกับเจ้าหน้าที่' : queryLabel,
          ttlMinutes: 120,
          nowMs,
        });

        const plan: BotReplyPlan = {
          kind: 'HUMAN_CHAT_STARTED',
          plainText: [
            `เชื่อมต่อคิวเจ้าหน้าที่ ${profile.hospital_name} เรียบร้อยแล้วครับ`,
            'กรุณาพิมพ์คำถามหรือรายละเอียดทิ้งไว้ได้เลย ระบบตอบอัตโนมัติจะพักชั่วคราวเพื่อให้เจ้าหน้าที่มาตอบคุณโดยตรงครับ',
            `กรณีเร่งด่วน โทร ${profile.main_phone} หรือฉุกเฉินโทร ${profile.emergency_phone}`,
          ].join('\n\n'),
          profile,
          now,
          announcements: [],
          needsHumanHandover: true,
          quickReplies: [
            { label: 'กลับไปใช้บอท', type: 'postback', data: 'action=resume_bot' },
            { label: 'เช็คเปิด-ปิดตอนนี้', type: 'postback', data: 'action=open_now' },
          ],
        };
        return this.finalize(input, queryLabel, 'HUMAN_HANDOVER', 'START_HUMAN_CHAT', 1, false, startedAt, plan);
      }

      case 'TRIAGE_START': {
        const nowMs = (input.nowOverride ?? new Date()).getTime();
        const symptom = routed.symptomText || 'อาการป่วยทั่วไป';
        this.db.handover.updateRoomMeta(input.userId, { department_tag: 'อาการป่วย/คัดกรอง' });
        const step = this.triageManager.start(input.userId, symptom, nowMs);
        const plan: BotReplyPlan = {
          kind: 'WELCOME',
          plainText: step.plainText,
          profile,
          now,
          announcements: [],
          quickReplies: step.quickReplies,
        };
        return this.finalize(input, queryLabel, stage, step.intent, 1, false, startedAt, plan);
      }

      case 'TRIAGE_GROUP':
      case 'TRIAGE_DURATION': {
        const nowMs = (input.nowOverride ?? new Date()).getTime();
        const step = this.triageManager.handleStepAnswer({
          userId: input.userId,
          answerType: routed.type === 'TRIAGE_GROUP' ? 'group' : 'duration',
          value: routed.value,
          now,
          nowMs,
          clinics,
          profile,
          scheduleEngine: this.scheduleEngine,
        });
        if (!step) {
          const restarted = this.triageManager.start(input.userId, 'อาการป่วยทั่วไป', nowMs);
          const plan: BotReplyPlan = {
            kind: 'WELCOME',
            plainText: restarted.plainText,
            profile,
            now,
            announcements: [],
            quickReplies: restarted.quickReplies,
          };
          return this.finalize(input, queryLabel, stage, restarted.intent, 1, false, startedAt, plan);
        }
        if (step.isEmergencyEscalation) {
          this.db.handover.updateRoomMeta(input.userId, {
            department_tag: 'อาการป่วย/คัดกรอง',
            priority: 'urgent',
          });
        }
        const plan: BotReplyPlan = {
          kind: step.isEmergencyEscalation ? 'EMERGENCY' : 'WELCOME',
          plainText: step.plainText,
          profile,
          now,
          announcements: [],
          relatedClinic: step.relatedClinic ?? null,
          quickReplies: step.quickReplies,
        };
        return this.finalize(
          input,
          queryLabel,
          step.isEmergencyEscalation ? 'STAGE_0_EMERGENCY' : stage,
          step.intent,
          1,
          false,
          startedAt,
          plan,
        );
      }

      case 'TRIAGE_CANCEL': {
        this.triageManager.clear(input.userId);
        const plan: BotReplyPlan = {
          kind: 'WELCOME',
          plainText: 'ยกเลิกขั้นตอนคัดกรองแล้วครับ สามารถพิมพ์สอบถามเวลาเปิด-ปิดหรือบริการอื่นๆ ได้ทันทีครับ',
          profile,
          now,
          announcements: [],
          quickReplies: this.defaultQuickReplies(),
        };
        return this.finalize(input, queryLabel, stage, 'TRIAGE_CANCELLED', 1, false, startedAt, plan);
      }

      case 'RESUME_BOT': {
        const nowMs = (input.nowOverride ?? new Date()).getTime();
        this.db.handover.setMode(input.userId, 'BOT', {
          reason: 'ผู้ใช้สลับกลับไปใช้บอทอัตโนมัติ',
          nowMs,
        });
        const plan: BotReplyPlan = {
          kind: 'BOT_RESUMED',
          plainText: `เปิดใช้งานระบบตอบอัตโนมัติ ${profile.hospital_name} เรียบร้อยแล้วครับ สามารถเลือกเมนูหรือพิมพ์สอบถามเวลาเปิด-ปิดและข้อมูลคลินิกได้ทันทีครับ`,
          profile,
          now,
          announcements: [],
          quickReplies: this.defaultQuickReplies(),
        };
        return this.finalize(input, queryLabel, 'STAGE_1_POSTBACK', 'RESUME_BOT', 1, false, startedAt, plan);
      }

      case 'FAQ_BY_ID': {
        const faq = this.db.knowledge.getFaqById(routed.faqId);
        if (!faq) {
          const plan = this.buildWelcomePlan(now, profile);
          return this.finalize(input, queryLabel, stage, 'WELCOME', 1, false, startedAt, plan);
        }
        const relatedClinic = faq.related_clinic_id
          ? this.db.clinics.getById(faq.related_clinic_id)
          : null;
        const announcements = this.db.knowledge.getActiveAnnouncementsForDate(
          now.date,
          faq.related_clinic_id,
        );
        const plan: BotReplyPlan = {
          kind: 'FAQ_ANSWER',
          plainText: `${faq.question_th}\n\n${faq.answer_th}`,
          profile,
          now,
          announcements,
          faq,
          relatedClinic,
          quickReplies: this.faqQuickReplies(relatedClinic?.id ?? null),
        };
        return this.finalize(input, queryLabel, stage, `FAQ_${faq.id}`, 1, false, startedAt, plan);
      }

      case 'FEEDBACK': {
        this.db.analytics.recordFeedback(routed.logId, routed.helpful);
        const plan: BotReplyPlan = {
          kind: 'FEEDBACK_ACK',
          plainText: routed.helpful
            ? 'ขอบคุณสำหรับความคิดเห็นครับ ยินดีที่ได้ช่วยเหลือ หากต้องการสอบถามเพิ่มเติมพิมพ์ถามได้ตลอดเวลาครับ'
            : `ขอบคุณที่แจ้งให้ทราบครับ ทางทีมงานจะนำไปปรับปรุงคำตอบให้ดียิ่งขึ้น หากต้องการความช่วยเหลือเร่งด่วนสามารถโทร ${profile.main_phone} ได้เลยครับ`,
          profile,
          now,
          announcements: [],
          feedbackHelpful: routed.helpful,
          quickReplies: this.defaultQuickReplies(),
        };
        return this.finalize(
          input,
          queryLabel,
          'STAGE_1_POSTBACK',
          routed.helpful ? 'FEEDBACK_YES' : 'FEEDBACK_NO',
          1,
          false,
          startedAt,
          plan,
        );
      }

      default: {
        const plan = this.buildWelcomePlan(now, profile);
        return this.finalize(input, queryLabel, stage, 'WELCOME', 1, false, startedAt, plan);
      }
    }
  }

  private buildWelcomePlan(now: BangkokDateTime, profile: ReturnType<DatabaseContext['settings']['getProfile']>): BotReplyPlan {
    const announcements = this.db.knowledge.getActiveAnnouncementsForDate(now.date);
    return {
      kind: 'WELCOME',
      plainText: [
        `สวัสดีค่ะ ยินดีต้อนรับสู่ ${profile.hospital_name}`,
        [
          'สามารถเลือกหัวข้อจากเมนู หรือพิมพ์คำถามเกี่ยวกับบริการโรงพยาบาลได้เลยค่ะ เช่น',
          '- เวลาเปิดบริการ วันหยุด และตารางคลินิกเฉพาะทาง',
          '- นัดหมาย เลื่อนนัด ห้องบัตร สิทธิรักษา ใบส่งตัว และการเงิน',
          '- ห้องยา ห้องแล็บ เอกซเรย์ ตรวจสุขภาพ ใบรับรองแพทย์ และหมอพร้อม',
        ].join('\n'),
        `เพื่อความปลอดภัยข้อมูลส่วนบุคคล กรุณาอย่าส่งเลขบัตรประชาชน HN ภาพถ่ายบัตร หรือข้อมูลสุขภาพเฉพาะบุคคลในห้องแชท หากมีอาการฉุกเฉินโทร ${profile.emergency_phone} ทันที`,
      ].join('\n\n'),
      profile,
      now,
      announcements,
      quickReplies: this.defaultQuickReplies(),
    };
  }

  private defaultQuickReplies(): QuickReplyChip[] {
    return [
      { label: 'เปิดอยู่ตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
      { label: 'คัดกรองอาการเบื้องต้น', type: 'postback', data: 'action=triage_start' },
      { label: 'คลินิกนอกเวลา SMC', type: 'postback', data: 'action=clinic&id=smc' },
      { label: 'วันหยุดราชการ', type: 'postback', data: 'action=holidays' },
    ];
  }

  private faqQuickReplies(relatedClinicId: string | null): QuickReplyChip[] {
    const chips: QuickReplyChip[] = [];
    if (relatedClinicId) {
      chips.push({
        label: 'เช็คเวลาคลินิกนี้',
        type: 'postback',
        data: `action=clinic&id=${relatedClinicId}`,
      });
    }
    chips.push(
      { label: 'เปิดตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
      { label: 'เบอร์โทรและแผนที่', type: 'postback', data: 'action=contact' },
    );
    return chips;
  }

  private buildCompactLiveContext(
    snapshot: ReturnType<ScheduleEngine['evaluateHospitalSnapshot']>,
    clinics: ReturnType<DatabaseContext['clinics']['listAll']>,
  ): string {
    const lines = [
      `วันนี้ (${formatThaiDate(snapshot.nowDate, true)}) เวลา ${snapshot.nowTime} น.` +
        (snapshot.holiday ? ` — วันหยุดราชการ: ${snapshot.holiday.name_th}` : ''),
    ];
    for (const r of snapshot.results) {
      const clinicObj = clinics.find((c) => c.id === r.clinic.id);
      const weekly = clinicObj ? formatClinicWeeklySummary(clinicObj).replace(/\n/g, ' | ') : '';
      lines.push(
        `- [${r.clinic.id}] ${r.clinic.name_th}: สถานะตอนนี้=${r.statusBadgeTh} (${r.reasonTh}) | สถานที่=${r.clinic.building || '-'} | โทร=${r.clinic.direct_phone || r.clinic.phone_ext || '-'} | ตาราง=${weekly}`,
      );
    }
    return lines.join('\n');
  }

  private finalize(
    input: HandleMessageInput,
    queryText: string,
    stage: PipelineStage,
    intent: string,
    confidence: number,
    isUnanswered: boolean,
    startedAt: number,
    plan: BotReplyPlan,
  ): HybridEngineOutput {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    let logId = 0;

    // Avoid logging feedback acks as separate unanswered/query entries
    if (intent !== 'FEEDBACK_YES' && intent !== 'FEEDBACK_NO') {
      logId = this.db.analytics.logInteraction({
        channel: input.channel,
        userId: input.userId,
        queryText,
        stageUsed: stage,
        intent,
        confidence,
        latencyMs,
        isUnanswered,
      });
      plan.logId = logId;
    }

    // Store bot reply in chat history for staff visibility (skip simulator noise? keep for debug/tests too)
    if (plan.plainText) {
      this.db.handover.appendMessage(input.userId, 'bot', plan.plainText);
    }

    const sessionMode = this.db.handover.isHumanMode(
      input.userId,
      (input.nowOverride ?? new Date()).getTime(),
    )
      ? 'HUMAN'
      : 'BOT';

    return {
      stage,
      intent,
      confidence,
      latencyMs,
      isUnanswered,
      suppressReply: false,
      sessionMode,
      logId,
      plan,
    };
  }
}
