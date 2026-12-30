/**
 * @file backend/src/chatbot/safety/emergency-1669-detector.ts
 * @description ตัวกรองความปลอดภัยด่านหน้า (Pre-processing & Triage Guard):
 *   1. ดักจับอาการฉุกเฉินวิกฤตทั้งภาษากลางและภาษาอีสาน เพื่อแจ้งโทร 1669 ทันทีโดยไม่ผ่าน AI
 *   2. ตรวจจับเลขบัตรประชาชน 13 หลัก หรือเลข HN ที่ผู้ป่วยเผลอส่งมาในแชทสาธารณะ (PDPA)
 *   3. ปิดบังข้อมูลส่วนบุคคล (Masking) ก่อนบันทึกลงตาราง unanswered_logs
 */

export interface EmergencyDetectionResult {
  isEmergency: boolean;
  matchedKeywords: string[];
  severity: 'critical' | 'urgent' | 'none';
}

export interface PdpaPrivacyCheckResult {
  hasSensitiveData: boolean;
  reasonTh: string | null;
}

const CRITICAL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'เจ็บหน้าอก/แน่นหน้าอก',
    regex: /เจ็บหน้าอก|แน่นหน้าอก|เจ็บกลางอก|หัวใจวาย|เจ็บเอิก|แน่นเอิก|จุกเอิก/,
  },
  {
    label: 'หายใจลำบาก/หายใจไม่ออก',
    regex: /หายใจไม่ออก|หายใจลำบาก|หายใจไม่ทัน|หยุดหายใจ|ขาดอากาศ|หอบเหนื่อยรุนแรง|หายใจบ่ออก|หันใจบ่ออก|หอบแฮง/,
  },
  {
    label: 'หมดสติ/ไม่รู้สึกตัว/ชัก',
    regex: /หมดสติ|ไม่รู้สึกตัว|สลบ|ชักเกร็ง|อาการชัก|ปลุกไม่ตื่น|บ่ฮู้สึกโต|ปลุกบ่ตื่น|ชักตาตั้ง/,
  },
  {
    label: 'อาการคล้ายโรคหลอดเลือดสมอง',
    regex: /ปากเบี้ยว|ลิ้นแข็ง|แขนขาอ่อนแรง|พูดไม่ชัดเฉียบพลัน|เส้นเลือดในสมองแตก|เส้นเลือดสมองตีบเฉียบพลัน|แขนขาซา|เว้าบ่ชัด/,
  },
  {
    label: 'เลือดออกมาก/อุบัติเหตุรุนแรง',
    regex: /เลือดออกมาก|เลือดไหลไม่หยุด|ตกเลือด|รถชน|อุบัติเหตุหนัก|อุบัติเหตุรุนแรง|ตกจากที่สูง|เลือดไหลบ่เซา|เลือดออกหลาย|รถตำกัน|รถล้มแฮง/,
  },
  { label: 'ภาวะพิษ/ช็อก/แพ้รุนแรง', regex: /กินยาเกินขนาด|กินสารพิษ|ดื่มยาฆ่าแมลง|แพ้รุนแรง|ช็อก/ },
  {
    label: 'ผู้ป่วยวิกฤต/ช่วยชีวิต/1669',
    regex: /เรียกรถพยาบาล|ขอรถพยาบาล|รถกู้ชีพ|กู้ชีพ|ช่วยชีวิต|ผู้ป่วยวิกฤต|อาการหนักมาก|โทร\s*1669|\b1669\b/,
  },
  { label: 'เจ็บครรภ์คลอดฉุกเฉิน', regex: /น้ำเดิน|จะคลอดแล้ว|ปวดท้องสิคลอด|น้ำคร่ำแตก/ },
];

// ยกเว้นคำถามเชิงสอบถามเวลาทำการ/สถานที่/ข้อมูลทั่วไป เช่น "ห้องฉุกเฉินเปิดตลอดไหม", "เจ็บท้องคลอดต้องไปอาคารใด", "มีรถพยาบาลรับผู้ป่วยไหม"
const INFORMATIONAL_ONLY_REGEX =
  /^(?:ห้อง)?(?:อุบัติเหตุและ)?ฉุกเฉิน.*(?:เปิด|ปิด|กี่โมง|ตลอดไหม|อยู่ตรงไหน|อยู่ที่ไหน|อาคารไหน|เบอร์|วันหยุด)|เจ็บท้องคลอด.*(?:อาคาร|ตึก|จุดไหน|ที่ไหน|เตรียม)|มีรถพยาบาล.*ไหม/;

export function detectEmergency(rawText: string): EmergencyDetectionResult {
  const text = rawText.trim().toLowerCase();
  if (!text) {
    return { isEmergency: false, matchedKeywords: [], severity: 'none' };
  }

  if (INFORMATIONAL_ONLY_REGEX.test(text)) {
    return { isEmergency: false, matchedKeywords: [], severity: 'none' };
  }

  const matched: string[] = [];
  for (const item of CRITICAL_PATTERNS) {
    if (item.regex.test(text)) {
      matched.push(item.label);
    }
  }

  if (matched.length > 0) {
    return {
      isEmergency: true,
      matchedKeywords: matched,
      severity: 'critical',
    };
  }

  // Exact urgent plea like "ฉุกเฉินช่วยด้วย" / "อาการหนักต้องทำอย่างไร"
  if (/ฉุกเฉิน.*ช่วยด้วย|ช่วยด้วย.*ฉุกเฉิน|มีคนเป็นลม|อาการหนัก.*ช่วย/.test(text)) {
    return {
      isEmergency: true,
      matchedKeywords: ['คำขอความช่วยเหลือฉุกเฉิน'],
      severity: 'urgent',
    };
  }

  return { isEmergency: false, matchedKeywords: [], severity: 'none' };
}

/**
 * ตรวจสอบว่าผู้ใช้งานเผลอส่งเลขบัตรประชาชน 13 หลัก หรือเลข HN เฉพาะบุคคลในห้องแชทสาธารณะหรือไม่
 * ตามแนวทางความปลอดภัยข้อมูลส่วนบุคคล (PDPA) ของโรงพยาบาล
 */
export function detectPdpaSensitiveData(rawText: string): PdpaPrivacyCheckResult {
  const text = rawText.trim();
  if (!text) return { hasSensitiveData: false, reasonTh: null };

  // ตรวจจับเลขบัตรประชาชน 13 หลัก (ทั้งแบบติดกัน 13 ตัว หรือคั่นด้วยขีด/เว้นวรรค เช่น 1-4601-00123-45-6)
  const nationalIdFormatted = /(?<!\d)\d[\s-]?\d{4}[\s-]?\d{5}[\s-]?\d{2}[\s-]?\d(?!\d)/;
  const nationalIdContinuous = /(?<!\d)\d{13}(?!\d)/;
  if (nationalIdFormatted.test(text) || nationalIdContinuous.test(text)) {
    return {
      hasSensitiveData: true,
      reasonTh: 'เลขบัตรประจำตัวประชาชน 13 หลัก',
    };
  }

  // ตรวจจับการส่งเลข HN พร้อมตัวเลข เช่น "HN 1234567" หรือ "HN:6501234"
  if (/\bhn\s*[:#-]?\s*\d{4,10}\b/i.test(text)) {
    return {
      hasSensitiveData: true,
      reasonTh: 'หมายเลขประจำตัวผู้ป่วย (HN)',
    };
  }

  return { hasSensitiveData: false, reasonTh: null };
}

/**
 * ล้างข้อมูลส่วนบุคคล (PDPA Data Masking) ออกจากข้อความคำถามก่อนบันทึกลงตาราง unanswered_logs
 * ห้ามเก็บเลขบัตรประชาชน, เลข HN, เบอร์โทรศัพท์ส่วนตัว หรืออีเมลของผู้ป่วยโดยเด็ดขาด
 */
export function sanitizeQueryForPdpaLog(rawText: string): string {
  return rawText
    .trim()
    .replace(/(?<!\d)\d[\s-]?\d{4}[\s-]?\d{5}[\s-]?\d{2}[\s-]?\d(?!\d)/g, '[REDACTED_ID]')
    .replace(/(?<!\d)\d{13}(?!\d)/g, '[REDACTED_ID]')
    .replace(/\bhn\s*[:#-]?\s*\d{4,10}\b/gi, '[REDACTED_HN]')
    .replace(/(?<!\d)0[689]\d[\s-]?\d{3}[\s-]?\d{4}(?!\d)/g, '[REDACTED_PHONE]')
    .replace(/(?<!\d)0[2-57]\d[\s-]?\d{3}[\s-]?\d{3,4}(?!\d)/g, '[REDACTED_PHONE]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\s+/g, ' ')
    .slice(0, 400);
}
