/**
 * @file backend/src/database/queries/usage-stats-queries.ts
 * @description ชุดคำสั่งฐานข้อมูลสำหรับสถิติการใช้งานบอท, ป้องกัน LINE ส่ง Webhook ซ้ำ,
 *   และบันทึกคำถามที่ตอบไม่ได้ลงตาราง unanswered_logs (ไม่เก็บ userId ตามหลัก PDPA)
 */

import crypto from 'node:crypto';
import type { SqliteClient } from '../sqlite-connection.js';
import type { InteractionLogRecord, PipelineStage } from '../database-types.js';
import { sanitizeQueryForPdpaLog } from '../../chatbot/safety/emergency-1669-detector.js';

export interface UnansweredLogRecord {
  id: number;
  sanitized_query: string;
  source_stage: string;
  occurrence_count: number;
  status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
  resolved_faq_id: number | null;
  first_seen_at: string;
  last_seen_at: string;
}

interface RawInteractionRow {
  id: number;
  channel: string;
  user_hash: string;
  query_text: string;
  stage_used: string;
  intent: string;
  confidence: number;
  latency_ms: number;
  is_unanswered: number;
  helpful: number | null;
  resolved_faq_id: number | null;
  created_at: string;
}

function mapLog(row: RawInteractionRow): InteractionLogRecord {
  return {
    id: row.id,
    channel: row.channel as 'line' | 'simulator',
    user_hash: row.user_hash,
    query_text: row.query_text,
    stage_used: row.stage_used as PipelineStage,
    intent: row.intent,
    confidence: row.confidence,
    latency_ms: row.latency_ms,
    is_unanswered: row.is_unanswered === 1,
    helpful: row.helpful === null ? null : row.helpful === 1,
    resolved_faq_id: row.resolved_faq_id,
    created_at: row.created_at,
  };
}

export function hashUserId(rawUserId: string): string {
  return crypto.createHash('sha256').update(rawUserId).digest('hex').slice(0, 16);
}

export interface AnalyticsOverview {
  total_interactions: number;
  last_24h_interactions: number;
  unanswered_pending: number;
  helpful_yes: number;
  helpful_no: number;
  avg_latency_ms: number;
  by_stage: Record<string, number>;
}

export class AnalyticsRepository {
  constructor(private readonly client: SqliteClient) {}

  /**
   * Atomic webhook event deduplication.
   * Returns true if this event_id is NEW and claimed; false if duplicate.
   */
  public claimWebhookEvent(eventId: string): boolean {
    const nowIso = new Date().toISOString();
    const res = this.client.db
      .prepare('INSERT OR IGNORE INTO line_webhook_events (event_id, received_at) VALUES (?, ?)')
      .run(eventId, nowIso);
    return Number(res.changes) > 0;
  }

  public pruneOldProcessedEvents(olderThanHours = 48): number {
    const cutoff = new Date(Date.now() - olderThanHours * 3600 * 1000).toISOString();
    const res = this.client.db
      .prepare('DELETE FROM line_webhook_events WHERE received_at < ?')
      .run(cutoff);
    return Number(res.changes) > 0 ? Number(res.changes) : 0;
  }

  public pruneOldInteractionLogs(olderThanDays = 30): number {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
    const res = this.client.db
      .prepare('DELETE FROM bot_answer_history WHERE created_at < ?')
      .run(cutoff);
    return Number(res.changes);
  }

  public logInteraction(input: {
    channel: 'line' | 'simulator';
    userId: string;
    queryText: string;
    stageUsed: PipelineStage;
    intent: string;
    confidence: number;
    latencyMs: number;
    isUnanswered: boolean;
  }): number {
    const nowIso = new Date().toISOString();
    // ล้างข้อมูลส่วนบุคคล (PDPA) และตัดความยาวก่อนบันทึกเสมอ
    const safeQuery = sanitizeQueryForPdpaLog(input.queryText).slice(0, 500);
    const res = this.client.db
      .prepare(
        `INSERT INTO bot_answer_history (
          channel, user_hash, query_text, stage_used, intent,
          confidence, latency_ms, is_unanswered, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.channel,
        hashUserId(input.userId),
        safeQuery,
        input.stageUsed,
        input.intent,
        input.confidence,
        Math.max(0, Math.round(input.latencyMs)),
        input.isUnanswered ? 1 : 0,
        nowIso,
      );

    // ระบบ Active Learning Loop (PDPA 100%): บันทึกเฉพาะข้อความที่ตอบไม่ได้ลงตาราง unanswered_logs โดยไม่เก็บ userId เลย
    if (input.isUnanswered && safeQuery.length >= 2) {
      this.recordPdpaUnansweredQuery(safeQuery, input.intent || input.stageUsed);
    }

    return Number(res.lastInsertRowid);
  }

  /**
   * บันทึกคำถามที่ตอบไม่ได้ (เช่น AI ติดแท็ก [UNKNOWN]) ลงตาราง unanswered_logs
   * ปราศจาก userId/ข้อมูลผู้ป่วย 100% และนับความถี่ซ้ำอัตโนมัติ (occurrence_count)
   */
  public recordPdpaUnansweredQuery(rawQuery: string, sourceStage = 'AI_UNKNOWN'): void {
    const sanitized = sanitizeQueryForPdpaLog(rawQuery);
    if (!sanitized || sanitized === '[PDPA_REDACTED]') return;

    const nowIso = new Date().toISOString();
    const existing = this.client.db
      .prepare(
        `SELECT id FROM unanswered_questions
         WHERE status = 'OPEN' AND LOWER(sanitized_query) = LOWER(?)
         LIMIT 1`,
      )
      .get(sanitized) as { id: number } | undefined;

    if (existing) {
      this.client.db
        .prepare(
          `UPDATE unanswered_questions
           SET occurrence_count = occurrence_count + 1, last_seen_at = ?, source_stage = ?
           WHERE id = ?`,
        )
        .run(nowIso, sourceStage, existing.id);
    } else {
      this.client.db
        .prepare(
          `INSERT INTO unanswered_questions (
            sanitized_query, source_stage, occurrence_count, status, first_seen_at, last_seen_at
          ) VALUES (?, ?, 1, 'OPEN', ?, ?)`,
        )
        .run(sanitized, sourceStage, nowIso, nowIso);
    }
  }

  public listPdpaUnansweredLogs(limit = 50): UnansweredLogRecord[] {
    return this.client.db
      .prepare(
        `SELECT * FROM unanswered_questions
         WHERE status = 'OPEN'
         ORDER BY occurrence_count DESC, last_seen_at DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as UnansweredLogRecord[];
  }

  public recordFeedback(logId: number, helpful: boolean): boolean {
    const res = this.client.db
      .prepare('UPDATE bot_answer_history SET helpful = ? WHERE id = ?')
      .run(helpful ? 1 : 0, logId);
    return Number(res.changes) > 0;
  }

  public listUnanswered(limit = 50): InteractionLogRecord[] {
    const rows = this.client.db
      .prepare(
        `SELECT * FROM bot_answer_history
         WHERE is_unanswered = 1 AND resolved_faq_id IS NULL
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as RawInteractionRow[];
    return rows.map(mapLog);
  }

  public markUnansweredResolved(logId: number, faqId: number): boolean {
    const row = this.client.db
      .prepare('SELECT query_text FROM bot_answer_history WHERE id = ?')
      .get(logId) as { query_text?: string } | undefined;

    const res = this.client.db
      .prepare('UPDATE bot_answer_history SET resolved_faq_id = ? WHERE id = ?')
      .run(faqId, logId);

    if (row?.query_text) {
      this.client.db
        .prepare(
          `UPDATE unanswered_questions
           SET status = 'RESOLVED', resolved_faq_id = ?, last_seen_at = ?
           WHERE status = 'OPEN' AND LOWER(sanitized_query) = LOWER(?)`,
        )
        .run(faqId, new Date().toISOString(), row.query_text);
    }
    return Number(res.changes) > 0;
  }

  public dismissUnanswered(logId: number): boolean {
    const row = this.client.db
      .prepare('SELECT query_text FROM bot_answer_history WHERE id = ?')
      .get(logId) as { query_text?: string } | undefined;

    const res = this.client.db
      .prepare('UPDATE bot_answer_history SET is_unanswered = 0 WHERE id = ?')
      .run(logId);

    if (row?.query_text) {
      this.client.db
        .prepare(
          `UPDATE unanswered_questions
           SET status = 'DISMISSED', last_seen_at = ?
           WHERE status = 'OPEN' AND LOWER(sanitized_query) = LOWER(?)`,
        )
        .run(new Date().toISOString(), row.query_text);
    }
    return Number(res.changes) > 0;
  }

  public listRecentLogs(limit = 30): InteractionLogRecord[] {
    const rows = this.client.db
      .prepare('SELECT * FROM bot_answer_history ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as RawInteractionRow[];
    return rows.map(mapLog);
  }

  public getOverview(): AnalyticsOverview {
    const cutoff24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const agg = this.client.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS last_24h,
           COALESCE(SUM(CASE WHEN is_unanswered = 1 AND resolved_faq_id IS NULL THEN 1 ELSE 0 END), 0) AS unanswered,
           COALESCE(SUM(CASE WHEN helpful = 1 THEN 1 ELSE 0 END), 0) AS helpful_yes,
           COALESCE(SUM(CASE WHEN helpful = 0 THEN 1 ELSE 0 END), 0) AS helpful_no,
           COALESCE(AVG(latency_ms), 0) AS avg_ms
         FROM bot_answer_history`,
      )
      .get(cutoff24h) as {
      total: number;
      last_24h: number;
      unanswered: number;
      helpful_yes: number;
      helpful_no: number;
      avg_ms: number;
    };

    const stageRows = this.client.db
      .prepare('SELECT stage_used, COUNT(*) AS cnt FROM bot_answer_history GROUP BY stage_used')
      .all() as unknown as Array<{ stage_used: string; cnt: number }>;

    const byStage: Record<string, number> = {};
    for (const r of stageRows) {
      byStage[r.stage_used] = r.cnt;
    }

    return {
      total_interactions: Number(agg.total || 0),
      last_24h_interactions: Number(agg.last_24h || 0),
      unanswered_pending: Number(agg.unanswered || 0),
      helpful_yes: Number(agg.helpful_yes || 0),
      helpful_no: Number(agg.helpful_no || 0),
      avg_latency_ms: Math.round(Number(agg.avg_ms || 0)),
      by_stage: byStage,
    };
  }
}
