/**
 * @file scripts/line-oa/update-line-webhook.ts
 * @description สคริปต์ตั้งค่า URL ของ Webhook และสั่ง LINE ทดสอบการเชื่อมต่ออัตโนมัติ
 *   (คำสั่ง: npm run line:webhook -- https://<โดเมน>/webhook/line)
 */

import { messagingApi } from '@line/bot-sdk';
import { loadEnv } from '../../backend/src/settings/env-config.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const endpoint = process.argv[2]?.trim();
  if (!endpoint || !endpoint.startsWith('https://')) {
    console.error('Usage: npm run line:webhook -- https://<your-https-domain>/webhook/line');
    process.exit(1);
  }
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) {
    console.error('LINE_CHANNEL_ACCESS_TOKEN is missing in .env');
    process.exit(1);
  }

  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN.trim(),
  });

  console.log(`1/2 Setting LINE Webhook URL -> ${endpoint}`);
  await client.setWebhookEndpoint({ endpoint });
  console.log('    Webhook endpoint saved.');

  console.log('2/2 Running LINE official Webhook Verification test...');
  const testRes = await client.testWebhookEndpoint({ endpoint });
  console.log('    Verification Result:', JSON.stringify(testRes));

  if (!testRes.success) {
    console.error('Webhook verification failed:', testRes.reason, testRes.detail);
    process.exit(1);
  }
  console.log('\n✅ LINE Verified our HTTPS Webhook successfully!');
}

main().catch((err) => {
  console.error('Failed to set/test webhook:', err);
  process.exit(1);
});
