import crypto from 'node:crypto';
import type { SqliteClient } from '../client.js';
import type { InteractionLogRecord, PipelineStage } from '../types.js';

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
      .prepare('INSERT OR IGNORE INTO processed_events (event_id, received_at) VALUES (?, ?)')
      .run(eventId, nowIso);
    return Number(res.changes) > 0;
  }

  public pruneOldProcessedEvents(olderThanHours = 48): number {
    const cutoff = new Date(Date.now() - olderThanHours * 3600 * 1000).toISOString();
    const res = this.client.db
      .prepare('DELETE FROM processed_events WHERE received_at < ?')
      .run(cutoff);
    return Number(res.changes);
  }

  public pruneOldInteractionLogs(olderThanDays = 30): number {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000).toISOString();
    const res = this.client.db
      .prepare('DELETE FROM interaction_logs WHERE created_at < ?')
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
    // Truncate long queries to avoid excessive log storage
    const safeQuery = input.queryText.trim().slice(0, 500);
    const res = this.client.db
      .prepare(
        `INSERT INTO interaction_logs (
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
    return Number(res.lastInsertRowid);
  }

  public recordFeedback(logId: number, helpful: boolean): boolean {
    const res = this.client.db
      .prepare('UPDATE interaction_logs SET helpful = ? WHERE id = ?')
      .run(helpful ? 1 : 0, logId);
    return Number(res.changes) > 0;
  }

  public listUnanswered(limit = 50): InteractionLogRecord[] {
    const rows = this.client.db
      .prepare(
        `SELECT * FROM interaction_logs
         WHERE is_unanswered = 1 AND resolved_faq_id IS NULL
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(limit) as unknown as RawInteractionRow[];
    return rows.map(mapLog);
  }

  public markUnansweredResolved(logId: number, faqId: number): boolean {
    const res = this.client.db
      .prepare('UPDATE interaction_logs SET resolved_faq_id = ? WHERE id = ?')
      .run(faqId, logId);
    return Number(res.changes) > 0;
  }

  public dismissUnanswered(logId: number): boolean {
    const res = this.client.db
      .prepare('UPDATE interaction_logs SET is_unanswered = 0 WHERE id = ?')
      .run(logId);
    return Number(res.changes) > 0;
  }

  public listRecentLogs(limit = 30): InteractionLogRecord[] {
    const rows = this.client.db
      .prepare('SELECT * FROM interaction_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as RawInteractionRow[];
    return rows.map(mapLog);
  }

  public getOverview(): AnalyticsOverview {
    const total = (
      this.client.db.prepare('SELECT COUNT(*) AS cnt FROM interaction_logs').get() as {
        cnt: number;
      }
    ).cnt;

    const cutoff24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const last24h = (
      this.client.db
        .prepare('SELECT COUNT(*) AS cnt FROM interaction_logs WHERE created_at >= ?')
        .get(cutoff24h) as { cnt: number }
    ).cnt;

    const unanswered = (
      this.client.db
        .prepare(
          'SELECT COUNT(*) AS cnt FROM interaction_logs WHERE is_unanswered = 1 AND resolved_faq_id IS NULL',
        )
        .get() as { cnt: number }
    ).cnt;

    const helpfulYes = (
      this.client.db
        .prepare('SELECT COUNT(*) AS cnt FROM interaction_logs WHERE helpful = 1')
        .get() as { cnt: number }
    ).cnt;

    const helpfulNo = (
      this.client.db
        .prepare('SELECT COUNT(*) AS cnt FROM interaction_logs WHERE helpful = 0')
        .get() as { cnt: number }
    ).cnt;

    const avgRow = this.client.db
      .prepare('SELECT COALESCE(AVG(latency_ms), 0) AS avg_ms FROM interaction_logs')
      .get() as { avg_ms: number };

    const stageRows = this.client.db
      .prepare('SELECT stage_used, COUNT(*) AS cnt FROM interaction_logs GROUP BY stage_used')
      .all() as unknown as Array<{ stage_used: string; cnt: number }>;

    const byStage: Record<string, number> = {};
    for (const r of stageRows) {
      byStage[r.stage_used] = r.cnt;
    }

    return {
      total_interactions: total,
      last_24h_interactions: last24h,
      unanswered_pending: unanswered,
      helpful_yes: helpfulYes,
      helpful_no: helpfulNo,
      avg_latency_ms: Math.round(avgRow.avg_ms),
      by_stage: byStage,
    };
  }
}
