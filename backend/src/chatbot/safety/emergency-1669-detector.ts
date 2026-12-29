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
  { label: 'เจ็บหน้าอก/แน่นหน้าอก', regex: /เจ็บหน้าอก|แน่นหน้าอก|เจ็บกลางอก|หัวใจวาย/ },
  {
    label: 'หายใจลำบาก/หายใจไม่ออก',
    regex: /หายใจไม่ออก|หายใจลำบาก|หายใจไม่ทัน|หยุดหายใจ|ขาดอากาศ|หอบเหนื่อยรุนแรง/,
  },
  { label: 'หมดสติ/ไม่รู้สึกตัว/ชัก', regex: /หมดสติ|ไม่รู้สึกตัว|สลบ|ชักเกร็ง|อาการชัก|ปลุกไม่ตื่น/ },
  {
    label: 'อาการคล้ายโรคหลอดเลือดสมอง',
    regex: /ปากเบี้ยว|ลิ้นแข็ง|แขนขาอ่อนแรง|พูดไม่ชัดเฉียบพลัน|เส้นเลือดในสมองแตก|เส้นเลือดสมองตีบเฉียบพลัน/,
  },
  {
    label: 'เลือดออกมาก/อุบัติเหตุรุนแรง',
    regex: /เลือดออกมาก|เลือดไหลไม่หยุด|ตกเลือด|รถชน|อุบัติเหตุหนัก|อุบัติเหตุรุนแรง|ตกจากที่สูง/,
  },
  { label: 'ภาวะพิษ/ช็อก/แพ้รุนแรง', regex: /กินยาเกินขนาด|กินสารพิษ|ดื่มยาฆ่าแมลง|แพ้รุนแรง|ช็อก/ },
  {
    label: 'ผู้ป่วยวิกฤต/ช่วยชีวิต/1669',
    regex: /เรียกรถพยาบาล|ขอรถพยาบาล|รถกู้ชีพ|กู้ชีพ|ช่วยชีวิต|ผู้ป่วยวิกฤต|อาการหนักมาก|โทร\s*1669|\b1669\b/,
  },
  { label: 'เจ็บครรภ์คลอดฉุกเฉิน', regex: /น้ำเดิน|จะคลอดแล้ว/ },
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
