import type { SqliteClient } from './sqlite-connection.js';
import type { ClinicCategory, FaqCategory, HolidayPolicy } from './database-types.js';

interface SeedClinic {
  id: string;
  code: string;
  name_th: string;
  short_name_th: string;
  category: ClinicCategory;
  aliases: string[];
  building: string;
  phone_ext: string;
  direct_phone: string;
  is_24h: boolean;
  holiday_policy: HolidayPolicy;
  notes_th: string;
  sort_order: number;
  schedules: Array<{
    days: number[];
    session_label: string;
    open_time: string;
    close_time: string;
    last_reg_time?: string | null;
  }>;
}

const DEFAULT_SETTINGS: Record<string, string> = {
  hospital_name: 'โรงพยาบาลกาฬสินธุ์',
  hospital_short_name: 'รพ.กาฬสินธุ์',
  address: '283 ถนนกาฬสินธุ์ ตำบลกาฬสินธุ์ อำเภอเมือง จังหวัดกาฬสินธุ์ 46000',
  main_phone: '043-810299',
  alt_phone: '043-811299',
  smc_phone: '043-810299 ต่อ 2812 หรือ 095-8897822',
  emergency_phone: '1669',
  website: 'https://www.klsh.go.th',
  maps_url:
    'https://www.google.com/maps/search/?api=1&query=%E0%B9%82%E0%B8%A3%E0%B8%87%E0%B8%9E%E0%B8%A2%E0%B8%B2%E0%B8%9A%E0%B8%B2%E0%B8%A5%E0%B8%81%E0%B8%B2%E0%B8%AC%E0%B8%AA%E0%B8%B4%E0%B8%99%E0%B8%98%E0%B8%B8%E0%B9%8C+283+%E0%B8%96%E0%B8%99%E0%B8%99%E0%B8%81%E0%B8%B2%E0%B8%AC%E0%B8%AA%E0%B8%B4%E0%B8%99%E0%B8%98%E0%B8%B8%E0%B9%8C',
  welcome_notice:
    'เวลาทำการอ้างอิงจากตารางมาตรฐานของโรงพยาบาล หากเป็นคลินิกแพทย์เฉพาะทางหรือวันหยุดพิเศษ แนะนำตรวจสอบหรือโทร 043-810299 ก่อนเดินทาง',
};

const SEED_CLINICS: SeedClinic[] = [
  {
    id: 'er',
    code: 'ER',
    name_th: 'ห้องอุบัติเหตุและฉุกเฉิน (ER)',
    short_name_th: 'ฉุกเฉิน 24 ชม.',
    category: 'emergency',
    aliases: ['ฉุกเฉิน', 'ห้องฉุกเฉิน', 'อุบัติเหตุ', 'er', '24 ชั่วโมง', 'รถพยาบาล', '1669'],
    building: 'อาคารอุบัติเหตุและฉุกเฉิน ชั้น 1',
    phone_ext: '',
    direct_phone: '1669',
    is_24h: true,
    holiday_policy: 'open_24h',
    notes_th: 'เปิดให้บริการตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุดราชการ สำหรับผู้ป่วยอุบัติเหตุและฉุกเฉินวิกฤต',
    sort_order: 10,
    schedules: [],
  },
  {
    id: 'opd-general',
    code: 'OPD',
    name_th: 'แผนกผู้ป่วยนอกทั่วไป (OPD ในเวลาราชการ)',
    short_name_th: 'OPD ในเวลา',
    category: 'general',
    aliases: [
      'opd',
      'ผู้ป่วยนอก',
      'ตรวจโรคทั่วไป',
      'ตรวจทั่วไป',
      'ในเวลา',
      'ในเวลาราชการ',
      'โรงพยาบาล',
      'รพ',
      'หาหมอ',
      'ตรวจโรค',
    ],
    building: 'อาคารผู้ป่วยนอก ชั้น 1',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'กรุณานำบัตรประชาชนมาติดต่อจุดคัดกรอง/ทำบัตร ปิดรับบัตรคิวในเวลาราชการเวลา 15:30 น.',
    sort_order: 20,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:30',
      },
    ],
  },
  {
    id: 'opd-afterhours',
    code: 'OPD-AH',
    name_th: 'คลินิกตรวจโรคทั่วไปนอกเวลาราชการ',
    short_name_th: 'ตรวจนอกเวลาทั่วไป',
    category: 'general',
    aliases: [
      'นอกเวลาทั่วไป',
      'ตรวจนอกเวลา',
      'คลินิกนอกเวลาทั่วไป',
      'ตรวจโรคทั่วไปนอกเวลา',
      'ตรวจเย็น',
    ],
    building: 'อาคารผู้ป่วยนอก ชั้น 1',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'weekend_hours',
    notes_th: 'ให้บริการตรวจโรคทั่วไปนอกเวลาราชการและวันเสาร์-อาทิตย์/วันหยุดนักขัตฤกษ์ (ช่วงเช้า 08:00–12:00 น.) มีค่าบริการนอกเวลาตามระเบียบกระทรวงสาธารณสุข',
    sort_order: 30,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'นอกเวลาราชการ (ช่วงเย็น)',
        open_time: '16:00',
        close_time: '20:00',
        last_reg_time: '19:30',
      },
      {
        days: [0, 6],
        session_label: 'วันเสาร์-อาทิตย์ / วันหยุด',
        open_time: '08:00',
        close_time: '12:00',
        last_reg_time: '11:30',
      },
    ],
  },
  {
    id: 'smc',
    code: 'SMC',
    name_th: 'คลินิกพิเศษเฉพาะทางนอกเวลาราชการ (SMC)',
    short_name_th: 'คลินิกนอกเวลา (SMC)',
    category: 'smc',
    aliases: [
      'smc',
      'คลินิกพิเศษ',
      'คลินิกพิเศษนอกเวลา',
      'คลินิกนอกเวลา',
      'เฉพาะทางนอกเวลา',
      'คลินิกเย็น',
      'หมอเฉพาะทางนอกเวลา',
    ],
    building: 'อาคารผู้ป่วยนอก ชั้น 1',
    phone_ext: '2812',
    direct_phone: '095-8897822',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'แพทย์เฉพาะทางหลายสาขาหมุนเวียนออกตรวจ (อายุรกรรม ศัลยกรรม กระดูกและข้อ สูติ-นรีเวช กุมารเวช ฯลฯ) งดให้บริการวันหยุดนักขัตฤกษ์ แนะนำโทรตรวจสอบตารางแพทย์ล่วงหน้า 043-810299 ต่อ 2812',
    sort_order: 40,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'รอบเย็น (จ.–ศ.)',
        open_time: '16:30',
        close_time: '20:30',
        last_reg_time: '19:30',
      },
      {
        days: [0, 6],
        session_label: 'รอบเช้า (ส.–อา.)',
        open_time: '08:30',
        close_time: '12:30',
        last_reg_time: '11:30',
      },
    ],
  },
  {
    id: 'dental',
    code: 'DENT',
    name_th: 'คลินิกทันตกรรม',
    short_name_th: 'ทันตกรรม',
    category: 'specialty',
    aliases: ['ทันตกรรม', 'ทำฟัน', 'หมอฟัน', 'ถอนฟัน', 'อุดฟัน', 'ขูดหินปูน', 'ฟัน', 'ปวดฟัน'],
    building: 'กลุ่มงานทันตกรรม อาคารผู้ป่วยนอก',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'เปิดให้บริการในเวลาราชการ (พักกลางวัน 12:00–13:00 น.) บางหัตถการจำกัดคิวต่อวัน แนะนำมารับบัตรคิวช่วงเช้าหรือจองนัดหมายล่วงหน้า',
    sort_order: 50,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ช่วงเช้า',
        open_time: '08:00',
        close_time: '12:00',
        last_reg_time: '11:00',
      },
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ช่วงบ่าย',
        open_time: '13:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'anc',
    code: 'ANC',
    name_th: 'คลินิกฝากครรภ์ (ANC) และสูติ-นรีเวชกรรม',
    short_name_th: 'ฝากครรภ์ / สูติฯ',
    category: 'specialty',
    aliases: ['ฝากครรภ์', 'ฝากท้อง', 'anc', 'สูติ', 'สูตินรีเวช', 'นรีเวช', 'ตั้งครรภ์', 'คนท้อง', 'ตรวจภายใน'],
    building: 'อาคารผู้ป่วยนอก แผนกสูติ-นรีเวชกรรม',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'ให้บริการในเวลาราชการ กรุณานำสมุดบันทึกสุขภาพแม่และเด็ก (สมุดสีชมพู) และบัตรประชาชนมาด้วย กรณีเจ็บครรภ์คลอดหรือน้ำเดินมาที่ห้องคลอด/ฉุกเฉินได้ตลอด 24 ชม.',
    sort_order: 60,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'pediatrics',
    code: 'PED',
    name_th: 'คลินิกกุมารเวชกรรม (ตรวจเด็ก)',
    short_name_th: 'กุมารเวช (เด็ก)',
    category: 'specialty',
    aliases: ['กุมาร', 'กุมารเวช', 'เด็ก', 'หมอเด็ก', 'วัคซีนเด็ก', 'ลูกป่วย'],
    building: 'อาคารผู้ป่วยนอก แผนกกุมารเวชกรรม',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'ให้บริการตรวจรักษาเด็กในเวลาราชการ กรณีเด็กมีไข้สูง ชัก หรือซึมผิดปกติสามารถเข้ารับบริการที่ห้องฉุกเฉินได้ตลอด 24 ชม.',
    sort_order: 70,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:30',
      },
    ],
  },
  {
    id: 'medicine',
    code: 'MED',
    name_th: 'คลินิกอายุรกรรม / โรคเรื้อรัง',
    short_name_th: 'อายุรกรรม',
    category: 'specialty',
    aliases: ['อายุรกรรม', 'อายุรแพทย์', 'เบาหวาน', 'ความดัน', 'โรคเรื้อรัง', 'หัวใจ', 'ไต', 'ระบบประสาท', 'ทางเดินอาหาร'],
    building: 'อาคารผู้ป่วยนอก แผนกอายุรกรรม',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'ผู้ป่วยนัดเจาะเลือด/ตรวจตามนัดกรุณามาตามเวลานัดและนำใบนัดพร้อมยาเดิมมาด้วย',
    sort_order: 80,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'surgery',
    code: 'SURG',
    name_th: 'คลินิกศัลยกรรมทั่วไป',
    short_name_th: 'ศัลยกรรม',
    category: 'specialty',
    aliases: ['ศัลยกรรม', 'ผ่าตัด', 'ทำแผล', 'ตัดไหม', 'ศัลยแพทย์'],
    building: 'อาคารผู้ป่วยนอก แผนกศัลยกรรม',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'ให้บริการตรวจติดตามอาการ ผ่าตัด ทำแผล ตัดไหม ในเวลาราชการ (มีรอบเฉพาะทางนอกเวลา SMC บางวัน)',
    sort_order: 90,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'ortho',
    code: 'ORTHO',
    name_th: 'คลินิกศัลยกรรมกระดูกและข้อ (ออร์โธปิดิกส์)',
    short_name_th: 'กระดูกและข้อ',
    category: 'specialty',
    aliases: ['กระดูก', 'ข้อ', 'กระดูกและข้อ', 'ออร์โธ', 'ออร์โธปิดิกส์', 'ปวดหลัง', 'ปวดเข่า', 'ใส่เฝือก', 'ถอดเฝือก'],
    building: 'อาคารผู้ป่วยนอก แผนกออร์โธปิดิกส์',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'ให้บริการตรวจโรคกระดูกและข้อ เฝือก และติดตามหลังผ่าตัด ในเวลาราชการ',
    sort_order: 100,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'eye-ent',
    code: 'EYE-ENT',
    name_th: 'คลินิกตา (จักษุ) และ หู คอ จมูก (ENT)',
    short_name_th: 'ตา / หู คอ จมูก',
    category: 'specialty',
    aliases: ['ตา', 'จักษุ', 'หมอตา', 'วัดสายตา', 'ต้อกระจก', 'หู', 'คอ', 'จมูก', 'หูคอจมูก', 'ent', 'โสตศอนาสิก'],
    building: 'อาคารผู้ป่วยนอก แผนกจักษุ / โสต ศอ นาสิก',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'ให้บริการตรวจตาและหู คอ จมูก ในเวลาราชการ หากมีการขยายม่านตาแนะนำให้มีญาติพามาด้วย',
    sort_order: 110,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'thai-med',
    code: 'TTM-PT',
    name_th: 'คลินิกแพทย์แผนไทยและกายภาพบำบัด',
    short_name_th: 'แพทย์แผนไทย / กายภาพ',
    category: 'specialty',
    aliases: ['แพทย์แผนไทย', 'แผนไทย', 'นวด', 'นวดไทย', 'ประคบ', 'ฝังเข็ม', 'กายภาพ', 'กายภาพบำบัด', 'เวชศาสตร์ฟื้นฟู'],
    building: 'อาคารบริการแพทย์แผนไทยและเวชศาสตร์ฟื้นฟู',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'ให้บริการในเวลาราชการ พักกลางวัน 12:00–13:00 น. แนะนำโทรนัดหมายคิวล่วงหน้า',
    sort_order: 120,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ช่วงเช้า',
        open_time: '08:00',
        close_time: '12:00',
        last_reg_time: '11:00',
      },
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ช่วงบ่าย',
        open_time: '13:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'checkup',
    code: 'CHK',
    name_th: 'คลินิกตรวจสุขภาพและขอใบรับรองแพทย์',
    short_name_th: 'ตรวจสุขภาพ / ใบรับรองแพทย์',
    category: 'support',
    aliases: ['ตรวจสุขภาพ', 'ใบรับรองแพทย์', 'ใบขับขี่', 'ตรวจร่างกาย', 'สมัครงาน', 'ตรวจเลือด'],
    building: 'อาคารผู้ป่วยนอก จุดบริการตรวจสุขภาพ',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: 'กรณีตรวจเลือดที่ต้องงดน้ำงดอาหาร (8–12 ชม.) แนะนำมารับบริการช่วงเช้าก่อน 10:00 น. พร้อมนำบัตรประชาชนตัวจริง',
    sort_order: 130,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาราชการ',
        open_time: '08:00',
        close_time: '16:00',
        last_reg_time: '15:00',
      },
    ],
  },
  {
    id: 'pharmacy',
    code: 'PHARM',
    name_th: 'ห้องจ่ายยาผู้ป่วยนอก',
    short_name_th: 'ห้องยาผู้ป่วยนอก',
    category: 'support',
    aliases: ['ห้องยา', 'จ่ายยา', 'รับยา', 'เภสัช', 'เภสัชกรรม', 'ยา'],
    building: 'อาคารผู้ป่วยนอก ชั้น 1',
    phone_ext: '',
    direct_phone: '043-810299',
    is_24h: false,
    holiday_policy: 'weekend_hours',
    notes_th: 'ห้องจ่ายยาผู้ป่วยนอกเปิดตามเวลา OPD (จ.–ศ. 08:00–20:00 น., ส.–อา./วันหยุด 08:00–12:00 น.) ส่วนห้องจ่ายยาผู้ป่วยในและฉุกเฉินเปิดบริการ 24 ชั่วโมง',
    sort_order: 140,
    schedules: [
      {
        days: [1, 2, 3, 4, 5],
        session_label: 'ในเวลาและนอกเวลา',
        open_time: '08:00',
        close_time: '20:00',
        last_reg_time: null,
      },
      {
        days: [0, 6],
        session_label: 'เสาร์-อาทิตย์ / วันหยุด',
        open_time: '08:00',
        close_time: '12:00',
        last_reg_time: null,
      },
    ],
  },
];

/**
 * Thai official public holidays (2026 & 2027) — editable via Admin UI.
 */
const SEED_HOLIDAYS: Array<{ date: string; name_th: string; notes_th?: string }> = [
  // 2026 (พ.ศ. 2569)
  { date: '2026-01-01', name_th: 'วันขึ้นปีใหม่' },
  { date: '2026-01-02', name_th: 'วันหยุดราชการเพิ่มเติมช่วงปีใหม่' },
  { date: '2026-03-03', name_th: 'วันมาฆบูชา' },
  { date: '2026-04-06', name_th: 'วันจักรี' },
  { date: '2026-04-13', name_th: 'วันสงกรานต์' },
  { date: '2026-04-14', name_th: 'วันสงกรานต์' },
  { date: '2026-04-15', name_th: 'วันสงกรานต์' },
  { date: '2026-05-04', name_th: 'วันฉัตรมงคล' },
  { date: '2026-05-31', name_th: 'วันวิสาขบูชา' },
  { date: '2026-06-01', name_th: 'วันหยุดชดเชยวันวิสาขบูชา' },
  { date: '2026-06-03', name_th: 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี' },
  { date: '2026-07-28', name_th: 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว' },
  { date: '2026-07-29', name_th: 'วันอาสาฬหบูชา' },
  { date: '2026-07-30', name_th: 'วันเข้าพรรษา' },
  { date: '2026-08-12', name_th: 'วันแม่แห่งชาติ' },
  { date: '2026-10-13', name_th: 'วันนวมินทรมหาราช' },
  { date: '2026-10-23', name_th: 'วันปิยมหาราช' },
  { date: '2026-12-05', name_th: 'วันพ่อแห่งชาติ' },
  { date: '2026-12-07', name_th: 'วันหยุดชดเชยวันพ่อแห่งชาติ' },
  { date: '2026-12-10', name_th: 'วันรัฐธรรมนูญ' },
  { date: '2026-12-31', name_th: 'วันสิ้นปี' },
  // 2027 (พ.ศ. 2570)
  { date: '2027-01-01', name_th: 'วันขึ้นปีใหม่' },
  { date: '2027-02-21', name_th: 'วันมาฆบูชา' },
  { date: '2027-02-22', name_th: 'วันหยุดชดเชยวันมาฆบูชา' },
  { date: '2027-04-06', name_th: 'วันจักรี' },
  { date: '2027-04-13', name_th: 'วันสงกรานต์' },
  { date: '2027-04-14', name_th: 'วันสงกรานต์' },
  { date: '2027-04-15', name_th: 'วันสงกรานต์' },
  { date: '2027-05-04', name_th: 'วันฉัตรมงคล' },
  { date: '2027-05-20', name_th: 'วันวิสาขบูชา' },
  { date: '2027-06-03', name_th: 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี' },
  { date: '2027-07-18', name_th: 'วันอาสาฬหบูชา' },
  { date: '2027-07-19', name_th: 'วันเข้าพรรษา' },
  { date: '2027-07-20', name_th: 'วันหยุดชดเชยวันอาสาฬหบูชา' },
  { date: '2027-07-28', name_th: 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว' },
  { date: '2027-08-12', name_th: 'วันแม่แห่งชาติ' },
  { date: '2027-10-13', name_th: 'วันนวมินทรมหาราช' },
  { date: '2027-10-23', name_th: 'วันปิยมหาราช' },
  { date: '2027-10-25', name_th: 'วันหยุดชดเชยวันปิยมหาราช' },
  { date: '2027-12-05', name_th: 'วันพ่อแห่งชาติ' },
  { date: '2027-12-06', name_th: 'วันหยุดชดเชยวันพ่อแห่งชาติ' },
  { date: '2027-12-10', name_th: 'วันรัฐธรรมนูญ' },
  { date: '2027-12-31', name_th: 'วันสิ้นปี' },
];

const SEED_FAQS: Array<{
  category: FaqCategory;
  question_th: string;
  keywords: string[];
  answer_th: string;
  related_clinic_id?: string | null;
}> = [
  {
    category: 'visiting',
    question_th: 'เวลาเยี่ยมไข้ผู้ป่วยใน (IPD) กี่โมงถึงกี่โมง?',
    keywords: ['เยี่ยมไข้', 'เยี่ยมผู้ป่วย', 'เวลาเยี่ยม', 'หอผู้ป่วย', 'ipd', 'ตึกผู้ป่วยใน', 'ไปเยี่ยม'],
    answer_th:
      'ระเบียบและช่วงเวลาเยี่ยมไข้ของแต่ละหอผู้ป่วยใน (Ward) โดยเฉพาะหอผู้ป่วยวิกฤต (ICU) และหอผู้ป่วยเด็ก อาจปรับตามมาตรการควบคุมการติดเชื้อในช่วงเวลานั้นๆ\n\nแนะนำโทรสอบถามเวลาเยี่ยมของหอผู้ป่วยที่ต้องการก่อนเดินทางได้ที่เบอร์กลาง รพ.กาฬสินธุ์ 043-810299 และปฏิบัติตามมาตรการสวมหน้ากาก/ล้างมืออย่างเคร่งครัดครับ',
  },
  {
    category: 'rights',
    question_th: 'มาโรงพยาบาลกาฬสินธุ์ต้องเตรียมเอกสารอะไรบ้าง และใช้สิทธิอะไรได้บ้าง?',
    keywords: ['เอกสาร', 'บัตรประชาชน', 'สิทธิ', 'บัตรทอง', '30 บาท', 'ประกันสังคม', 'ข้าราชการ', 'ใบส่งตัว', 'ทำบัตรใหม่'],
    answer_th:
      'เอกสารหลักที่ต้องนำมาทุกครั้ง:\n1. บัตรประชาชนตัวจริง (หรือสูติบัตรสำหรับเด็ก)\n2. ใบนัดตรวจ และยาเดิมที่รับประทานอยู่ (ถ้ามี)\n3. ใบส่งตัว (กรณีสิทธิบัตรทอง/ประกันสังคมที่สถานพยาบาลหลักอยู่นอก รพ.กาฬสินธุ์ และไม่ใช่กรณีฉุกเฉินวิกฤต)\n\nโรงพยาบาลรองรับสิทธิหลักประกันสุขภาพแห่งชาติ (บัตรทอง 30 บาท), ประกันสังคม, สิทธิข้าราชการ/รัฐวิสาหกิจ, พ.ร.บ. และชำระเงินเอง สามารถตรวจสอบสิทธิได้ที่จุดคัดกรอง/ห้องบัตรครับ',
  },
  {
    category: 'hours',
    question_th: 'คลินิกพิเศษเฉพาะทางนอกเวลา (SMC) ต่างจากตรวจปกติอย่างไร ต้องเสียค่าใช้จ่ายเพิ่มไหม?',
    keywords: ['smc', 'คลินิกพิเศษ', 'นอกเวลา', 'ค่าบริการนอกเวลา', 'แพงไหม', 'เบิกได้ไหม'],
    answer_th:
      'คลินิกพิเศษเฉพาะทางนอกเวลาราชการ (SMC) เป็นบริการตรวจโดยแพทย์เฉพาะทางในช่วงเย็นวันธรรมดา (16:30–20:30 น.) และช่วงเช้าวันเสาร์–อาทิตย์ (08:30–12:30 น.) ณ อาคารผู้ป่วยนอก ชั้น 1\n\n• สะดวก รอคิวสั้นกว่าช่วงในเวลาราชการ\n• มีค่าบริการแพทย์เฉพาะทางนอกเวลาเพิ่มเติมตามระเบียบกระทรวงสาธารณสุข (บางสิทธิไม่สามารถเบิกค่าธรรมเนียมแพทย์นอกเวลาได้)\n• งดให้บริการในวันหยุดนักขัตฤกษ์\n\nสอบถามตารางแพทย์และนัดหมาย: 043-810299 ต่อ 2812 หรือ 095-8897822',
    related_clinic_id: 'smc',
  },
  {
    category: 'documents',
    question_th: 'ขอใบรับรองแพทย์ (สมัครงาน / ทำใบขับขี่) ต้องทำอย่างไร?',
    keywords: ['ใบรับรองแพทย์', 'ใบขับขี่', 'สมัครงาน', 'ตรวจสุขภาพ'],
    answer_th:
      'การขอใบรับรองแพทย์ (สมัครงาน / ทำใบขับขี่ / เรียนต่อ):\n• ให้บริการในเวลาราชการ วันจันทร์–ศุกร์ 08:00–16:00 น. (ปิดรับบัตร 15:00 น.)\n• เตรียมบัตรประชาชนตัวจริงมาติดต่อจุดคัดกรอง/ห้องบัตร อาคารผู้ป่วยนอก\n• หากเป็นใบรับรองแพทย์ที่ต้องเจาะเลือดหรือเอกซเรย์ แนะนำมาช่วงเช้า (ก่อน 10:00 น.) เพื่อให้ได้รับผลภายในวันเดียวครับ',
    related_clinic_id: 'checkup',
  },
  {
    category: 'general',
    question_th: 'เช็คคิวตรวจหรือเลื่อนนัดแพทย์ได้ช่องทางไหนบ้าง?',
    keywords: ['เช็คคิว', 'จองคิว', 'เลื่อนนัด', 'หมอพร้อม', 'ใบนัด', 'คิวตรวจ'],
    answer_th:
      'ผู้ป่วยสามารถตรวจสอบคิวและติดตามสถานะห้องตรวจได้ผ่านเว็บไซต์ทางการของโรงพยาบาลกาฬสินธุ์ (https://www.klsh.go.th) หรือระบบนัดหมายผ่านแอปพลิเคชันหมอพร้อม\n\nหากต้องการเลื่อนนัดหรือสอบถามใบนัดเฉพาะคลินิก กรุณาโทรติดต่อโรงพยาบาลที่เบอร์ 043-810299 ในวันและเวลาราชการครับ',
  },
  {
    category: 'location',
    question_th: 'โรงพยาบาลกาฬสินธุ์ตั้งอยู่ที่ไหน เบอร์โทรติดต่ออะไร?',
    keywords: ['ที่อยู่', 'แผนที่', 'อยู่ไหน', 'ไปยังไง', 'เบอร์โทร', 'เบอร์ติดต่อ', 'ติดต่อโรงพยาบาล', 'ติดต่อรพ', 'เว็บไซต์'],
    answer_th:
      'โรงพยาบาลกาฬสินธุ์\n• ที่อยู่: 283 ถนนกาฬสินธุ์ ตำบลกาฬสินธุ์ อำเภอเมือง จังหวัดกาฬสินธุ์ 46000\n• โทรศัพท์กลาง: 043-810299 หรือ 043-811299\n• คลินิกพิเศษนอกเวลา (SMC): ต่อ 2812 หรือ 095-8897822\n• ฉุกเฉินเรียกรถพยาบาล: 1669 (ตลอด 24 ชม.)\n• เว็บไซต์: https://www.klsh.go.th',
  },
];

export function seedDatabaseIfEmpty(client: SqliteClient): { seeded: boolean } {
  const countRow = client.db
    .prepare('SELECT COUNT(*) AS cnt FROM clinics')
    .get() as { cnt: number };

  if (countRow.cnt > 0) {
    return { seeded: false };
  }

  const nowIso = new Date().toISOString();

  client.transaction(() => {
    const insertSetting = client.db.prepare(
      `INSERT OR REPLACE INTO hospital_settings (key, value, updated_at) VALUES (?, ?, ?)`,
    );
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      insertSetting.run(k, v, nowIso);
    }

    const insertClinic = client.db.prepare(
      `INSERT INTO clinics (
        id, code, name_th, short_name_th, category, aliases_json,
        building, phone_ext, direct_phone, is_24h, holiday_policy,
        notes_th, verified, is_active, sort_order, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
    );

    const insertSchedule = client.db.prepare(
      `INSERT INTO clinic_schedules (
        clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed
      ) VALUES (?, ?, ?, ?, ?, ?, 0)`,
    );

    for (const clinic of SEED_CLINICS) {
      insertClinic.run(
        clinic.id,
        clinic.code,
        clinic.name_th,
        clinic.short_name_th,
        clinic.category,
        JSON.stringify(clinic.aliases),
        clinic.building,
        clinic.phone_ext,
        clinic.direct_phone,
        clinic.is_24h ? 1 : 0,
        clinic.holiday_policy,
        clinic.notes_th,
        clinic.sort_order,
        nowIso,
      );

      for (const slot of clinic.schedules) {
        for (const day of slot.days) {
          insertSchedule.run(
            clinic.id,
            day,
            slot.session_label,
            slot.open_time,
            slot.close_time,
            slot.last_reg_time ?? null,
          );
        }
      }
    }

    const insertHoliday = client.db.prepare(
      `INSERT OR IGNORE INTO holidays (date, name_th, is_official_holiday, notes_th, updated_at)
       VALUES (?, ?, 1, ?, ?)`,
    );
    for (const holiday of SEED_HOLIDAYS) {
      insertHoliday.run(holiday.date, holiday.name_th, holiday.notes_th ?? '', nowIso);
    }

    const insertFaq = client.db.prepare(
      `INSERT INTO faqs (category, question_th, keywords_json, answer_th, related_clinic_id, verified, is_active, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 1, ?)`,
    );
    for (const faq of SEED_FAQS) {
      insertFaq.run(
        faq.category,
        faq.question_th,
        JSON.stringify(faq.keywords),
        faq.answer_th,
        faq.related_clinic_id ?? null,
        nowIso,
      );
    }
  });

  return { seeded: true };
}
