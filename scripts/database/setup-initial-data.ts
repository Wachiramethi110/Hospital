/**
 * @file scripts/database/setup-initial-data.ts
 * @description ตรวจสอบและเติมข้อมูลตั้งต้นโรงพยาบาลกาฬสินธุ์ (กรณีฐานข้อมูลยังว่างเปล่า)
 */

import { loadEnv } from '../../backend/src/settings/env-config.js';
import { createDatabase } from '../../backend/src/database/index.js';

const env = loadEnv();
const db = createDatabase(env.DB_PATH, true);
const clinics = db.clinics.listAll(true);
const holidays = db.holidays.listAll();
const faqs = db.knowledge.listFaqs(true);

console.log(
  `✅ Database ready at ${env.DB_PATH}: ${clinics.length} clinics, ${holidays.length} holidays, ${faqs.length} FAQs.`,
);
db.client.close();
