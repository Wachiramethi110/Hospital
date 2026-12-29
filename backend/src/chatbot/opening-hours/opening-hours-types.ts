import type { ClinicWithSchedules, HolidayRecord } from '../../database/database-types.js';
import type { ParsedTimeMode } from '../thai-time/thai-date-understanding.js';

export type ClinicStatusCode =
  | 'OPEN_24H'
  | 'OPEN'
  | 'OPEN_ON_DATE'
  | 'REGISTRATION_CLOSED'
  | 'CLOSED';

export interface EvaluatedTimeSlot {
  session_label: string;
  open_time: string;
  close_time: string;
  last_reg_time: string | null;
}

export interface NextOpenSlot {
  date: string; // YYYY-MM-DD
  dateLabelTh: string;
  open_time: string;
  close_time: string;
  last_reg_time: string | null;
  session_label: string;
}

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
