import type {
  AnnouncementRecord,
  ClinicWithSchedules,
  FaqRecord,
  HolidayRecord,
  HospitalProfile,
  PipelineStage,
} from '../../db/types.js';
import type { ClinicStatusResult, HospitalSnapshot } from '../schedule/schedule.types.js';
import type { BangkokDateTime } from '../time/bangkok-clock.js';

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
  // Payload fields populated based on `kind`
  emergencyMatched?: string[];
  snapshot?: HospitalSnapshot;
  secondSnapshot?: HospitalSnapshot; // for WEEKEND_OVERVIEW (Sunday)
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
