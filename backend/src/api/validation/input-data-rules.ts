/**
 * @file backend/src/api/validation/input-data-rules.ts
 * @description รวม Zod Validation Schemas ทั้งหมดของ Admin REST API
 *   แยกออกจาก Controller เพื่อให้ตรวจสอบโครงสร้างข้อมูลเข้า-ออกได้ชัดเจนในไฟล์เดียว
 */

import { z } from 'zod';
import { parseHHMM } from '../../chatbot/thai-time/thai-clock.js';

const timeHHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'เวลาต้องอยู่ในรูปแบบ HH:MM');
const dateYYYYMMDD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD');

/** ข้อมูลเข้าสู่ระบบผู้ดูแล */
export const loginBodySchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

/** ข้อมูลสร้างบัญชีผู้ดูแล/เจ้าหน้าที่ใหม่ลงตาราง admins */
export const createAdminUserSchema = z.object({
  username: z.string().trim().min(2, 'ชื่อผู้ใช้ต้องมีอย่างน้อย 2 ตัวอักษร').max(50),
  password: z.string().min(3, 'รหัสผ่านต้องมีอย่างน้อย 3 ตัวอักษร').max(120),
  display_name: z.string().trim().max(100).optional().default(''),
  role: z.enum(['superadmin', 'admin', 'staff']).optional().default('admin'),
  is_active: z.boolean().optional().default(true),
});

/** ข้อมูลแก้ไขบัญชีผู้ดูแลหรือเปลี่ยนรหัสผ่านในตาราง admins */
export const updateAdminUserSchema = z.object({
  username: z.string().trim().min(2, 'ชื่อผู้ใช้ต้องมีอย่างน้อย 2 ตัวอักษร').max(50).optional(),
  password: z.string().max(120).optional(),
  display_name: z.string().trim().max(100).optional(),
  role: z.enum(['superadmin', 'admin', 'staff']).optional(),
  is_active: z.boolean().optional(),
});

/** ข้อมูลตั้งค่า Webhook สาธารณะ */
export const syncWebhookSchema = z.object({
  publicUrl: z.string().url().optional(),
});

/** ข้อมูลพื้นฐานคลินิก */
export const clinicSchema = z.object({
  id: z.string().min(1).max(60).regex(/^[a-z0-9-]+$/),
  code: z.string().min(1).max(20),
  name_th: z.string().min(1).max(200),
  short_name_th: z.string().min(1).max(60),
  category: z.enum(['emergency', 'general', 'smc', 'specialty', 'support']),
  aliases: z.array(z.string().min(1)).default([]),
  building: z.string().default(''),
  phone_ext: z.string().default(''),
  direct_phone: z.string().default(''),
  is_24h: z.boolean().default(false),
  holiday_policy: z.enum(['closed', 'open_24h', 'weekend_hours', 'custom']).default('closed'),
  notes_th: z.string().default(''),
  verified: z.boolean().default(false),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(9999).default(100),
});

/** โครงสร้างพื้นฐานของรอบเวลาทำการรายสัปดาห์ */
export const scheduleSlotBaseSchema = z.object({
  day_of_week: z.number().int().min(0).max(7),
  session_label: z.string().max(100).default(''),
  open_time: timeHHMM,
  close_time: timeHHMM,
  last_reg_time: timeHHMM.nullable().optional().default(null),
  is_closed: z.boolean().optional().default(false),
});

/** ตรวจสอบความสมเหตุสมผลของเวลาเปิด < เวลาปิด และเวลาตัดบัตรคิว */
export const scheduleSlotSchema = scheduleSlotBaseSchema
  .refine((s) => s.is_closed || parseHHMM(s.close_time) > parseHHMM(s.open_time), {
    message: 'เวลาปิดทำการต้องมากกว่าเวลาเปิดทำการ',
  })
  .refine(
    (s) =>
      s.is_closed ||
      !s.last_reg_time ||
      (parseHHMM(s.last_reg_time) >= parseHHMM(s.open_time) &&
        parseHHMM(s.last_reg_time) <= parseHHMM(s.close_time)),
    {
      message: 'เวลาปิดรับบัตรคิวต้องอยู่ระหว่างเวลาเปิดและเวลาปิดทำการ',
    },
  );

export const schedulesBodySchema = z.object({
  schedules: z.array(scheduleSlotSchema),
});

/** ข้อมูลวันหยุดราชการ */
export const holidaySchema = z.object({
  date: dateYYYYMMDD,
  name_th: z.string().min(1).max(200),
  is_official_holiday: z.boolean().optional().default(true),
  notes_th: z.string().max(300).optional().default(''),
});

/** ข้อมูลแจ้งปิดพิเศษหรือเปิดเวลาพิเศษเฉพาะวัน */
export const overrideSchema = z
  .object({
    clinic_id: z.string().min(1).nullable().optional().default(null),
    date: dateYYYYMMDD,
    is_closed: z.boolean().default(true),
    open_time: timeHHMM.nullable().optional().default(null),
    close_time: timeHHMM.nullable().optional().default(null),
    last_reg_time: timeHHMM.nullable().optional().default(null),
    reason_th: z.string().min(1).max(250),
  })
  .refine(
    (o) =>
      o.is_closed ||
      (Boolean(o.open_time) &&
        Boolean(o.close_time) &&
        parseHHMM(o.close_time!) > parseHHMM(o.open_time!)),
    {
      message: 'กรณีเปิดเวลาทำการพิเศษ ต้องระบุเวลาเปิดและเวลาปิดที่ถูกต้อง (เวลาปิด > เวลาเปิด)',
    },
  );

/** ข้อมูลประกาศแจ้งเตือนผู้ป่วย */
export const announcementSchema = z
  .object({
    title_th: z.string().min(1).max(200),
    body_th: z.string().min(1).max(1000),
    severity: z.enum(['info', 'warning', 'urgent']).default('info'),
    clinic_id: z.string().min(1).nullable().optional().default(null),
    start_date: dateYYYYMMDD,
    end_date: dateYYYYMMDD,
    is_active: z.boolean().optional().default(true),
  })
  .refine((a) => a.end_date >= a.start_date, {
    message: 'วันที่สิ้นสุดประกาศต้องไม่น้อยกว่าวันที่เริ่มต้น',
  });

/** ข้อมูลคำถามที่พบบ่อย (FAQ) */
export const faqSchema = z.object({
  category: z.enum([
    'general',
    'hours',
    'appointments',
    'rights',
    'pharmacy_lab',
    'clinical',
    'documents',
    'visiting',
    'location',
    'contact',
  ]),
  question_th: z.string().min(2).max(300),
  keywords: z.array(z.string().min(1)).default([]),
  answer_th: z.string().min(2).max(3500),
  related_clinic_id: z.string().min(1).nullable().optional().default(null),
  verified: z.boolean().optional().default(true),
  is_active: z.boolean().optional().default(true),
});

/** ข้อมูลจำลองแชท LINE Simulator (รองรับ Time-Travel) */
export const simulateSchema = z.object({
  message: z.string().optional(),
  postbackData: z.string().optional(),
  eventType: z.enum(['message', 'postback', 'follow']).optional(),
  simulatedTime: z.string().optional(),
});

/** รายการปุ่มข้อความตอบด่วนของเจ้าหน้าที่ */
export const staffTemplatesSchema = z.object({
  templates: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().min(1).max(40),
        text: z.string().min(1).max(1000),
      }),
    )
    .max(25),
});

/** ข้อมูลส่งข้อความแชทสดหรือส่งข้อมูลคลินิกหาผู้ป่วย */
export const handoverReplySchema = z.object({
  text: z.string().max(1500).optional(),
  clinicId: z.string().min(1).optional(),
  closeAndReturnToBot: z.boolean().optional().default(false),
  forceTakeOver: z.boolean().optional().default(false),
});

/** ข้อมูลรับเคส (Assign / Take Over) หรือปล่อยเคส */
export const handoverAssignSchema = z.object({
  release: z.boolean().optional().default(false),
});

/** ข้อมูลปรับแท็กแผนกและความเร่งด่วนของห้องแชท */
export const handoverMetaSchema = z.object({
  department_tag: z
    .enum([
      'นัดหมาย',
      'ห้องบัตร',
      'สิทธิ/ใบส่งตัว',
      'ห้องยา/แล็บ',
      'ทันตกรรม',
      'ฝากครรภ์/เด็ก',
      'อาการป่วย/คัดกรอง',
      'ทั่วไป',
    ])
    .optional(),
  priority: z.enum(['normal', 'urgent']).optional(),
});

/** ข้อมูลบันทึกคำตอบจากแชทสดเป็น FAQ ใน 1 คลิก (สถานะรอหน่วยงานยืนยัน) */
export const handoverSaveFaqSchema = z.object({
  category: z
    .enum([
      'general',
      'hours',
      'appointments',
      'rights',
      'pharmacy_lab',
      'clinical',
      'documents',
      'visiting',
      'location',
      'contact',
    ])
    .optional()
    .default('general'),
  question_th: z.string().trim().min(2, 'กรุณาระบุคำถามอย่างน้อย 2 ตัวอักษร').max(300),
  keywords: z.array(z.string().trim().min(1)).optional().default([]),
  answer_th: z.string().trim().min(2, 'กรุณาระบุคำตอบอย่างน้อย 2 ตัวอักษร').max(3500),
  related_clinic_id: z.string().min(1).nullable().optional().default(null),
});

/** ข้อมูลสลับโหมดดูแลแชท BOT <-> HUMAN */
export const handoverModeSchema = z.object({
  mode: z.enum(['BOT', 'HUMAN']),
  notifyUser: z.boolean().optional().default(true),
});

/** โครงสร้างไฟล์สำรองฐานข้อมูลฉบับเต็ม (.json) สำหรับกู้คืนระบบ */
export const backupRestoreSchema = z.object({
  version: z.literal(1),
  exported_at: z.string().optional(),
  settings: z.record(z.string(), z.string()).default({}),
  clinics: z.array(
    clinicSchema.extend({
      updated_at: z.string().optional(),
      schedules: z
        .array(
          scheduleSlotBaseSchema
            .extend({ id: z.number().optional(), clinic_id: z.string().optional() })
            .refine((s) => s.is_closed || parseHHMM(s.close_time) > parseHHMM(s.open_time), {
              message: 'เวลาปิดทำการต้องมากกว่าเวลาเปิดทำการ',
            }),
        )
        .default([]),
    }),
  ),
  holidays: z.array(holidaySchema.extend({ updated_at: z.string().optional() })),
  overrides: z
    .array(
      z.object({
        id: z.number().optional(),
        clinic_id: z.string().nullable().optional().default(null),
        date: dateYYYYMMDD,
        is_closed: z.boolean(),
        open_time: timeHHMM.nullable().optional().default(null),
        close_time: timeHHMM.nullable().optional().default(null),
        last_reg_time: timeHHMM.nullable().optional().default(null),
        reason_th: z.string().min(1).max(250),
        created_at: z.string().optional(),
      }),
    )
    .default([]),
  announcements: z
    .array(
      z.object({
        id: z.number().optional(),
        title_th: z.string().min(1).max(200),
        body_th: z.string().min(1).max(1000),
        severity: z.enum(['info', 'warning', 'urgent']).default('info'),
        clinic_id: z.string().nullable().optional().default(null),
        start_date: dateYYYYMMDD,
        end_date: dateYYYYMMDD,
        is_active: z.boolean().optional().default(true),
        updated_at: z.string().optional(),
      }),
    )
    .default([]),
  faqs: z.array(faqSchema.extend({ id: z.number().optional(), updated_at: z.string().optional() })),
});

/** แปลงค่า datetime-local ("YYYY-MM-DDTHH:MM") ให้เป็น Date ตามเวลาประเทศไทย (+07:00) */
export function parseSimulatedDate(raw?: string): Date | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  const withTz = /(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)
    ? trimmed
    : trimmed.length === 16
      ? `${trimmed}:00+07:00`
      : `${trimmed}+07:00`;
  const parsed = new Date(withTz);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}
