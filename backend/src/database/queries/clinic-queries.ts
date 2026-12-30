/**
 * @file backend/src/database/queries/clinic-queries.ts
 * @description ชุดคำสั่งฐานข้อมูลสำหรับจัดการคลินิก, ตารางเวลาทำการรายสัปดาห์ และประกาศปิด/เปิดเวลาพิเศษเฉพาะวัน
 */

import type { SqliteClient } from '../sqlite-connection.js';
import type {
  ClinicCategory,
  ClinicRecord,
  ClinicScheduleRecord,
  ClinicWithSchedules,
  HolidayPolicy,
  ScheduleOverrideRecord,
} from '../database-types.js';

interface RawClinicRow {
  id: string;
  code: string;
  name_th: string;
  short_name_th: string;
  category: string;
  aliases_json: string;
  building: string;
  phone_ext: string;
  direct_phone: string;
  is_24h: number;
  holiday_policy: string;
  notes_th: string;
  verified: number;
  is_active: number;
  sort_order: number;
  updated_at: string;
}

interface RawScheduleRow {
  id: number;
  clinic_id: string;
  day_of_week: number;
  session_label: string;
  open_time: string;
  close_time: string;
  last_reg_time: string | null;
  is_closed: number;
}

interface RawOverrideRow {
  id: number;
  clinic_id: string | null;
  date: string;
  is_closed: number;
  open_time: string | null;
  close_time: string | null;
  last_reg_time: string | null;
  reason_th: string;
  created_at: string;
}

function safeParseArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapClinic(row: RawClinicRow): ClinicRecord {
  return {
    id: row.id,
    code: row.code,
    name_th: row.name_th,
    short_name_th: row.short_name_th,
    category: row.category as ClinicCategory,
    aliases: safeParseArray(row.aliases_json),
    building: row.building,
    phone_ext: row.phone_ext,
    direct_phone: row.direct_phone,
    is_24h: row.is_24h === 1,
    holiday_policy: row.holiday_policy as HolidayPolicy,
    notes_th: row.notes_th,
    verified: row.verified === 1,
    is_active: row.is_active === 1,
    sort_order: row.sort_order,
    updated_at: row.updated_at,
  };
}

function mapSchedule(row: RawScheduleRow): ClinicScheduleRecord {
  return {
    id: row.id,
    clinic_id: row.clinic_id,
    day_of_week: row.day_of_week,
    session_label: row.session_label,
    open_time: row.open_time,
    close_time: row.close_time,
    last_reg_time: row.last_reg_time,
    is_closed: row.is_closed === 1,
  };
}

function mapOverride(row: RawOverrideRow): ScheduleOverrideRecord {
  return {
    id: row.id,
    clinic_id: row.clinic_id,
    date: row.date,
    is_closed: row.is_closed === 1,
    open_time: row.open_time,
    close_time: row.close_time,
    last_reg_time: row.last_reg_time,
    reason_th: row.reason_th,
    created_at: row.created_at,
  };
}

export interface UpsertClinicInput {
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
  verified: boolean;
  is_active: boolean;
  sort_order: number;
}

export interface ScheduleSlotInput {
  day_of_week: number;
  session_label: string;
  open_time: string;
  close_time: string;
  last_reg_time: string | null;
  is_closed?: boolean;
}

export interface CreateOverrideInput {
  clinic_id: string | null;
  date: string;
  is_closed: boolean;
  open_time?: string | null;
  close_time?: string | null;
  last_reg_time?: string | null;
  reason_th: string;
}

export class ClinicRepository {
  constructor(private readonly client: SqliteClient) {}

  public listAll(includeInactive = false): ClinicWithSchedules[] {
    const whereClause = includeInactive ? '' : 'WHERE is_active = 1';
    const clinics = (
      this.client.db
        .prepare(`SELECT * FROM clinics ${whereClause} ORDER BY sort_order ASC, name_th ASC`)
        .all() as unknown as RawClinicRow[]
    ).map(mapClinic);

    const schedules = (
      this.client.db
        .prepare('SELECT * FROM clinic_open_hours ORDER BY day_of_week ASC, open_time ASC')
        .all() as unknown as RawScheduleRow[]
    ).map(mapSchedule);

    const byClinic = new Map<string, ClinicScheduleRecord[]>();
    for (const s of schedules) {
      const list = byClinic.get(s.clinic_id) ?? [];
      list.push(s);
      byClinic.set(s.clinic_id, list);
    }

    return clinics.map((clinic) => ({
      ...clinic,
      schedules: byClinic.get(clinic.id) ?? [],
    }));
  }

  public getById(id: string): ClinicWithSchedules | null {
    const row = this.client.db
      .prepare('SELECT * FROM clinics WHERE id = ?')
      .get(id) as unknown as RawClinicRow | undefined;
    if (!row) return null;

    const schedules = (
      this.client.db
        .prepare(
          'SELECT * FROM clinic_open_hours WHERE clinic_id = ? ORDER BY day_of_week ASC, open_time ASC',
        )
        .all(id) as unknown as RawScheduleRow[]
    ).map(mapSchedule);

    return {
      ...mapClinic(row),
      schedules,
    };
  }

  public upsertClinic(input: UpsertClinicInput): ClinicWithSchedules {
    const nowIso = new Date().toISOString();
    this.client.db
      .prepare(
        `INSERT INTO clinics (
          id, code, name_th, short_name_th, category, aliases_json,
          building, phone_ext, direct_phone, is_24h, holiday_policy,
          notes_th, verified, is_active, sort_order, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          code = excluded.code,
          name_th = excluded.name_th,
          short_name_th = excluded.short_name_th,
          category = excluded.category,
          aliases_json = excluded.aliases_json,
          building = excluded.building,
          phone_ext = excluded.phone_ext,
          direct_phone = excluded.direct_phone,
          is_24h = excluded.is_24h,
          holiday_policy = excluded.holiday_policy,
          notes_th = excluded.notes_th,
          verified = excluded.verified,
          is_active = excluded.is_active,
          sort_order = excluded.sort_order,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.code,
        input.name_th,
        input.short_name_th,
        input.category,
        JSON.stringify(input.aliases),
        input.building,
        input.phone_ext,
        input.direct_phone,
        input.is_24h ? 1 : 0,
        input.holiday_policy,
        input.notes_th,
        input.verified ? 1 : 0,
        input.is_active ? 1 : 0,
        input.sort_order,
        nowIso,
      );

    return this.getById(input.id)!;
  }

  public replaceSchedules(clinicId: string, slots: ScheduleSlotInput[]): ClinicScheduleRecord[] {
    const nowIso = new Date().toISOString();
    this.client.transaction(() => {
      this.client.db.prepare('DELETE FROM clinic_open_hours WHERE clinic_id = ?').run(clinicId);
      const insert = this.client.db.prepare(
        `INSERT INTO clinic_open_hours (
          clinic_id, day_of_week, session_label, open_time, close_time, last_reg_time, is_closed
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const s of slots) {
        insert.run(
          clinicId,
          s.day_of_week,
          s.session_label,
          s.open_time,
          s.close_time,
          s.last_reg_time ?? null,
          s.is_closed ? 1 : 0,
        );
      }
      this.client.db
        .prepare('UPDATE clinics SET updated_at = ? WHERE id = ?')
        .run(nowIso, clinicId);
    });

    return (
      this.client.db
        .prepare(
          'SELECT * FROM clinic_open_hours WHERE clinic_id = ? ORDER BY day_of_week ASC, open_time ASC',
        )
        .all(clinicId) as unknown as RawScheduleRow[]
    ).map(mapSchedule);
  }

  public deleteClinic(id: string): boolean {
    const res = this.client.db.prepare('DELETE FROM clinics WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public listOverrides(fromDate?: string): ScheduleOverrideRecord[] {
    const rows = fromDate
      ? (this.client.db
          .prepare('SELECT * FROM clinic_special_hours WHERE date >= ? ORDER BY date ASC, id ASC')
          .all(fromDate) as unknown as RawOverrideRow[])
      : (this.client.db
          .prepare('SELECT * FROM clinic_special_hours ORDER BY date DESC, id DESC')
          .all() as unknown as RawOverrideRow[]);
    return rows.map(mapOverride);
  }

  public getOverridesForDate(date: string): ScheduleOverrideRecord[] {
    const rows = this.client.db
      .prepare('SELECT * FROM clinic_special_hours WHERE date = ? ORDER BY id ASC')
      .all(date) as unknown as RawOverrideRow[];
    return rows.map(mapOverride);
  }

  public createOverride(input: CreateOverrideInput): ScheduleOverrideRecord {
    const nowIso = new Date().toISOString();
    const res = this.client.db
      .prepare(
        `INSERT INTO clinic_special_hours (
          clinic_id, date, is_closed, open_time, close_time, last_reg_time, reason_th, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.clinic_id ?? null,
        input.date,
        input.is_closed ? 1 : 0,
        input.open_time ?? null,
        input.close_time ?? null,
        input.last_reg_time ?? null,
        input.reason_th,
        nowIso,
      );

    const row = this.client.db
      .prepare('SELECT * FROM clinic_special_hours WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as unknown as RawOverrideRow;
    return mapOverride(row);
  }

  public deleteOverride(id: number): boolean {
    const res = this.client.db.prepare('DELETE FROM clinic_special_hours WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }
}
