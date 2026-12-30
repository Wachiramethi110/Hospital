/**
 * @file backend/src/database/sqlite-connection.ts
 * @description จัดการการเชื่อมต่อฐานข้อมูล SQLite โหมด WAL (Write-Ahead Logging)
 *   ตั้งค่าความเร็วสูง (Cache 16MB + mmap 64MB) พร้อมฟังก์ชัน Transaction, ดูสถิติ และจัดระเบียบฐานข้อมูล
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applySchema } from './tables-structure.js';

export const ALL_TABLES = [
  'admins',
  'hospital_info',
  'clinics',
  'clinic_open_hours',
  'public_holidays',
  'clinic_special_hours',
  'hospital_announcements',
  'faq_questions_answers',
  'patient_chat_rooms',
  'patient_chat_messages',
  'bot_answer_history',
  'unanswered_questions',
  'line_webhook_events',
] as const;

export interface DatabaseStats {
  dbPath: string;
  journalMode: string;
  fileSizeBytes: number;
  walSizeBytes: number;
  totalRows: number;
  tableCounts: Record<string, number>;
}

export interface DatabaseOptimizeResult {
  integrityOk: boolean;
  foreignKeyViolations: number;
  checkpointed: boolean;
  vacuumed: boolean;
}

export class SqliteClient {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(dbPath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.configurePragmas();
    applySchema(this.db);
  }

  private configurePragmas(): void {
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 10000;'); // รอล็อกสูงสุด 10 วินาที กัน SQLITE_BUSY เมื่อมีแชทเข้าพร้อมกันจำนวนมาก
    this.db.exec('PRAGMA temp_store = MEMORY;');
    this.db.exec('PRAGMA cache_size = -32000;'); // 32 MB in-RAM B-tree page cache
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
      this.db.exec('PRAGMA mmap_size = 67108864;'); // 64 MB memory-mapped reads
      this.db.exec('PRAGMA wal_autocheckpoint = 1000;');
    }
  }

  public transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error if transaction already closed
      }
      throw error;
    }
  }

  public getStats(): DatabaseStats {
    const resolved = this.dbPath === ':memory:' ? ':memory:' : path.resolve(this.dbPath);
    let fileSizeBytes = 0;
    let walSizeBytes = 0;
    if (resolved !== ':memory:') {
      try {
        if (fs.existsSync(resolved)) fileSizeBytes = fs.statSync(resolved).size;
        const walPath = `${resolved}-wal`;
        if (fs.existsSync(walPath)) walSizeBytes = fs.statSync(walPath).size;
      } catch {
        // ignore stat errors
      }
    }

    const jmRow = this.db.prepare('PRAGMA journal_mode').get() as
      | { journal_mode?: string }
      | undefined;
    const journalMode = jmRow?.journal_mode ?? 'memory';

    const tableCounts: Record<string, number> = {};
    let totalRows = 0;
    for (const tbl of ALL_TABLES) {
      const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get() as { cnt: number };
      tableCounts[tbl] = Number(row.cnt || 0);
      totalRows += tableCounts[tbl]!;
    }

    return {
      dbPath: resolved,
      journalMode,
      fileSizeBytes,
      walSizeBytes,
      totalRows,
      tableCounts,
    };
  }

  public optimize(options?: { vacuum?: boolean }): DatabaseOptimizeResult {
    const ic = this.db.prepare('PRAGMA quick_check').get() as
      | { quick_check?: string }
      | undefined;
    const integrityOk = ic?.quick_check === 'ok';

    const fkRows = this.db.prepare('PRAGMA foreign_key_check').all();
    const foreignKeyViolations = fkRows.length;

    let checkpointed = false;
    if (this.dbPath !== ':memory:') {
      try {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        checkpointed = true;
      } catch {
        // non-fatal if another reader holds a snapshot
      }
    }

    this.db.exec('ANALYZE;');
    this.db.exec('PRAGMA optimize;');

    let vacuumed = false;
    if (options?.vacuum && this.dbPath !== ':memory:') {
      this.db.exec('VACUUM;');
      vacuumed = true;
    }

    return {
      integrityOk,
      foreignKeyViolations,
      checkpointed,
      vacuumed,
    };
  }

  public ping(): boolean {
    const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return row?.ok === 1;
  }

  public close(): void {
    try {
      this.db.exec('PRAGMA optimize;');
    } catch {
      // ignore on close
    }
    this.db.close();
  }
}
