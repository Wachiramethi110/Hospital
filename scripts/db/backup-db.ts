import { loadEnv } from '../../src/config/env.js';
import { runDailyBackup } from '../../src/db/backup.js';
import { createDatabase } from '../../src/db/index.js';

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
