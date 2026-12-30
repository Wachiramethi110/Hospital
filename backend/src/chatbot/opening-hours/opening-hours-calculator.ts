/**
 * @file backend/src/chatbot/opening-hours/opening-hours-calculator.ts
 * @description เครื่องคำนวณเวลาเปิด-ปิดคลินิกแบบเรียลไทม์ (Schedule Engine)
 *   เรียงลำดับความสำคัญจากสูงสุดไปต่ำสุด:
 *   1. ปิด/เปิดพิเศษเฉพาะคลินิกในวันนั้น (Clinic Override)
 *   2. ปิด/เปิดพิเศษทั้งโรงพยาบาล (Hospital Override — ไม่ปิดห้องฉุกเฉิน 24 ชม.)
 *   3. หน่วยบริการเปิด 24 ชั่วโมง (ห้องฉุกเฉิน ER)
 *   4. กติกาวันหยุดราชการ/นักขัตฤกษ์ (Holiday Policy)
 *   5. ตารางเวลาปกติรายสัปดาห์ (จ.–อา.)
 */

import type { DatabaseContext } from '../../database/index.js';
import type {
  ClinicScheduleRecord,
  ClinicWithSchedules,
  HolidayRecord,
  ScheduleOverrideRecord,
} from '../../database/database-types.js';
import {
  addDaysToDateStr,
  formatThaiDate,
  getDayOfWeekFromDateStr,
  parseHHMM,
  THAI_SHORT_WEEKDAY_NAMES,
  type BangkokDateTime,
} from '../thai-time/thai-clock.js';
import type { ParsedTimeMode } from '../thai-time/thai-date-understanding.js';
import type {
  ClinicStatusCode,
  ClinicStatusResult,
  EvaluatedTimeSlot,
  HospitalSnapshot,
  NextOpenSlot,
} from './opening-hours-types.js';

interface ResolvedDayPlan {
  is24h: boolean;
  isClosedAllDay: boolean;
  reasonTh: string;
  slots: EvaluatedTimeSlot[];
  holiday: HolidayRecord | null;
  overrideApplied: boolean;
}

export class ScheduleEngine {
  constructor(private readonly db: DatabaseContext) {}

  private resolveDayPlan(
    clinic: ClinicWithSchedules,
    targetDate: string,
    overridesByDate: Map<string, ScheduleOverrideRecord[]>,
    holidaysByDate: Map<string, HolidayRecord | null>,
  ): ResolvedDayPlan {
    const overrides = overridesByDate.get(targetDate) ?? this.db.clinics.getOverridesForDate(targetDate);
    if (!overridesByDate.has(targetDate)) overridesByDate.set(targetDate, overrides);

    let holiday: HolidayRecord | null;
    if (holidaysByDate.has(targetDate)) {
      holiday = holidaysByDate.get(targetDate) ?? null;
    } else {
      holiday = this.db.holidays.getByDate(targetDate);
      holidaysByDate.set(targetDate, holiday);
    }

    // 1. Clinic-specific override takes highest priority
    const clinicOverride = overrides.find((o) => o.clinic_id === clinic.id);
    if (clinicOverride) {
      return this.planFromOverride(clinicOverride, holiday);
    }

    // 2. Hospital-wide override (does not close 24h emergency services)
    const hospitalOverride = overrides.find((o) => o.clinic_id === null);
    if (hospitalOverride && !clinic.is_24h) {
      return this.planFromOverride(hospitalOverride, holiday);
    }

    // 3. 24-hour clinics (ER)
    if (clinic.is_24h) {
      return {
        is24h: true,
        isClosedAllDay: false,
        reasonTh: 'เปิดให้บริการตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุดราชการ',
        slots: [],
        holiday,
        overrideApplied: false,
      };
    }

    // 4. Official Public Holiday rules
    if (holiday && holiday.is_official_holiday) {
      if (clinic.holiday_policy === 'open_24h') {
        return {
          is24h: true,
          isClosedAllDay: false,
          reasonTh: `เปิดตลอด 24 ชั่วโมง (วันหยุด: ${holiday.name_th})`,
          slots: [],
          holiday,
          overrideApplied: false,
        };
      }

      if (clinic.holiday_policy === 'closed') {
        return {
          is24h: false,
          isClosedAllDay: true,
          reasonTh: `ปิดทำการเนื่องใน${holiday.name_th}`,
          slots: [],
          holiday,
          overrideApplied: false,
        };
      }

      if (clinic.holiday_policy === 'custom') {
        const customSlots = this.extractSlotsForDow(clinic.schedules, 7);
        if (customSlots.length === 0) {
          return {
            is24h: false,
            isClosedAllDay: true,
            reasonTh: `ปิดทำการเนื่องใน${holiday.name_th}`,
            slots: [],
            holiday,
            overrideApplied: false,
          };
        }
        return {
          is24h: false,
          isClosedAllDay: false,
          reasonTh: `เปิดทำการรอบวันหยุด (${holiday.name_th})`,
          slots: customSlots,
          holiday,
          overrideApplied: false,
        };
      }

      if (clinic.holiday_policy === 'weekend_hours') {
        const weekendSlots =
          this.extractSlotsForDow(clinic.schedules, 6).length > 0
            ? this.extractSlotsForDow(clinic.schedules, 6)
            : this.extractSlotsForDow(clinic.schedules, 0);
        if (weekendSlots.length === 0) {
          return {
            is24h: false,
            isClosedAllDay: true,
            reasonTh: `ปิดทำการเนื่องใน${holiday.name_th}`,
            slots: [],
            holiday,
            overrideApplied: false,
          };
        }
        return {
          is24h: false,
          isClosedAllDay: false,
          reasonTh: `เปิดบริการรอบวันหยุดนักขัตฤกษ์ (${holiday.name_th})`,
          slots: weekendSlots,
          holiday,
          overrideApplied: false,
        };
      }
    }

    // 5. Standard weekly schedule
    const dow = getDayOfWeekFromDateStr(targetDate);
    const weeklySlots = this.extractSlotsForDow(clinic.schedules, dow);
    if (weeklySlots.length === 0) {
      return {
        is24h: false,
        isClosedAllDay: true,
        reasonTh: dow === 0 || dow === 6 ? 'ปิดทำการวันเสาร์–อาทิตย์' : 'ไม่มีรอบออกตรวจในวันนี้',
        slots: [],
        holiday,
        overrideApplied: false,
      };
    }

    return {
      is24h: false,
      isClosedAllDay: false,
      reasonTh: 'เปิดทำการตามตารางปกติ',
      slots: weeklySlots,
      holiday,
      overrideApplied: false,
    };
  }

  private planFromOverride(
    override: ScheduleOverrideRecord,
    holiday: HolidayRecord | null,
  ): ResolvedDayPlan {
    if (override.is_closed || !override.open_time || !override.close_time) {
      return {
        is24h: false,
        isClosedAllDay: true,
        reasonTh: `ปิดทำการกรณีพิเศษ: ${override.reason_th}`,
        slots: [],
        holiday,
        overrideApplied: true,
      };
    }

    return {
      is24h: false,
      isClosedAllDay: false,
      reasonTh: `เวลาทำการพิเศษ: ${override.reason_th}`,
      slots: [
        {
          session_label: override.reason_th || 'รอบทำการพิเศษ',
          open_time: override.open_time,
          close_time: override.close_time,
          last_reg_time: override.last_reg_time,
        },
      ],
      holiday,
      overrideApplied: true,
    };
  }

  private extractSlotsForDow(
    schedules: ClinicScheduleRecord[],
    dow: number,
  ): EvaluatedTimeSlot[] {
    return schedules
      .filter((s) => s.day_of_week === dow && !s.is_closed)
      .sort((a, b) => parseHHMM(a.open_time) - parseHHMM(b.open_time))
      .map((s) => ({
        session_label: s.session_label,
        open_time: s.open_time,
        close_time: s.close_time,
        last_reg_time: s.last_reg_time,
      }));
  }

  private findNextOpenSlot(
    clinic: ClinicWithSchedules,
    startDate: string,
    afterMinutesOnStartDate: number | null,
    overridesByDate: Map<string, ScheduleOverrideRecord[]>,
    holidaysByDate: Map<string, HolidayRecord | null>,
  ): NextOpenSlot | null {
    if (clinic.is_24h) return null;

    for (let offset = 0; offset <= 14; offset++) {
      const checkDate = addDaysToDateStr(startDate, offset);
      const plan = this.resolveDayPlan(clinic, checkDate, overridesByDate, holidaysByDate);
      if (plan.isClosedAllDay || plan.slots.length === 0) continue;

      for (const slot of plan.slots) {
        const openMin = parseHHMM(slot.open_time);
        if (offset === 0 && afterMinutesOnStartDate !== null && openMin <= afterMinutesOnStartDate) {
          continue;
        }
        return {
          date: checkDate,
          dateLabelTh: formatThaiDate(checkDate, true),
          open_time: slot.open_time,
          close_time: slot.close_time,
          last_reg_time: slot.last_reg_time,
          session_label: slot.session_label,
        };
      }
    }

    return null;
  }

  public evaluateClinic(
    clinic: ClinicWithSchedules,
    now: BangkokDateTime,
    targetDate: string,
    mode: ParsedTimeMode,
    overridesByDate = new Map<string, ScheduleOverrideRecord[]>(),
    holidaysByDate = new Map<string, HolidayRecord | null>(),
  ): ClinicStatusResult {
    const plan = this.resolveDayPlan(clinic, targetDate, overridesByDate, holidaysByDate);
    const isCheckingLiveNow = mode === 'NOW' && targetDate === now.date;

    let status: ClinicStatusCode;
    let statusBadgeTh: string;
    let reasonTh = plan.reasonTh;
    let activeSlot: EvaluatedTimeSlot | null = null;
    let nextOpen: NextOpenSlot | null = null;

    if (plan.is24h) {
      status = 'OPEN_24H';
      statusBadgeTh = '🏥 เปิด 24 ชม.';
    } else if (plan.isClosedAllDay || plan.slots.length === 0) {
      status = 'CLOSED';
      statusBadgeTh = '🔴 ปิดทำการ';
      nextOpen = this.findNextOpenSlot(
        clinic,
        addDaysToDateStr(targetDate, 1),
        null,
        overridesByDate,
        holidaysByDate,
      );
    } else if (isCheckingLiveNow) {
      const nowMin = now.minutesOfDay;
      for (const slot of plan.slots) {
        const openMin = parseHHMM(slot.open_time);
        const closeMin = parseHHMM(slot.close_time);
        if (nowMin >= openMin && nowMin < closeMin) {
          activeSlot = slot;
          break;
        }
      }

      if (activeSlot) {
        if (
          activeSlot.last_reg_time &&
          nowMin >= parseHHMM(activeSlot.last_reg_time)
        ) {
          status = 'REGISTRATION_CLOSED';
          statusBadgeTh = '🟡 ปิดรับบัตรคิวแล้ว';
          reasonTh = `กำลังตรวจถึง ${activeSlot.close_time} น. แต่ปิดรับบัตรคิวแล้วตั้งแต่ ${activeSlot.last_reg_time} น.`;
          nextOpen = this.findNextOpenSlot(
            clinic,
            targetDate,
            nowMin,
            overridesByDate,
            holidaysByDate,
          );
        } else {
          status = 'OPEN';
          statusBadgeTh = '🟢 เปิดให้บริการอยู่';
          reasonTh = activeSlot.last_reg_time
            ? `เปิดถึง ${activeSlot.close_time} น. (ปิดรับบัตรคิว ${activeSlot.last_reg_time} น.)`
            : `เปิดถึง ${activeSlot.close_time} น.`;
        }
      } else {
        status = 'CLOSED';
        statusBadgeTh = '🔴 ปิดทำการขณะนี้';
        const laterToday = plan.slots.find((s) => parseHHMM(s.open_time) > nowMin);
        if (laterToday) {
          reasonTh = `ยังไม่เปิดรอบถัดไป (เปิดวันนี้เวลา ${laterToday.open_time}–${laterToday.close_time} น.)`;
        } else {
          const lastSlot = plan.slots[plan.slots.length - 1];
          reasonTh = lastSlot
            ? `ปิดทำการแล้วสำหรับวันนี้ (ปิดเวลา ${lastSlot.close_time} น.)`
            : 'ปิดทำการขณะนี้';
        }
        nextOpen = this.findNextOpenSlot(
          clinic,
          targetDate,
          nowMin,
          overridesByDate,
          holidaysByDate,
        );
      }
    } else {
      // Checking a specific future/past date (not live minute-by-minute)
      status = 'OPEN_ON_DATE';
      statusBadgeTh = '🟢 เปิดทำการ';
      const slotsText = plan.slots
        .map((s) => `${s.open_time}–${s.close_time} น.`)
        .join(', ');
      reasonTh = plan.overrideApplied
        ? `${plan.reasonTh} (${slotsText})`
        : `เปิดทำการเวลา ${slotsText}`;
    }

    return {
      clinic,
      targetDate,
      mode,
      status,
      statusBadgeTh,
      reasonTh,
      slotsForDate: plan.slots,
      activeSlot,
      nextOpen,
      holiday: plan.holiday,
      overrideApplied: plan.overrideApplied,
    };
  }

  public evaluateHospitalSnapshot(
    now: BangkokDateTime,
    targetDate: string = now.date,
    mode: ParsedTimeMode = 'NOW',
  ): HospitalSnapshot {
    const clinics = this.db.clinics.listAll(false);
    const overridesByDate = new Map<string, ScheduleOverrideRecord[]>();
    const holidaysByDate = new Map<string, HolidayRecord | null>();

    const results = clinics.map((c) =>
      this.evaluateClinic(c, now, targetDate, mode, overridesByDate, holidaysByDate),
    );

    const openNow = results.filter(
      (r) => r.status === 'OPEN_24H' || r.status === 'OPEN' || r.status === 'OPEN_ON_DATE',
    );
    const registrationClosedNow = results.filter((r) => r.status === 'REGISTRATION_CLOSED');
    const closedNow = results.filter((r) => r.status === 'CLOSED');

    return {
      nowDate: now.date,
      nowTime: now.time,
      targetDate,
      mode,
      holiday: holidaysByDate.get(targetDate) ?? this.db.holidays.getByDate(targetDate),
      results,
      openNow,
      registrationClosedNow,
      closedNow,
    };
  }
}

export function formatClinicWeeklySummary(clinic: ClinicWithSchedules): string {
  if (clinic.is_24h) {
    return 'เปิดตลอด 24 ชั่วโมง ทุกวัน (รวมวันหยุดราชการ)';
  }

  // Group identical time-slot signatures across days 0..6
  const daySignatures = new Map<string, number[]>();
  const orderedDays = [1, 2, 3, 4, 5, 6, 0];

  for (const dow of orderedDays) {
    const slots = clinic.schedules
      .filter((s) => s.day_of_week === dow && !s.is_closed)
      .sort((a, b) => parseHHMM(a.open_time) - parseHHMM(b.open_time));
    if (slots.length === 0) continue;
    const sig = slots
      .map((s) =>
        s.last_reg_time
          ? `${s.open_time}–${s.close_time} น. (รับบัตรถึง ${s.last_reg_time})`
          : `${s.open_time}–${s.close_time} น.`,
      )
      .join(' และ ');
    const list = daySignatures.get(sig) ?? [];
    list.push(dow);
    daySignatures.set(sig, list);
  }

  if (daySignatures.size === 0) {
    return 'ยังไม่มีข้อมูลตารางเวลาทำการ';
  }

  const lines: string[] = [];
  for (const [sig, days] of daySignatures.entries()) {
    lines.push(`${formatDayListTh(days)}: ${sig}`);
  }

  if (clinic.holiday_policy === 'closed') {
    lines.push('วันหยุดนักขัตฤกษ์: ปิดทำการ');
  } else if (clinic.holiday_policy === 'weekend_hours') {
    lines.push('วันหยุดนักขัตฤกษ์: เปิดตามเวลาเสาร์–อาทิตย์');
  } else if (clinic.holiday_policy === 'open_24h') {
    lines.push('วันหยุดนักขัตฤกษ์: เปิด 24 ชม.');
  }

  return lines.join('\n');
}

function formatDayListTh(days: number[]): string {
  const key = days.join(',');
  if (key === '1,2,3,4,5') return 'จ.–ศ.';
  if (key === '6,0') return 'ส.–อา.';
  if (key === '1,2,3,4,5,6,0') return 'ทุกวัน';
  return days.map((d) => THAI_SHORT_WEEKDAY_NAMES[d] ?? '').join(', ');
}
