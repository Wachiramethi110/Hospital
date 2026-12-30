/**
 * @file scripts/database/backup-database.ts
 * @description สคริปต์สั่งสำรองฐานข้อมูลทั้งหมดเป็นไฟล์ JSON ทันที (คำสั่ง: npm run db:backup)
 */

import { loadEnv } from '../../backend/src/settings/env-config.js';
import { runDailyBackup } from '../../backend/src/database/daily-auto-backup.js';
import { createDatabase } from '../../backend/src/database/index.js';

const env = loadEnv();
const db = createDatabase(env.DB_PATH, true);
const result = runDailyBackup(db, {
  retentionDays: env.BACKUP_RETENTION_DAYS,
  forceOverwrite: true,
});
db.client.close();

console.log(
  `✅ Backup saved: ${result.filePath} (pruned old backups: ${result.prunedCount})`,
);
