/**
 * @file backend/src/chatbot/thai-time/thai-date-understanding.ts
 * @description ตัวแปลงข้อความวัน-เวลาภาษาไทยและภาษาอีสานให้เป็นวันที่จริง (YYYY-MM-DD)
 *   รองรับคำเช่น "ตอนนี้", "วันนี้/มื้อนี้", "พรุ่งนี้/มื้ออื่น", "มะรืน", "เสาร์-อาทิตย์",
 *   วันที่แบบ พ.ศ. ("13 เม.ย. 2569") และชื่อวันหยุดราชการ ("สงกรานต์", "ปีใหม่")
 */

import type { HolidayRepository } from '../../database/queries/holiday-queries.js';
import {
  addDaysToDateStr,
  formatThaiDate,
  type BangkokDateTime,
} from './thai-clock.js';

export type ParsedTimeMode = 'NOW' | 'DATE' | 'WEEKEND';

export interface ParsedTimeQuery {
  mode: ParsedTimeMode;
  targetDate: string; // YYYY-MM-DD
  secondDate?: string; // for WEEKEND mode (Sunday)
  labelTh: string;
  explicitDateMentioned: boolean;
  matchedHolidayName?: string;
}

const THAI_MONTH_MAP: Array<[string, number]> = [
  ['มกราคม', 1],
  ['มกรา', 1],
  ['ม.ค.', 1],
  ['มค', 1],
  ['กุมภาพันธ์', 2],
  ['กุมภา', 2],
  ['ก.พ.', 2],
  ['กพ', 2],
  ['มีนาคม', 3],
  ['มีนา', 3],
  ['มี.ค.', 3],
  ['มีค', 3],
  ['เมษายน', 4],
  ['เมษา', 4],
  ['เม.ย.', 4],
  ['เมย', 4],
  ['พฤษภาคม', 5],
  ['พฤษภา', 5],
  ['พ.ค.', 5],
  ['พค', 5],
  ['มิถุนายน', 6],
  ['มิถุนา', 6],
  ['มิ.ย.', 6],
  ['มิย', 6],
  ['กรกฎาคม', 7],
  ['กรกฎา', 7],
  ['ก.ค.', 7],
  ['กค', 7],
  ['สิงหาคม', 8],
  ['สิงหา', 8],
  ['ส.ค.', 8],
  ['สค', 8],
  ['กันยายน', 9],
  ['กันยา', 9],
  ['ก.ย.', 9],
  ['กย', 9],
  ['ตุลาคม', 10],
  ['ตุลา', 10],
  ['ต.ค.', 10],
  ['ตค', 10],
  ['พฤศจิกายน', 11],
  ['พฤศจิกา', 11],
  ['พ.ย.', 11],
  ['พย', 11],
  ['ธันวาคม', 12],
  ['ธันวา', 12],
  ['ธ.ค.', 12],
  ['ธค', 12],
];

const WEEKDAY_PATTERNS: Array<{ pattern: RegExp; dow: number; name: string }> = [
  { pattern: /(?:วัน)?อาทิตย์/, dow: 0, name: 'วันอาทิตย์' },
  { pattern: /(?:วัน)?จันทร์/, dow: 1, name: 'วันจันทร์' },
  { pattern: /(?:วัน)?อังคาร/, dow: 2, name: 'วันอังคาร' },
  { pattern: /(?:วัน)?พุธ/, dow: 3, name: 'วันพุธ' },
  { pattern: /(?:วัน)?พฤหัส(?:บดี)?/, dow: 4, name: 'วันพฤหัสบดี' },
  { pattern: /(?:วัน)?ศุกร์/, dow: 5, name: 'วันศุกร์' },
  { pattern: /(?:วัน)?เสาร์/, dow: 6, name: 'วันเสาร์' },
];

const HOLIDAY_KEYWORDS = [
  'สงกรานต์',
  'ปีใหม่',
  'มาฆบูชา',
  'จักรี',
  'ฉัตรมงคล',
  'วิสาขบูชา',
  'อาสาฬหบูชา',
  'เข้าพรรษา',
  'วันแม่',
  'วันพ่อ',
  'ปิยมหาราช',
  'นวมินทรมหาราช',
  'รัฐธรรมนูญ',
  'สิ้นปี',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseExplicitDate(text: string, now: BangkokDateTime): string | null {
  // 1) ISO format YYYY-MM-DD
  const isoMatch = /\b(20\d{2}|25\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(text);
  if (isoMatch) {
    let year = Number(isoMatch[1]);
    if (year >= 2400) year -= 543;
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidCalendarDate(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // 2) Thai text date: "13 เม.ย." / "วันที่ 13 เมษายน 2569"
  for (const [mText, monthNum] of THAI_MONTH_MAP) {
    const escaped = mText.replace(/\./g, '\\.');
    const re = new RegExp(`(?:วันที่\\s*)?(\\d{1,2})\\s*${escaped}(?:\\s*(20\\d{2}|25\\d{2}))?`);
    const match = re.exec(text);
    if (match) {
      const day = Number(match[1]);
      let year = match[2] ? Number(match[2]) : now.year;
      if (year >= 2400) year -= 543;
      if (!match[2]) {
        const candidate = `${year}-${pad2(monthNum)}-${pad2(day)}`;
        if (candidate < now.date) {
          year += 1;
        }
      }
      if (isValidCalendarDate(year, monthNum, day)) {
        return `${year}-${pad2(monthNum)}-${pad2(day)}`;
      }
    }
  }

  // 3) Slash format: "13/4" or "13/04/2569"
  const slashMatch = /(?:วันที่\s*)?(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}|25\d{2}))?/.exec(text);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    let year = slashMatch[3] ? Number(slashMatch[3]) : now.year;
    if (year >= 2400) year -= 543;
    if (!slashMatch[3]) {
      const candidate = `${year}-${pad2(month)}-${pad2(day)}`;
      if (candidate < now.date) {
        year += 1;
      }
    }
    if (isValidCalendarDate(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  return null;
}

export function parseThaiTimeQuery(
  rawText: string,
  now: BangkokDateTime,
  holidaysRepo?: HolidayRepository,
): ParsedTimeQuery {
  const text = rawText.trim();

  // 1) Explicit date like "13 เม.ย." or "15/04/2569"
  const explicitDate = parseExplicitDate(text, now);
  if (explicitDate) {
    return {
      mode: 'DATE',
      targetDate: explicitDate,
      labelTh: formatThaiDate(explicitDate, true),
      explicitDateMentioned: true,
    };
  }

  // 2) Named Thai holiday (e.g., "สงกรานต์เปิดไหม", "วันปีใหม่เปิดไหม")
  if (holidaysRepo) {
    for (const kw of HOLIDAY_KEYWORDS) {
      if (text.includes(kw)) {
        const matches = holidaysRepo.findByName(kw, now.date);
        const first = matches[0];
        if (first) {
          return {
            mode: 'DATE',
            targetDate: first.date,
            labelTh: `${first.name_th} (${formatThaiDate(first.date, true)})`,
            explicitDateMentioned: true,
            matchedHolidayName: first.name_th,
          };
        }
      }
    }

    // 2.5) Generic official holiday with a specific clinic/unit query (e.g., "วันหยุดราชการห้องบัตรเปิดไหม?")
    if (/วันหยุดราชการ|วันหยุดนักขัตฤกษ์/.test(text)) {
      const upcoming = holidaysRepo.listUpcoming(now.date, 1)[0];
      if (upcoming) {
        return {
          mode: 'DATE',
          targetDate: upcoming.date,
          labelTh: `วันหยุดราชการ (${upcoming.name_th} • ${formatThaiDate(upcoming.date, false)})`,
          explicitDateMentioned: true,
          matchedHolidayName: upcoming.name_th,
        };
      }
    }
  }

  // 3) Relative days: มะรืน / พรุ่งนี้
  if (/มะรืน/.test(text)) {
    const d = addDaysToDateStr(now.date, 2);
    return {
      mode: 'DATE',
      targetDate: d,
      labelTh: `มะรืนนี้ (${formatThaiDate(d, true)})`,
      explicitDateMentioned: true,
    };
  }

  if (/พรุ่งนี้|มื้ออื่น/.test(text)) {
    const d = addDaysToDateStr(now.date, 1);
    return {
      mode: 'DATE',
      targetDate: d,
      labelTh: `พรุ่งนี้ (${formatThaiDate(d, true)})`,
      explicitDateMentioned: true,
    };
  }

  // 4) Weekend combo: "เสาร์-อาทิตย์" / "เสาร์อาทิตย์" / "สุดสัปดาห์"
  if (/เสาร์[\s\-–/]*อาทิตย์|สุดสัปดาห์/.test(text)) {
    const daysUntilSat = (6 - now.dayOfWeek + 7) % 7;
    const sat = addDaysToDateStr(now.date, daysUntilSat);
    const sun = addDaysToDateStr(sat, 1);
    return {
      mode: 'WEEKEND',
      targetDate: sat,
      secondDate: sun,
      labelTh: `วันเสาร์–อาทิตย์ (${formatThaiDate(sat, false)} – ${formatThaiDate(sun, false)})`,
      explicitDateMentioned: true,
    };
  }

  // 5) Specific weekday (วันจันทร์..วันอาทิตย์)
  const isNextWeek = /หน้า/.test(text);
  for (const w of WEEKDAY_PATTERNS) {
    if (w.pattern.test(text)) {
      let diff = (w.dow - now.dayOfWeek + 7) % 7;
      if (isNextWeek && diff === 0) diff = 7;
      else if (isNextWeek && diff < 7) diff += 7;
      const targetDate = addDaysToDateStr(now.date, diff);
      return {
        mode: 'DATE',
        targetDate,
        labelTh: `${w.name} (${formatThaiDate(targetDate, false)})`,
        explicitDateMentioned: true,
      };
    }
  }

  // 6) Explicit NOW keywords
  if (/ตอนนี้|เวลานี้|ขณะนี้|เดี๋ยวนี้|เปิดอยู่ไหม|เปิดอยู่มั้ย/.test(text)) {
    return {
      mode: 'NOW',
      targetDate: now.date,
      labelTh: `ขณะนี้ (${now.time} น.)`,
      explicitDateMentioned: false,
    };
  }

  // 7) "วันนี้" / "มื้อนี้"
  if (/วันนี้|มื้อนี้/.test(text)) {
    return {
      mode: 'NOW',
      targetDate: now.date,
      labelTh: `วันนี้ (${formatThaiDate(now.date, true)})`,
      explicitDateMentioned: true,
    };
  }

  // Default: NOW (real-time check)
  return {
    mode: 'NOW',
    targetDate: now.date,
    labelTh: `ขณะนี้ (${now.time} น.)`,
    explicitDateMentioned: false,
  };
}
