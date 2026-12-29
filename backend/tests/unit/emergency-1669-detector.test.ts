import { describe, expect, it } from 'vitest';
import { detectEmergency } from '../../src/chatbot/safety/emergency-1669-detector.js';

describe('emergency.guard', () => {
  it('flags critical medical emergencies immediately', () => {
    expect(detectEmergency('พ่อเจ็บหน้าอกหายใจไม่ออก').isEmergency).toBe(true);
    expect(detectEmergency('มีคนหมดสติชักเกร็ง').isEmergency).toBe(true);
    expect(detectEmergency('ปากเบี้ยวแขนขาอ่อนแรง').isEmergency).toBe(true);
    expect(detectEmergency('เรียกรถพยาบาล 1669 ด่วน').isEmergency).toBe(true);
    expect(detectEmergency('น้ำเดินจะคลอดแล้ว').isEmergency).toBe(true);
  });

  it('does NOT false-positive on normal schedule questions', () => {
    expect(detectEmergency('ห้องฉุกเฉินเปิดกี่โมง').isEmergency).toBe(false);
    expect(detectEmergency('คลินิกทันตกรรมเปิดวันเสาร์ไหม').isEmergency).toBe(false);
    expect(detectEmergency('ตอนนี้โรงพยาบาลเปิดไหม').isEmergency).toBe(false);
    expect(detectEmergency('ขอใบรับรองแพทย์ต้องเตรียมอะไร').isEmergency).toBe(false);
  });
});
