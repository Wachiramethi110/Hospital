/**
 * @file scripts/line-oa/check-line-connection.ts
 * @description สคริปต์ตรวจสอบความพร้อมการเชื่อมต่อ LINE OA และคีย์ Gemini API ในไฟล์ .env
 *   (คำสั่ง: npm run line:check)
 */

import { messagingApi } from '@line/bot-sdk';
import { loadEnv } from '../../backend/src/settings/env-config.js';

async function main(): Promise<void> {
  const env = loadEnv();
  console.log('=== ตรวจสอบความพร้อมการเชื่อมต่อ LINE OA (รพ.กาฬสินธุ์) ===\n');

  const hasSecret = env.LINE_CHANNEL_SECRET.trim().length > 0;
  const hasToken = env.LINE_CHANNEL_ACCESS_TOKEN.trim().length > 0;
  const hasGemini = env.GEMINI_API_KEY.trim().length > 0;

  console.log(`1. LINE_CHANNEL_SECRET       : ${hasSecret ? '✅ ตั้งค่าแล้ว' : '❌ ยังว่าง (กรุณาใส่ใน .env)'}`);
  console.log(`2. LINE_CHANNEL_ACCESS_TOKEN : ${hasToken ? '✅ ตั้งค่าแล้ว' : '❌ ยังว่าง (กรุณาใส่ใน .env)'}`);
  console.log(`3. GEMINI_API_KEY (เสริม AI) : ${hasGemini ? '✅ ตั้งค่าแล้ว' : 'ℹ️ ยังว่าง (ระบบทำงานโหมด Deterministic 100% ได้ปกติ)'}`);

  if (!hasSecret || !hasToken) {
    console.log('\n👉 กรุณาเปิดไฟล์ .env แล้ววาง Channel Secret และ Channel Access Token จาก LINE Developers Console จากนั้นรันคำสั่งนี้อีกครั้งครับ');
    process.exit(0);
  }

  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN.trim(),
  });

  try {
    const bot = await client.getBotInfo();
    console.log('\n✅ เชื่อมต่อ LINE Messaging API สำเร็จ!');
    console.log(`   ชื่อ LINE OA : ${bot.displayName}`);
    console.log(`   LINE Basic ID: ${bot.basicId}`);
    console.log(`   ลิงก์เพิ่มเพื่อน: https://line.me/R/ti/p/${encodeURIComponent(bot.basicId)}`);
  } catch (err) {
    console.error('\n❌ Token ไม่ถูกต้องหรือเชื่อมต่อ LINE API ไม่ได้:', err instanceof Error ? err.message : err);
    process.exit(1);
  }

  try {
    const webhook = await client.getWebhookEndpoint();
    console.log(`\n🌐 Webhook URL ปัจจุบัน: ${webhook.endpoint || '(ยังไม่ได้ตั้งค่า)'}`);
    console.log(`   สถานะ Use Webhook  : ${webhook.active ? '✅ เปิดใช้งานแล้ว' : '⚠️ ยังไม่ได้เปิด (กรุณาเปิด Use webhook ใน LINE Developers)'}`);
  } catch {
    console.log('\n🌐 ไม่สามารถอ่านค่า Webhook URL ได้ (ตรวจสอบใน LINE Developers Console)');
  }

  try {
    const defaultMenu = await client.getDefaultRichMenuId();
    console.log(`\n📱 Default Rich Menu  : ✅ ติดตั้งแล้ว (${defaultMenu.richMenuId})`);
  } catch {
    console.log('\n📱 Default Rich Menu  : ⚠️ ยังไม่ได้ติดตั้ง (รันคำสั่ง: npm run line:richmenu)');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
