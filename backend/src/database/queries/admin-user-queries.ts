/**
 * @file backend/src/database/queries/admin-user-queries.ts
 * @description ชุดคำสั่งฐานข้อมูลสำหรับตาราง `admins` (บัญชีผู้ดูแลและเจ้าหน้าที่)
 *   - รองรับการแก้ไขรหัสผ่านหรือเพิ่มบัญชีผู้ใช้โดยตรงในตารางฐานข้อมูล (DBeaver / pgAdmin / SQLite)
 *   - รองรับทั้งรหัสผ่านข้อความปกติ (Plain Text สำหรับดู/แก้ไขตรงใน DB) และรหัสผ่านเข้ารหัส (scrypt$...)
 *   - ป้องกันการลบหรือระงับบัญชีผู้ดูแลคนสุดท้ายที่เปิดใช้งานอยู่ เพื่อไม่ให้ถูกล็อกออกจากระบบ
 */

import crypto from 'node:crypto';
import type { SqliteClient } from '../sqlite-connection.js';
import type { AdminFullRecord, AdminPublicRecord, AdminRole } from '../database-types.js';

interface RawAdminRow {
  id: number;
  username: string;
  password: string;
  display_name: string;
  role: string;
  is_active: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** ตรวจสอบรหัสผ่าน รองรับทั้งการพิมพ์รหัสตรงๆ ในตารางฐานข้อมูล และรูปแบบเข้ารหัส scrypt$<salt>$<hex> */
export function verifyStoredPassword(storedPassword: string, inputPassword: string): boolean {
  if (!storedPassword || !inputPassword) return false;

  if (storedPassword.startsWith('scrypt$')) {
    const parts = storedPassword.split('$');
    if (parts.length === 3 && parts[1] && parts[2]) {
      try {
        const derived = crypto.scryptSync(inputPassword, parts[1], 32).toString('hex');
        return safeEqualStrings(derived, parts[2]);
      } catch {
        return false;
      }
    }
    return false;
  }

  return safeEqualStrings(storedPassword, inputPassword);
}

function normalizeAdminRole(role: string): AdminRole {
  if (role === 'superadmin') return 'superadmin';
  if (role === 'staff') return 'staff';
  return 'admin';
}

function mapPublicAdmin(row: RawAdminRow): AdminPublicRecord {
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name || row.username,
    role: normalizeAdminRole(row.role),
    is_active: row.is_active === 1,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapFullAdmin(row: RawAdminRow): AdminFullRecord {
  return {
    ...mapPublicAdmin(row),
    password: row.password,
  };
}

export class AdminRepository {
  constructor(private readonly client: SqliteClient) {}

  /** นับจำนวนบัญชีทั้งหมดในตาราง admins */
  public countAll(): number {
    const row = this.client.db
      .prepare('SELECT COUNT(*) AS cnt FROM admins')
      .get() as { cnt: number };
    return Number(row.cnt || 0);
  }

  /** นับจำนวนบัญชีที่เปิดใช้งานอยู่ (is_active = 1) */
  public countActive(): number {
    const row = this.client.db
      .prepare('SELECT COUNT(*) AS cnt FROM admins WHERE is_active = 1')
      .get() as { cnt: number };
    return Number(row.cnt || 0);
  }

  /** นับจำนวนบัญชี Superadmin ที่เปิดใช้งานอยู่ (ป้องกันระบบไร้ผู้ควบคุมสูงสุด) */
  public countActiveSuperadmins(): number {
    const row = this.client.db
      .prepare("SELECT COUNT(*) AS cnt FROM admins WHERE role = 'superadmin' AND is_active = 1")
      .get() as { cnt: number };
    return Number(row.cnt || 0);
  }

  /** สร้างบัญชีผู้ดูแลเริ่มต้นจาก .env เฉพาะเมื่อตาราง admins ยังว่างเปล่าเท่านั้น (ไม่เขียนทับรหัสที่แก้ใน DB แล้ว) */
  public ensureDefaultAdmin(defaultUsername: string, defaultPassword: string): void {
    if (this.countAll() > 0) return;
    const nowIso = new Date().toISOString();
    this.client.db
      .prepare(
        `INSERT OR IGNORE INTO admins (
          username, password, display_name, role, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, 'admin', 1, ?, ?)`,
      )
      .run(
        defaultUsername.trim() || 'Admin',
        defaultPassword,
        'เจ้าหน้าที่แอดมิน',
        nowIso,
        nowIso,
      );
  }

  /** สร้างบัญชี Superadmin เริ่มต้นเมื่อยังไม่มี Superadmin ที่เปิดใช้งานอยู่ในระบบ (คืน true หากมีการสร้างใหม่) */
  public ensureDefaultSuperadmin(superUsername: string, superPassword: string): boolean {
    if (this.countActiveSuperadmins() > 0) return false;
    const cleanUser = superUsername.trim() || 'Superadmin';
    const existing = this.getByUsername(cleanUser);
    const nowIso = new Date().toISOString();

    if (existing) {
      this.client.db
        .prepare("UPDATE admins SET role = 'superadmin', is_active = 1, updated_at = ? WHERE id = ?")
        .run(nowIso, existing.id);
      return true;
    }

    this.client.db
      .prepare(
        `INSERT INTO admins (
          username, password, display_name, role, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, 'superadmin', 1, ?, ?)`,
      )
      .run(
        cleanUser,
        superPassword,
        'ผู้ดูแลระบบสูงสุด (Superadmin)',
        nowIso,
        nowIso,
      );
    return true;
  }

  /** ดึงรายชื่อบัญชีทั้งหมด (แบบไม่แสดงรหัสผ่าน สำหรับส่งให้หน้าเว็บ Admin UI) */
  public listPublic(): AdminPublicRecord[] {
    const rows = this.client.db
      .prepare('SELECT * FROM admins ORDER BY id ASC')
      .all() as unknown as RawAdminRow[];
    return rows.map(mapPublicAdmin);
  }

  /** ดึงรายชื่อบัญชีฉบับเต็ม (สำหรับซิงก์ระหว่าง SQLite <-> PostgreSQL 17) */
  public listFull(): AdminFullRecord[] {
    const rows = this.client.db
      .prepare('SELECT * FROM admins ORDER BY id ASC')
      .all() as unknown as RawAdminRow[];
    return rows.map(mapFullAdmin);
  }

  /** ค้นหาบัญชีจาก ID */
  public getById(id: number): AdminPublicRecord | null {
    const row = this.client.db
      .prepare('SELECT * FROM admins WHERE id = ?')
      .get(id) as unknown as RawAdminRow | undefined;
    return row ? mapPublicAdmin(row) : null;
  }

  /** ค้นหาบัญชีจาก username */
  public getByUsername(username: string): AdminFullRecord | null {
    const row = this.client.db
      .prepare('SELECT * FROM admins WHERE username = ?')
      .get(username.trim()) as unknown as RawAdminRow | undefined;
    return row ? mapFullAdmin(row) : null;
  }

  /** ตรวจสอบชื่อผู้ใช้และรหัสผ่านจากตาราง admins และบันทึกเวลาเข้าสู่ระบบล่าสุด */
  public verifyCredentials(username: string, inputPassword: string): AdminPublicRecord | null {
    const row = this.client.db
      .prepare('SELECT * FROM admins WHERE username = ? AND is_active = 1 LIMIT 1')
      .get(username.trim()) as unknown as RawAdminRow | undefined;

    if (!row) return null;
    if (!verifyStoredPassword(row.password, inputPassword)) return null;

    const nowIso = new Date().toISOString();
    this.client.db
      .prepare('UPDATE admins SET last_login_at = ? WHERE id = ?')
      .run(nowIso, row.id);

    return mapPublicAdmin({ ...row, last_login_at: nowIso });
  }

  /** เพิ่มบัญชีผู้ใช้ใหม่ */
  public createAdmin(input: {
    username: string;
    password: string;
    display_name?: string;
    role?: AdminRole;
    is_active?: boolean;
  }): AdminPublicRecord {
    const cleanUser = input.username.trim();
    if (this.getByUsername(cleanUser)) {
      throw new Error(`ชื่อผู้ใช้ "${cleanUser}" มีอยู่ในระบบแล้ว`);
    }

    const nowIso = new Date().toISOString();
    const res = this.client.db
      .prepare(
        `INSERT INTO admins (
          username, password, display_name, role, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        cleanUser,
        input.password,
        (input.display_name ?? '').trim() || cleanUser,
        input.role ?? 'admin',
        input.is_active === false ? 0 : 1,
        nowIso,
        nowIso,
      );

    return this.getById(Number(res.lastInsertRowid))!;
  }

  /** แก้ไขข้อมูลบัญชีผู้ใช้ (ชื่อผู้ใช้, รหัสผ่านใหม่ถ้ากรอก, ชื่อแสดงผล, สิทธิ์, สถานะเปิด/ปิด) */
  public updateAdmin(
    id: number,
    input: {
      username?: string;
      password?: string;
      display_name?: string;
      role?: AdminRole;
      is_active?: boolean;
    },
  ): AdminPublicRecord | null {
    const currentRow = this.client.db
      .prepare('SELECT * FROM admins WHERE id = ?')
      .get(id) as unknown as RawAdminRow | undefined;
    if (!currentRow) return null;

    const nextUsername = input.username !== undefined ? input.username.trim() : currentRow.username;
    if (nextUsername !== currentRow.username) {
      const conflict = this.getByUsername(nextUsername);
      if (conflict && conflict.id !== id) {
        throw new Error(`ชื่อผู้ใช้ "${nextUsername}" มีผู้ใช้งานอื่นใช้แล้ว`);
      }
    }

    const nextActive =
      typeof input.is_active === 'boolean' ? (input.is_active ? 1 : 0) : currentRow.is_active;
    const nextRole = input.role ?? normalizeAdminRole(currentRow.role);

    if (currentRow.is_active === 1 && nextActive === 0 && this.countActive() <= 1) {
      throw new Error('ไม่สามารถระงับบัญชีผู้ดูแลคนสุดท้ายที่เปิดใช้งานอยู่ได้');
    }
    if (
      currentRow.role === 'superadmin' &&
      currentRow.is_active === 1 &&
      (nextActive === 0 || nextRole !== 'superadmin') &&
      this.countActiveSuperadmins() <= 1
    ) {
      throw new Error('ไม่สามารถระงับหรือลดสิทธิ์ Superadmin คนสุดท้ายที่เปิดใช้งานอยู่ได้');
    }

    const nextPassword =
      input.password !== undefined && input.password.length > 0
        ? input.password
        : currentRow.password;
    const nextDisplayName =
      input.display_name !== undefined ? input.display_name.trim() : currentRow.display_name;
    const nowIso = new Date().toISOString();

    this.client.db
      .prepare(
        `UPDATE admins SET
          username = ?, password = ?, display_name = ?, role = ?, is_active = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(nextUsername, nextPassword, nextDisplayName || nextUsername, nextRole, nextActive, nowIso, id);

    return this.getById(id);
  }

  /** ลบบัญชีผู้ใช้ออกจากตาราง admins (ห้ามลบบัญชีที่เปิดใช้งานอยู่คนสุดท้าย) */
  public deleteAdmin(id: number): boolean {
    const currentRow = this.client.db
      .prepare('SELECT * FROM admins WHERE id = ?')
      .get(id) as unknown as RawAdminRow | undefined;
    if (!currentRow) return false;

    if (currentRow.is_active === 1 && this.countActive() <= 1) {
      throw new Error('ไม่สามารถลบบัญชีผู้ดูแลคนสุดท้ายที่เปิดใช้งานอยู่ได้');
    }
    if (
      currentRow.role === 'superadmin' &&
      currentRow.is_active === 1 &&
      this.countActiveSuperadmins() <= 1
    ) {
      throw new Error('ไม่สามารถลบ Superadmin คนสุดท้ายที่เปิดใช้งานอยู่ได้');
    }

    const res = this.client.db.prepare('DELETE FROM admins WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  /** แทนที่ตาราง admins ใน SQLite ด้วยข้อมูลล่าสุดที่ดึงจาก PostgreSQL 17 (กรณีผู้ใช้แก้ใน DBeaver โดยตรง) */
  public replaceAllFromPostgres(rows: AdminFullRecord[]): void {
    if (rows.length === 0) return;
    this.client.transaction(() => {
      this.client.db.exec('DELETE FROM admins;');
      const stmt = this.client.db.prepare(
        `INSERT INTO admins (
          id, username, password, display_name, role, is_active, last_login_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rows) {
        stmt.run(
          r.id,
          r.username,
          r.password,
          r.display_name || r.username,
          r.role,
          r.is_active ? 1 : 0,
          r.last_login_at,
          r.created_at,
          r.updated_at,
        );
      }
    });
  }
}
