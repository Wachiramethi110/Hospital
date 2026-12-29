import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseContext } from '../../src/database/index.js';
import { toBangkokDateTime } from '../../src/chatbot/thai-time/thai-clock.js';
import { parseThaiTimeQuery } from '../../src/chatbot/thai-time/thai-date-understanding.js';

describe('thai-date-parser', () => {
  let db: DatabaseContext;

  beforeEach(() => {
    db = createDatabase(':memory:', true);
  });

  afterEach(() => {
    db.client.close();
  });

  it('parses "ตอนนี้เปิดไหม" as NOW in Asia/Bangkok', () => {
    const now = toBangkokDateTime(new Date('2026-12-21T10:15:00+07:00')); // Monday
    const parsed = parseThaiTimeQuery('ตอนนี้โรงพยาบาลเปิดไหม', now, db.holidays);
    expect(parsed.mode).toBe('NOW');
    expect(parsed.targetDate).toBe('2026-12-21');
  });

  it('parses "พรุ่งนี้" and "มะรืนนี้" accurately', () => {
    const now = toBangkokDateTime(new Date('2026-12-21T10:00:00+07:00'));
    const tomorrow = parseThaiTimeQuery('พรุ่งนี้ทำฟันเปิดกี่โมง', now, db.holidays);
    expect(tomorrow.mode).toBe('DATE');
    expect(tomorrow.targetDate).toBe('2026-12-22');

    const dayAfter = parseThaiTimeQuery('มะรืนนี้คลินิกเปิดไหม', now, db.holidays);
    expect(dayAfter.mode).toBe('DATE');
    expect(dayAfter.targetDate).toBe('2026-12-23');
  });

  it('parses "เสาร์-อาทิตย์" as WEEKEND with Saturday and Sunday dates', () => {
    const now = toBangkokDateTime(new Date('2026-12-21T10:00:00+07:00')); // Monday
    const weekend = parseThaiTimeQuery('เสาร์-อาทิตย์เปิดไหมครับ', now, db.holidays);
    expect(weekend.mode).toBe('WEEKEND');
    expect(weekend.targetDate).toBe('2026-12-26'); // Saturday
    expect(weekend.secondDate).toBe('2026-12-27'); // Sunday
  });

  it('parses specific weekday "วันอาทิตย์"', () => {
    const now = toBangkokDateTime(new Date('2026-12-21T10:00:00+07:00')); // Monday
    const sun = parseThaiTimeQuery('วันอาทิตย์คลินิกนอกเวลาเปิดไหม', now, db.holidays);
    expect(sun.mode).toBe('DATE');
    expect(sun.targetDate).toBe('2026-12-27');
  });

  it('parses explicit Thai date with Buddhist Era year ("13 เม.ย. 2569")', () => {
    const now = toBangkokDateTime(new Date('2026-03-01T09:00:00+07:00'));
    const parsed = parseThaiTimeQuery('วันที่ 13 เม.ย. 2569 เปิดไหม', now, db.holidays);
    expect(parsed.mode).toBe('DATE');
    expect(parsed.targetDate).toBe('2026-04-13');
  });

  it('resolves named Thai holiday ("สงกรานต์เปิดไหม") from holidays table', () => {
    const now = toBangkokDateTime(new Date('2026-04-01T09:00:00+07:00'));
    const parsed = parseThaiTimeQuery('วันสงกรานต์เปิดไหม', now, db.holidays);
    expect(parsed.mode).toBe('DATE');
    expect(parsed.targetDate).toBe('2026-04-13');
    expect(parsed.matchedHolidayName).toContain('สงกรานต์');
  });
});
