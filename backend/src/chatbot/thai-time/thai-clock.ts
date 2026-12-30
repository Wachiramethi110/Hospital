/**
 * @file backend/src/chatbot/thai-time/thai-clock.ts
 * @description ตัวช่วยคำนวณวัน-เวลาตามเขตเวลาประเทศไทย (Asia/Bangkok, UTC+7)
 *   เพื่อให้บอทตอบสถานะเปิด-ปิดได้ตรงเวลาจริงเสมอ แม้เซิร์ฟเวอร์จะตั้งเป็น UTC
 */

export const BANGKOK_TZ = 'Asia/Bangkok';

export const THAI_WEEKDAY_NAMES = [
  'วันอาทิตย์',
  'วันจันทร์',
  'วันอังคาร',
  'วันพุธ',
  'วันพฤหัสบดี',
  'วันศุกร์',
  'วันเสาร์',
] as const;

export const THAI_SHORT_WEEKDAY_NAMES = [
  'อา.',
  'จ.',
  'อ.',
  'พ.',
  'พฤ.',
  'ศ.',
  'ส.',
] as const;

export const THAI_SHORT_MONTH_NAMES = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
] as const;

export const THAI_FULL_MONTH_NAMES = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
] as const;

export interface BangkokDateTime {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  minutesOfDay: number;
  dayOfWeek: number; // 0 = Sun ... 6 = Sat
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  iso: string;
}

const bkkPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BANGKOK_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function toBangkokDateTime(inputDate: Date = new Date()): BangkokDateTime {
  const parts = bkkPartsFormatter.formatToParts(inputDate);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  // Intl hour12:false can occasionally return '24' for midnight in some locales
  const rawHour = Number(map.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute);

  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const dayOfWeek = getDayOfWeekFromDateStr(date);

  return {
    date,
    time,
    minutesOfDay: hour * 60 + minute,
    dayOfWeek,
    year,
    month,
    day,
    hour,
    minute,
    iso: `${date}T${time}:00+07:00`,
  };
}

export function getDayOfWeekFromDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return 0;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDaysToDateStr(dateStr: string, offsetDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function parseHHMM(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return 0;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h * 60 + m;
}

export function formatThaiDate(dateStr: string, includeWeekday = true): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const beYear = y + 543;
  const monthLabel = THAI_SHORT_MONTH_NAMES[m - 1] ?? '';
  const base = `${d} ${monthLabel} ${beYear}`;
  if (!includeWeekday) return base;
  const dow = getDayOfWeekFromDateStr(dateStr);
  const weekday = THAI_WEEKDAY_NAMES[dow] ?? '';
  return `${weekday}ที่ ${base}`;
}

export function formatBangkokNowLabel(now: BangkokDateTime): string {
  return `${formatThaiDate(now.date, true)} เวลา ${now.time} น.`;
}
