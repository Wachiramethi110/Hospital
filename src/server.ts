import { buildApp } from './app.js';

async function start(): Promise<void> {
  const built = await buildApp();
  const { app, env, lineClient, ai, closeAll } = built;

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
