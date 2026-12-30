/**
 * @file backend/src/database/queries/holiday-queries.ts
 * @description ชุดคำสั่งฐานข้อมูลสำหรับจัดการปฏิทินวันหยุดราชการ/นักขัตฤกษ์ และค้นหาตามชื่อวันหยุด
 */

import type { SqliteClient } from '../sqlite-connection.js';
import type { HolidayRecord } from '../database-types.js';

interface RawHolidayRow {
  date: string;
  name_th: string;
  is_official_holiday: number;
  notes_th: string;
  updated_at: string;
}

function mapHoliday(row: RawHolidayRow): HolidayRecord {
  return {
    date: row.date,
    name_th: row.name_th,
    is_official_holiday: row.is_official_holiday === 1,
    notes_th: row.notes_th,
    updated_at: row.updated_at,
  };
}

export class HolidayRepository {
  constructor(private readonly client: SqliteClient) {}

  public listAll(): HolidayRecord[] {
    const rows = this.client.db
      .prepare('SELECT * FROM public_holidays ORDER BY date ASC')
      .all() as unknown as RawHolidayRow[];
    return rows.map(mapHoliday);
  }

  public getByDate(date: string): HolidayRecord | null {
    const row = this.client.db
      .prepare('SELECT * FROM public_holidays WHERE date = ?')
      .get(date) as unknown as RawHolidayRow | undefined;
    return row ? mapHoliday(row) : null;
  }

  public listUpcoming(fromDate: string, limit = 8): HolidayRecord[] {
    const rows = this.client.db
      .prepare('SELECT * FROM public_holidays WHERE date >= ? ORDER BY date ASC LIMIT ?')
      .all(fromDate, limit) as unknown as RawHolidayRow[];
    return rows.map(mapHoliday);
  }

  public findByName(keyword: string, fromDate: string): HolidayRecord[] {
    const rows = this.client.db
      .prepare(
        `SELECT * FROM public_holidays
         WHERE name_th LIKE ? AND date >= ?
         ORDER BY date ASC LIMIT 5`,
      )
      .all(`%${keyword}%`, fromDate) as unknown as RawHolidayRow[];
    return rows.map(mapHoliday);
  }

  public upsert(input: {
    date: string;
    name_th: string;
    is_official_holiday?: boolean;
    notes_th?: string;
  }): HolidayRecord {
    const nowIso = new Date().toISOString();
    this.client.db
      .prepare(
        `INSERT INTO public_holidays (date, name_th, is_official_holiday, notes_th, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(date) DO UPDATE SET
           name_th = excluded.name_th,
           is_official_holiday = excluded.is_official_holiday,
           notes_th = excluded.notes_th,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.date,
        input.name_th,
        input.is_official_holiday === false ? 0 : 1,
        input.notes_th ?? '',
        nowIso,
      );

    return this.getByDate(input.date)!;
  }

  public delete(date: string): boolean {
    const res = this.client.db.prepare('DELETE FROM public_holidays WHERE date = ?').run(date);
    return Number(res.changes) > 0;
  }
}
