import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { loadEnv, type AppEnv } from './config/env.js';
import { createDatabase, type DatabaseContext } from './db/index.js';
import { runDailyBackup } from './db/backup.js';
import { GeminiGroundedService, type AiResponder } from './domain/ai/gemini.service.js';
import { HybridBotEngine } from './domain/bot/hybrid.engine.js';
import { LineBotClient, type LineReplySender } from './line/line.client.js';
import { adminApiPlugin } from './routes/admin.routes.js';
import { registerHealthRoutes } from './routes/health.routes.js';
import { webhookPlugin } from './routes/webhook.routes.js';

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
  closeAll: () => Promise<void>;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltApp> {
  const env = options.env ?? loadEnv();
  const db = options.db ?? createDatabase(env.DB_PATH, true);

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
  });

  await app.register(fastifyCookie);

  // HTTP Security Headers (Defense-in-Depth, zero external dependencies)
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

  // Health & Readiness
  registerHealthRoutes(app, { db, lineClient, ai });

  // LINE Webhook (isolated plugin with raw body parser)
  await app.register(webhookPlugin, { db, engine, lineClient });

  // Admin REST API
  await app.register(adminApiPlugin, { env, db, engine, ai, lineClient });

  // Next.js 15 Static Export Admin UI with Immutable Chunk Caching
  const nextOutDir = path.resolve(process.cwd(), 'web', 'out');
  const bundledAdminDir = path.join(__dirname, 'public', 'admin');
  const adminPublicDir = fs.existsSync(path.join(nextOutDir, 'index.html'))
    ? nextOutDir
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
      return '<!doctype html><html lang="th"><head><meta charset="utf-8"><title>Kalasin Hospital Admin</title></head><body><p>Run <code>npm run build</code> to generate the Next.js Admin UI.</p></body></html>';
    });
  }

  app.get('/', async (_req, reply) => reply.redirect('/admin/'));
  app.get('/admin', async (_req, reply) => reply.redirect('/admin/'));
  app.get('/favicon.ico', async (_req, reply) => {
    reply.type('image/svg+xml').header('Cache-Control', 'public, max-age=86400');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect width="32" height="32" rx="8" fill="#14b8a6"/><path d="M6 16h4l3-7 6 14 3-7h4" stroke="#09090b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  });

  // Periodic maintenance: dedup cleanup + PDPA retention + free daily backup (every 6 hours, unref'd)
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
      // ignore background cleanup error
    }
  };
  runMaintenance();
  const pruneTimer = setInterval(runMaintenance, 6 * 3600 * 1000);
  pruneTimer.unref();

  const closeAll = async (): Promise<void> => {
    clearInterval(pruneTimer);
    await app.close();
    if (!options.db) {
      db.client.close();
    }
  };

  return { app, env, db, engine, ai, lineClient, closeAll };
}
