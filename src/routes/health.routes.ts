import type { FastifyInstance } from 'fastify';
import type { DatabaseContext } from '../db/index.js';
import type { AiResponder } from '../domain/ai/gemini.service.js';
import { toBangkokDateTime } from '../domain/time/bangkok-clock.js';
import type { LineReplySender } from '../line/line.client.js';

export function registerHealthRoutes(
  app: FastifyInstance,
  deps: {
    db: DatabaseContext;
    lineClient: LineReplySender;
    ai: AiResponder;
  },
): void {
  app.get('/health', async () => {
    const now = toBangkokDateTime();
    return {
      status: 'ok',
      service: 'kalasin-hospital-line-bot',
      bangkokTime: now.iso,
    };
  });

  app.get('/ready', async (_req, reply) => {
    const dbOk = deps.db.client.ping();
    const now = toBangkokDateTime();
    const statusCode = dbOk ? 200 : 503;

    return reply.code(statusCode).send({
      status: dbOk ? 'ready' : 'degraded',
      bangkokTime: now.iso,
      database: dbOk ? 'ok' : 'error',
      lineConfigured: deps.lineClient.isConfigured(),
      aiConfigured: deps.ai.isConfigured(),
      aiCircuitBreaker: deps.ai.getCircuitStatus(),
    });
  });
}
