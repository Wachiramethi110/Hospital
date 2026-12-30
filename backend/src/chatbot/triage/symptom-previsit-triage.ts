/**
 * @file backend/src/chatbot/triage/symptom-previsit-triage.ts
 * @description ระบบคัดกรองอาการเบื้องต้น 2–3 ขั้นตอน + เช็กลิสต์เตรียมตัวก่อนพบแพทย์ (PDPA 100%, ไม่วินิจฉัยโรค)
 *   พร้อมระบบติดแท็กแผนกอัตโนมัติ (Auto-Department Tagging) และตัวตรวจเวลาทำการเจ้าหน้าที่แชทสด (After-Hours Guard)
 */

import type { ChatDepartmentTag, ClinicWithSchedules, HospitalProfile } from '../../database/database-types.js';
import type { HolidayRepository } from '../../database/queries/holiday-queries.js';
import type { ScheduleEngine } from '../opening-hours/opening-hours-calculator.js';
import { parseHHMM, type BangkokDateTime } from '../thai-time/thai-clock.js';
import type { QuickReplyChip } from '../reply-plan-types.js';

export type TriagePatientGroup = 'adult' | 'child' | 'pregnant';
export type TriageDurationLevel = 'recent' | 'ongoing' | 'severe';

export interface ActiveTriageState {
  step: 'ASK_GROUP' | 'ASK_DURATION';
  symptomText: string;
  patientGroup?: TriagePatientGroup;
  startedAtMs: number;
  expiresAtMs: number;
}

export const TRIAGE_SESSION_TTL_MS = 10 * 60_000; // หมดอายุอัตโนมัติใน 10 นาที กันบอทค้างลูป

/** ตรวจจับแท็กแผนก/หัวข้ออัตโนมัติจากข้อความผู้ป่วย เพื่อช่วยแอดมินหน้า #livechat แยกเคสทันที */
export function detectDepartmentTag(text: string): ChatDepartmentTag {
  const q = text.toLowerCase();
  if (/เลื่อนนัด|ยกเลิกนัด|ใบนัด|วันนัด|จองนัด|จองคิว|นัดหมาย|นัดหมอ|ขาดนัด|ผิดนัด/.test(q)) {
    return 'นัดหมาย';
  }
  if (/ห้องบัตร|ทำบัตร|ผู้ป่วยใหม่|เวชระเบียน|ขอประวัติ|สำเนาประวัติ|เปลี่ยนชื่อ|ติดต่อการรักษา/.test(q)) {
    return 'ห้องบัตร';
  }
  if (/บัตรทอง|30\s*บาท|สามสิบบาท|ประกันสังคม|ข้าราชการ|เบิกตรง|ใบส่งตัว|ส่งตัว|refer|รีเฟอร์|สิทธิ|ย้ายสิทธิ/.test(q)) {
    return 'สิทธิ/ใบส่งตัว';
  }
  if (/ห้องยา|รับยา|ยาหมด|แพ้ยา|เจาะเลือด|ห้องแล็บ|ห้องแลป|ผลเลือด|งดอาหาร|อดอาหาร|เอกซเรย์|xray|x-ray|ct\s*scan|mri/.test(q)) {
    return 'ห้องยา/แล็บ';
  }
  if (/ทำฟัน|ทันตกรรม|ถอนฟัน|อุดฟัน|ขูดหินปูน|ฟันคุด|ปวดฟัน|ปวดแข่ว|หมอฟัน/.test(q)) {
    return 'ทันตกรรม';
  }
  if (/ฝากครรภ์|ตั้งครรภ์|แม่มาน|ท้อง|คลอด|หลังคลอด|กุมาร|เด็ก|ทารก|ลูกตัวร้อน|ลูกป่วย|วัคซีนเด็ก/.test(q)) {
    return 'ฝากครรภ์/เด็ก';
  }
  if (
    /ปวดท้อง|แสบท้อง|จุกเสียด|มีไข้|ตัวร้อน|เป็นไข้|เจ็บคอ|ไอเรื้อรัง|ปวดหัว|เวียนหัว|ท้องเสีย|อาเจียน|ผื่น|คัน|ปวดหลัง|ปวดแอว|ปวดเข่า|ปวดข้อ|ตาแดง|ตามัว|หูอื้อ|ป่วยจิต|ซึมเศร้า|เครียด|นอนไม่หลับ|อาการ|ไม่สบาย|ป่วย/.test(
      q,
    )
  ) {
    return 'อาการป่วย/คัดกรอง';
  }
  return 'ทั่วไป';
}

/** ตรวจว่าข้อความนี้ควรเริ่มขั้นตอนคัดกรองอาการ 2–3 ข้อแบบมีปุ่ม Quick Reply หรือไม่ */
export function shouldStartGuidedTriage(text: string): boolean {
  const q = text.trim();
  if (!q || q.length > 90) return false;

  // คำสั่งเริ่มคัดกรองโดยตรง
  if (/^(?:คัดกรองอาการ|คัดกรองอาการเบื้องต้น|ปรึกษาอาการ|ป่วยต้องไปแผนกไหน|ไม่สบายต้องไปไหน)$/i.test(q)) {
    return true;
  }

  // หากมีคำถามเชิงขั้นตอน/ราคา/สิทธิ/เวลาทำการ ให้ส่งไป Stage 1/2 ตามปกติ
  if (/เปิด|ปิด|กี่โมง|จักโมง|วันหยุด|ราคา|กี่บาท|บัตรทอง|ประกันสังคม|ใบส่งตัว|เลื่อนนัด|เจาะเลือด/.test(q)) {
    return false;
  }

  // หากผู้ใช้พิมพ์ประโยคยาวละเอียดพร้อมระบุระยะเวลา/ถามเตรียมตัวพบหมอครบแล้ว ให้ Stage 3 AI ช่วยตอบได้เต็มที่
  if (q.length > 42 && /เรื้อรัง|เตรียม.*พบหมอ|เตรียมหยัง/.test(q)) {
    return false;
  }

  return /ปวดท้อง|แสบท้อง|จุกเสียด|มีไข้|ตัวร้อน|เป็นไข้|เจ็บคอ|ปวดหัว|เวียนหัว|ท้องเสีย|อาเจียน|ผื่นคัน|เป็นผื่น|ปวดเข่า|ปวดข้อ|ปวดหลัง|ปวดแอว|ตาแดง|ตามัว|หูอื้อ|ป่วยจิต|ไม่สบาย|ลูกตัวร้อน|ลูกป่วย|อาการป่วย|ไปแผนกไหนดี|ควรไปแผนกไหน/.test(
    q,
  );
}

/** เดาอาการกลุ่มผู้ป่วยจากข้อความตั้งต้น (เช่น ถ้าพิมพ์ "ลูกตัวร้อน" จะข้ามไปถามระยะเวลาทันที ไม่ถามซ้ำ) */
function inferInitialGroup(text: string): TriagePatientGroup | undefined {
  if (/ตั้งครรภ์|ฝากครรภ์|คนท้อง|แพ้ท้อง|แม่มาน/.test(text)) return 'pregnant';
  if (/ลูก|เด็ก|ทารก|หลานตัวเล็ก|น้อง\s*\d+\s*ขวบ/.test(text)) return 'child';
  return undefined;
}

/** เลือกคลินิกที่เหมาะสมที่สุดของ รพ.กาฬสินธุ์ตามกลุ่มผู้ป่วยและอาการ (ไม่วินิจฉัยโรค) */
function recommendClinicId(
  symptomText: string,
  group: TriagePatientGroup,
  clinics: ClinicWithSchedules[],
): string {
  const q = symptomText.toLowerCase();
  const hasClinic = (id: string) => clinics.some((c) => c.id === id);

  if (/ปวดฟัน|ปวดแข่ว|ฟันคุด|เหงือกบวม|ทำฟัน/.test(q) && hasClinic('dental')) return 'dental';
  if (/ป่วยจิต|ซึมเศร้า|เครียด|วิตกกังวล|นอนไม่หลับ|จิตเวช/.test(q) && hasClinic('psychiatry')) {
    return 'psychiatry';
  }
  if (/ตาแดง|ตามัว|เคืองตา|หูอื้อ|ปวดหู|คัดจมูก|เลือดกำเดา/.test(q) && hasClinic('eye-ent')) {
    return 'eye-ent';
  }
  if (/ปวดเข่า|ปวดข้อ|กระดูก|ข้อเท้าพลิก|ปวดหลัง|ปวดแอว/.test(q) && hasClinic('ortho')) {
    return 'ortho';
  }
  if (group === 'pregnant' && hasClinic('anc')) return 'anc';
  if (group === 'child' && hasClinic('pediatrics')) return 'pediatrics';
  if (/แสบท้อง|จุกเสียด|เบาหวาน|ความดัน|โรคประจำตัว|เรื้อรัง|ปวดท้อง/.test(q) && hasClinic('medicine')) {
    return 'medicine';
  }
  return hasClinic('opd-general') ? 'opd-general' : (clinics[0]?.id ?? 'er');
}

const GROUP_LABELS: Record<TriagePatientGroup, string> = {
  adult: 'ผู้ใหญ่ / ผู้สูงอายุ',
  child: 'เด็ก (ต่ำกว่า 15 ปี)',
  pregnant: 'หญิงตั้งครรภ์',
};

const DURATION_LABELS: Record<TriageDurationLevel, string> = {
  recent: 'เพิ่งเริ่มเป็น 1–2 วัน',
  ongoing: 'เป็นต่อเนื่องหลายวัน / เรื้อรัง',
  severe: 'อาการรุนแรงขึ้นมาก',
};

export interface TriageStepReply {
  handled: boolean;
  isEmergencyEscalation?: boolean;
  intent: string;
  plainText: string;
  quickReplies: QuickReplyChip[];
  relatedClinic?: ClinicWithSchedules | null;
}

/** ตัวจัดการสถานะการคัดกรองอาการ 2–3 ข้อใน RAM (แยกตาม userId + หมดอายุ 10 นาทีอัตโนมัติ) */
export class SymptomPrevisitTriageManager {
  private readonly sessions = new Map<string, ActiveTriageState>();

  public getActive(userId: string, nowMs = Date.now()): ActiveTriageState | null {
    const state = this.sessions.get(userId);
    if (!state) return null;
    if (nowMs > state.expiresAtMs) {
      this.sessions.delete(userId);
      return null;
    }
    return state;
  }

  public clear(userId: string): void {
    this.sessions.delete(userId);
  }

  /** เริ่มขั้นตอนคัดกรองอาการเบื้องต้น (Step 1 หรือข้ามไป Step 2 อัตโนมัติถ้ารู้กลุ่มผู้ป่วยแล้ว) */
  public start(userId: string, symptomText: string, nowMs = Date.now()): TriageStepReply {
    const cleanSymptom = symptomText.trim();
    const inferredGroup = inferInitialGroup(cleanSymptom);

    if (inferredGroup) {
      this.sessions.set(userId, {
        step: 'ASK_DURATION',
        symptomText: cleanSymptom,
        patientGroup: inferredGroup,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + TRIAGE_SESSION_TTL_MS,
      });
      return this.buildAskDurationReply(cleanSymptom, inferredGroup);
    }

    this.sessions.set(userId, {
      step: 'ASK_GROUP',
      symptomText: cleanSymptom,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + TRIAGE_SESSION_TTL_MS,
    });

    return {
      handled: true,
      intent: 'TRIAGE_STEP_1_GROUP',
      plainText: [
        'ช่วยคัดกรองเบื้องต้นเพื่อแนะนำแผนกที่ตรงที่สุด (1/2)',
        'ผู้ป่วยอยู่ในกลุ่มใดครับ สามารถแตะเลือกด้านล่างได้เลย',
      ].join('\n\n'),
      quickReplies: [
        { label: 'ผู้ใหญ่ / ผู้สูงอายุ', type: 'postback', data: 'action=triage_group&v=adult' },
        { label: 'เด็ก (ต่ำกว่า 15 ปี)', type: 'postback', data: 'action=triage_group&v=child' },
        { label: 'หญิงตั้งครรภ์', type: 'postback', data: 'action=triage_group&v=pregnant' },
        { label: 'ยกเลิกการคัดกรอง', type: 'postback', data: 'action=triage_cancel' },
      ],
    };
  }

  private buildAskDurationReply(symptomText: string, group: TriagePatientGroup): TriageStepReply {
    return {
      handled: true,
      intent: 'TRIAGE_STEP_2_DURATION',
      plainText: [
        `รับทราบครับ (${GROUP_LABELS[group]}) — คำถามสุดท้าย (2/2)`,
        `อาการ "${symptomText}" เป็นมานานแค่ไหนหรือมีอาการรุนแรงขึ้นไหมครับ`,
      ].join('\n\n'),
      quickReplies: [
        { label: 'เพิ่งเป็น 1–2 วัน', type: 'postback', data: 'action=triage_duration&v=recent' },
        { label: 'เป็นต่อเนื่องหลายวัน', type: 'postback', data: 'action=triage_duration&v=ongoing' },
        { label: 'อาการรุนแรงขึ้นมาก', type: 'postback', data: 'action=triage_duration&v=severe' },
        { label: 'ยกเลิกการคัดกรอง', type: 'postback', data: 'action=triage_cancel' },
      ],
    };
  }

  /** ประมวลผลคำตอบจากปุ่ม Quick Reply หรือข้อความตอบกลับระหว่างคัดกรอง */
  public handleStepAnswer(params: {
    userId: string;
    answerType: 'group' | 'duration' | 'text';
    value: string;
    now: BangkokDateTime;
    nowMs: number;
    clinics: ClinicWithSchedules[];
    profile: HospitalProfile;
    scheduleEngine: ScheduleEngine;
  }): TriageStepReply | null {
    const active = this.getActive(params.userId, params.nowMs);
    if (!active) return null;

    const rawVal = params.value.trim();
    if (/^(?:ยกเลิก|ไม่เอา|ออก|หยุด|cancel)$/i.test(rawVal)) {
      this.clear(params.userId);
      return {
        handled: true,
        intent: 'TRIAGE_CANCELLED',
        plainText: 'ยกเลิกขั้นตอนคัดกรองแล้วครับ สามารถพิมพ์สอบถามเวลาเปิด-ปิดหรือบริการอื่นๆ ได้ทันทีครับ',
        quickReplies: [
          { label: 'เปิดอยู่ตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
          { label: 'ตารางคลินิกทั้งหมด', type: 'postback', data: 'action=clinics_menu' },
        ],
      };
    }

    if (active.step === 'ASK_GROUP') {
      let group: TriagePatientGroup | null = null;
      if (params.answerType === 'group') {
        if (rawVal === 'adult' || rawVal === 'child' || rawVal === 'pregnant') group = rawVal;
      } else {
        if (/ท้อง|ครรภ์/.test(rawVal)) group = 'pregnant';
        else if (/เด็ก|ลูก|ทารก/.test(rawVal)) group = 'child';
        else if (/ผู้ใหญ่|สูงอายุ|คนแก่|ตัวเอง|พ่อ|แม่/.test(rawVal)) group = 'adult';
      }

      if (!group) return null; // ไม่ใช่คำตอบของ Step 1 -> ปล่อยให้บอทตอบคำถามใหม่แทน ไม่กักขังผู้ใช้

      this.sessions.set(params.userId, {
        ...active,
        step: 'ASK_DURATION',
        patientGroup: group,
        expiresAtMs: params.nowMs + TRIAGE_SESSION_TTL_MS,
      });
      return this.buildAskDurationReply(active.symptomText, group);
    }

    // STEP 2 -> สรุปเช็กลิสต์เตรียมตัวก่อนพบแพทย์
    let duration: TriageDurationLevel | null = null;
    if (params.answerType === 'duration') {
      if (rawVal === 'recent' || rawVal === 'ongoing' || rawVal === 'severe') duration = rawVal;
    } else {
      if (/รุนแรง|หนัก|ทนไม่ไหว|แย่ลง/.test(rawVal)) duration = 'severe';
      else if (/หลายวัน|สัปดาห์|เดือน|เรื้อรัง|นาน/.test(rawVal)) duration = 'ongoing';
      else if (/1|2|เพิ่ง|เมื่อวาน|วันนี้|ไม่กี่วัน/.test(rawVal)) duration = 'recent';
    }

    if (!duration) return null;

    const group = active.patientGroup ?? 'adult';
    this.clear(params.userId);

    if (duration === 'severe') {
      return {
        handled: true,
        isEmergencyEscalation: true,
        intent: 'TRIAGE_ESCALATE_ER',
        plainText: [
          'คำแนะนำเร่งด่วนสำหรับอาการที่รุนแรงขึ้น',
          `หากมีอาการรุนแรงขึ้นมาก ไม่ควรรอตรวจคิวปกติ กรุณานำส่งห้องอุบัติเหตุและฉุกเฉิน (ER) ${params.profile.hospital_name} ซึ่งเปิดให้บริการตลอด 24 ชั่วโมง หรือโทร ${params.profile.emergency_phone} เรียกรถพยาบาลทันที`,
          [
            'สิ่งที่ควรเตรียมมาแจ้งแพทย์ห้องฉุกเฉิน:',
            '- บัตรประชาชนตัวจริง',
            '- ซองยาหรือรายการยาประจำตัวทั้งหมด (ถ้ามี)',
            '- ประวัติการแพ้ยาและโรคประจำตัว',
          ].join('\n'),
          `โทรฉุกเฉิน: ${params.profile.emergency_phone}\nโทรโรงพยาบาล: ${params.profile.main_phone}`,
        ].join('\n\n'),
        quickReplies: [
          { label: 'เบอร์โทรและแผนที่', type: 'postback', data: 'action=contact' },
          { label: 'เปิดอยู่ตอนนี้ไหม', type: 'postback', data: 'action=open_now' },
        ],
      };
    }

    const clinicId = recommendClinicId(active.symptomText, group, params.clinics);
    const clinic = params.clinics.find((c) => c.id === clinicId) ?? null;
    const statusRes = clinic
      ? params.scheduleEngine.evaluateClinic(clinic, params.now, params.now.date, 'NOW')
      : null;

    const statusSummary = statusRes
      ? [
          `สถานะตอนนี้: ${statusRes.statusBadgeTh.replace(/^[🟢🟡🔴🏥]+\s*/u, '')}`,
          statusRes.reasonTh,
          statusRes.nextOpen
            ? `รอบเปิดถัดไป: ${statusRes.nextOpen.dateLabelTh} เวลา ${statusRes.nextOpen.open_time}–${statusRes.nextOpen.close_time} น.`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '';

    const clinicLocation = clinic
      ? [
          clinic.building ? `สถานที่: ${clinic.building}` : '',
          clinic.direct_phone
            ? `โทร: ${clinic.direct_phone}`
            : clinic.phone_ext
              ? `โทร: ${params.profile.main_phone} ต่อ ${clinic.phone_ext}`
              : `โทร: ${params.profile.main_phone}`,
        ]
          .filter(Boolean)
          .join('\n')
      : `โทรประชาสัมพันธ์: ${params.profile.main_phone}`;

    const checklistText = [
      'เช็กลิสต์เตรียมตัวก่อนพบแพทย์ (เปิดให้พยาบาลจุดคัดกรองดูได้ทันที)',
      [
        `กลุ่มผู้ป่วย: ${GROUP_LABELS[group]}`,
        `อาการที่แจ้ง: ${active.symptomText}`,
        `ระยะเวลา: ${DURATION_LABELS[duration]}`,
      ].join('\n'),
      [
        `แผนกที่แนะนำเบื้องต้น: ${clinic ? clinic.name_th : 'ตรวจโรคทั่วไป (OPD)'}`,
        statusSummary,
        clinicLocation,
      ]
        .filter(Boolean)
        .join('\n'),
      [
        'สิ่งที่ควรเตรียมมาแจ้งแพทย์และจุดคัดกรอง:',
        '- บัตรประชาชนตัวจริง (สำหรับเด็กใช้สูติบัตร/บัตรเด็ก)',
        '- ซองยาเดิมหรือถ่ายรูปยาที่รับประทานอยู่ทั้งหมด',
        '- ประวัติการแพ้ยา และโรคประจำตัว (ถ้ามี)',
        '- ใบส่งตัวหรือใบนัดเดิม (กรณีใช้สิทธิหรือเคยรักษา)',
      ].join('\n'),
      `หมายเหตุ: ข้อมูลนี้เป็นการช่วยคัดกรองแผนกและเตรียมความพร้อมเท่านั้น ไม่ใช่การวินิจฉัยโรค กรุณาอย่าส่งเลขบัตรประชาชนหรือเลข HN ในแชท หากอาการแย่ลงโทร ${params.profile.emergency_phone} ทันที`,
    ].join('\n\n');

    return {
      handled: true,
      intent: `TRIAGE_CHECKLIST:${clinic?.id ?? 'opd-general'}`,
      plainText: checklistText,
      relatedClinic: clinic,
      quickReplies: [
        ...(clinic
          ? [{ label: 'ดูตารางคลินิกนี้', type: 'postback' as const, data: `action=clinic&id=${clinic.id}` }]
          : []),
        { label: 'คลินิกนอกเวลา SMC', type: 'postback', data: 'action=clinic&id=smc' },
        { label: 'คุยกับเจ้าหน้าที่', type: 'postback', data: 'action=start_human_chat' },
        { label: 'เบอร์โทรและแผนที่', type: 'postback', data: 'action=contact' },
      ],
    };
  }
}

export interface AdminLiveAvailabilityResult {
  isOnline: boolean;
  mode: 'auto' | 'online' | 'offline';
  hoursLabelTh: string;
  reasonTh: string;
}

/**
 * ตรวจสอบว่าขณะนี้อยู่ในเวลาทำการของเจ้าหน้าที่แชทสด (#livechat) หรือไม่
 * ค่าเริ่มต้น: จันทร์–ศุกร์ 08:00–16:00 น. (งดวันหยุดราชการ) โดย Superadmin ปรับเวลาหรือสลับเปิด/ปิดเองได้
 */
export function evaluateAdminLiveAvailability(
  settings: Record<string, string>,
  now: BangkokDateTime,
  holidaysRepo: HolidayRepository,
): AdminLiveAvailabilityResult {
  const rawMode = (settings.live_chat_mode || 'auto').trim().toLowerCase();
  const mode: 'auto' | 'online' | 'offline' =
    rawMode === 'online' ? 'online' : rawMode === 'offline' ? 'offline' : 'auto';
  const startTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.live_chat_start || '')
    ? settings.live_chat_start!
    : '08:00';
  const endTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.live_chat_end || '')
    ? settings.live_chat_end!
    : '16:00';
  const weekdaysOnly = settings.live_chat_weekdays_only !== '0';

  const hoursLabelTh = weekdaysOnly
    ? `วันจันทร์–ศุกร์ เวลา ${startTime}–${endTime} น. (เว้นวันหยุดราชการ)`
    : `ทุกวัน เวลา ${startTime}–${endTime} น.`;

  if (mode === 'online') {
    return {
      isOnline: true,
      mode,
      hoursLabelTh,
      reasonTh: 'เจ้าหน้าที่แชทสดเปิดรับเรื่องอยู่ในขณะนี้',
    };
  }

  if (mode === 'offline') {
    return {
      isOnline: false,
      mode,
      hoursLabelTh,
      reasonTh: 'เจ้าหน้าที่พักรับแชทสดชั่วคราว',
    };
  }

  const holiday = holidaysRepo.getByDate(now.date);
  if (weekdaysOnly && holiday?.is_official_holiday) {
    return {
      isOnline: false,
      mode,
      hoursLabelTh,
      reasonTh: `วันนี้ตรงกับวันหยุดราชการ (${holiday.name_th})`,
    };
  }

  if (weekdaysOnly && (now.dayOfWeek === 0 || now.dayOfWeek === 6)) {
    return {
      isOnline: false,
      mode,
      hoursLabelTh,
      reasonTh: 'ขณะนี้เป็นวันเสาร์–อาทิตย์ (นอกเวลาราชการเจ้าหน้าที่แชทสด)',
    };
  }

  const nowMin = parseHHMM(now.time);
  const openMin = parseHHMM(startTime);
  const closeMin = parseHHMM(endTime);
  const withinHours = nowMin >= openMin && nowMin < closeMin;

  return {
    isOnline: withinHours,
    mode,
    hoursLabelTh,
    reasonTh: withinHours
      ? `อยู่ในเวลาราชการเจ้าหน้าที่แชทสด (${startTime}–${endTime} น.)`
      : `ขณะนี้อยู่นอกเวลาทำการเจ้าหน้าที่แชทสด (${hoursLabelTh})`,
  };
}
