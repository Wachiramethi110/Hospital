import type { ClinicWithSchedules } from '../database/database-types.js';
import type { HolidayRepository } from '../database/queries/holiday-queries.js';
import type { BangkokDateTime } from './thai-time/thai-clock.js';
import { parseThaiTimeQuery, type ParsedTimeQuery } from './thai-time/thai-date-understanding.js';

export type RoutedIntent =
  | { type: 'WELCOME' }
  | { type: 'OPEN_NOW' }
  | { type: 'CLINIC_SCHEDULE'; clinic: ClinicWithSchedules; time: ParsedTimeQuery }
  | { type: 'DAY_OVERVIEW'; time: ParsedTimeQuery }
  | { type: 'CLINICS_MENU' }
  | { type: 'HOLIDAYS_LIST' }
  | { type: 'CONTACT' }
  | { type: 'HANDOVER' }
  | { type: 'START_HUMAN_CHAT' }
  | { type: 'RESUME_BOT' }
  | { type: 'FAQ_BY_ID'; faqId: number }
  | { type: 'FEEDBACK'; logId: number; helpful: boolean }
  | { type: 'UNROUTED'; time: ParsedTimeQuery };

const HOSPITAL_GENERIC_ALIASES = new Set(['โรงพยาบาล', 'รพ', 'หาหมอ', 'ตรวจโรค']);

const SCHEDULE_SIGNAL_REGEX =
  /เปิด|ปิด|กี่โมง|กี่ทุ่ม|เวลาเปิด|เวลาปิด|เวลาทำการ|วันทำการ|วันหยุด|เสาร์|อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|พรุ่งนี้|มะรืน|วันนี้|ตอนนี้|ช่วงเช้า|ช่วงบ่าย|ช่วงเย็น|ตอนเช้า|ตอนบ่าย|ตอนเย็น|ตาราง|รับบัตร|คิว|นอกเวลา|ในเวลา/;

const CLINIC_ONLY_TIME_SIGNAL_REGEX = /วันไหน|ออกตรวจ/;

const CONTACT_SIGNAL_REGEX =
  /เบอร์โทร|เบอร์|โทรหา|โทรศัพท์|ติดต่อรพ|ติดต่อโรงพยาบาล|ที่อยู่|แผนที่|อยู่ตรงไหน|อยู่ไหน|ไปยังไง|พิกัด|เว็บไซต์/;

const START_HUMAN_CHAT_REGEX =
  /ติดต่อเจ้าหน้าที่|คุยกับเจ้าหน้าที่|คุยกับคน|คุยกับพนักงาน|คุยกับแอดมิน|ให้คนมาตอบ|ให้พนักงานตอบ|ให้เจ้าหน้าที่ตอบ|ขอคุยกับเจ้าหน้าที่|สอบถามเจ้าหน้าที่|แอดมินช่วย/;

const RESUME_BOT_REGEX =
  /กลับไปใช้บอท|เปิดบอท|ใช้บอทต่อ|ปิดแชทเจ้าหน้าที่|จบการสนทนา|กลับเมนูบอท/;

const HOLIDAY_LIST_SIGNAL_REGEX =
  /วันหยุดราชการ|วันหยุดนักขัตฤกษ์|ปฏิทินวันหยุด|วันหยุดปีนี้|วันหยุดเดือน/;

const CLINICS_MENU_SIGNAL_REGEX =
  /มีคลินิกอะไร|คลินิกทั้งหมด|รายชื่อคลินิก|ตารางคลินิก|มีแผนกอะไร|แผนกทั้งหมด|ดูแผนก/;

const GREETING_REGEX =
  /^(?:สวัสดี|หวัดดี|ดีครับ|ดีค่ะ|hi|hello|start|เริ่ม|เริ่มต้น|เมนู|menu|ช่วยด้วย|ช่วยเหลือ|help)[!.\sครับค่ะคะๆ]*$/i;

export function parsePostbackData(
  data: string,
  clinics: ClinicWithSchedules[],
  now: BangkokDateTime,
  holidaysRepo: HolidayRepository,
): RoutedIntent {
  const params = new URLSearchParams(data);
  const action = params.get('action') ?? '';

  switch (action) {
    case 'open_now':
      return { type: 'OPEN_NOW' };
    case 'clinics_menu':
      return { type: 'CLINICS_MENU' };
    case 'holidays':
      return { type: 'HOLIDAYS_LIST' };
    case 'contact':
      return { type: 'CONTACT' };
    case 'handover':
      return { type: 'HANDOVER' };
    case 'start_human_chat':
      return { type: 'START_HUMAN_CHAT' };
    case 'resume_bot':
      return { type: 'RESUME_BOT' };
    case 'welcome':
      return { type: 'WELCOME' };
    case 'clinic': {
      const id = params.get('id') ?? '';
      const clinic = clinics.find((c) => c.id === id);
      if (clinic) {
        const dayHint = params.get('day') ?? '';
        const time = dayHint
          ? parseThaiTimeQuery(dayHint, now, holidaysRepo)
          : {
              mode: 'NOW' as const,
              targetDate: now.date,
              labelTh: `ขณะนี้ (${now.time} น.)`,
              explicitDateMentioned: false,
            };
        return { type: 'CLINIC_SCHEDULE', clinic, time };
      }
      return { type: 'CLINICS_MENU' };
    }
    case 'day': {
      const hint = params.get('hint') ?? 'พรุ่งนี้';
      const time = parseThaiTimeQuery(hint, now, holidaysRepo);
      return { type: 'DAY_OVERVIEW', time };
    }
    case 'faq': {
      const faqId = Number(params.get('id'));
      if (Number.isInteger(faqId) && faqId > 0) {
        return { type: 'FAQ_BY_ID', faqId };
      }
      return { type: 'WELCOME' };
    }
    case 'feedback': {
      const logId = Number(params.get('logId'));
      const helpful = params.get('helpful') === '1';
      if (Number.isInteger(logId) && logId > 0) {
        return { type: 'FEEDBACK', logId, helpful };
      }
      return { type: 'WELCOME' };
    }
    default:
      return {
        type: 'UNROUTED',
        time: parseThaiTimeQuery(data, now, holidaysRepo),
      };
  }
}

/**
 * Matches a specific clinic from Thai text. Avoids over-matching generic "โรงพยาบาล"
 * so "โรงพยาบาลเปิดกี่โมง" routes to the rich hospital-wide overview instead of OPD-only.
 */
export function matchSpecificClinic(
  rawText: string,
  clinics: ClinicWithSchedules[],
): ClinicWithSchedules | null {
  const lower = rawText.toLowerCase().trim();
  let bestClinic: ClinicWithSchedules | null = null;
  let bestScore = 0;

  for (const clinic of clinics) {
    let score = 0;
    const candidates = [
      clinic.name_th.toLowerCase(),
      clinic.short_name_th.toLowerCase(),
      clinic.code.toLowerCase(),
      ...clinic.aliases.map((a) => a.toLowerCase()),
    ];

    for (const alias of candidates) {
      const trimmed = alias.trim();
      if (!trimmed || trimmed.length < 2) continue;
      if (HOSPITAL_GENERIC_ALIASES.has(trimmed)) continue;

      if (lower.includes(trimmed)) {
        // Prioritize longer, more specific clinic names/aliases (e.g. "คลินิกนอกเวลา" > "นอกเวลา")
        const weight = trimmed.length * 2 + (clinic.category === 'smc' && trimmed.includes('smc') ? 10 : 0);
        if (weight > score) score = weight;
      }
    }

    // Disambiguate "คลินิกนอกเวลา" -> prefer SMC over generic after-hours unless "ทั่วไป" mentioned
    if (clinic.id === 'smc' && /คลินิกนอกเวลา|คลินิกพิเศษ|smc/.test(lower)) {
      score += 8;
    }
    if (clinic.id === 'opd-afterhours' && /นอกเวลา.*ทั่วไป|ตรวจทั่วไป.*นอกเวลา/.test(lower)) {
      score += 12;
    }
    // Avoid matching generic "ยา" inside unrelated words like "พยาธิ", "พยาบาล"
    if (clinic.id === 'pharmacy' && score <= 4 && !/ห้องยา|จ่ายยา|รับยา|เภสัช/.test(lower)) {
      score = 0;
    }
    // Avoid matching "ตา" inside "ตาราง", "ติดตาม", "มาตรฐาน"
    if (
      clinic.id === 'eye-ent' &&
      !/คลินิกตา|หมอตา|ตรวจตา|จักษุ|ต้อกระจก|หู\s*คอ\s*จมูก|หูคอจมูก|\bent\b|โสต/.test(lower)
    ) {
      score = 0;
    }
    // Avoid matching "ข้อ" inside "ข้อมูล", "ข้อสงสัย"
    if (
      clinic.id === 'ortho' &&
      !/กระดูก|กระดูกและข้อ|ออร์โธ|ปวดหลัง|ปวดเข่า|ใส่เฝือก|ถอดเฝือก/.test(lower)
    ) {
      score = 0;
    }
    // Avoid matching "ฟัน" inside unrelated strings unless dental-like
    if (
      clinic.id === 'dental' &&
      !/ทันตกรรม|ทำฟัน|หมอฟัน|ถอนฟัน|อุดฟัน|ขูดหินปูน|ปวดฟัน|คลินิกฟัน/.test(lower)
    ) {
      score = 0;
    }

    if (score > bestScore) {
      bestScore = score;
      bestClinic = clinic;
    }
  }

  return bestScore > 0 ? bestClinic : null;
}

export function routeTextIntent(
  rawText: string,
  clinics: ClinicWithSchedules[],
  now: BangkokDateTime,
  holidaysRepo: HolidayRepository,
): RoutedIntent {
  const text = rawText.trim();
  const time = parseThaiTimeQuery(text, now, holidaysRepo);

  if (GREETING_REGEX.test(text)) {
    return { type: 'WELCOME' };
  }

  if (RESUME_BOT_REGEX.test(text)) {
    return { type: 'RESUME_BOT' };
  }

  if (START_HUMAN_CHAT_REGEX.test(text)) {
    return { type: 'START_HUMAN_CHAT' };
  }

  if (CLINICS_MENU_SIGNAL_REGEX.test(text)) {
    return { type: 'CLINICS_MENU' };
  }

  // Visiting hours should go to FAQ (Stage 2) rather than clinic hours
  if (/เยี่ยมไข้|เยี่ยมผู้ป่วย|เวลาเยี่ยม|เยี่ยมคนป่วย/.test(text)) {
    return { type: 'UNROUTED', time };
  }

  // Specific fee/difference questions about SMC or medical certificate process -> let FAQ answer richly
  if (/ค่าบริการ|แพงไหม|ต่างจาก|เบิกได้ไหม|ต้องทำอย่างไร|เตรียมเอกสาร|เอกสารอะไร|สิทธิ|บัตรทอง|ประกันสังคม/.test(text)) {
    return { type: 'UNROUTED', time };
  }

  // Explicit clinic schedule question
  const matchedClinic = matchSpecificClinic(text, clinics);
  const hasScheduleSignal = SCHEDULE_SIGNAL_REGEX.test(text) || time.explicitDateMentioned;

  if (
    matchedClinic &&
    (hasScheduleSignal || CLINIC_ONLY_TIME_SIGNAL_REGEX.test(text) || text.length <= 24)
  ) {
    // If user ONLY asked "เบอร์โทร SMC" -> clinic detail already shows SMC phone + hours!
    return { type: 'CLINIC_SCHEDULE', clinic: matchedClinic, time };
  }

  // Holiday list question without a specific named holiday date
  if (HOLIDAY_LIST_SIGNAL_REGEX.test(text) && !time.matchedHolidayName && !/เปิดไหม|ปิดไหม/.test(text)) {
    return { type: 'HOLIDAYS_LIST' };
  }

  // "วันหยุดนักขัตฤกษ์เปิดไหม" (general holiday policy)
  if (HOLIDAY_LIST_SIGNAL_REGEX.test(text) && !time.matchedHolidayName && /เปิด|ปิด/.test(text)) {
    return { type: 'HOLIDAYS_LIST' };
  }

  // Contact & Location
  if (CONTACT_SIGNAL_REGEX.test(text) && !hasScheduleSignal) {
    return { type: 'CONTACT' };
  }

  // General hospital open/close query (e.g. "ตอนนี้เปิดไหม", "โรงพยาบาลเปิดกี่โมง", "พรุ่งนี้เปิดไหม", "เสาร์อาทิตย์เปิดไหม", "สงกรานต์เปิดไหม")
  if (hasScheduleSignal) {
    if (time.mode === 'NOW' && !time.explicitDateMentioned) {
      return { type: 'OPEN_NOW' };
    }
    return { type: 'DAY_OVERVIEW', time };
  }

  return { type: 'UNROUTED', time };
}
