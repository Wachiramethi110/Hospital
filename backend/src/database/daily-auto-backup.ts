/**
 * @file backend/src/database/daily-auto-backup.ts
 * @description ระบบสำรองฐานข้อมูลอัตโนมัติรายวันเป็นไฟล์ JSON (ฟรี 100%)
 *   ครอบคลุมการตั้งค่าโรงพยาบาล, คลินิก, ตารางเวลา, วันหยุด, ประกาศ และคลัง FAQ
 *   พร้อมลบไฟล์สำรองเก่าที่เกินกำหนด (ค่าเริ่มต้น 14 วัน) อัตโนมัติ
 */

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseContext } from './index.js';
import { toBangkokDateTime } from '../chatbot/thai-time/thai-clock.js';

export interface BackupRunResult {
  filePath: string;
  skippedExisting: boolean;
  prunedCount: number;
}

/** รันสำรองข้อมูลประจำวัน หากมีไฟล์ของวันนี้แล้วจะข้ามโดยอัตโนมัติ (เว้นแต่ตั้ง forceOverwrite = true) */
export function runDailyBackup(
  db: DatabaseContext,
  options?: { backupDir?: string; retentionDays?: number; forceOverwrite?: boolean },
): BackupRunResult {
  const backupDir = path.resolve(options?.backupDir ?? './backups');
  const retentionDays = options?.retentionDays ?? 14;
  fs.mkdirSync(backupDir, { recursive: true });

  const todayBkk = toBangkokDateTime().date; // YYYY-MM-DD
  const filePath = path.join(backupDir, `kalasin-hospital-${todayBkk}.json`);

  let skippedExisting = false;
  if (!options?.forceOverwrite && fs.existsSync(filePath)) {
    skippedExisting = true;
  } else {
    const payload = db.exportBackup();
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  // Prune old backup files beyond retentionDays
  let prunedCount = 0;
  const cutoffMs = Date.now() - retentionDays * 86_400_000;
  for (const name of fs.readdirSync(backupDir)) {
    if (!name.startsWith('kalasin-hospital-') || !name.endsWith('.json')) continue;
    const full = path.join(backupDir, name);
    try {
      const stat = fs.statSync(full);
      if (stat.mtimeMs < cutoffMs && full !== filePath) {
        fs.unlinkSync(full);
        prunedCount += 1;
      }
    } catch {
      // ignore unlink error
    }
  }

  return { filePath, skippedExisting, prunedCount };
}
