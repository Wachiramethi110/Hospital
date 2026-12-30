/**
 * @file backend/src/database/queries/live-chat-queries.ts
 * @description ชุดคำสั่งฐานข้อมูลสำหรับระบบแชทสดและการส่งต่อให้เจ้าหน้าที่ (Bot <-> Human Handover)
 *   เก็บห้องสนทนา ประวัติข้อความ โหมดดูแลแชท และตัวนับข้อความที่ยังไม่อ่าน
 */

import type { SqliteClient } from '../sqlite-connection.js';
import type {
  ChatDepartmentTag,
  ChatMessageRecord,
  ChatMessageSender,
  ChatPriority,
  ChatSessionMode,
  ChatSessionRecord,
} from '../database-types.js';
import { liveChatBus } from '../../line-messaging/live-chat-events.js';

interface RawSessionRow {
  user_id: string;
  display_name: string;
  picture_url: string;
  mode: string;
  reason: string;
  department_tag?: string;
  priority?: string;
  assigned_to?: string;
  assigned_at?: string | null;
  requested_at: string | null;
  expires_at: string | null;
  unread_count: number;
  last_message: string;
  last_message_at: string;
  updated_at: string;
}

interface RawMessageRow {
  id: number;
  user_id: string;
  sender: string;
  message_text: string;
  created_at: string;
}

const VALID_DEPT_TAGS = new Set<ChatDepartmentTag>([
  'นัดหมาย',
  'ห้องบัตร',
  'สิทธิ/ใบส่งตัว',
  'ห้องยา/แล็บ',
  'ทันตกรรม',
  'ฝากครรภ์/เด็ก',
  'อาการป่วย/คัดกรอง',
  'ทั่วไป',
]);

function mapSession(row: RawSessionRow): ChatSessionRecord {
  const tag = (row.department_tag || 'ทั่วไป') as ChatDepartmentTag;
  return {
    user_id: row.user_id,
    display_name: row.display_name,
    picture_url: row.picture_url,
    mode: row.mode === 'HUMAN' ? 'HUMAN' : 'BOT',
    reason: row.reason,
    department_tag: VALID_DEPT_TAGS.has(tag) ? tag : 'ทั่วไป',
    priority: row.priority === 'urgent' ? 'urgent' : 'normal',
    assigned_to: row.assigned_to || '',
    assigned_at: row.assigned_at ?? null,
    requested_at: row.requested_at,
    expires_at: row.expires_at,
    unread_count: row.unread_count,
    last_message: row.last_message,
    last_message_at: row.last_message_at,
    updated_at: row.updated_at,
  };
}

function mapMessage(row: RawMessageRow): ChatMessageRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    sender: row.sender as ChatMessageSender,
    message_text: row.message_text,
    created_at: row.created_at,
  };
}

export const DEFAULT_HANDOVER_TTL_MINUTES = 120;

export class HandoverRepository {
  constructor(private readonly client: SqliteClient) {}

  public ensureSession(userId: string): ChatSessionRecord {
    const existing = this.getSessionRaw(userId);
    if (existing) return existing;

    const nowIso = new Date().toISOString();
    this.client.db
      .prepare(
        `INSERT OR IGNORE INTO patient_chat_rooms (
          user_id, display_name, picture_url, mode, reason,
          requested_at, expires_at, unread_count, last_message, last_message_at, updated_at
        ) VALUES (?, '', '', 'BOT', '', NULL, NULL, 0, '', ?, ?)`,
      )
      .run(userId, nowIso, nowIso);

    return this.getSessionRaw(userId)!;
  }

  private getSessionRaw(userId: string): ChatSessionRecord | null {
    const row = this.client.db
      .prepare('SELECT * FROM patient_chat_rooms WHERE user_id = ?')
      .get(userId) as unknown as RawSessionRow | undefined;
    return row ? mapSession(row) : null;
  }

  /**
   * Returns current session, automatically expiring stale HUMAN sessions back to BOT.
   */
  public getSession(userId: string, nowMs = Date.now()): ChatSessionRecord | null {
    const session = this.getSessionRaw(userId);
    if (!session) return null;

    if (session.mode === 'HUMAN' && session.expires_at) {
      const expMs = Date.parse(session.expires_at);
      if (!Number.isNaN(expMs) && nowMs > expMs) {
        return this.setMode(userId, 'BOT', { reason: 'หมดเวลาอัตโนมัติ (คืนให้บอทดูแลต่อ)' });
      }
    }
    return session;
  }

  public isHumanMode(userId: string, nowMs = Date.now()): boolean {
    const session = this.getSession(userId, nowMs);
    return session?.mode === 'HUMAN';
  }

  public setMode(
    userId: string,
    mode: ChatSessionMode,
    options?: { reason?: string; ttlMinutes?: number; nowMs?: number },
  ): ChatSessionRecord {
    this.ensureSession(userId);
    const nowMs = options?.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const ttlMin = options?.ttlMinutes ?? DEFAULT_HANDOVER_TTL_MINUTES;
    const expiresIso = mode === 'HUMAN' ? new Date(nowMs + ttlMin * 60_000).toISOString() : null;
    const requestedIso = mode === 'HUMAN' ? nowIso : null;
    const reason = options?.reason ?? '';

    this.client.db
      .prepare(
        `UPDATE patient_chat_rooms SET
          mode = ?,
          reason = ?,
          requested_at = COALESCE(?, requested_at),
          expires_at = ?,
          unread_count = CASE WHEN ? = 'BOT' THEN 0 ELSE unread_count END,
          assigned_to = CASE WHEN ? = 'BOT' THEN '' ELSE assigned_to END,
          assigned_at = CASE WHEN ? = 'BOT' THEN NULL ELSE assigned_at END,
          priority = CASE WHEN ? = 'BOT' THEN 'normal' ELSE priority END,
          updated_at = ?
         WHERE user_id = ?`,
      )
      .run(mode, reason, requestedIso, expiresIso, mode, mode, mode, mode, nowIso, userId);

    liveChatBus.emitUpdate({ type: 'mode', userId });
    return this.getSessionRaw(userId)!;
  }

  /** อัปเดตแท็กแผนกและระดับความเร่งด่วน (normal / urgent) ของห้องแชท */
  public updateRoomMeta(
    userId: string,
    input: { department_tag?: ChatDepartmentTag; priority?: ChatPriority },
  ): ChatSessionRecord {
    this.ensureSession(userId);
    const current = this.getSessionRaw(userId)!;
    const nextTag = input.department_tag ?? current.department_tag;
    const nextPriority = input.priority ?? current.priority;
    const nowIso = new Date().toISOString();

    this.client.db
      .prepare(
        `UPDATE patient_chat_rooms
         SET department_tag = ?, priority = ?, updated_at = ?
         WHERE user_id = ?`,
      )
      .run(nextTag, nextPriority, nowIso, userId);

    if (userId !== 'admin-simulator') {
      liveChatBus.emitUpdate({ type: 'mode', userId });
    }
    return this.getSessionRaw(userId)!;
  }

  /** กำหนดผู้รับผิดชอบเคส (Assign / Take Over / ปล่อยเคส) ป้องกันแอดมินตอบชนกัน */
  public assignSession(userId: string, staffUsername: string | null): ChatSessionRecord {
    this.ensureSession(userId);
    const nowIso = new Date().toISOString();
    const cleanStaff = (staffUsername || '').trim();

    this.client.db
      .prepare(
        `UPDATE patient_chat_rooms
         SET assigned_to = ?, assigned_at = ?, updated_at = ?
         WHERE user_id = ?`,
      )
      .run(cleanStaff, cleanStaff ? nowIso : null, nowIso, userId);

    liveChatBus.emitUpdate({ type: 'mode', userId });
    return this.getSessionRaw(userId)!;
  }

  public refreshHumanExpiry(
    userId: string,
    ttlMinutes = DEFAULT_HANDOVER_TTL_MINUTES,
    nowMs = Date.now(),
  ): void {
    const expiresIso = new Date(nowMs + ttlMinutes * 60_000).toISOString();
    const nowIso = new Date(nowMs).toISOString();
    this.client.db
      .prepare('UPDATE patient_chat_rooms SET expires_at = ?, updated_at = ? WHERE user_id = ? AND mode = ?')
      .run(expiresIso, nowIso, userId, 'HUMAN');
  }

  public updateUserProfile(userId: string, displayName: string, pictureUrl = ''): void {
    this.ensureSession(userId);
    const nowIso = new Date().toISOString();
    this.client.db
      .prepare(
        `UPDATE patient_chat_rooms SET
          display_name = CASE WHEN ? != '' THEN ? ELSE display_name END,
          picture_url = CASE WHEN ? != '' THEN ? ELSE picture_url END,
          updated_at = ?
         WHERE user_id = ?`,
      )
      .run(displayName, displayName, pictureUrl, pictureUrl, nowIso, userId);
    liveChatBus.emitUpdate({ type: 'profile', userId });
  }

  public appendMessage(
    userId: string,
    sender: ChatMessageSender,
    messageText: string,
    options?: { incrementUnread?: boolean },
  ): ChatMessageRecord {
    this.ensureSession(userId);
    const nowIso = new Date().toISOString();
    const cleanText = messageText.trim().slice(0, 2000);

    const res = this.client.db
      .prepare(
        `INSERT INTO patient_chat_messages (user_id, sender, message_text, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(userId, sender, cleanText, nowIso);

    const inc = options?.incrementUnread ? 1 : 0;
    // Keep patient/staff messages visible in inbox preview instead of overwriting with verbose bot text
    this.client.db
      .prepare(
        `UPDATE patient_chat_rooms SET
          last_message = CASE
            WHEN ? = 'user' THEN ?
            WHEN ? = 'staff' THEN ?
            WHEN last_message = '' THEN ?
            ELSE last_message
          END,
          last_message_at = ?,
          unread_count = CASE WHEN ? = 'staff' THEN 0 ELSE unread_count + ? END,
          updated_at = ?
         WHERE user_id = ?`,
      )
      .run(
        sender,
        `👤 ${cleanText.slice(0, 180)}`,
        sender,
        `👩‍⚕️ ${cleanText.slice(0, 180)}`,
        cleanText.slice(0, 180),
        nowIso,
        sender,
        inc,
        nowIso,
        userId,
      );

    const row = this.client.db
      .prepare('SELECT * FROM patient_chat_messages WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as unknown as RawMessageRow;
    if (userId !== 'admin-simulator') {
      liveChatBus.emitUpdate({ type: 'message', userId, sender });
    }
    return mapMessage(row);
  }

  public markRead(userId: string): void {
    this.client.db
      .prepare('UPDATE patient_chat_rooms SET unread_count = 0 WHERE user_id = ?')
      .run(userId);
    liveChatBus.emitUpdate({ type: 'read', userId });
  }

  public listSessions(limit = 200, nowMs = Date.now()): ChatSessionRecord[] {
    // ปลดล็อกห้องที่พนักงานเปิดค้างเกินเวลาคืนให้บอทดูแลอัตโนมัติ
    const nowIso = new Date(nowMs).toISOString();
    this.client.db
      .prepare(
        `UPDATE patient_chat_rooms SET mode = 'BOT', expires_at = NULL, unread_count = 0, updated_at = ?
         WHERE mode = 'HUMAN' AND expires_at IS NOT NULL AND expires_at < ?`,
      )
      .run(nowIso, nowIso);

    // จัดลำดับความสำคัญ: ด่วน (urgent) -> รอพนักงาน (HUMAN) -> ข้อความยังไม่อ่าน -> ล่าสุด
    const rows = this.client.db
      .prepare(
        `SELECT * FROM patient_chat_rooms
         WHERE user_id != 'admin-simulator'
         ORDER BY
           CASE WHEN priority = 'urgent' THEN 0 WHEN mode = 'HUMAN' THEN 1 WHEN unread_count > 0 THEN 2 ELSE 3 END ASC,
           last_message_at DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as RawSessionRow[];
    return rows.map(mapSession);
  }

  /** คืนห้องแชทที่อยู่ในโหมดพนักงานทั้งหมดกลับสู่โหมดบอทอัตโนมัติในครั้งเดียว (ใช้ช่วงคนทักหนาแน่น) */
  public returnAllHumanToBot(nowMs = Date.now()): number {
    const nowIso = new Date(nowMs).toISOString();
    const res = this.client.db
      .prepare(
        `UPDATE patient_chat_rooms
         SET mode = 'BOT',
             reason = 'คืนโหมดบอทอัตโนมัติทั้งหมด',
             assigned_to = '',
             assigned_at = NULL,
             priority = 'normal',
             expires_at = NULL,
             unread_count = 0,
             updated_at = ?
         WHERE mode = 'HUMAN' AND user_id != 'admin-simulator'`,
      )
      .run(nowIso);
    const changed = Number(res.changes || 0);
    if (changed > 0) {
      liveChatBus.emitUpdate({ type: 'mode', userId: '*' });
    }
    return changed;
  }

  public listMessages(userId: string, limit = 80): ChatMessageRecord[] {
    const rows = this.client.db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM patient_chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT ?
         ) ORDER BY id ASC`,
      )
      .all(userId, limit) as unknown as RawMessageRow[];
    return rows.map(mapMessage);
  }

  public countActiveHumanSessions(nowMs = Date.now()): number {
    const nowIso = new Date(nowMs).toISOString();
    const row = this.client.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM patient_chat_rooms
         WHERE mode = 'HUMAN' AND user_id != 'admin-simulator'
           AND (expires_at IS NULL OR expires_at >= ?)`,
      )
      .get(nowIso) as { cnt: number };
    return row.cnt;
  }

  public countTotalUnread(): number {
    const row = this.client.db
      .prepare(
        `SELECT COALESCE(SUM(unread_count), 0) AS total FROM patient_chat_rooms
         WHERE user_id != 'admin-simulator'`,
      )
      .get() as { total: number };
    return row.total;
  }

  public getLatestUserMessageId(): number {
    const row = this.client.db
      .prepare(
        `SELECT COALESCE(MAX(id), 0) AS max_id FROM patient_chat_messages
         WHERE sender = 'user' AND user_id != 'admin-simulator'`,
      )
      .get() as { max_id: number };
    return row.max_id;
  }

  /**
   * PDPA Data Retention: automatically purges chat messages & inactive sessions older than N days.
   */
  public pruneOldChats(olderThanDays = 30): { deletedMessages: number; deletedSessions: number } {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
    const msgRes = this.client.db
      .prepare('DELETE FROM patient_chat_messages WHERE created_at < ?')
      .run(cutoff);
    const sessRes = this.client.db
      .prepare(
        `DELETE FROM patient_chat_rooms
         WHERE last_message_at < ? AND mode = 'BOT'`,
      )
      .run(cutoff);
    return {
      deletedMessages: Number(msgRes.changes),
      deletedSessions: Number(sessRes.changes),
    };
  }
}
