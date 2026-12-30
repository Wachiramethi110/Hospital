/**
 * @file backend/src/line-messaging/line-card-templates.ts
 * @description ตัวจัดรูปแบบข้อความตอบกลับสำหรับ LINE เป็นกล่องข้อความธรรมดา (Plain Text)
 *   ออกแบบจากพฤติกรรมผู้ป่วยและญาติผู้ป่วยจริงของโรงพยาบาลกาฬสินธุ์:
 *   - เรียบง่าย สบายตา ไม่ใช้การ์ดสีสันฉูดฉาดหรืออีโมจิรกสายตา
 *   - รองรับการขยายขนาดตัวอักษรตามการตั้งค่ามือถือของผู้สูงอายุอัตโนมัติ
 *   - เบอร์โทรศัพท์และลิงก์แผนที่สามารถแตะโทรหรือเปิดนำทางได้ทันทีในแอป LINE
 */

import type { messagingApi } from '@line/bot-sdk';
import type { AnnouncementRecord } from '../database/database-types.js';
import type { BotReplyPlan } from '../chatbot/reply-plan-types.js';
import { formatClinicWeeklySummary } from '../chatbot/opening-hours/opening-hours-calculator.js';
import type { HospitalSnapshot } from '../chatbot/opening-hours/opening-hours-types.js';
import { formatBangkokNowLabel, formatThaiDate } from '../chatbot/thai-time/thai-clock.js';
import { buildQuickReply } from './quick-reply-buttons.js';

const MAX_LINE_TEXT_LENGTH = 4800;

/** ตัดความยาวข้อความปุ่มไม่ให้เกินขีดจำกัดของ LINE (40 ตัวอักษร) */
export function safeBtnLabel(label: string, maxLen = 40): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
}

/** ตัดข้อความไม่ให้เกินขีดจำกัด 5,000 ตัวอักษรของ LINE Text Message */
function safePlainText(text: string, maxLen = MAX_LINE_TEXT_LENGTH): string {
  const clean = text.replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return 'โรงพยาบาลกาฬสินธุ์ โทร 043-810299';
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 3)}...`;
}

/** ลบสัญลักษณ์อีโมจิสถานะและแท็กหมวดหมู่ภายในออก เพื่อให้ข้อความอ่านเรียบสบายตา */
function stripStatusDecor(text: string): string {
  return text.replace(/^[🟢🟡🔴🏥🚨📢⚠️🗓️💡🤖👩‍⚕️🔒📞📍🕒⏭️ℹ️✅]+\s*/u, '').trim();
}

function stripCategoryTag(title: string): string {
  return title.replace(/^\[หมวด\s*\d+\]\s*/u, '').trim();
}

/** จัดรูปแบบประกาศโรงพยาบาลแบบสั้นเรียบ (ถ้ามี) */
function formatAnnouncements(announcements: AnnouncementRecord[]): string {
  if (announcements.length === 0) return '';
  const items = announcements.slice(0, 2).map((a) => {
    const label = a.severity === 'urgent' ? 'ประกาศด่วน' : 'ประกาศเพิ่มเติม';
    return `${label}: ${a.title_th}\n${a.body_th}`;
  });
  return items.join('\n\n');
}

function joinSections(sections: Array<string | null | undefined | false>): string {
  return sections
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean)
    .join('\n\n');
}

function buildEmergencyText(plan: BotReplyPlan): string {
  const matchedLine =
    plan.emergencyMatched && plan.emergencyMatched.length > 0
      ? `อาการที่ตรวจพบ: ${plan.emergencyMatched.join(', ')}`
      : '';

  return joinSections([
    'แจ้งเตือนภาวะฉุกเฉิน',
    [
      'หากผู้ป่วยมีอาการรุนแรง กรุณาโทร 1669 เรียกรถพยาบาลฉุกเฉินทันที อย่ารอคำตอบในแชท',
      `ห้องอุบัติเหตุและฉุกเฉิน (ER) ${plan.profile.hospital_name} เปิดให้บริการตลอด 24 ชั่วโมง ทุกวันไม่เว้นวันหยุด`,
      matchedLine,
    ]
      .filter(Boolean)
      .join('\n'),
    [
      'คำแนะนำระหว่างรอรถพยาบาล:',
      '- งดให้น้ำหรืออาหารทางปาก',
      '- เตรียมบัตรประชาชนและซองยาประจำตัวผู้ป่วยมาแจ้งแพทย์',
    ].join('\n'),
    [
      `โทรฉุกเฉิน: ${plan.profile.emergency_phone}`,
      `โทรโรงพยาบาล: ${plan.profile.main_phone}`,
      plan.profile.maps_url ? `แผนที่นำทาง: ${plan.profile.maps_url}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  ]);
}

function buildOpenNowText(plan: BotReplyPlan): string {
  const snap = plan.snapshot!;
  const openLines = snap.openNow
    .slice(0, 8)
    .map((r) => `- ${r.clinic.short_name_th}: ${r.reasonTh}`);
  if (snap.openNow.length > 8) {
    openLines.push(`- และคลินิกเฉพาะทางอีก ${snap.openNow.length - 8} แผนก`);
  }

  const regClosedLines = snap.registrationClosedNow
    .slice(0, 4)
    .map((r) => `- ${r.clinic.short_name_th}: ${r.reasonTh}`);

  let nextOpenBlock = '';
  if (snap.openNow.length <= 2 && snap.closedNow.length > 0) {
    const upcoming = snap.closedNow.filter((r) => Boolean(r.nextOpen)).slice(0, 3);
    if (upcoming.length > 0) {
      nextOpenBlock = [
        'รอบเปิดถัดไปของคลินิกหลัก:',
        ...upcoming.map(
          (u) =>
            `- ${u.clinic.short_name_th}: ${u.nextOpen!.dateLabelTh} เวลา ${u.nextOpen!.open_time}–${u.nextOpen!.close_time} น.`,
        ),
      ].join('\n');
    }
  }

  return joinSections([
    `สถานะการให้บริการ ${plan.profile.hospital_name}\n${formatBangkokNowLabel(plan.now)}`,
    snap.holiday ? `วันนี้ตรงกับวันหยุดราชการ: ${snap.holiday.name_th}` : '',
    formatAnnouncements(plan.announcements),
    openLines.length > 0
      ? `กำลังเปิดให้บริการ (${snap.openNow.length} แผนก):\n${openLines.join('\n')}`
      : 'ขณะนี้มีเฉพาะห้องอุบัติเหตุและฉุกเฉิน (ER) เปิดให้บริการ 24 ชั่วโมง',
    regClosedLines.length > 0 ? `ปิดรับบัตรคิวแล้ว:\n${regClosedLines.join('\n')}` : '',
    nextOpenBlock,
    'ต้องการดูรายละเอียดแผนกใด สามารถพิมพ์ชื่อแผนกส่งมาได้เลยครับ เช่น ทันตกรรม, ฝากครรภ์ หรือ SMC',
  ]);
}

function buildClinicDetailText(plan: BotReplyPlan): string {
  const res = plan.clinicResult!;
  const clinic = res.clinic;
  const weekly = formatClinicWeeklySummary(clinic);
  const phoneLabel = clinic.direct_phone
    ? clinic.phone_ext
      ? `${plan.profile.main_phone} ต่อ ${clinic.phone_ext} หรือ ${clinic.direct_phone}`
      : clinic.direct_phone
    : clinic.phone_ext
      ? `${plan.profile.main_phone} ต่อ ${clinic.phone_ext}`
      : plan.profile.main_phone;

  const statusBlock = [
    `${clinic.name_th}`,
    plan.dateLabelTh ? `ช่วงเวลาที่สอบถาม: ${plan.dateLabelTh}` : '',
    `สถานะ: ${stripStatusDecor(res.statusBadgeTh)}`,
    res.reasonTh,
    res.nextOpen
      ? `เปิดรอบถัดไป: ${res.nextOpen.dateLabelTh} เวลา ${res.nextOpen.open_time}–${res.nextOpen.close_time} น.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const detailLines = [
    clinic.building ? `สถานที่: ${clinic.building}` : '',
    `โทรศัพท์: ${phoneLabel}`,
    clinic.notes_th ? `หมายเหตุ: ${clinic.notes_th}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return joinSections([
    statusBlock,
    formatAnnouncements(plan.announcements),
    `เวลาทำการปกติ:\n${weekly}`,
    detailLines,
  ]);
}

function buildDaySnapshotBlock(snap: HospitalSnapshot, heading: string): string {
  const openLines = snap.openNow
    .slice(0, 10)
    .map((r) => `- ${r.clinic.short_name_th}: ${r.reasonTh}`);
  if (snap.openNow.length > 10) {
    openLines.push(`- และอีก ${snap.openNow.length - 10} แผนก`);
  }

  const closedNames = snap.closedNow.map((r) => r.clinic.short_name_th);

  return joinSections([
    heading,
    snap.holiday ? `วันหยุดราชการ: ${snap.holiday.name_th}` : '',
    openLines.length > 0
      ? `แผนกที่เปิดให้บริการ (${snap.openNow.length} แผนก):\n${openLines.join('\n')}`
      : '',
    closedNames.length > 0 ? `แผนกที่ปิดทำการ:\n${closedNames.join(', ')}` : '',
  ]);
}

function buildClinicsMenuText(plan: BotReplyPlan): string {
  const list = (plan.clinicsList || []).map((c) => `- ${c.name_th}`);
  return joinSections([
    `รายชื่อคลินิกและแผนกให้บริการ\n${plan.profile.hospital_name}`,
    formatAnnouncements(plan.announcements),
    list.join('\n'),
    'พิมพ์ชื่อคลินิกที่ต้องการเพื่อดูเวลาเปิด-ปิดและสถานที่ได้เลยครับ',
  ]);
}

function buildHolidaysText(plan: BotReplyPlan): string {
  const holidayLines = (plan.holidays || []).map(
    (h) => `- ${formatThaiDate(h.date, true)}: ${h.name_th}`,
  );

  return joinSections([
    `วันหยุดราชการที่กำลังจะถึง\n${plan.profile.hospital_name}`,
    formatAnnouncements(plan.announcements),
    holidayLines.length > 0 ? holidayLines.join('\n') : 'ยังไม่มีรายการวันหยุดที่กำลังจะถึง',
    [
      'การให้บริการในวันหยุดนักขัตฤกษ์:',
      '- ห้องอุบัติเหตุและฉุกเฉิน (ER): เปิดตลอด 24 ชั่วโมง (ฉุกเฉินโทร 1669)',
      '- ตรวจโรคทั่วไปนอกเวลา, ห้องบัตรนอกเวลา และห้องยาผู้ป่วยนอก: เปิดช่วงเช้า 08:00–12:00 น.',
      '- คลินิกในเวลาราชการ, คลินิกเฉพาะทาง และคลินิกนอกเวลา SMC: ปิดทำการ',
    ].join('\n'),
  ]);
}

function buildContactText(plan: BotReplyPlan): string {
  const p = plan.profile;
  return joinSections([
    `ช่องทางติดต่อ ${p.hospital_name}`,
    formatAnnouncements(plan.announcements),
    [
      `ที่อยู่: ${p.address}`,
      `โทรศัพท์กลาง: ${p.main_phone}${p.alt_phone ? ` / ${p.alt_phone}` : ''}`,
      `คลินิกพิเศษนอกเวลา (SMC): ${p.smc_phone}`,
      `ฉุกเฉิน 24 ชั่วโมง: ${p.emergency_phone}`,
      p.website ? `เว็บไซต์: ${p.website}` : '',
      p.maps_url ? `แผนที่ Google Maps: ${p.maps_url}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  ]);
}

function buildFaqText(plan: BotReplyPlan): string {
  const title = stripCategoryTag(plan.faq?.question_th || '');
  // ซ่อนบรรทัดเมตาดาต้าภายในของแอดมินออกจากการแสดงผลฝั่งผู้ป่วย เพื่อไม่ให้ข้อความรกหรือซ้ำซ้อน
  const body = (plan.faq?.answer_th || plan.plainText)
    .replace(/\n*\(เจ้าของข้อมูลที่ควรตรวจสอบ:[^\n]*\)\s*$/u, '')
    .trim();
  const verifyFooter = plan.faq
    ? plan.faq.verified
      ? `ข้อมูลยืนยันแล้ว — ${plan.profile.hospital_name}`
      : `ข้อมูลบริการเบื้องต้น ${plan.profile.hospital_short_name} (รอหน่วยงานยืนยัน)`
    : '';

  return joinSections([
    title,
    body,
    formatAnnouncements(plan.announcements),
    verifyFooter,
  ]);
}

function buildPlainMessageText(plan: BotReplyPlan): string {
  switch (plan.kind) {
    case 'EMERGENCY':
      return buildEmergencyText(plan);

    case 'OPEN_NOW':
      return plan.snapshot ? buildOpenNowText(plan) : plan.plainText;

    case 'CLINIC_DETAIL':
      return plan.clinicResult ? buildClinicDetailText(plan) : plan.plainText;

    case 'DAY_OVERVIEW':
      return plan.snapshot
        ? joinSections([
            buildDaySnapshotBlock(
              plan.snapshot,
              `ตารางการให้บริการ ${plan.profile.hospital_name}\n${plan.dateLabelTh || formatThaiDate(plan.snapshot.targetDate, true)}`,
            ),
            formatAnnouncements(plan.announcements),
          ])
        : plan.plainText;

    case 'WEEKEND_OVERVIEW':
      if (!plan.snapshot || !plan.secondSnapshot) return plan.plainText;
      return joinSections([
        `ตารางการให้บริการวันเสาร์–อาทิตย์\n${plan.profile.hospital_name}`,
        formatAnnouncements(plan.announcements),
        buildDaySnapshotBlock(
          plan.snapshot,
          `วันเสาร์ที่ ${formatThaiDate(plan.snapshot.targetDate, false)}`,
        ),
        buildDaySnapshotBlock(
          plan.secondSnapshot,
          `วันอาทิตย์ที่ ${formatThaiDate(plan.secondSnapshot.targetDate, false)}`,
        ),
      ]);

    case 'CLINICS_MENU':
      return buildClinicsMenuText(plan);

    case 'HOLIDAYS_LIST':
      return buildHolidaysText(plan);

    case 'CONTACT':
      return buildContactText(plan);

    case 'FAQ_ANSWER':
      return buildFaqText(plan);

    case 'AI_ANSWER':
    case 'WELCOME':
    case 'HANDOVER':
    case 'HUMAN_CHAT_STARTED':
    case 'BOT_RESUMED':
    case 'FALLBACK':
    case 'FEEDBACK_ACK':
    case 'RATE_LIMITED':
    default:
      return joinSections([plan.plainText, formatAnnouncements(plan.announcements)]);
  }
}

/** แปลงแผนคำตอบของบอทเป็นกล่องข้อความธรรมดาของ LINE (Plain Text) พร้อมปุ่มตัวเลือกด่วนด้านล่าง */
export function renderPlanToLineMessages(plan: BotReplyPlan): messagingApi.Message[] {
  const includeFeedback =
    plan.kind === 'FAQ_ANSWER' ||
    plan.kind === 'AI_ANSWER' ||
    plan.kind === 'CLINIC_DETAIL';

  const quickReply = buildQuickReply(
    plan.quickReplies,
    includeFeedback ? plan.logId : undefined,
  );

  const message: messagingApi.TextMessage = {
    type: 'text',
    text: safePlainText(buildPlainMessageText(plan)),
    ...(quickReply ? { quickReply } : {}),
  };

  return [message];
}
