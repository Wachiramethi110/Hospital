import crypto from 'node:crypto';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { messagingApi } from '@line/bot-sdk';
import { buildApp, type BuiltApp } from '../../src/create-server-app.js';
import { loadEnv } from '../../src/settings/env-config.js';
import { createDatabase } from '../../src/database/index.js';
import type { LineReplySender } from '../../src/line-messaging/line-api-sender.js';
import { WebhookConcurrencyPool } from '../../src/line-messaging/webhook-concurrency-pool.js';

const SECRET = 'burst-test-secret';

function sign(body: string): string {
  return crypto.createHmac('sha256', SECRET).update(body, 'utf8').digest('base64');
}

describe('High-Concurrency Multi-Chat Burst Processing', () => {
  let built: BuiltApp;
  let repliedByToken: Map<string, messagingApi.Message[]>;

  beforeEach(async () => {
    repliedByToken = new Map();

    const mockLine: LineReplySender = {
      isConfigured: () => true,
      verifySignature: (raw, sig) =>
        crypto.createHmac('sha256', SECRET).update(raw).digest('base64') === sig,
      replyMessage: async (replyToken, messages) => {
        // จำลองหน่วงเครือข่าย LINE API จริงเล็กน้อย (5ms) เพื่อพิสูจน์ว่าทำงานแบบขนานจริง
        await new Promise((r) => setTimeout(r, 5));
        repliedByToken.set(replyToken, messages);
      },
      pushMessage: async () => {},
      getUserProfile: async (uid) => ({ displayName: `ผู้ป่วย-${uid}` }),
    };

    const env = loadEnv({
      NODE_ENV: 'test',
      DB_PATH: ':memory:',
      LINE_CHANNEL_SECRET: SECRET,
      LINE_CHANNEL_ACCESS_TOKEN: 'dummy-token',
      GEMINI_API_KEY: '',
    });

    built = await buildApp({
      env,
      db: createDatabase(':memory:', true),
      lineClient: mockLine,
      logger: false,
    });
  });

  afterEach(async () => {
    await built.closeAll();
    built.db.client.close();
  });

  it('handles 100 simultaneous LINE patient chats concurrently with 100% delivery and zero errors', async () => {
    const sampleQueries = [
      'ตอนนี้เปิดไหม',
      'คลินิกนอกเวลา SMC เปิดกี่โมง',
      'เจาะเลือดต้องงดอาหารกี่ชั่วโมง?',
      'สิทธิบัตรทองต่างจังหวัดมารักษาได้ไหม',
      'เจ็บหน้าอก หายใจไม่ออก',
    ];

    const startedAt = performance.now();
    const requests = Array.from({ length: 100 }, (_, i) => {
      const payload = JSON.stringify({
        events: [
          {
            type: 'message',
            webhookEventId: `evt-burst-${i}`,
            replyToken: `tok-burst-${i}`,
            source: { type: 'user', userId: `U-burst-user-${i}` },
            message: {
              type: 'text',
              id: `msg-${i}`,
              text: sampleQueries[i % sampleQueries.length],
            },
          },
        ],
      });

      return built.app.inject({
        method: 'POST',
        url: '/webhook/line',
        headers: {
          'content-type': 'application/json',
          'x-line-signature': sign(payload),
        },
        payload,
      });
    });

    const responses = await Promise.all(requests);
    const elapsedMs = Math.round(performance.now() - startedAt);

    expect(responses.every((r) => r.statusCode === 200)).toBe(true);
    expect(repliedByToken.size).toBe(100);
    expect(elapsedMs).toBeLessThan(3000);

    const poolStats = built.webhookPool.getStats();
    expect(poolStats.totalProcessed).toBe(100);
    expect(poolStats.totalErrors).toBe(0);
    expect(poolStats.peakConcurrency).toBeGreaterThan(1);

    // ตรวจสอบว่าห้องแชททั้ง 100 ห้องถูกบันทึกครบ และแสดงในรายการแชทสดได้
    const sessions = built.db.handover.listSessions(200);
    expect(sessions.length).toBe(100);
  });

  it('preserves strict FIFO ordering for rapid messages from the same user while parallelizing distinct users', async () => {
    const pool = new WebhookConcurrencyPool({ maxConcurrency: 8 });
    const sameUserOrder: number[] = [];
    let maxConcurrentDistinct = 0;
    let activeDistinct = 0;

    const jobs: Array<Promise<void>> = [];

    // ผู้ใช้คนเดิมส่งรัว 4 ข้อความติดกัน (ข้อความแรกใช้เวลานานกว่าข้อความหลัง แต่ต้องจบตามลำดับ 1 -> 2 -> 3 -> 4)
    for (let step = 1; step <= 4; step++) {
      jobs.push(
        pool.enqueue('U-same-patient', async () => {
          await new Promise((r) => setTimeout(r, (5 - step) * 8));
          sameUserOrder.push(step);
        }),
      );
    }

    // ผู้ใช้อื่น 12 คนส่งเข้ามาพร้อมกัน ต้องรันแบบขนานทันที
    for (let u = 0; u < 12; u++) {
      jobs.push(
        pool.enqueue(`U-other-${u}`, async () => {
          activeDistinct += 1;
          if (activeDistinct > maxConcurrentDistinct) maxConcurrentDistinct = activeDistinct;
          await new Promise((r) => setTimeout(r, 15));
          activeDistinct -= 1;
        }),
      );
    }

    await Promise.all(jobs);
    expect(sameUserOrder).toEqual([1, 2, 3, 4]);
    expect(maxConcurrentDistinct).toBeGreaterThanOrEqual(4);
    expect(pool.getStats().totalProcessed).toBe(16);
  });
});
