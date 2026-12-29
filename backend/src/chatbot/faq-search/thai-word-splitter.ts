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
  'อยาก',
  'ทราบ',
  'รู้',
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
  'ควร',
  'ดี',
  'ไหน',
  'เรื่อง',
  'เกี่ยวกับ',
  'ติดต่อ',
  'แผนก',
  'ต้อง',
  'ทำ',
  'โรงพยาบาล',
  'รพ',
  'กาฬสินธุ์',
]);

/**
 * Canonical Thai hospital synonym map — เติมคำพ้องความหมายมาตรฐานควบคู่กับคำเดิม ($&)
 * เพื่อให้ทั้งคำเฉพาะเจาะจง (เช่น ถอนฟัน, ขูดหินปูน, สุนัขกัด) และหมวดหลัก (ทันตกรรม, วัคซีน) จับคู่ได้แม่นยำ 100%
 */
const SYNONYM_REPLACEMENTS: Array<[RegExp, string]> = [
  [/ทำฟัน|หมอฟัน|ถอนฟัน|อุดฟัน|ขูดหินปูน|ปวดฟัน|ฟันคุด|ฟันปลอม|จัดฟัน/g, ' $& ทันตกรรม '],
  [/ฝากท้อง|คนท้อง|ตั้งครรภ์|เจ็บท้องคลอด/g, ' $& ฝากครรภ์ สูติกรรม '],
  [/บัตร\s*30\s*บาท|30\s*บาท|สามสิบบาท|สปสช/g, ' $& บัตรทอง สิทธิรักษา '],
  [/คลินิกเย็น|คลินิกพิเศษนอกเวลา|เฉพาะทางนอกเวลา/g, ' $& smc คลินิกพิเศษ นอกเวลา '],
  [/หมอเด็ก|ลูกป่วย/g, ' $& กุมารเวช คลินิกเด็ก '],
  [/หมอตา|ต้อกระจก/g, ' $& จักษุ '],
  [/ปวดเข่า|ใส่เฝือก|ถอดเฝือก|หมอกระดูก/g, ' $& กระดูก ออร์โธปิดิกส์ '],
  [/สุนัขกัด|หมากัด|แมวกัด|แมวข่วน/g, ' $& วัคซีนพิษสุนัขบ้า ฉีดวัคซีน '],
  [/นวดไทย|ประคบ|ฝังเข็ม/g, ' $& แพทย์แผนไทย '],
  [/ไปเยี่ยม|เยี่ยมคนป่วย|เยี่ยมผู้ป่วย/g, ' $& เยี่ยมไข้ เวลาเยี่ยม '],
  [/โทรหา|เบอร์ติดต่อ|เบอร์โทร/g, ' $& เบอร์ โทรศัพท์ '],
  [/อยู่ตรงไหน|อยู่ที่ไหน|อยู่ไหน|ไปยังไง/g, ' $& ที่ตั้ง แผนที่ อาคาร '],
  [/moh\s*prompt|mohpromt|moph/gi, ' $& หมอพร้อม บริการออนไลน์ '],
  [/วีลแชร์|wheelchair/gi, ' $& รถเข็น ผู้พิการ '],
  [/รีเฟอร์|refer/gi, ' $& ใบส่งตัว ส่งต่อ '],
  [/แอดมิท|admit/gi, ' $& ผู้ป่วยใน นอนโรงพยาบาล '],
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
