/**
 * @file frontend/src/helpers/data-types.ts
 * @description นิยาม TypeScript Interfaces ทั้งหมดของฝั่ง Frontend (Next.js 15)
 *   ให้ตรงกับ Payload จาก Backend Controllers ทุกเส้นทาง
 */

export type ClinicCategory = 'emergency' | 'general' | 'smc' | 'specialty' | 'support';
export type HolidayPolicy = 'closed' | 'open_24h' | 'weekend_hours' | 'custom';

export interface ClinicSchedule {
  id?: number;
  clinic_id?: string;
  day_of_week: number;
  session_label: string;
  open_time: string;
  close_time: string;
  last_reg_time: string | null;
  is_closed: boolean;
}

export interface Clinic {
  id: string;
  code: string;
  name_th: string;
  short_name_th: string;
  category: ClinicCategory;
  aliases: string[];
  building: string;
  phone_ext: string;
  direct_phone: string;
  is_24h: boolean;
  holiday_policy: HolidayPolicy;
  notes_th: string;
  verified: boolean;
  is_active: boolean;
  sort_order: number;
  updated_at?: string;
  schedules: ClinicSchedule[];
}

export interface ClinicStatusResult {
  clinic: Clinic;
  targetDate: string;
  status: 'OPEN_24H' | 'OPEN' | 'OPEN_ON_DATE' | 'REGISTRATION_CLOSED' | 'CLOSED';
  statusBadgeTh: string;
  reasonTh: string;
  nextOpen: {
    date: string;
    dateLabelTh: string;
    open_time: string;
    close_time: string;
    session_label: string;
  } | null;
}

export interface RuntimeStatus {
  supervisorActive: boolean;
  supervisorPid: number | null;
  startedAt: string | null;
  tunnelMode: 'named' | 'quick' | 'manual';
  publicUrl: string | null;
  webhookUrl: string | null;
  webhookVerified: boolean;
  lastWebhookSyncAt: string | null;
  lastHealthCheckAt: string | null;
  botRestarts: number;
  tunnelRestarts: number;
  autostartInstalled: boolean;
  lastError: string | null;
}

export interface InteractionLog {
  id: number;
  channel: 'line' | 'simulator';
  user_hash: string;
  query_text: string;
  stage_used: string;
  intent: string;
  confidence: number;
  latency_ms: number;
  is_unanswered: boolean;
  helpful: boolean | null;
  created_at: string;
  occurrence_count?: number;
}

export interface OverviewResponse {
  bangkokNow: { date: string; time: string; iso: string };
  hospitalProfile: Record<string, string>;
  runtimeStatus: RuntimeStatus;
  status: {
    lineConfigured: boolean;
    aiConfigured: boolean;
    aiCircuitBreaker: { state: string; failureCount: number };
  };
  counts: {
    clinicsTotal: number;
    clinicsUnverified: number;
    faqsTotal: number;
    faqsUnverified: number;
    openNowCount: number;
    regClosedNowCount: number;
    closedNowCount: number;
    waitingHumanCount: number;
    totalUnreadCount: number;
  };
  liveSnapshot: {
    results: ClinicStatusResult[];
    openNow: ClinicStatusResult[];
    registrationClosedNow: ClinicStatusResult[];
    closedNow: ClinicStatusResult[];
  };
  analytics: {
    total_interactions: number;
    last_24h_interactions: number;
    unanswered_pending: number;
    helpful_yes: number;
    helpful_no: number;
    avg_latency_ms: number;
    by_stage: Record<string, number>;
  };
  recentLogs: InteractionLog[];
}

export interface Holiday {
  date: string;
  name_th: string;
  is_official_holiday: boolean;
  notes_th: string;
}

export interface ScheduleOverride {
  id: number;
  clinic_id: string | null;
  date: string;
  is_closed: boolean;
  open_time: string | null;
  close_time: string | null;
  last_reg_time: string | null;
  reason_th: string;
}

export interface Announcement {
  id: number;
  title_th: string;
  body_th: string;
  severity: 'info' | 'warning' | 'urgent';
  clinic_id: string | null;
  start_date: string;
  end_date: string;
  is_active: boolean;
}

export type FaqCategory =
  | 'general'
  | 'hours'
  | 'appointments'
  | 'rights'
  | 'pharmacy_lab'
  | 'clinical'
  | 'documents'
  | 'visiting'
  | 'location'
  | 'contact';

export interface Faq {
  id: number;
  category: FaqCategory;
  question_th: string;
  keywords: string[];
  answer_th: string;
  related_clinic_id: string | null;
  verified: boolean;
  is_active: boolean;
}

export interface ConcurrencyStats {
  maxConcurrency: number;
  activeWorkers: number;
  queuedEvents: number;
  totalProcessed: number;
  totalErrors: number;
  peakConcurrency: number;
  avgProcessMs: number;
}

export type ChatPriority = 'normal' | 'urgent';
export type ChatDepartmentTag =
  | 'นัดหมาย'
  | 'ห้องบัตร'
  | 'สิทธิ/ใบส่งตัว'
  | 'ห้องยา/แล็บ'
  | 'ทันตกรรม'
  | 'ฝากครรภ์/เด็ก'
  | 'อาการป่วย/คัดกรอง'
  | 'ทั่วไป';

export interface LiveAvailabilityStatus {
  isOnline: boolean;
  mode: 'auto' | 'online' | 'offline';
  hoursLabelTh: string;
  reasonTh: string;
}

export interface ChatSession {
  user_id: string;
  display_name: string;
  picture_url: string;
  mode: 'BOT' | 'HUMAN';
  reason: string;
  department_tag: ChatDepartmentTag;
  priority: ChatPriority;
  assigned_to: string;
  assigned_at: string | null;
  requested_at: string | null;
  expires_at: string | null;
  unread_count: number;
  last_message: string;
  last_message_at: string;
}

export interface ChatMessage {
  id: number;
  user_id: string;
  sender: 'user' | 'bot' | 'staff';
  message_text: string;
  created_at: string;
}

export interface StaffTemplate {
  id: string;
  label: string;
  text: string;
}

export interface DatabaseStats {
  dbPath: string;
  journalMode: string;
  fileSizeBytes: number;
  walSizeBytes: number;
  totalRows: number;
  tableCounts: Record<string, number>;
}

export type AdminRole = 'superadmin' | 'admin' | 'staff';

export interface AdminUser {
  id: number;
  username: string;
  display_name: string;
  role: AdminRole;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export type WorkspaceId = 'overview' | 'livechat' | 'clinics' | 'knowledge' | 'system';
