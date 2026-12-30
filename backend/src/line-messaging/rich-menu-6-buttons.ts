/**
 * @file backend/src/line-messaging/rich-menu-6-buttons.ts
 * @description โครงสร้างเมนู 6 ช่อง (Rich Menu ขนาด 2500 x 1686 px) สำหรับ LINE OA โรงพยาบาลกาฬสินธุ์
 *   แถวบน: เช็คเปิด-ปิดตอนนี้ | ตารางคลินิก / วันทำการ | คลินิกนอกเวลา SMC
 *   แถวล่าง: วันหยุด & ประกาศ | เบอร์โทร & แผนที่ | ฉุกเฉิน / เจ้าหน้าที่
 */

import type { messagingApi } from '@line/bot-sdk';

export const KALASIN_RICH_MENU_CONFIG: messagingApi.RichMenuRequest = {
  size: {
    width: 2500,
    height: 1686,
  },
  selected: true,
  name: 'Kalasin Hospital Main Menu v1',
  chatBarText: 'เมนูบริการ',
  areas: [
    {
      bounds: { x: 0, y: 0, width: 833, height: 843 },
      action: {
        type: 'postback',
        label: 'เช็คเปิด-ปิดตอนนี้',
        data: 'action=open_now',
        displayText: 'เช็คสถานะเปิด-ปิดโรงพยาบาลตอนนี้',
      },
    },
    {
      bounds: { x: 833, y: 0, width: 834, height: 843 },
      action: {
        type: 'postback',
        label: 'ตารางคลินิก / วันทำการ',
        data: 'action=clinics_menu',
        displayText: 'ดูตารางคลินิกทั้งหมด',
      },
    },
    {
      bounds: { x: 1667, y: 0, width: 833, height: 843 },
      action: {
        type: 'postback',
        label: 'คลินิกนอกเวลา SMC',
        data: 'action=clinic&id=smc',
        displayText: 'คลินิกพิเศษเฉพาะทางนอกเวลา SMC',
      },
    },
    {
      bounds: { x: 0, y: 843, width: 833, height: 843 },
      action: {
        type: 'postback',
        label: 'วันหยุด & ประกาศ',
        data: 'action=holidays',
        displayText: 'วันหยุดราชการและประกาศโรงพยาบาล',
      },
    },
    {
      bounds: { x: 833, y: 843, width: 834, height: 843 },
      action: {
        type: 'postback',
        label: 'เบอร์โทร & แผนที่',
        data: 'action=contact',
        displayText: 'เบอร์โทรและแผนที่โรงพยาบาลกาฬสินธุ์',
      },
    },
    {
      bounds: { x: 1667, y: 843, width: 833, height: 843 },
      action: {
        type: 'postback',
        label: 'ฉุกเฉิน / เจ้าหน้าที่',
        data: 'action=handover',
        displayText: 'ติดต่อเจ้าหน้าที่ / ฉุกเฉิน 24 ชม.',
      },
    },
  ],
};
