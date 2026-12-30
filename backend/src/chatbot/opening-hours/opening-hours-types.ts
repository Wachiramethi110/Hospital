/**
 * @file backend/src/chatbot/opening-hours/opening-hours-types.ts
 * @description โครงสร้างข้อมูล (TypeScript Interfaces) สำหรับผลลัพธ์การคำนวณเวลาเปิด-ปิดคลินิก
 */

import type { ClinicWithSchedules, HolidayRecord } from '../../database/database-types.js';
import type { ParsedTimeMode } from '../thai-time/thai-date-understanding.js';

/** สถานะเปิด-ปิดของคลินิกที่คำนวณได้ */
export type ClinicStatusCode =
  | 'OPEN_24H'             // เปิดตลอด 24 ชั่วโมง (เช่น ห้องฉุกเฉิน ER)
  | 'OPEN'                 // กำลังเปิดให้บริการและยังรับบัตรคิวอยู่
  | 'OPEN_ON_DATE'         // เปิดทำการในวันที่สอบถาม (ไม่ได้ระบุเวลา)
  | 'REGISTRATION_CLOSED'  // กำลังตรวจอยู่ แต่ปิดรับบัตรคิวแล้ว
  | 'CLOSED';              // ปิดทำการ

/** ช่วงเวลาทำการใน 1 รอบ (เช่น เช้า / บ่าย / เย็น) */
export interface EvaluatedTimeSlot {
  session_label: string;
  open_time: string;
  close_time: string;
  last_reg_time: string | null;
}

/** รอบเปิดให้บริการถัดไปที่ใกล้ที่สุด */
export interface NextOpenSlot {
  date: string; // รูปแบบ YYYY-MM-DD
  dateLabelTh: string;
  open_time: string;
  close_time: string;
  last_reg_time: string | null;
  session_label: string;
}

/** ผลการคำนวณสถานะของคลินิก 1 แห่ง */
export interface ClinicStatusResult {
  clinic: ClinicWithSchedules;
  targetDate: string;
  mode: ParsedTimeMode;
  status: ClinicStatusCode;
  statusBadgeTh: string;
  reasonTh: string;
  slotsForDate: EvaluatedTimeSlot[];
  activeSlot: EvaluatedTimeSlot | null;
  nextOpen: NextOpenSlot | null;
  holiday: HolidayRecord | null;
  overrideApplied: boolean;
}

/** ภาพรวมสถานะเปิด-ปิดของทุกคลินิกในโรงพยาบาล */
export interface HospitalSnapshot {
  nowDate: string;
  nowTime: string;
  targetDate: string;
  mode: ParsedTimeMode;
  holiday: HolidayRecord | null;
  results: ClinicStatusResult[];
  openNow: ClinicStatusResult[];
  registrationClosedNow: ClinicStatusResult[];
  closedNow: ClinicStatusResult[];
}
