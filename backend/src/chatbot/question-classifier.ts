/**
 * @file backend/src/chatbot/question-classifier.ts
 * @description ตัวจำแนกเจตนาคำถามภาษาไทยและภาษาอีสาน (Deterministic Intent Router)
 *   แยกแยะว่าผู้ใช้ต้องการเช็คเวลาเปิด-ปิด, ดูตารางคลินิก, ดูวันหยุด, ติดต่อโรงพยาบาล,
 *   สลับไปคุยกับเจ้าหน้าที่ หรือส่งต่อไปค้นหาในคลังความรู้ FAQ 27 หมวดหมู่
 */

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
  | { type: 'TRIAGE_START'; symptomText?: string }
  | { type: 'TRIAGE_GROUP'; value: string }
  | { type: 'TRIAGE_DURATION'; value: string }
  | { type: 'TRIAGE_CANCEL' }
  | { type: 'UNROUTED'; time: ParsedTimeQuery };

const HOSPITAL_GENERIC_ALIASES = new Set(['โรงพยาบาล', 'รพ', 'หาหมอ', 'ตรวจโรค']);

const SCHEDULE_SIGNAL_REGEX =
  /เปิด(?!รับสมัคร)|ปิด|กี่โมง|จักโมง|กี่ทุ่ม|เวลาเปิด|เวลาปิด|เวลาทำการ|วันทำการ|วันเปิดทำการ|เวลาเปิดบริการ|วันหยุด|เสาร์|อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัส|ศุกร์|พรุ่งนี้|มื้ออื่น|มะรืน|วันนี้|มื้อนี้|ตอนนี้|ช่วงเช้า|ช่วงบ่าย|ช่วงเย็น|ตอนเช้า|ตอนบ่าย|ตอนเย็น|รับบัตรคิว|ปิดรับบัตร|ตัดคิว|นอกเวลา|ในเวลา|มีตรวจ|ได้ช่วงไหน/;

// คำกริยาหรือคำบ่งชี้ว่าถามเรื่องเวลาเปิด-ปิด/ตารางตรวจจริงๆ (ป้องกันประโยคทั่วไปที่มีแค่คำว่า "วันนี้/พรุ่งนี้" เช่น "พรุ่งนี้ฝนจะตกไหม" หลุดเข้าตารางเวลา)
const HOURS_ACTION_SIGNAL_REGEX =
  /เปิด(?!รับสมัคร)|ปิด|กี่โมง|จักโมง|กี่ทุ่ม|เวลาเปิด|เวลาปิด|เวลาทำการ|วันทำการ|วันเปิดทำการ|เวลาเปิดบริการ|วันหยุด|รับบัตรคิว|ปิดรับบัตร|ตัดคิว|นอกเวลา|ในเวลา|มีตรวจ|ออกตรวจ|ตรวจวันไหน|ได้ช่วงไหน/;

const CLINIC_ONLY_TIME_SIGNAL_REGEX = /ตรวจวันไหน|ออกตรวจวัน|เปิดวันไหน|เปิดตลอด|ตรวจมื้อใด๋|เปิดมื้อใด๋/;

const EXPLICIT_HOURS_QUESTION_REGEX =
  /เปิด(?!รับสมัคร).*(?:ไหม|บ่)|เปิด.*มั้ย|เปิด.*หรือเปล่า|ปิด.*(?:ไหม|บ่)|เปิด(?:กี่โมง|จักโมง)|ปิด(?:กี่โมง|จักโมง)|เปิดถึง(?:กี่โมง|จักโมง)|เปิดตลอด(?:ไหม|บ่)|เปิด(?:วันไหน|มื้อใด๋)|ตรวจ(?:วันไหน|มื้อใด๋)|ออกตรวจวัน|มีตรวจ(?:หรือเปล่า|บ่)|ตรวจนอกเวลาได้ช่วงไหน/;

// คำถามเชิงขั้นตอน เอกสาร สิทธิ ราคา สถานที่เฉพาะจุด การจองคิว หรือการเตรียมตัว ให้ส่งไปตอบด้วยคลังความรู้ FAQ 27 หมวดหมู่
const PROCEDURAL_FAQ_BYPASS_REGEX =
  /ค่าบริการ|ค่ารักษา|ค่าตรวจ|ค่าห้อง|ค่าใช้จ่าย|ค่ามัดจำ|ราคา|เท่าไร|เท่าไหร่|แพงไหม|ต่างจาก|เบิกได้ไหม|ร่วมจ่าย|จ่ายเงิน|ชำระเงิน|\bqr\b|ใบเสร็จ|ต้องทำอย่างไร|ทำอย่างไร|ทำยังไง|เตรียมเอกสาร|เอกสารอะไร|ใช้เอกสาร|สิทธิ|บัตรทอง|30\s*บาท|สามสิบบาท|ประกันสังคม|ข้าราชการ|เบิกตรง|กรมบัญชีกลาง|เปลี่ยนโรงพยาบาล|ย้ายสิทธิ|เสียเงินไหม|ใบส่งตัว|ส่งตัว|ส่งต่อ|refer|รีเฟอร์|เลื่อนนัด|ยกเลิกนัด|ใบนัด|ผิดนัด|ขาดนัด|ตรวจสอบวันนัด|ตรวจสอบนัด|จองคิว|จองนัด|ต้องนัด|นัดไหม|นัดก่อน|นัดอย่างไร|นัดล่วงหน้า|นัดออนไลน์|ตรวจครั้งแรก|เคยมีประวัติ|ทำบัตรใหม่|เปลี่ยนชื่อ|แก้ไขชื่อ|เปลี่ยนที่อยู่|เปลี่ยนเบอร์|สำเนาเวชระเบียน|สำเนาประวัติ|ขอประวัติ|ยาหมด|ยาเดิม|ยาโรคประจำตัว|รับยาต่อเนื่อง|ต่อยา|วิธีกินยา|กินยายังไง|แพ้ยา|ยาแพ้|ไปรษณีย์|งดอาหาร|อดอาหาร|งดน้ำ|กี่ชั่วโมง|ผลเลือด|ผลแล็บ|ผลแลป|ผลตรวจ|ผลเอกซเรย์|ผล\s*mri|เตรียมตัว|ใช้เวลานาน|ใบรับรองแพทย์|หนังสือรับรอง|เคลมประกัน|เบิกประกัน|ใบมรณบัตร|รับเอกสารแทน|เยี่ยม|เฝ้าไข้|ห้องพิเศษ|\bicu\b|นอนรักษา|นอนโรงพยาบาล|แอดมิท|admit|เจ็บท้องคลอด|พัฒนาการเด็ก|หลังคลอด|ฝากครรภ์ครั้งแรก|ไข้หวัดใหญ่|สุนัขกัด|หมากัด|พิษสุนัขบ้า|บาดทะยัก|สมุดวัคซีน|เข็มกระตุ้น|ขูดหินปูน|ถอนฟัน|อุดฟัน|ฟันคุด|ปวดฟัน|ฟันปลอม|รักษารากฟัน|จัดฟัน|หลอดเลือดสมอง|อัมพฤกษ์|เครื่องช่วยเดิน|อุปกรณ์ช่วยเดิน|ฝึกเดิน|นักจิตวิทยา|เครียด|ซึมเศร้า|นอนไม่หลับ|วิตกกังวล|1323|ผู้ป่วยเก่า|ที่จอดรถ|จอดรถ|ลานจอดรถ|ผู้พิการ|ทางลาด|ลิฟต์|ชั้นอะไร|แผนผัง|อยู่ตรงไหน|อยู่ที่ไหน|อยู่ไหน|ไปจุดไหน|ไปที่ไหน|ไปคลินิกไหน|ไปอาคารใด|เข้ารับบริการตรงไหน|ติดต่อใคร|ติดต่อไหน|ติดต่อหน่วยงาน|เบอร์ห้อง|เบอร์คลินิก|เบอร์หน่วยงาน|เบอร์ภายใน|ฝ่ายบุคคล|ร้องเรียน|ร้องทุกข์|แจ้งปัญหา|ความพึงพอใจ|คำชม|ชมเชย|ข้อเสนอแนะ|หมอพร้อม|moh\s*prompt|mohpromt|moph|บริการออนไลน์|รถเข็น|วีลแชร์|wheelchair|ผู้สูงอายุ|สังคมสงเคราะห์|ผู้ป่วยติดเตียง|บริจาคสิ่งของ|บริจาคเงิน|บริจาคอวัยวะ|บริจาคดวงตา|สมัครงาน|รับสมัคร|ตำแหน่งว่าง|ฝึกงาน|สหกิจ|ผลสอบ|สอบแข่งขัน|ติดต่อราชการ|จัดซื้อจัดจ้าง|ตารางแพทย์เดือนนี้/;

const GENERAL_HOSPITAL_CONTACT_REGEX =
  /^(?:ขอ)?(?:เบอร์โทร|เบอร์ติดต่อ|โทรศัพท์|ติดต่อโรงพยาบาล|ติดต่อรพ|เบอร์ประชาสัมพันธ์|ขอเบอร์ประชาสัมพันธ์|ที่ตั้งโรงพยาบาล|โรงพยาบาลอยู่ตรงไหน|โรงพยาบาลอยู่ที่ไหน|รพ\.?อยู่ไหน|แผนที่โรงพยาบาล|พิกัดโรงพยาบาล|เว็บไซต์โรงพยาบาล)[!?\sครับค่ะคะหน่อย]*$/i;

const HANDOVER_INFO_QUESTION_REGEX =
  /(?:คุยกับเจ้าหน้าที่|ติดต่อเจ้าหน้าที่|เจ้าหน้าที่ตอบแชท).*(?:ต้องทำอย่างไร|ทำยังไง|ได้ไหม|ไหม|หรือเปล่า|มั้ย)|มีเจ้าหน้าที่ตอบแชท(?:ไหม|หรือเปล่า|มั้ย)/;

const START_HUMAN_CHAT_REGEX =
  /ติดต่อเจ้าหน้าที่|ติดต่อแอดมิน|คุยกับเจ้าหน้าที่|คุยกับคน|คุยกับพนักงาน|คุยกับแอดมิน|ให้คนมาตอบ|ให้พนักงานตอบ|ให้เจ้าหน้าที่ตอบ|เจ้าหน้าที่ตอบ|ขอคุยกับเจ้าหน้าที่|สอบถามเจ้าหน้าที่|แอดมินช่วย/;

const RESUME_BOT_REGEX =
  /กลับไปใช้บอท|เปิดบอท|ใช้บอทต่อ|ปิดแชทเจ้าหน้าที่|จบการสนทนา|กลับเมนูบอท/;

const HOLIDAY_LIST_SIGNAL_REGEX =
  /วันหยุดราชการ|วันหยุดนักขัตฤกษ์|ปฏิทินวันหยุด|วันหยุดปีนี้|วันหยุดเดือน/;

const CLINICS_MENU_SIGNAL_REGEX =
  /^(?:ขอ)?(?:ดู)?(?:มีคลินิกอะไร|คลินิกทั้งหมด|รายชื่อคลินิก|ตารางคลินิก|มีแผนกอะไร|แผนกทั้งหมด|ดูแผนก)[!?\sบ้างครับค่ะคะหน่อย]*$/;

const GREETING_REGEX =
  /^(?:สวัสดี|หวัดดี|ดีจ้า|ดรจ้า|ดีคับ|ดีครับ|ดีค่ะ|ทักครับ|ทักค่ะ|ทักจ้า|ฮัลโหล|สอบถามหน่อย|สอบถามครับ|สอบถามค่ะ|hi|hello|hey|start|เริ่ม|เริ่มต้น|เมนู|เมนูหลัก|ขอเมนูหลัก|ขอเมนู|menu|ช่วยด้วย|ช่วยเหลือ|help)[!?\sจ้าครับคับค่ะคะหน่อยๆ]*$/i;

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
    case 'triage_start':
      return { type: 'TRIAGE_START', symptomText: params.get('symptom') ?? undefined };
    case 'triage_group':
      return { type: 'TRIAGE_GROUP', value: params.get('v') ?? '' };
    case 'triage_duration':
      return { type: 'TRIAGE_DURATION', value: params.get('v') ?? '' };
    case 'triage_cancel':
      return { type: 'TRIAGE_CANCEL' };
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
    // Avoid matching "ฟัน" inside unrelated strings unless dental-like (รวมคำภาษาอีสาน "แข่ว")
    if (
      clinic.id === 'dental' &&
      !/ทันตกรรม|ทำฟัน|หมอฟัน|ถอนฟัน|อุดฟัน|ขูดหินปูน|ปวดฟัน|คลินิกฟัน|แข่ว/.test(lower)
    ) {
      score = 0;
    }
    // Avoid matching "บัตร" in "บัตรทอง" / "บัตรประชาชน" as ห้องบัตร
    if (
      clinic.id === 'medical-records' &&
      !/ห้องบัตร|เวชระเบียน|ทำบัตรผู้ป่วย|ลงทะเบียนผู้ป่วย/.test(lower)
    ) {
      score = 0;
    }
    // Avoid matching generic "เด็ก" in "สิทธิเด็ก" unless pediatric clinic terms are used
    if (
      clinic.id === 'pediatrics' &&
      !/กุมาร|หมอเด็ก|คลินิกเด็ก|คลินิกเด็กดี|คลินิกวัคซีน/.test(lower)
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

  // คำถามเชิงสอบถามวิธีคุยกับเจ้าหน้าที่ เช่น "อยากคุยกับเจ้าหน้าที่ต้องทำอย่างไร?" หรือ "มีเจ้าหน้าที่ตอบแชทไหม?"
  // แสดงการ์ดเมนูติดต่อเจ้าหน้าที่พร้อมปุ่มกดสลับโหมด โดยไม่ปิดบอทกะทันหัน
  if (HANDOVER_INFO_QUESTION_REGEX.test(text)) {
    return { type: 'HANDOVER' };
  }

  if (START_HUMAN_CHAT_REGEX.test(text)) {
    return { type: 'START_HUMAN_CHAT' };
  }

  if (CLINICS_MENU_SIGNAL_REGEX.test(text)) {
    return { type: 'CLINICS_MENU' };
  }

  if (GENERAL_HOSPITAL_CONTACT_REGEX.test(text)) {
    return { type: 'CONTACT' };
  }

  // หากถามถึงร้านค้า/โรงอาหาร/สิ่งอำนวยความสะดวกที่ไม่ใช่คลินิก (เช่น "ร้านตัดผมเปิดไหม", "โรงอาหารเปิดกี่โมง") ให้ส่งไป Stage 2 FAQ / Stage 3 AI แทนตารางเปิดคลินิก
  if (/ร้าน(?!ยา)|โรงอาหาร|ศูนย์อาหาร|เซเว่น|7-11|คาเฟ่|ตู้\s*atm/i.test(text)) {
    return { type: 'UNROUTED', time };
  }

  const isExplicitHoursQuestion = EXPLICIT_HOURS_QUESTION_REGEX.test(text);
  const isProceduralFaqQuestion = PROCEDURAL_FAQ_BYPASS_REGEX.test(text);

  // คำถามเชิงขั้นตอน สิทธิ เอกสาร ราคา การจองคิว สถานที่เฉพาะจุด -> ให้ Stage 2 FAQ (27 หมวด) ตอบอย่างละเอียดตรงประเด็น
  if (isProceduralFaqQuestion && !isExplicitHoursQuestion) {
    return { type: 'UNROUTED', time };
  }

  // Explicit clinic schedule question (เช่น "คลินิกเบาหวานตรวจวันไหน?", "วันหยุดราชการห้องบัตรเปิดไหม?", "ห้องยาปิดกี่โมง?")
  const matchedClinic = matchSpecificClinic(text, clinics);
  const hasScheduleSignal = SCHEDULE_SIGNAL_REGEX.test(text) || time.explicitDateMentioned;

  if (
    matchedClinic &&
    (isExplicitHoursQuestion ||
      hasScheduleSignal ||
      CLINIC_ONLY_TIME_SIGNAL_REGEX.test(text) ||
      (!isProceduralFaqQuestion && text.length <= 22 && !/\?|ไหม|หรือ|อย่างไร|ยังไง|ไหน|อะไร|ใคร/.test(text)))
  ) {
    return { type: 'CLINIC_SCHEDULE', clinic: matchedClinic, time };
  }

  // คำถามปฏิทินและนโยบายวันหยุดราชการภาพรวม (ไม่ได้ระบุคลินิกเจาะจง)
  if (HOLIDAY_LIST_SIGNAL_REGEX.test(text) && !matchedClinic) {
    return { type: 'HOLIDAYS_LIST' };
  }

  // General hospital open/close query (e.g. "ตอนนี้เปิดไหม", "พรุ่งนี้โรงพยาบาลเปิดไหม", "วันเสาร์มีตรวจหรือเปล่า", "สงกรานต์เปิดไหม")
  if (HOURS_ACTION_SIGNAL_REGEX.test(text) && !isProceduralFaqQuestion) {
    if (time.mode === 'NOW' && !time.explicitDateMentioned) {
      return { type: 'OPEN_NOW' };
    }
    return { type: 'DAY_OVERVIEW', time };
  }

  return { type: 'UNROUTED', time };
}
