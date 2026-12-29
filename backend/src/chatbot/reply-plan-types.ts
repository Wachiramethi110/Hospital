/**
 * @file backend/src/chatbot/reply-plan-types.ts
 * @description โครงสร้างแผนคำตอบกลาง (BotReplyPlan) ที่แยก Logic การตัดสินใจของบอท
 *   ออกจากรูปแบบข้อความ LINE Flex Message ทำให้สามารถทดสอบ (Unit Test) และจำลองแชทได้ง่าย
 */

import type {
  AnnouncementRecord,
  ClinicWithSchedules,
  FaqRecord,
  HolidayRecord,
  HospitalProfile,
  PipelineStage,
} from '../database/database-types.js';
import type { ClinicStatusResult, HospitalSnapshot } from './opening-hours/opening-hours-types.js';
import type { BangkokDateTime } from './thai-time/thai-clock.js';

export type ReplyPlanKind =
  | 'WELCOME'
  | 'EMERGENCY'
  | 'OPEN_NOW'
  | 'CLINIC_DETAIL'
  | 'DAY_OVERVIEW'
  | 'WEEKEND_OVERVIEW'
  | 'CLINICS_MENU'
  | 'HOLIDAYS_LIST'
  | 'FAQ_ANSWER'
  | 'AI_ANSWER'
  | 'CONTACT'
  | 'HANDOVER'
  | 'HUMAN_CHAT_STARTED'
  | 'BOT_RESUMED'
  | 'FEEDBACK_ACK'
  | 'FALLBACK'
  | 'RATE_LIMITED';

export interface QuickReplyChip {
  label: string; // max 20 chars for LINE QuickReply
  type: 'postback' | 'message';
  data?: string;
  text?: string;
}

export interface BotReplyPlan {
  kind: ReplyPlanKind;
  plainText: string;
  profile: HospitalProfile;
  now: BangkokDateTime;
  announcements: AnnouncementRecord[];
  quickReplies: QuickReplyChip[];
  logId?: number;
  emergencyMatched?: string[];
  snapshot?: HospitalSnapshot;
  secondSnapshot?: HospitalSnapshot;
  clinicResult?: ClinicStatusResult;
  clinicsList?: ClinicWithSchedules[];
  holidays?: HolidayRecord[];
  faq?: FaqRecord;
  relatedClinic?: ClinicWithSchedules | null;
  aiConfidence?: number;
  needsHumanHandover?: boolean;
  dateLabelTh?: string;
  feedbackHelpful?: boolean;
  retryAfterSeconds?: number;
}

export interface HybridEngineOutput {
  stage: PipelineStage;
  intent: string;
  confidence: number;
  latencyMs: number;
  isUnanswered: boolean;
  suppressReply: boolean;
  sessionMode: 'BOT' | 'HUMAN';
  logId: number;
  plan: BotReplyPlan;
}
