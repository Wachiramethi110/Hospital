/**
 * @file backend/src/api/api-shared-context.ts
 * @description โครงสร้าง Dependency Injection กลางสำหรับส่งให้ทุก Controller และ Route ในชั้น API
 */

import type { AppEnv } from '../settings/env-config.js';
import type { DatabaseContext } from '../database/index.js';
import type { PostgresAdminsSync } from '../database/postgres-admins-sync.js';
import type { AiResponder } from '../chatbot/ai-assistant/gemini-ai-helper.js';
import type { HybridBotEngine } from '../chatbot/chatbot-main-brain.js';
import type { LineReplySender } from '../line-messaging/line-api-sender.js';
import type { WebhookConcurrencyPool } from '../line-messaging/webhook-concurrency-pool.js';

export interface ApiContext {
  env: AppEnv;
  db: DatabaseContext;
  pgAdminsSync?: PostgresAdminsSync;
  engine: HybridBotEngine;
  ai: AiResponder;
  lineClient: LineReplySender;
  webhookPool: WebhookConcurrencyPool;
}
