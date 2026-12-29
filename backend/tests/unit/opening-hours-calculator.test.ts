import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseContext } from '../../src/database/index.js';
import { ScheduleEngine } from '../../src/chatbot/opening-hours/opening-hours-calculator.js';
import { toBangkokDateTime } from '../../src/chatbot/thai-time/thai-clock.js';

describe('ScheduleEngine', () => {
  let db: DatabaseContext;
  let engine: ScheduleEngine;

  beforeEach(() => {
    db = createDatabase(':memory:', true);
    engine = new ScheduleEngine(db);
  });

  afterEach(() => {
    db.client.close();
  });

  it('identifies OPEN during weekday regular hours and REGISTRATION_CLOSED after cutoff', () => {
    const opd = db.clinics.getById('opd-general')!;

    // Monday 10:00 Bangkok -> OPEN
    const mon10 = toBangkokDateTime(new Date('2026-12-21T10:00:00+07:00'));
    const resOpen = engine.evaluateClinic(opd, mon10, mon10.date, 'NOW');
    expect(resOpen.status).toBe('OPEN');
    expect(resOpen.reasonTh).toContain('15:30');

    // Monday 15:45 Bangkok -> REGISTRATION_CLOSED (cutoff is 15:30, close is 16:00)
    const mon1545 = toBangkokDateTime(new Date('2026-12-21T15:45:00+07:00'));
    const resCutoff = engine.evaluateClinic(opd, mon1545, mon1545.date, 'NOW');
    expect(resCutoff.status).toBe('REGISTRATION_CLOSED');
    expect(resCutoff.nextOpen?.date).toBe('2026-12-22');
  });

  it('identifies SMC open on weekday evening and Sunday morning, closed Sunday afternoon', () => {
    const smc = db.clinics.getById('smc')!;

    // Monday 18:30 -> OPEN
    const mon1830 = toBangkokDateTime(new Date('2026-12-21T18:30:00+07:00'));
    expect(engine.evaluateClinic(smc, mon1830, mon1830.date, 'NOW').status).toBe('OPEN');

    // Sunday 10:00 -> OPEN
    const sun10 = toBangkokDateTime(new Date('2026-12-20T10:00:00+07:00'));
    expect(engine.evaluateClinic(smc, sun10, sun10.date, 'NOW').status).toBe('OPEN');

    // Sunday 14:30 -> CLOSED, nextOpen = Monday 16:30
    const sun1430 = toBangkokDateTime(new Date('2026-12-20T14:30:00+07:00'));
    const closedRes = engine.evaluateClinic(smc, sun1430, sun1430.date, 'NOW');
    expect(closedRes.status).toBe('CLOSED');
    expect(closedRes.nextOpen?.date).toBe('2026-12-21');
    expect(closedRes.nextOpen?.open_time).toBe('16:30');
  });

  it('respects Thai public holidays (Songkran 13-15 Apr 2026) per clinic holiday policy', () => {
    // 2026-04-13 is Monday (Songkran)
    const songkran = toBangkokDateTime(new Date('2026-04-13T09:30:00+07:00'));
    const snapshot = engine.evaluateHospitalSnapshot(songkran, songkran.date, 'NOW');

    expect(snapshot.holiday?.name_th).toBe('วันสงกรานต์');

    const er = snapshot.results.find((r) => r.clinic.id === 'er')!;
    const opd = snapshot.results.find((r) => r.clinic.id === 'opd-general')!;
    const afterHours = snapshot.results.find((r) => r.clinic.id === 'opd-afterhours')!;
    const smc = snapshot.results.find((r) => r.clinic.id === 'smc')!;

    expect(er.status).toBe('OPEN_24H');
    expect(opd.status).toBe('CLOSED');
    expect(opd.reasonTh).toContain('วันสงกรานต์');
    // Skips 13, 14, 15 Apr -> next open is Thursday 2026-04-16!
    expect(opd.nextOpen?.date).toBe('2026-04-16');

    // After-hours general clinic has holiday_policy='weekend_hours' -> open 08:00-12:00!
    expect(afterHours.status).toBe('OPEN');
    // SMC closes on official public holidays
    expect(smc.status).toBe('CLOSED');
  });

  it('applies special clinic schedule override with highest precedence', () => {
    const dental = db.clinics.getById('dental')!;
    db.clinics.createOverride({
      clinic_id: 'dental',
      date: '2026-12-21',
      is_closed: true,
      reason_th: 'ปิดอบรมวิชาการทันตกรรมประจำปี',
    });

    const mon10 = toBangkokDateTime(new Date('2026-12-21T10:00:00+07:00'));
    const res = engine.evaluateClinic(dental, mon10, mon10.date, 'NOW');
    expect(res.status).toBe('CLOSED');
    expect(res.overrideApplied).toBe(true);
    expect(res.reasonTh).toContain('ปิดอบรมวิชาการทันตกรรมประจำปี');
    expect(res.nextOpen?.date).toBe('2026-12-22');
  });

  it('hospital-wide override does NOT close 24h Emergency Room', () => {
    db.clinics.createOverride({
      clinic_id: null,
      date: '2026-12-22',
      is_closed: true,
      reason_th: 'วันหยุดพิเศษประจำจังหวัด',
    });

    const tue10 = toBangkokDateTime(new Date('2026-12-22T10:00:00+07:00'));
    const snapshot = engine.evaluateHospitalSnapshot(tue10, tue10.date, 'NOW');
    const er = snapshot.results.find((r) => r.clinic.id === 'er')!;
    const dental = snapshot.results.find((r) => r.clinic.id === 'dental')!;

    expect(er.status).toBe('OPEN_24H');
    expect(dental.status).toBe('CLOSED');
    expect(dental.overrideApplied).toBe(true);
  });
});
