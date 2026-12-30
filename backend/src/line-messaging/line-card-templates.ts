/**
 * @file backend/src/line-messaging/line-card-templates.ts
 * @description ตัวสร้างการ์ดข้อความสวยงามสำหรับ LINE (Flex Message Templates)
 *   แปลง BotReplyPlan ให้เป็นหน้าตาการ์ดที่อ่านง่ายบนมือถือ เช่น การ์ดฉุกเฉิน 1669,
 *   การ์ดสถานะเปิด-ปิดสด, การ์ดรายละเอียดคลินิก, เมนูคลินิกทั้งหมด และการ์ดติดต่อแผนที่
 */

import type { messagingApi } from '@line/bot-sdk';
import type { AnnouncementRecord } from '../database/database-types.js';
import type { BotReplyPlan } from '../chatbot/reply-plan-types.js';
import { formatClinicWeeklySummary } from '../chatbot/opening-hours/opening-hours-calculator.js';
import type { ClinicStatusCode, ClinicStatusResult, HospitalSnapshot } from '../chatbot/opening-hours/opening-hours-types.js';
import { formatBangkokNowLabel, formatThaiDate } from '../chatbot/thai-time/thai-clock.js';
import { buildQuickReply } from './quick-reply-buttons.js';

const COLORS = {
  primary: '#0B6E6E',
  primaryDark: '#074F4F',
  primaryLight: '#E6F4F4',
  open: '#047857',
  openBg: '#ECFDF5',
  warn: '#B45309',
  warnBg: '#FFFBEB',
  closed: '#B91C1C',
  closedBg: '#FEF2F2',
  emergency: '#DC2626',
  text: '#1E293B',
  muted: '#64748B',
  border: '#E2E8F0',
  surface: '#F8FAFC',
};

function sanitizePhoneUri(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  return `tel:${digits || '043810299'}`;
}

function truncateAlt(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > 380 ? singleLine.slice(0, 377) + '...' : singleLine || 'โรงพยาบาลกาฬสินธุ์';
}

/**
 * LINE Messaging API enforces max 40 chars for Flex button action labels.
 */
export function safeBtnLabel(label: string, maxLen = 40): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1) + '…';
}

function safeBodyText(text: string, maxLen = 1800): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 3) + '...';
}

function statusColors(status: ClinicStatusCode): { fg: string; bg: string } {
  switch (status) {
    case 'OPEN_24H':
    case 'OPEN':
    case 'OPEN_ON_DATE':
      return { fg: COLORS.open, bg: COLORS.openBg };
    case 'REGISTRATION_CLOSED':
      return { fg: COLORS.warn, bg: COLORS.warnBg };
    case 'CLOSED':
    default:
      return { fg: COLORS.closed, bg: COLORS.closedBg };
  }
}

function buildAnnouncementBoxes(announcements: AnnouncementRecord[]): messagingApi.FlexComponent[] {
  if (announcements.length === 0) return [];
  return announcements.slice(0, 2).map((a) => ({
    type: 'box',
    layout: 'vertical',
    backgroundColor: a.severity === 'urgent' ? COLORS.closedBg : COLORS.warnBg,
    cornerRadius: 'md',
    paddingAll: 'md',
    margin: 'md',
    contents: [
      {
        type: 'text',
        text: `${a.severity === 'urgent' ? '🚨' : '📢'} ${a.title_th}`,
        weight: 'bold',
        size: 'sm',
        color: a.severity === 'urgent' ? COLORS.closed : COLORS.warn,
        wrap: true,
      },
      {
        type: 'text',
        text: a.body_th,
        size: 'xs',
        color: COLORS.text,
        wrap: true,
        margin: 'xs',
      },
    ],
  }));
}

function buildEmergencyFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.emergency,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: '🚨 แจ้งเตือนภาวะฉุกเฉินเร่งด่วน',
          color: '#FFFFFF',
          weight: 'bold',
          size: 'lg',
          wrap: true,
        },
        {
          type: 'text',
          text: 'ห้องอุบัติเหตุและฉุกเฉิน (ER) เปิดบริการ 24 ชม.',
          color: '#FEE2E2',
          size: 'xs',
          margin: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'md',
      contents: [
        {
          type: 'text',
          text: 'หากผู้ป่วยมีอาการฉุกเฉินวิกฤต กรุณาโทร 1669 เพื่อขอรถพยาบาลฉุกเฉิน หรือนำส่งห้องฉุกเฉินทันทีโดยไม่ต้องรอคิวตรวจปกติ',
          size: 'sm',
          color: COLORS.text,
          wrap: true,
        },
        ...(plan.emergencyMatched && plan.emergencyMatched.length > 0
          ? [
              {
                type: 'text' as const,
                text: `อาการสำคัญที่ตรวจพบ: ${plan.emergencyMatched.join(', ')}`,
                size: 'xs' as const,
                color: COLORS.closed,
                weight: 'bold' as const,
                wrap: true,
              },
            ]
          : []),
        {
          type: 'separator',
        },
        {
          type: 'text',
          text: `${plan.profile.hospital_name}\n${plan.profile.address}`,
          size: 'xs',
          color: COLORS.muted,
          wrap: true,
        },
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: COLORS.emergency,
          height: 'sm',
          action: {
            type: 'uri',
            label: '📞 โทร 1669 เรียกรถฉุกเฉินทันที',
            uri: sanitizePhoneUri(plan.profile.emergency_phone),
          },
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'uri',
            label: safeBtnLabel(`โทร รพ.กาฬสินธุ์ (${plan.profile.main_phone})`),
            uri: sanitizePhoneUri(plan.profile.main_phone),
          },
        },
        {
          type: 'button',
          style: 'link',
          height: 'sm',
          action: {
            type: 'uri',
            label: '📍 เปิดแผนที่นำทางไป รพ.',
            uri: plan.profile.maps_url,
          },
        },
      ],
    },
  };
}

function buildSnapshotRow(r: ClinicStatusResult): messagingApi.FlexBox {
  const palette = statusColors(r.status);
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: COLORS.surface,
    cornerRadius: 'md',
    paddingAll: 'sm',
    margin: 'sm',
    action: {
      type: 'postback',
      label: r.clinic.short_name_th.slice(0, 20),
      data: `action=clinic&id=${r.clinic.id}`,
    },
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        alignItems: 'center',
        contents: [
          {
            type: 'text',
            text: r.clinic.short_name_th,
            weight: 'bold',
            size: 'sm',
            color: COLORS.text,
            flex: 5,
            wrap: true,
          },
          {
            type: 'text',
            text: r.statusBadgeTh,
            size: 'xs',
            weight: 'bold',
            color: palette.fg,
            align: 'end',
            flex: 4,
          },
        ],
      },
      {
        type: 'text',
        text: r.reasonTh,
        size: 'xs',
        color: COLORS.muted,
        wrap: true,
        margin: 'xs',
      },
    ],
  };
}

function buildOpenNowFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  const snap = plan.snapshot!;
  const bodyContents: messagingApi.FlexComponent[] = [
    {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: COLORS.openBg,
          cornerRadius: 'md',
          paddingAll: 'sm',
          flex: 1,
          contents: [
            {
              type: 'text',
              text: `${snap.openNow.length}`,
              weight: 'bold',
              size: 'lg',
              color: COLORS.open,
              align: 'center',
            },
            {
              type: 'text',
              text: 'แผนกที่เปิดอยู่',
              size: 'xxs',
              color: COLORS.open,
              align: 'center',
            },
          ],
        },
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: COLORS.surface,
          cornerRadius: 'md',
          paddingAll: 'sm',
          flex: 1,
          contents: [
            {
              type: 'text',
              text: `${snap.closedNow.length + snap.registrationClosedNow.length}`,
              weight: 'bold',
              size: 'lg',
              color: COLORS.muted,
              align: 'center',
            },
            {
              type: 'text',
              text: 'ปิดทำการขณะนี้',
              size: 'xxs',
              color: COLORS.muted,
              align: 'center',
            },
          ],
        },
      ],
    },
    ...buildAnnouncementBoxes(plan.announcements),
  ];

  if (snap.holiday) {
    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.warnBg,
      cornerRadius: 'md',
      paddingAll: 'sm',
      margin: 'md',
      contents: [
        {
          type: 'text',
          text: `🗓️ วันนี้ตรงกับวันหยุด: ${snap.holiday.name_th}`,
          size: 'xs',
          weight: 'bold',
          color: COLORS.warn,
          wrap: true,
        },
      ],
    });
  }

  bodyContents.push({
    type: 'text',
    text: `🟢 กำลังเปิดให้บริการ (${snap.openNow.length} แผนก)`,
    weight: 'bold',
    size: 'sm',
    color: COLORS.open,
    margin: 'md',
  });

  for (const r of snap.openNow.slice(0, 6)) {
    bodyContents.push(buildSnapshotRow(r));
  }
  if (snap.openNow.length > 6) {
    bodyContents.push({
      type: 'text',
      text: `และคลินิกเฉพาะทางอีก ${snap.openNow.length - 6} แผนก (กดปุ่ม "คลินิกทั้งหมด")`,
      size: 'xs',
      color: COLORS.muted,
      wrap: true,
      margin: 'sm',
    });
  }

  if (snap.registrationClosedNow.length > 0) {
    bodyContents.push({
      type: 'text',
      text: `🟡 ปิดรับบัตรคิวแล้ว (${snap.registrationClosedNow.length} แผนก)`,
      weight: 'bold',
      size: 'sm',
      color: COLORS.warn,
      margin: 'md',
    });
    for (const r of snap.registrationClosedNow.slice(0, 3)) {
      bodyContents.push(buildSnapshotRow(r));
    }
  }

  // Helpful late-night / off-hours preview: show upcoming clinics opening next!
  if (snap.openNow.length <= 2 && snap.closedNow.length > 0) {
    const upcoming = snap.closedNow
      .filter((r) => Boolean(r.nextOpen))
      .slice(0, 3);
    if (upcoming.length > 0) {
      bodyContents.push({
        type: 'box',
        layout: 'vertical',
        backgroundColor: COLORS.primaryLight,
        cornerRadius: 'md',
        paddingAll: 'md',
        margin: 'md',
        contents: [
          {
            type: 'text',
            text: '⏭️ รอบเปิดถัดไปของคลินิกหลัก',
            weight: 'bold',
            size: 'xs',
            color: COLORS.primaryDark,
          },
          ...upcoming.map((u) => ({
            type: 'text' as const,
            text: `• ${u.clinic.short_name_th}: ${u.nextOpen!.dateLabelTh} ${u.nextOpen!.open_time}–${u.nextOpen!.close_time} น.`,
            size: 'xxs' as const,
            color: COLORS.text,
            wrap: true,
            margin: 'xs' as const,
          })),
        ],
      });
    }
  }

  bodyContents.push({
    type: 'text',
    text: 'แตะที่ชื่อแผนกเพื่อดูรายละเอียดและเบอร์ต่อได้ทันที',
    size: 'xxs',
    color: COLORS.muted,
    margin: 'md',
    align: 'center',
  });

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: `🏥 ${plan.profile.hospital_name}`,
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
        },
        {
          type: 'text',
          text: `เช็คสถานะสด • ${formatBangkokNowLabel(plan.now)}`,
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
          wrap: true,
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: bodyContents,
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      contents: [
        {
          type: 'box',
          layout: 'horizontal',
          spacing: 'sm',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: COLORS.primary,
              height: 'sm',
              action: {
                type: 'postback',
                label: '📋 คลินิกทั้งหมด',
                data: 'action=clinics_menu',
              },
            },
            {
              type: 'button',
              style: 'secondary',
              height: 'sm',
              action: {
                type: 'postback',
                label: '📅 ตารางพรุ่งนี้',
                data: 'action=day&hint=พรุ่งนี้',
              },
            },
          ],
        },
      ],
    },
  };
}

function buildClinicDetailFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  const res = plan.clinicResult!;
  const clinic = res.clinic;
  const palette = statusColors(res.status);
  const weekly = formatClinicWeeklySummary(clinic);
  const phoneLabel = clinic.direct_phone
    ? clinic.phone_ext
      ? `${plan.profile.main_phone} ต่อ ${clinic.phone_ext} / ${clinic.direct_phone}`
      : clinic.direct_phone
    : clinic.phone_ext
      ? `${plan.profile.main_phone} ต่อ ${clinic.phone_ext}`
      : plan.profile.main_phone;
  const callUri = sanitizePhoneUri(clinic.direct_phone || plan.profile.main_phone);

  const bodyContents: messagingApi.FlexComponent[] = [
    {
      type: 'box',
      layout: 'vertical',
      backgroundColor: palette.bg,
      cornerRadius: 'md',
      paddingAll: 'md',
      contents: [
        {
          type: 'text',
          text: res.statusBadgeTh,
          weight: 'bold',
          size: 'md',
          color: palette.fg,
        },
        {
          type: 'text',
          text: res.reasonTh,
          size: 'sm',
          color: COLORS.text,
          wrap: true,
          margin: 'xs',
        },
        ...(res.nextOpen
          ? [
              {
                type: 'text' as const,
                text: `⏭️ เปิดรอบถัดไป: ${res.nextOpen.dateLabelTh} เวลา ${res.nextOpen.open_time}–${res.nextOpen.close_time} น.`,
                size: 'xs' as const,
                weight: 'bold' as const,
                color: COLORS.primaryDark,
                wrap: true,
                margin: 'sm' as const,
              },
            ]
          : []),
      ],
    },
    ...buildAnnouncementBoxes(plan.announcements),
    {
      type: 'separator',
      margin: 'md',
    },
    {
      type: 'text',
      text: '🕒 ตารางทำการปกติ',
      weight: 'bold',
      size: 'sm',
      color: COLORS.text,
      margin: 'md',
    },
    {
      type: 'text',
      text: weekly,
      size: 'xs',
      color: COLORS.text,
      wrap: true,
      margin: 'xs',
    },
  ];

  if (clinic.building) {
    bodyContents.push({
      type: 'text',
      text: `📍 สถานที่: ${clinic.building}`,
      size: 'xs',
      color: COLORS.muted,
      wrap: true,
      margin: 'sm',
    });
  }

  bodyContents.push({
    type: 'text',
    text: `📞 โทรศัพท์: ${phoneLabel}`,
    size: 'xs',
    color: COLORS.muted,
    wrap: true,
    margin: 'xs',
  });

  if (clinic.notes_th) {
    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.surface,
      cornerRadius: 'md',
      paddingAll: 'sm',
      margin: 'md',
      contents: [
        {
          type: 'text',
          text: `ℹ️ หมายเหตุ: ${clinic.notes_th}`,
          size: 'xs',
          color: COLORS.muted,
          wrap: true,
        },
      ],
    });
  }

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: clinic.name_th,
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
          wrap: true,
        },
        {
          type: 'text',
          text: `ช่วงเวลาที่สอบถาม: ${plan.dateLabelTh || formatThaiDate(res.targetDate, true)}`,
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
          wrap: true,
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: bodyContents,
    },
    footer: {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: COLORS.primary,
          height: 'sm',
          action: {
            type: 'uri',
            label: '📞 โทรสอบถาม',
            uri: callUri,
          },
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'postback',
            label: '🟢 เช็คเปิดตอนนี้',
            data: 'action=open_now',
          },
        },
      ],
    },
  };
}

function buildDayOverviewFlex(
  plan: BotReplyPlan,
  snap: HospitalSnapshot,
  subtitle: string,
): messagingApi.FlexBubble {
  const bodyContents: messagingApi.FlexComponent[] = [
    ...buildAnnouncementBoxes(plan.announcements),
  ];

  if (snap.holiday) {
    bodyContents.push({
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.warnBg,
      cornerRadius: 'md',
      paddingAll: 'sm',
      margin: 'sm',
      contents: [
        {
          type: 'text',
          text: `🗓️ ตรงกับวันหยุดราชการ: ${snap.holiday.name_th}`,
          size: 'xs',
          weight: 'bold',
          color: COLORS.warn,
          wrap: true,
        },
      ],
    });
  }

  bodyContents.push({
    type: 'text',
    text: `🟢 แผนกที่เปิดให้บริการ (${snap.openNow.length} แผนก)`,
    weight: 'bold',
    size: 'sm',
    color: COLORS.open,
    margin: 'md',
  });

  for (const r of snap.openNow.slice(0, 7)) {
    bodyContents.push(buildSnapshotRow(r));
  }

  if (snap.openNow.length > 7) {
    bodyContents.push({
      type: 'text',
      text: `+ คลินิกเฉพาะทางอีก ${snap.openNow.length - 7} แผนก (เปิดตามเวลาราชการ)`,
      size: 'xs',
      color: COLORS.muted,
      wrap: true,
      margin: 'sm',
    });
  }

  if (snap.closedNow.length > 0) {
    bodyContents.push({
      type: 'text',
      text: `🔴 ปิดทำการ: ${snap.closedNow.map((r) => r.clinic.short_name_th).join(', ')}`,
      size: 'xs',
      color: COLORS.closed,
      wrap: true,
      margin: 'md',
    });
  }

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: `📅 ตารางทำการ ${plan.profile.hospital_short_name}`,
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
        },
        {
          type: 'text',
          text: subtitle,
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
          wrap: true,
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: bodyContents,
    },
    footer: {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: COLORS.primary,
          height: 'sm',
          action: {
            type: 'postback',
            label: '🟢 เช็คเปิดตอนนี้',
            data: 'action=open_now',
          },
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'postback',
            label: '📋 คลินิกทั้งหมด',
            data: 'action=clinics_menu',
          },
        },
      ],
    },
  };
}

function buildTwoColClinicGrid(
  items: NonNullable<BotReplyPlan['clinicsList']>,
): messagingApi.FlexComponent[] {
  const rows: messagingApi.FlexComponent[] = [];
  for (let i = 0; i < items.length; i += 2) {
    const left = items[i]!;
    const right = items[i + 1];
    const rowChildren: messagingApi.FlexComponent[] = [
      {
        type: 'button',
        style: left.category === 'emergency' ? 'primary' : 'secondary',
        color: left.category === 'emergency' ? COLORS.emergency : undefined,
        height: 'sm',
        flex: 1,
        action: {
          type: 'postback',
          label: safeBtnLabel(left.short_name_th, 18),
          data: `action=clinic&id=${left.id}`,
        },
      },
    ];
    if (right) {
      rowChildren.push({
        type: 'button',
        style: right.category === 'emergency' ? 'primary' : 'secondary',
        color: right.category === 'emergency' ? COLORS.emergency : undefined,
        height: 'sm',
        flex: 1,
        action: {
          type: 'postback',
          label: safeBtnLabel(right.short_name_th, 18),
          data: `action=clinic&id=${right.id}`,
        },
      });
    } else {
      rowChildren.push({
        type: 'filler',
        flex: 1,
      });
    }
    rows.push({
      type: 'box',
      layout: 'horizontal',
      spacing: 'xs',
      margin: 'xs',
      contents: rowChildren,
    });
  }
  return rows;
}

function buildClinicsMenuFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  const clinics = plan.clinicsList ?? [];
  const primaryGroup = clinics.filter((c) =>
    ['emergency', 'general', 'smc'].includes(c.category),
  );
  const specialtyGroup = clinics.filter(
    (c) => !['emergency', 'general', 'smc'].includes(c.category),
  );

  const bodyContents: messagingApi.FlexComponent[] = [];

  if (primaryGroup.length > 0) {
    bodyContents.push({
      type: 'text',
      text: '🏥 บริการหลัก & คลินิกนอกเวลา',
      weight: 'bold',
      size: 'xs',
      color: COLORS.primaryDark,
    });
    bodyContents.push(...buildTwoColClinicGrid(primaryGroup));
  }

  if (specialtyGroup.length > 0) {
    bodyContents.push({
      type: 'text',
      text: '🩺 คลินิกเฉพาะทาง & บริการสนับสนุน',
      weight: 'bold',
      size: 'xs',
      color: COLORS.primaryDark,
      margin: 'md',
    });
    bodyContents.push(...buildTwoColClinicGrid(specialtyGroup));
  }

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: '📋 เลือกแผนก / คลินิกที่ต้องการ',
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
          wrap: true,
        },
        {
          type: 'text',
          text: `ครบทุกแผนก (${clinics.length} หน่วยบริการ) • แตะเพื่อเช็คเวลาสด`,
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: bodyContents,
    },
  };
}

function buildHolidaysFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  const holidays = plan.holidays ?? [];
  const rows: messagingApi.FlexComponent[] = holidays.map((h) => ({
    type: 'box',
    layout: 'vertical',
    backgroundColor: COLORS.surface,
    cornerRadius: 'md',
    paddingAll: 'sm',
    margin: 'xs',
    action: {
      type: 'postback',
      label: h.name_th.slice(0, 20),
      data: `action=day&hint=${encodeURIComponent(h.date)}`,
    },
    contents: [
      {
        type: 'text',
        text: formatThaiDate(h.date, true),
        weight: 'bold',
        size: 'xs',
        color: COLORS.primaryDark,
      },
      {
        type: 'text',
        text: h.name_th,
        size: 'xs',
        color: COLORS.text,
        wrap: true,
      },
    ],
  }));

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: '🗓️ วันหยุดราชการที่กำลังจะถึง',
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
        },
        {
          type: 'text',
          text: 'แตะแต่ละวันเพื่อดูว่าคลินิกไหนเปิดบ้าง',
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: COLORS.primaryLight,
          cornerRadius: 'md',
          paddingAll: 'sm',
          contents: [
            {
              type: 'text',
              text: 'นโยบายวันหยุดนักขัตฤกษ์ รพ.กาฬสินธุ์',
              weight: 'bold',
              size: 'xs',
              color: COLORS.primaryDark,
            },
            {
              type: 'text',
              text: '• ER อุบัติเหตุฉุกเฉิน: เปิด 24 ชม. (โทร 1669)\n• ตรวจนอกเวลาทั่วไป, จุดลงทะเบียนห้องบัตร & ห้องยา: 08:00–12:00 น.\n• OPD ปกติ, คลินิกเฉพาะทาง, งานสำเนาเวชระเบียน & SMC: ปิดทำการ',
              size: 'xs',
              color: COLORS.text,
              wrap: true,
              margin: 'xs',
            },
          ],
        },
        ...rows,
      ],
    },
  };
}

function buildHandoverMenuFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: '🚑 ฉุกเฉิน 24 ชม. & ติดต่อเจ้าหน้าที่',
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
          wrap: true,
        },
        {
          type: 'text',
          text: plan.profile.hospital_name,
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: 'เลือกช่องทางที่ต้องการความช่วยเหลือได้เลยครับ:',
          size: 'sm',
          weight: 'bold',
          color: COLORS.text,
          wrap: true,
        },
        {
          type: 'text',
          text: `• คุยแชทกับเจ้าหน้าที่โดยตรง (บอทจะพักการตอบชั่วคราวให้พนักงานมาตอบ)\n• โทรศัพท์กลาง: ${plan.profile.main_phone}\n• คลินิกนอกเวลา SMC: ${plan.profile.smc_phone}\n• อุบัติเหตุ/ฉุกเฉินวิกฤต 24 ชม.: โทร ${plan.profile.emergency_phone}`,
          size: 'xs',
          color: COLORS.muted,
          wrap: true,
        },
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: '#3730A3',
          height: 'sm',
          action: {
            type: 'postback',
            label: '💬 คุยกับเจ้าหน้าที่ในแชทนี้',
            data: 'action=start_human_chat',
            displayText: 'ขอคุยกับเจ้าหน้าที่ในแชทนี้',
          },
        },
        {
          type: 'button',
          style: 'primary',
          color: COLORS.emergency,
          height: 'sm',
          action: {
            type: 'uri',
            label: safeBtnLabel(`🚑 โทรฉุกเฉิน ${plan.profile.emergency_phone} (24 ชม.)`),
            uri: sanitizePhoneUri(plan.profile.emergency_phone),
          },
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'uri',
            label: safeBtnLabel(`📞 โทร รพ.กาฬสินธุ์ (${plan.profile.main_phone})`),
            uri: sanitizePhoneUri(plan.profile.main_phone),
          },
        },
      ],
    },
  };
}

function buildHumanChatStartedFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#3730A3',
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: '👩‍⚕️ เชื่อมต่อเจ้าหน้าที่ประชาสัมพันธ์แล้ว',
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
          wrap: true,
        },
        {
          type: 'text',
          text: 'บอทพักการตอบอัตโนมัติชั่วคราวเพื่อให้พนักงานตอบคุณ',
          color: '#E0E7FF',
          size: 'xs',
          margin: 'xs',
          wrap: true,
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: 'กรุณาพิมพ์รายละเอียดคำถามของคุณไว้ในแชทนี้ได้เลยครับ เจ้าหน้าที่จะเข้ามาตรวจสอบและตอบกลับโดยตรง',
          size: 'sm',
          color: COLORS.text,
          wrap: true,
        },
        {
          type: 'text',
          text: '• หากต้องการกลับไปเช็คเวลาทำการกับบอทอัตโนมัติ กดปุ่มด้านล่างได้ตลอดเวลา\n• ระบบจะสลับกลับโหมดบอทอัตโนมัติหลังจบการสนทนา 2 ชม.',
          size: 'xs',
          color: COLORS.muted,
          wrap: true,
        },
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: COLORS.primary,
          height: 'sm',
          action: {
            type: 'postback',
            label: '🤖 กลับไปใช้บอทอัตโนมัติ',
            data: 'action=resume_bot',
            displayText: 'กลับไปใช้บอทอัตโนมัติ',
          },
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'uri',
            label: safeBtnLabel(`📞 โทรสอบถามด่วน (${plan.profile.main_phone})`),
            uri: sanitizePhoneUri(plan.profile.main_phone),
          },
        },
      ],
    },
  };
}

function buildContactFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: `📞 ติดต่อ ${plan.profile.hospital_name}`,
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
          wrap: true,
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: `📍 ที่อยู่: ${plan.profile.address}`,
          size: 'xs',
          color: COLORS.text,
          wrap: true,
        },
        {
          type: 'text',
          text: `☎️ โทรศัพท์กลาง: ${plan.profile.main_phone} / ${plan.profile.alt_phone}`,
          size: 'xs',
          color: COLORS.text,
          wrap: true,
        },
        {
          type: 'text',
          text: `🌙 คลินิกนอกเวลา (SMC): ${plan.profile.smc_phone}`,
          size: 'xs',
          color: COLORS.text,
          wrap: true,
        },
        {
          type: 'text',
          text: `🚑 ฉุกเฉิน 24 ชม.: ${plan.profile.emergency_phone}`,
          size: 'xs',
          weight: 'bold',
          color: COLORS.emergency,
          wrap: true,
        },
        {
          type: 'text',
          text: `🌐 เว็บไซต์: ${plan.profile.website}`,
          size: 'xs',
          color: COLORS.primary,
          wrap: true,
        },
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: COLORS.primary,
          height: 'sm',
          action: {
            type: 'uri',
            label: safeBtnLabel(`📞 โทร ${plan.profile.main_phone}`),
            uri: sanitizePhoneUri(plan.profile.main_phone),
          },
        },
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'uri',
            label: '📍 เปิดแผนที่ Google Maps',
            uri: plan.profile.maps_url,
          },
        },
      ],
    },
  };
}

function buildInfoCardFlex(
  plan: BotReplyPlan,
  title: string,
  subtitle: string,
  bodyText: string,
  showContactButton = true,
): messagingApi.FlexBubble {
  const footerButtons: messagingApi.FlexComponent[] = [];
  if (plan.relatedClinic) {
    footerButtons.push({
      type: 'button',
      style: 'primary',
      color: COLORS.primary,
      height: 'sm',
      action: {
        type: 'postback',
        label: `🕒 เวลา ${plan.relatedClinic.short_name_th}`.slice(0, 20),
        data: `action=clinic&id=${plan.relatedClinic.id}`,
      },
    });
  }
  if (showContactButton) {
    footerButtons.push({
      type: 'button',
      style: footerButtons.length === 0 ? 'primary' : 'secondary',
      color: footerButtons.length === 0 ? COLORS.primary : undefined,
      height: 'sm',
      action: {
        type: 'uri',
        label: safeBtnLabel(`📞 โทร ${plan.profile.main_phone}`),
        uri: sanitizePhoneUri(plan.profile.main_phone),
      },
    });
  }

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: safeBodyText(title, 200),
          color: '#FFFFFF',
          weight: 'bold',
          size: 'md',
          wrap: true,
        },
        {
          type: 'text',
          text: safeBodyText(subtitle, 140),
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
          wrap: true,
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        {
          type: 'text',
          text: safeBodyText(bodyText, 1800),
          size: 'sm',
          color: COLORS.text,
          wrap: true,
        },
        ...buildAnnouncementBoxes(plan.announcements),
      ],
    },
    ...(footerButtons.length > 0
      ? {
          footer: {
            type: 'box',
            layout: 'horizontal',
            spacing: 'sm',
            contents: footerButtons,
          },
        }
      : {}),
  };
}

function buildWelcomeFlex(plan: BotReplyPlan): messagingApi.FlexBubble {
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.primary,
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: `🏥 ${plan.profile.hospital_name}`,
          color: '#FFFFFF',
          weight: 'bold',
          size: 'lg',
        },
        {
          type: 'text',
          text: 'ระบบตอบข้อมูลบริการอัตโนมัติ (ครบ 27 หมวดบริการ)',
          color: '#CCFBF1',
          size: 'xs',
          margin: 'xs',
        },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'text',
          text: 'สวัสดีค่ะ ขอบคุณที่ติดต่อโรงพยาบาล กรุณาเลือกหัวข้อจากเมนู หรือพิมพ์คำถามเกี่ยวกับบริการทั่วไป เช่น ตารางคลินิก นัดหมาย ห้องบัตร สิทธิรักษา ห้องยา แล็บ หรือเบอร์ติดต่อ',
          size: 'sm',
          color: COLORS.text,
          wrap: true,
        },
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: COLORS.warnBg,
          cornerRadius: 'md',
          paddingAll: 'sm',
          margin: 'sm',
          contents: [
            {
              type: 'text',
              text: `🔒 ขณะนี้ระบบให้ข้อมูลทั่วไปเท่านั้น กรุณาอย่าส่งเลขบัตรประชาชน HN ภาพบัตร หรือข้อมูลสุขภาพส่วนบุคคลในแชท • หากฉุกเฉินโทร ${plan.profile.emergency_phone} ทันที`,
              size: 'xxs',
              color: COLORS.warn,
              wrap: true,
            },
          ],
        },
        ...buildAnnouncementBoxes(plan.announcements),
      ],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: [
        {
          type: 'button',
          style: 'primary',
          color: COLORS.primary,
          height: 'sm',
          action: {
            type: 'postback',
            label: '🟢 เช็คสถานะเปิด-ปิดตอนนี้',
            data: 'action=open_now',
          },
        },
        {
          type: 'box',
          layout: 'horizontal',
          spacing: 'sm',
          contents: [
            {
              type: 'button',
              style: 'secondary',
              height: 'sm',
              action: {
                type: 'postback',
                label: '📋 ตารางคลินิก',
                data: 'action=clinics_menu',
              },
            },
            {
              type: 'button',
              style: 'secondary',
              height: 'sm',
              action: {
                type: 'postback',
                label: '🌙 นอกเวลา SMC',
                data: 'action=clinic&id=smc',
              },
            },
          ],
        },
      ],
    },
  };
}

export function renderPlanToLineMessages(plan: BotReplyPlan): messagingApi.Message[] {
  let message: messagingApi.Message;
  const includeFeedback =
    plan.kind === 'FAQ_ANSWER' ||
    plan.kind === 'AI_ANSWER' ||
    plan.kind === 'CLINIC_DETAIL';

  const quickReply = buildQuickReply(
    plan.quickReplies,
    includeFeedback ? plan.logId : undefined,
  );

  switch (plan.kind) {
    case 'EMERGENCY':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildEmergencyFlex(plan),
        quickReply,
      };
      break;

    case 'OPEN_NOW':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildOpenNowFlex(plan),
        quickReply,
      };
      break;

    case 'CLINIC_DETAIL':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildClinicDetailFlex(plan),
        quickReply,
      };
      break;

    case 'DAY_OVERVIEW':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildDayOverviewFlex(
          plan,
          plan.snapshot!,
          plan.dateLabelTh || formatThaiDate(plan.snapshot!.targetDate, true),
        ),
        quickReply,
      };
      break;

    case 'WEEKEND_OVERVIEW':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: {
          type: 'carousel',
          contents: [
            buildDayOverviewFlex(
              plan,
              plan.snapshot!,
              `วันเสาร์ที่ ${formatThaiDate(plan.snapshot!.targetDate, false)}`,
            ),
            buildDayOverviewFlex(
              plan,
              plan.secondSnapshot!,
              `วันอาทิตย์ที่ ${formatThaiDate(plan.secondSnapshot!.targetDate, false)}`,
            ),
          ],
        },
        quickReply,
      };
      break;

    case 'CLINICS_MENU':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildClinicsMenuFlex(plan),
        quickReply,
      };
      break;

    case 'HOLIDAYS_LIST':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildHolidaysFlex(plan),
        quickReply,
      };
      break;

    case 'CONTACT':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildContactFlex(plan),
        quickReply,
      };
      break;

    case 'HANDOVER':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildHandoverMenuFlex(plan),
        quickReply,
      };
      break;

    case 'HUMAN_CHAT_STARTED':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildHumanChatStartedFlex(plan),
        quickReply,
      };
      break;

    case 'BOT_RESUMED':
      message = {
        type: 'text',
        text: plan.plainText,
        quickReply,
      };
      break;

    case 'FAQ_ANSWER':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildInfoCardFlex(
          plan,
          `💡 ${plan.faq?.question_th || 'คำตอบบริการโรงพยาบาล'}`,
          plan.faq?.verified
            ? `ข้อมูลยืนยันแล้ว • ${plan.profile.hospital_name}`
            : `ข้อมูลบริการเบื้องต้น ${plan.profile.hospital_short_name} (รอหน่วยงานยืนยัน)`,
          plan.faq?.answer_th || plan.plainText,
        ),
        quickReply,
      };
      break;

    case 'AI_ANSWER':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildInfoCardFlex(
          plan,
          `🤖 ผู้ช่วย ${plan.profile.hospital_short_name}`,
          'สรุปจากฐานข้อมูลทางการของโรงพยาบาล',
          plan.plainText,
        ),
        quickReply,
      };
      break;

    case 'WELCOME':
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: buildWelcomeFlex(plan),
        quickReply,
      };
      break;

    case 'FALLBACK': {
      const fbBubble = buildInfoCardFlex(
        plan,
        '💬 ต้องการสอบถามเจ้าหน้าที่เพิ่มเติม',
        plan.profile.hospital_name,
        plan.plainText,
        false,
      );
      fbBubble.footer = {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#3730A3',
            height: 'sm',
            action: {
              type: 'postback',
              label: '💬 คุยกับเจ้าหน้าที่ในแชทนี้',
              data: 'action=start_human_chat',
              displayText: 'ขอคุยกับเจ้าหน้าที่ในแชทนี้',
            },
          },
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'uri',
              label: safeBtnLabel(`📞 โทร รพ.กาฬสินธุ์ (${plan.profile.main_phone})`),
              uri: sanitizePhoneUri(plan.profile.main_phone),
            },
          },
        ],
      };
      message = {
        type: 'flex',
        altText: truncateAlt(plan.plainText),
        contents: fbBubble,
        quickReply,
      };
      break;
    }

    case 'FEEDBACK_ACK':
    case 'RATE_LIMITED':
    default:
      message = {
        type: 'text',
        text: plan.plainText,
        quickReply,
      };
      break;
  }

  return [message];
}
