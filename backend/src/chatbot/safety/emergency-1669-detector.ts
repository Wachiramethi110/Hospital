export interface EmergencyDetectionResult {
  isEmergency: boolean;
  matchedKeywords: string[];
  severity: 'critical' | 'urgent' | 'none';
}

const CRITICAL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'เจ็บหน้าอก/แน่นหน้าอก', regex: /เจ็บหน้าอก|แน่นหน้าอก|เจ็บกลางอก|หัวใจวาย/ },
  { label: 'หายใจไม่ออก/หอบเหนื่อยรุนแรง', regex: /หายใจไม่ออก|หายใจไม่ทัน|หยุดหายใจ|ขาดอากาศ/ },
  { label: 'หมดสติ/ไม่รู้สึกตัว/ชัก', regex: /หมดสติ|ไม่รู้สึกตัว|สลบ|ชักเกร็ง|อาการชัก|ปลุกไม่ตื่น/ },
  { label: 'อาการคล้ายโรคหลอดเลือดสมอง', regex: /ปากเบี้ยว|ลิ้นแข็ง|แขนขาอ่อนแรง|พูดไม่ชัดเฉียบพลัน|เส้นเลือดในสมอง/ },
  { label: 'เลือดออกมาก/อุบัติเหตุรุนแรง', regex: /เลือดออกมาก|เลือดไหลไม่หยุด|ตกเลือด|รถชน|อุบัติเหตุหนัก|ตกจากที่สูง/ },
  { label: 'ภาวะพิษ/กินยาเกินขนาด', regex: /กินยาเกินขนาด|กินสารพิษ|ดื่มยาฆ่าแมลง|แพ้รุนแรง|ช็อก/ },
  { label: 'เรียกรถพยาบาล/1669', regex: /เรียกรถพยาบาล|ขอรถพยาบาล|รถกู้ชีพ|โทร\s*1669/ },
  { label: 'เจ็บครรภ์คลอดฉุกเฉิน', regex: /น้ำเดิน|เจ็บท้องคลอด|จะคลอดแล้ว/ },
];

// Exclude benign informational queries like "ห้องฉุกเฉินเปิดกี่โมง" or "เบอร์ห้องฉุกเฉิน"
const INFORMATIONAL_ONLY_REGEX =
  /^(?:ห้อง)?(?:อุบัติเหตุและ)?ฉุกเฉิน.*(?:เปิด|ปิด|กี่โมง|อยู่ตรงไหน|อาคารไหน|เบอร์|วันหยุด)/;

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

  // Exact urgent plea like "ฉุกเฉินช่วยด้วย" / "ด่วนมาก"
  if (/ฉุกเฉิน.*ช่วยด้วย|ช่วยด้วย.*ฉุกเฉิน|มีคนเป็นลม/.test(text)) {
    return {
      isEmergency: true,
      matchedKeywords: ['คำขอความช่วยเหลือฉุกเฉิน'],
      severity: 'urgent',
    };
  }

  return { isEmergency: false, matchedKeywords: [], severity: 'none' };
}
