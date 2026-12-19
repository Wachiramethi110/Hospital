const thaiSegmenter = new Intl.Segmenter('th', { granularity: 'word' });

const THAI_STOPWORDS = new Set([
  'ครับ',
  'ค่ะ',
  'คะ',
  'นะ',
  'นะครับ',
  'นะคะ',
  'หน่อย',
  'ไหม',
  'มั้ย',
  'หรือ',
  'เปล่า',
  'บ้าง',
  'ที่',
  'ของ',
  'ใน',
  'และ',
  'กับ',
  'ได้',
  'ไป',
  'มา',
  'จะ',
  'ขอ',
  'สอบถาม',
  'อยาก',
  'ทราบ',
  'รู้',
  'ช่วย',
  'บอก',
  'คือ',
  'เป็น',
  'มี',
  'ให้',
  'การ',
  'ความ',
  'ว่า',
  'อยู่',
  'แล้ว',
  'ยัง',
  'ด้วย',
  'บริการ',
  'ติดต่อ',
  'แผนก',
  'ควร',
  'ดี',
  'ไหน',
  'เรื่อง',
  'เกี่ยวกับ',
  'ต้อง',
  'ทำ',
  'รับ',
  'วัน',
  'โรงพยาบาล',
  'รพ',
  'กาฬสินธุ์',
]);

/**
 * Canonical Thai hospital synonym map to normalize colloquial terms into standard tokens.
 */
const SYNONYM_REPLACEMENTS: Array<[RegExp, string]> = [
  [/ทำฟัน|หมอฟัน|ถอนฟัน|อุดฟัน|ขูดหินปูน|ปวดฟัน/g, ' ทันตกรรม '],
  [/ฝากท้อง|คนท้อง|ตั้งครรภ์/g, ' ฝากครรภ์ สูติ '],
  [/บัตร\s*30\s*บาท|สามสิบบาท|สปสช/g, ' บัตรทอง สิทธิ '],
  [/คลินิกเย็น|คลินิกพิเศษนอกเวลา|เฉพาะทางนอกเวลา/g, ' smc คลินิกพิเศษ นอกเวลา '],
  [/หมอเด็ก|ลูกป่วย/g, ' กุมารเวช เด็ก '],
  [/หมอตา|ต้อกระจก/g, ' จักษุ ตา '],
  [/ปวดเข่า|ปวดหลัง|ใส่เฝือก/g, ' กระดูก ออร์โธปิดิกส์ '],
  [/นวดไทย|ประคบ|ฝังเข็ม/g, ' แพทย์แผนไทย '],
  [/ไปเยี่ยม|เยี่ยมคนป่วย|เยี่ยมผู้ป่วย/g, ' เยี่ยมไข้ '],
  [/โทรหา|เบอร์ติดต่อ|เบอร์โทร/g, ' เบอร์ โทรศัพท์ '],
  [/อยู่ตรงไหน|อยู่ไหน|ไปยังไง/g, ' ที่อยู่ แผนที่ '],
];

export function normalizeThaiText(raw: string): string {
  let text = raw.toLowerCase().trim();
  // Remove punctuation except Thai/ASCII letters/digits/spaces
  text = text.replace(/[^\u0E00-\u0E7Fa-z0-9\s]/g, ' ');
  for (const [pattern, replacement] of SYNONYM_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  return text.replace(/\s+/g, ' ').trim();
}

export function tokenizeThai(raw: string, dropStopwords = true): string[] {
  const normalized = normalizeThaiText(raw);
  if (!normalized) return [];

  const tokens: string[] = [];
  for (const seg of thaiSegmenter.segment(normalized)) {
    if (!seg.isWordLike) continue;
    const token = seg.segment.trim();
    if (!token) continue;
    if (dropStopwords && THAI_STOPWORDS.has(token)) continue;
    tokens.push(token);
  }
  return tokens;
}
