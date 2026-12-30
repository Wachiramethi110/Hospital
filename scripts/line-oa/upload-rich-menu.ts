/**
 * @file scripts/line-oa/upload-rich-menu.ts
 * @description สคริปต์สร้างและอัปโหลดเมนู 6 ช่อง (Rich Menu) ขึ้น LINE Official Account
 *   (คำสั่ง: npm run line:richmenu)
 */

import fs from 'node:fs';
import path from 'node:path';
import { messagingApi } from '@line/bot-sdk';
import { loadEnv } from '../../backend/src/settings/env-config.js';
import { KALASIN_RICH_MENU_CONFIG } from '../../backend/src/line-messaging/rich-menu-6-buttons.js';

async function main(): Promise<void> {
  const env = loadEnv();
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) {
    console.error('Error: LINE_CHANNEL_ACCESS_TOKEN is not configured in .env');
    process.exit(1);
  }

  const imgArgIdx = process.argv.indexOf('--image');
  const defaultImagePath = path.resolve(process.cwd(), 'assets', 'richmenu-kalasin.jpg');
  const imagePath =
    imgArgIdx >= 0 && process.argv[imgArgIdx + 1]
      ? path.resolve(process.cwd(), process.argv[imgArgIdx + 1]!)
      : defaultImagePath;

  if (!fs.existsSync(imagePath)) {
    console.error(
      `Rich Menu image not found at: ${imagePath}\n` +
        'Usage: npm run line:richmenu -- --image ./assets/richmenu-kalasin.jpg',
    );
    process.exit(1);
  }

  const stat = fs.statSync(imagePath);
  if (stat.size > 1_048_576) {
    console.error(
      `Error: Rich Menu image is ${(stat.size / 1024).toFixed(1)} KB (LINE limit is 1024 KB / 1 MB).`,
    );
    process.exit(1);
  }

  const client = new messagingApi.MessagingApiClient({
    channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN,
  });
  const blobClient = new messagingApi.MessagingApiBlobClient({
    channelAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN,
  });

  console.log('1/3 Creating Rich Menu definition...');
  const created = await client.createRichMenu(KALASIN_RICH_MENU_CONFIG);
  const richMenuId = created.richMenuId;
  console.log(`    Created richMenuId: ${richMenuId}`);

  console.log('2/3 Uploading Rich Menu image...');
  const ext = path.extname(imagePath).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
  const fileBuffer = fs.readFileSync(imagePath);
  const blob = new Blob([fileBuffer], { type: mime });
  await blobClient.setRichMenuImage(richMenuId, blob);
  console.log('    Image uploaded.');

  console.log('3/3 Setting as default Rich Menu for all users...');
  await client.setDefaultRichMenu(richMenuId);

  try {
    const existing = await client.getRichMenuList();
    for (const old of existing.richmenus) {
      if (old.richMenuId !== richMenuId) {
        await client.deleteRichMenu(old.richMenuId);
        console.log(`    Cleaned up old richMenuId: ${old.richMenuId}`);
      }
    }
  } catch {
    // non-fatal cleanup error
  }

  console.log('Done! Kalasin Hospital Rich Menu is now live.');
}

main().catch((err) => {
  console.error('Failed to setup Rich Menu:', err);
  process.exit(1);
});
