/**
 * @file scripts/database/setup-initial-data.ts
 * @description ซิงก์ข้อมูลมาตรฐานโรงพยาบาลกาฬสินธุ์ครบทั้ง 19 หน่วยบริการ, 43 วันหยุดราชการ
 *   และคลังคำตอบ 27 หมวดบริการ (389 คีย์เวิร์ด) ลงฐานข้อมูล SQLite แบบ Idempotent
 */

import { loadEnv } from '../../backend/src/settings/env-config.js';
import { createDatabase } from '../../backend/src/database/index.js';
import { syncOfficialHospitalData } from '../../backend/src/database/initial-hospital-data.js';

const env = loadEnv();
const db = createDatabase(env.DB_PATH, true);
db.admins.ensureDefaultAdmin(env.ADMIN_USERNAME, env.ADMIN_PASSWORD);
const synced = syncOfficialHospitalData(db.client);

console.log(
  `✅ Synced official hospital dataset to ${env.DB_PATH}: ${db.admins.countAll()} admins, ${synced.clinicsCount} clinics, ${synced.holidaysCount} holidays, ${synced.faqsCount} FAQs (27 categories).`,
);
db.client.close();
