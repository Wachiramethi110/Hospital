/**
 * @file backend/src/database/queries/hospital-info-queries.ts
 * @description ชุดคำสั่งฐานข้อมูลสำหรับอ่าน-บันทึกข้อมูลพื้นฐานโรงพยาบาล (ชื่อ, ที่อยู่, เบอร์โทร, แผนที่, ข้อความต้อนรับ)
 */

import type { SqliteClient } from '../sqlite-connection.js';
import type { HospitalProfile } from '../database-types.js';

interface RawSettingRow {
  key: string;
  value: string;
}

const FALLBACK_PROFILE: HospitalProfile = {
  hospital_name: 'โรงพยาบาลกาฬสินธุ์',
  hospital_short_name: 'รพ.กาฬสินธุ์',
  address: '283 ถนนกาฬสินธุ์ ตำบลกาฬสินธุ์ อำเภอเมือง จังหวัดกาฬสินธุ์ 46000',
  main_phone: '043-810299',
  alt_phone: '043-811299',
  smc_phone: '043-810299 ต่อ 2812 หรือ 095-8897822',
  emergency_phone: '1669',
  website: 'https://www.klsh.go.th',
  maps_url: 'https://www.google.com/maps/search/?api=1&query=โรงพยาบาลกาฬสินธุ์',
  welcome_notice: '',
};

export class SettingsRepository {
  constructor(private readonly client: SqliteClient) {}

  public getAll(): Record<string, string> {
    const rows = this.client.db
      .prepare('SELECT key, value FROM hospital_info')
      .all() as unknown as RawSettingRow[];
    const result: Record<string, string> = {};
    for (const r of rows) {
      result[r.key] = r.value;
    }
    return result;
  }

  public getProfile(): HospitalProfile {
    const raw = this.getAll();
    return {
      hospital_name: raw.hospital_name || FALLBACK_PROFILE.hospital_name,
      hospital_short_name: raw.hospital_short_name || FALLBACK_PROFILE.hospital_short_name,
      address: raw.address || FALLBACK_PROFILE.address,
      main_phone: raw.main_phone || FALLBACK_PROFILE.main_phone,
      alt_phone: raw.alt_phone || FALLBACK_PROFILE.alt_phone,
      smc_phone: raw.smc_phone || FALLBACK_PROFILE.smc_phone,
      emergency_phone: raw.emergency_phone || FALLBACK_PROFILE.emergency_phone,
      website: raw.website || FALLBACK_PROFILE.website,
      maps_url: raw.maps_url || FALLBACK_PROFILE.maps_url,
      welcome_notice: raw.welcome_notice ?? FALLBACK_PROFILE.welcome_notice,
    };
  }

  public setMany(entries: Record<string, string>): Record<string, string> {
    const nowIso = new Date().toISOString();
    this.client.transaction(() => {
      const stmt = this.client.db.prepare(
        `INSERT INTO hospital_info (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      );
      for (const [k, v] of Object.entries(entries)) {
        stmt.run(k, v, nowIso);
      }
    });
    return this.getAll();
  }
}
