/**
 * @file scripts/database/clean-and-optimize-database.ts
 * @description สคริปต์ตรวจสอบสุขภาพและจัดระเบียบฐานข้อมูล SQLite WAL (คำสั่ง: npm run db:optimize)
 *   - ตรวจความสมบูรณ์ไฟล์และความสัมพันธ์ Foreign Key
 *   - ทำ WAL Checkpoint, อัปเดตดัชนี (ANALYZE / PRAGMA optimize) และรองรับ --vacuum
 *   - แสดงตารางสรุปจำนวนแถวของทุกตารางในระบบ
 */

import { loadEnv } from '../../backend/src/settings/env-config.js';
import { createDatabase } from '../../backend/src/database/index.js';

const env = loadEnv();
const shouldVacuum = process.argv.includes('--vacuum');

const db = createDatabase(env.DB_PATH, true);
console.log('=== ตรวจสอบและจัดระเบียบฐานข้อมูล (Kalasin Hospital SQLite WAL) ===\n');

const before = db.client.getStats();
console.log(`📂 ไฟล์ฐานข้อมูล : ${before.dbPath}`);
console.log(`⚙️ Journal Mode  : ${before.journalMode.toUpperCase()}`);
console.log(
  `💾 ขนาดก่อนปรับจูน: ${(before.fileSizeBytes / 1024).toFixed(1)} KB (WAL: ${(before.walSizeBytes / 1024).toFixed(1)} KB)`,
);

const report = db.client.optimize({ vacuum: shouldVacuum });
const after = db.client.getStats();

console.log(`\n🛡️ Integrity Check   : ${report.integrityOk ? '✅ ปกติ 100% (ok)' : '❌ พบปัญหา!'}`);
console.log(
  `🔗 Foreign Key Check : ${report.foreignKeyViolations === 0 ? '✅ ไม่มีความคลาดเคลื่อน (0 violations)' : `❌ พบ ${report.foreignKeyViolations} รายการ`}`,
);
console.log(
  `💾 ขนาดหลังปรับจูน : ${(after.fileSizeBytes / 1024).toFixed(1)} KB (WAL: ${(after.walSizeBytes / 1024).toFixed(1)} KB)`,
);

console.log('\n📊 สรุปจำนวนข้อมูลทั้ง 13 ตาราง:');
for (const [table, count] of Object.entries(after.tableCounts)) {
  console.log(`   • ${table.padEnd(24, ' ')} : ${String(count).padStart(6, ' ')} แถว`);
}

db.client.close();
console.log('\n✅ จัดระเบียบและอัปเดตดัชนี (Indexes & Query Planner) เสร็จสมบูรณ์!');
