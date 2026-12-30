/**
 * @file backend/src/create-server-app.ts
 * @description โรงงานสร้างแอปพลิเคชัน Fastify (Application Factory):
 *   1. ประกอบฐานข้อมูล SQLite WAL, LINE SDK Client, Gemini Grounded AI และ 4-Stage Hybrid Engine
 *   2. ตั้งค่า HTTP Security Headers (CSP, X-Frame-Options, nosniff, Referrer-Policy)
 *   3. ลงทะเบียนเส้นทาง API ทั้งหมดผ่าน registerAllApiRoutes (/health, /webhook/line, /admin/api/*)
 *   4. เสิร์ฟหน้าเว็บ Next.js 15 Static Export (frontend/out) พร้อม Immutable Cache 1 ปี
 *   5. รันงานบำรุงรักษาอัตโนมัติทุก 6 ชม. (ล้างข้อมูลเก่าตาม PDPA + สำรอง JSON รายวัน + Optimize SQLite)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { registerAllApiRoutes } from './api/routes/index.js';
import { loadEnv, type AppEnv } from './settings/env-config.js';
import { runDailyBackup } from './database/daily-auto-backup.js';
import { createDatabase, type DatabaseContext } from './database/index.js';
import { PostgresAdminsSync } from './database/postgres-admins-sync.js';
import { GeminiGroundedService, type AiResponder } from './chatbot/ai-assistant/gemini-ai-helper.js';
import { HybridBotEngine } from './chatbot/chatbot-main-brain.js';
import { LineBotClient, type LineReplySender } from './line-messaging/line-api-sender.js';
import { WebhookConcurrencyPool } from './line-messaging/webhook-concurrency-pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface BuildAppOptions {
  env?: AppEnv;
  db?: DatabaseContext;
  lineClient?: LineReplySender;
  ai?: AiResponder;
  logger?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  env: AppEnv;
  db: DatabaseContext;
  engine: HybridBotEngine;
  ai: AiResponder;
  lineClient: LineReplySender;
  webhookPool: WebhookConcurrencyPool;
  closeAll: () => Promise<void>;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltApp> {
  // 1. โหลดการตั้งค่า เชื่อมต่อฐานข้อมูลหลัก และเตรียมบัญชี Admin + Superadmin ในตาราง admins
  const env = options.env ?? loadEnv();
  const db = options.db ?? createDatabase(env.DB_PATH, true);
  db.admins.ensureDefaultAdmin(env.ADMIN_USERNAME, env.ADMIN_PASSWORD);
  db.admins.ensureDefaultSuperadmin(env.SUPERADMIN_USERNAME, env.SUPERADMIN_PASSWORD);

  const pgAdminsSync = new PostgresAdminsSync({
    enabled: env.NODE_ENV !== 'test' && env.DB_PATH !== ':memory:',
  });
  const pulledFromPg = await pgAdminsSync.pullFromPostgresToSqlite(db.admins);
  const createdSuperAfterPull = db.admins.ensureDefaultSuperadmin(
    env.SUPERADMIN_USERNAME,
    env.SUPERADMIN_PASSWORD,
  );
  if (pulledFromPg && createdSuperAfterPull) {
    await pgAdminsSync.pushAllFromSqliteToPostgres(db.admins);
  }

  const lineClient =
    options.lineClient ??
    new LineBotClient(env.LINE_CHANNEL_SECRET, env.LINE_CHANNEL_ACCESS_TOKEN);

  const ai =
    options.ai ??
    new GeminiGroundedService({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL,
      enabled: env.AI_ENABLED,
      timeoutMs: env.AI_TIMEOUT_MS,
    });

  const engine = new HybridBotEngine(db, ai, {
    rateLimitPerMin: env.RATE_LIMIT_MAX_PER_MIN,
  });

  // คิวประมวลผลแชทขนานสูงสุด 32 ช่องทางพร้อมกัน (ล็อกลำดับเฉพาะผู้ใช้คนเดียวกัน)
  const webhookPool = new WebhookConcurrencyPool({
    maxConcurrency: 32,
    maxQueueSize: 5000,
  });

  // 2. สร้างอินสแตนซ์ Fastify พร้อมปกปิดข้อมูล Cookie/Token ใน Log และปรับแต่ง Keep-Alive รองรับโหลดสูง
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.LOG_LEVEL,
            redact: ['req.headers.cookie', 'req.headers.authorization'],
          },
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
    keepAliveTimeout: 65_000,
  });

  await app.register(fastifyCookie);

  // 3. Defense-in-Depth HTTP Security Headers
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' https://profile.line-scdn.net https://sprofile.line-scdn.net data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    );
    return payload;
  });

  // 4. ลงทะเบียน API Routes ทั้งหมด (Health + LINE Webhook + Admin REST API)
  await registerAllApiRoutes(app, { env, db, pgAdminsSync, engine, ai, lineClient, webhookPool });

  // 5. เสิร์ฟหน้าเว็บ Next.js 15 Static Export จาก frontend/out (หรือ backend/dist/public/admin บน Docker)
  const frontendOutDir = path.resolve(process.cwd(), 'frontend', 'out');
  const bundledAdminDir = path.join(__dirname, 'public', 'admin');
  const adminPublicDir = fs.existsSync(path.join(frontendOutDir, 'index.html'))
    ? frontendOutDir
    : fs.existsSync(path.join(bundledAdminDir, 'index.html'))
      ? bundledAdminDir
      : null;

  if (adminPublicDir) {
    await app.register(fastifyStatic, {
      root: adminPublicDir,
      prefix: '/admin/',
      index: 'index.html',
      cacheControl: false,
      setHeaders(res, filePath) {
        const normalized = filePath.replace(/\\/g, '/');
        if (normalized.includes('/_next/static/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (normalized.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    });
  } else {
    app.get('/admin/', async (_req, reply) => {
      reply.type('text/html; charset=utf-8');
      return '<!doctype html><html lang="th"><head><meta charset="utf-8"><title>Kalasin Hospital Admin</title></head><body><p>Run <code>npm run build</code> to generate the Next.js Frontend.</p></body></html>';
    });
  }

  app.get('/', async (_req, reply) => reply.redirect('/admin/'));
  app.get('/admin', async (_req, reply) => reply.redirect('/admin/'));
  app.get('/favicon.ico', async (_req, reply) => {
    reply.type('image/svg+xml').header('Cache-Control', 'public, max-age=86400');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect width="32" height="32" rx="8" fill="#14b8a6"/><path d="M6 16h4l3-7 6 14 3-7h4" stroke="#09090b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  });

  // 6. ระบบดูแลรักษาฐานข้อมูลอัตโนมัติทุก 6 ชั่วโมง (PDPA Retention + Daily Backup + SQLite Optimize)
  const runMaintenance = () => {
    try {
      db.analytics.pruneOldProcessedEvents(48);
      db.analytics.pruneOldInteractionLogs(env.CHAT_RETENTION_DAYS);
      db.handover.pruneOldChats(env.CHAT_RETENTION_DAYS);
      if (env.DB_PATH !== ':memory:' && env.NODE_ENV !== 'test') {
        runDailyBackup(db, { retentionDays: env.BACKUP_RETENTION_DAYS });
        db.client.optimize();
      }
    } catch {
      // ไม่ให้กระทบการทำงานหลักของเซิร์ฟเวอร์
    }
  };
  runMaintenance();
  const pruneTimer = setInterval(runMaintenance, 6 * 3600 * 1000);
  pruneTimer.unref();

  const closeAll = async (): Promise<void> => {
    clearInterval(pruneTimer);
    await webhookPool.drain(5000);
    await app.close();
    await pgAdminsSync.close();
    if (!options.db) {
      db.client.close();
    }
  };

  return { app, env, db, engine, ai, lineClient, webhookPool, closeAll };
}
