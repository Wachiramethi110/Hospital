/**
 * @file backend/src/database/database-types.ts
 * @description นิยามโครงสร้างข้อมูล (TypeScript Types) ของทุกตารางในฐานข้อมูลโรงพยาบาล
 */

export type ClinicCategory =
  | 'emergency'
  | 'general'
  | 'smc'
  | 'specialty'
  | 'support';

export type AdminRole = 'superadmin' | 'admin' | 'staff';

/** ข้อมูลบัญชีผู้ดูแลระบบและเจ้าหน้าที่ (ตาราง admins — ไม่ส่งรหัสผ่านออกทาง API รายชื่อ) */
export interface AdminPublicRecord {
  id: number;
  username: string;
  display_name: string;
  role: AdminRole;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

/** ข้อมูลบัญชีผู้ดูแลฉบับเต็มภายในฐานข้อมูล (รวมฟิลด์ password สำหรับซิงก์) */
export interface AdminFullRecord extends AdminPublicRecord {
  password: string;
}

export type HolidayPolicy = 'closed' | 'open_24h' | 'weekend_hours' | 'custom';

export interface ClinicRecord {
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
  updated_at: string;
}

export interface ClinicScheduleRecord {
  id: number;
  clinic_id: string;
  /** 0 = Sunday, 1 = Monday, ..., 6 = Saturday, 7 = Public Holiday (custom policy) */
  day_of_week: number;
  session_label: string;
  open_time: string; // HH:MM
  close_time: string; // HH:MM
  last_reg_time: string | null; // HH:MM or null
  is_closed: boolean;
}

export interface ClinicWithSchedules extends ClinicRecord {
  schedules: ClinicScheduleRecord[];
}

export interface HolidayRecord {
  date: string; // YYYY-MM-DD
  name_th: string;
  is_official_holiday: boolean;
  notes_th: string;
  updated_at: string;
}

export interface ScheduleOverrideRecord {
  id: number;
  clinic_id: string | null; // null = hospital-wide (except 24h)
  date: string; // YYYY-MM-DD
  is_closed: boolean;
  open_time: string | null;
  close_time: string | null;
  last_reg_time: string | null;
  reason_th: string;
  created_at: string;
}

export type AnnouncementSeverity = 'info' | 'warning' | 'urgent';

export interface AnnouncementRecord {
  id: number;
  title_th: string;
  body_th: string;
  severity: AnnouncementSeverity;
  clinic_id: string | null;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  is_active: boolean;
  updated_at: string;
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

export interface FaqRecord {
  id: number;
  category: FaqCategory;
  question_th: string;
  keywords: string[];
  answer_th: string;
  related_clinic_id: string | null;
  verified: boolean;
  is_active: boolean;
  updated_at: string;
}

export type PipelineStage =
  | 'STAGE_0_EMERGENCY'
  | 'STAGE_1_POSTBACK'
  | 'STAGE_1_SCHEDULE'
  | 'STAGE_2_FAQ'
  | 'STAGE_3_AI'
  | 'HUMAN_HANDOVER'
  | 'FALLBACK';

export type ChatSessionMode = 'BOT' | 'HUMAN';
export type ChatMessageSender = 'user' | 'bot' | 'staff';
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

export interface ChatSessionRecord {
  user_id: string;
  display_name: string;
  picture_url: string;
  mode: ChatSessionMode;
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
  updated_at: string;
}

export interface ChatMessageRecord {
  id: number;
  user_id: string;
  sender: ChatMessageSender;
  message_text: string;
  created_at: string;
}

export interface InteractionLogRecord {
  id: number;
  channel: 'line' | 'simulator';
  user_hash: string;
  query_text: string;
  stage_used: PipelineStage;
  intent: string;
  confidence: number;
  latency_ms: number;
  is_unanswered: boolean;
  helpful: boolean | null;
  resolved_faq_id: number | null;
  created_at: string;
}

export interface HospitalProfile {
  hospital_name: string;
  hospital_short_name: string;
  address: string;
  main_phone: string;
  alt_phone: string;
  smc_phone: string;
  emergency_phone: string;
  website: string;
  maps_url: string;
  welcome_notice: string;
}

export interface FullBackupPayload {
  version: number;
  exported_at: string;
  settings: Record<string, string>;
  clinics: ClinicWithSchedules[];
  holidays: HolidayRecord[];
  overrides: ScheduleOverrideRecord[];
  announcements: AnnouncementRecord[];
  faqs: FaqRecord[];
}
