/**
 * @file backend/src/start-server.ts
 * @description จุดเริ่มต้น (Entrypoint) สำหรับรัน HTTP Server ของ Backend
 *   พร้อมจัดการ Graceful Shutdown ปิดการเชื่อมต่อและบันทึก SQLite WAL อย่างปลอดภัย
 */

import { buildApp } from './create-server-app.js';

async function start(): Promise<void> {
  const { app, env, lineClient, ai, closeAll } = await buildApp();

  if (!lineClient.isConfigured()) {
    app.log.warn(
      'LINE_CHANNEL_SECRET / LINE_CHANNEL_ACCESS_TOKEN not configured — Admin Simulator works immediately; configure .env before connecting live LINE OA webhook.',
    );
  }
  if (!ai.isConfigured()) {
    app.log.info(
      'GEMINI_API_KEY not configured — running in 100% Deterministic + Thai Smart Search mode (Zero-AI).',
    );
  }

  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info(`Kalasin Hospital LINE Bot ready at http://localhost:${env.PORT}/admin/`);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down gracefully...');
    try {
      await closeAll();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
