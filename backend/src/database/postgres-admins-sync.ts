/**
 * @file backend/src/database/postgres-admins-sync.ts
 * @description ตัวซิงก์ตาราง `admins` แบบสองทาง (Two-Way Live Sync) ระหว่าง SQLite และ PostgreSQL 17
 *   - เมื่อผู้ใช้เปิด DBeaver / pgAdmin 4 แล้วเพิ่มบัญชีใหม่ หรือเปลี่ยน username/password ในตาราง `admins` โดยตรง
 *     ระบบจะดึงค่าล่าสุดจาก PostgreSQL มาใช้ล็อกอินได้ทันทีโดยไม่ต้องรันคำสั่งซิงก์เอง
 *   - เมื่อผู้ใช้เพิ่ม/แก้รหัสผ่าน/ลบบัญชีผ่านหน้าเว็บ Admin UI ระบบจะอัปเดตทั้งใน SQLite และ PostgreSQL พร้อมกันทันที
 *   - หากไม่ได้เปิด PostgreSQL (เช่น โหมดทดสอบ Unit Test หรือรันเฉพาะ SQLite) ระบบจะข้ามอย่างนุ่มนวลไม่โยน Error
 */

import pg from 'pg';
import type { AdminFullRecord } from './database-types.js';
import type { AdminRepository } from './queries/admin-user-queries.js';

const { Pool } = pg;

export class PostgresAdminsSync {
  private pool: pg.Pool | null = null;
  private readonly enabled: boolean;

  constructor(options: { enabled: boolean }) {
    this.enabled = options.enabled;
    if (this.enabled) {
      this.pool = new Pool({
        host: process.env.PG_HOST || '127.0.0.1',
        port: Number(process.env.PG_PORT || 5432),
        database: process.env.PG_DATABASE || 'kalasin_hospital',
        user: process.env.PG_USER || 'postgres',
        password: process.env.PG_PASSWORD || '1234',
        max: 2,
        idleTimeoutMillis: 15_000,
        connectionTimeoutMillis: 600,
      });
      this.pool.on('error', () => {
        // ป้องกัน Unhandled pool error หาก PostgreSQL ปิดชั่วคราว
      });
    }
  }

  /** ดึงข้อมูลตาราง admins ล่าสุดจาก PostgreSQL 17 (DBeaver) เข้ามาอัปเดตใน SQLite ก่อนตรวจสอบล็อกอิน */
  public async pullFromPostgresToSqlite(adminsRepo: AdminRepository): Promise<boolean> {
    if (!this.enabled || !this.pool) return false;
    try {
      const res = await this.pool.query<{
        id: number;
        username: string;
        password: string;
        display_name: string;
        role: string;
        is_active: boolean;
        last_login_at: Date | string | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>('SELECT id, username, password, display_name, role, is_active, last_login_at, created_at, updated_at FROM admins ORDER BY id ASC');

      if (res.rows.length > 0) {
        const mapped: AdminFullRecord[] = res.rows.map((r) => ({
          id: Number(r.id),
          username: String(r.username),
          password: String(r.password),
          display_name: String(r.display_name || r.username),
          role:
            r.role === 'superadmin'
              ? 'superadmin'
              : r.role === 'staff'
                ? 'staff'
                : 'admin',
          is_active: Boolean(r.is_active),
          last_login_at: r.last_login_at
            ? r.last_login_at instanceof Date
              ? r.last_login_at.toISOString()
              : String(r.last_login_at)
            : null,
          created_at:
            r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
          updated_at:
            r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
        }));
        adminsRepo.replaceAllFromPostgres(mapped);
        return true;
      }

      // กรณีตาราง admins ใน PostgreSQL ยังว่างอยู่ ให้ส่งข้อมูลจาก SQLite ขึ้นไปเติมให้อัตโนมัติ
      await this.pushAllFromSqliteToPostgres(adminsRepo);
      return true;
    } catch {
      return false;
    }
  }

  /** ส่งข้อมูลตาราง admins จาก SQLite ขึ้นไปอัปเดตใน PostgreSQL 17 ทันทีหลังมีการแก้ไขผ่านหน้าเว็บ */
  public async pushAllFromSqliteToPostgres(adminsRepo: AdminRepository): Promise<boolean> {
    if (!this.enabled || !this.pool) return false;
    const rows = adminsRepo.listFull();
    if (rows.length === 0) return false;

    const client = await this.pool.connect().catch(() => null);
    if (!client) return false;

    try {
      await client.query('BEGIN');
      // อัปเกรด CHECK constraint ให้รองรับสิทธิ์ superadmin อัตโนมัติ (กรณีตารางเดิมสร้างไว้ก่อนเพิ่ม superadmin)
      await client.query('ALTER TABLE admins DROP CONSTRAINT IF EXISTS admins_role_check');
      await client.query(
        "ALTER TABLE admins ADD CONSTRAINT admins_role_check CHECK (role IN ('superadmin', 'admin', 'staff'))",
      );
      await client.query('TRUNCATE TABLE admins RESTART IDENTITY');
      for (const r of rows) {
        await client.query(
          `INSERT INTO admins (
            id, username, password, display_name, role, is_active, last_login_at, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            r.id,
            r.username,
            r.password,
            r.display_name || r.username,
            r.role,
            r.is_active,
            r.last_login_at,
            r.created_at,
            r.updated_at,
          ],
        );
      }
      await client.query(
        `SELECT setval(pg_get_serial_sequence('admins', 'id'), COALESCE((SELECT MAX(id) FROM admins), 1), true)`,
      );
      await client.query('COMMIT');
      return true;
    } catch {
      await client.query('ROLLBACK').catch(() => {});
      return false;
    } finally {
      client.release();
    }
  }

  /** อัปเดตเวลาเข้าสู่ระบบล่าสุดลงใน PostgreSQL ด้วย */
  public async syncLastLogin(username: string, isoTime: string): Promise<void> {
    if (!this.enabled || !this.pool) return;
    try {
      await this.pool.query('UPDATE admins SET last_login_at = $1 WHERE username = $2', [
        isoTime,
        username,
      ]);
    } catch {
      // ignore if PG offline
    }
  }

  public async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
    }
  }
}
