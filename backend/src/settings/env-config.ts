/**
 * @file backend/src/settings/env-config.ts
 * @description โหลดและตรวจสอบค่าการตั้งค่าจากไฟล์ .env (Environment Variables)
 *   ด้วย Zod เพื่อให้มั่นใจว่าระบบมีค่าที่จำเป็นครบถ้วนและปลอดภัยก่อนเริ่มทำงาน
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';

/**
 * อ่านไฟล์ .env แบบน้ำหนักเบา โดยจะไม่เขียนทับค่าที่ตั้งไว้แล้วใน process.env
 */
export function loadDotEnv(envFilePath = path.resolve(process.cwd(), '.env')): void {
  if (!fs.existsSync(envFilePath)) return;
  const content = fs.readFileSync(envFilePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/** แปลงค่าข้อความใน .env เช่น "true", "1", "yes", "on" ให้เป็น boolean */
const boolFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return ['1', 'true', 'yes', 'on'].includes(val.trim().toLowerCase());
  });

/** กฎตรวจสอบค่าคอนฟิกทั้งหมดของเซิร์ฟเวอร์ LINE OA และหน้าจัดการ */
const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DB_PATH: z.string().min(1).default('./data/hospital.sqlite'),

  // คีย์เชื่อมต่อ LINE Messaging API
  LINE_CHANNEL_SECRET: z.string().default(''),
  LINE_CHANNEL_ACCESS_TOKEN: z.string().default(''),

  // คีย์เชื่อมต่อ Google Gemini AI (รองรับสลับโมเดลอัตโนมัติ)
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  AI_ENABLED: boolFromEnv.default(true),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(15000).default(6000),

  // บัญชีผู้ดูแลระบบสำหรับเข้าหน้า /admin/ (แยกสิทธิ์ Superadmin คุมระบบ กับ Admin พนักงานทั่วไป)
  SUPERADMIN_USERNAME: z.string().min(1).default('Superadmin'),
  SUPERADMIN_PASSWORD: z.string().min(4).default('Super@2569'),
  ADMIN_USERNAME: z.string().min(1).default('admin'),
  ADMIN_PASSWORD: z.string().min(4).default('kalasin-admin-change-me'),
  SESSION_SECRET: z
    .string()
    .default(() => crypto.randomBytes(32).toString('hex')),

  // การป้องกันสแปมและอายุการเก็บข้อมูลตามหลัก PDPA
  RATE_LIMIT_MAX_PER_MIN: z.coerce.number().int().min(1).max(300).default(20),
  CHAT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(90).default(14),
});

export type AppEnv = z.infer<typeof envSchema>;

/** โหลดไฟล์ .env และตรวจสอบความถูกต้อง คืนค่าเป็น Object พร้อมใช้งาน */
export function loadEnv(overrides?: Partial<Record<string, string>>): AppEnv {
  if (!overrides) {
    loadDotEnv();
  }
  const source = {
    ...process.env,
    ...(overrides ?? {}),
  };
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}
