/**
 * @file backend/src/settings/bot-24x7-status.ts
 * @description อ่านสถานะการทำงานของระบบรันบอทอัตโนมัติ 24 ชั่วโมง (Supervisor)
 *   ใช้แสดงผลในหน้าแดชบอร์ดว่า Tunnel, Webhook และการเปิดอัตโนมัติเมื่อเปิดเครื่อง (Windows Startup) พร้อมทำงานหรือไม่
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** โครงสร้างข้อมูลสถานะการทำงานของระบบ 24/7 */
export interface RuntimeStatusPayload {
  /** ตัวควบคุม 24/7 กำลังทำงานอยู่หรือไม่ */
  supervisorActive: boolean;
  /** รหัส Process ID ของตัวควบคุม */
  supervisorPid: number | null;
  /** วันเวลาที่เริ่มทำงานล่าสุด */
  startedAt: string | null;
  /** โหมดเชื่อมต่ออินเทอร์เน็ตสาธารณะ (named / quick / manual) */
  tunnelMode: 'named' | 'quick' | 'manual';
  /** ลิงก์ HTTPS สาธารณะปัจจุบัน */
  publicUrl: string | null;
  /** ลิงก์ Webhook ที่ลงทะเบียนกับ LINE OA */
  webhookUrl: string | null;
  /** ตรวจสอบการเชื่อมต่อ Webhook ผ่านแล้วหรือไม่ */
  webhookVerified: boolean;
  /** เวลาที่ซิงค์ Webhook กับ LINE ล่าสุด */
  lastWebhookSyncAt: string | null;
  /** เวลาที่ตรวจสอบสุขภาพระบบล่าสุด */
  lastHealthCheckAt: string | null;
  /** จำนวนครั้งที่ระบบรีสตาร์ตบอทอัตโนมัติ */
  botRestarts: number;
  /** จำนวนครั้งที่ระบบรีสตาร์ต Tunnel อัตโนมัติ */
  tunnelRestarts: number;
  /** ติดตั้งสคริปต์เปิดอัตโนมัติเมื่อเปิดเครื่อง Windows แล้วหรือไม่ */
  autostartInstalled: boolean;
  /** ข้อความแจ้งข้อผิดพลาดล่าสุด (ถ้ามี) */
  lastError: string | null;
}

/** คืนพาธไฟล์ JSON ที่เก็บสถานะระบบ 24/7 */
export function getRuntimeStatusFilePath(): string {
  return path.resolve(process.cwd(), 'data', 'runtime-status.json');
}

/** ตรวจสอบว่ามีไฟล์สคริปต์เปิดบอทอัตโนมัติในโฟลเดอร์ Startup ของ Windows หรือไม่ */
export function isWindowsAutostartInstalled(): boolean {
  if (process.platform !== 'win32') return false;
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const vbsPath = path.join(
    appData,
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'KalasinHospitalLineBot24x7.vbs',
  );
  return fs.existsSync(vbsPath);
}

/** เช็คว่า Process ID (PID) นั้นยังคงทำงานอยู่จริงในระบบปฏิบัติการหรือไม่ */
function isPidAlive(pid: number | null | undefined): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** อ่านสถานะล่าสุดจากไฟล์ runtime-status.json พร้อมตรวจสอบความถูกต้องของ PID */
export function readRuntimeStatus(): RuntimeStatusPayload {
  const filePath = getRuntimeStatusFilePath();
  const autostartInstalled = isWindowsAutostartInstalled();

  if (!fs.existsSync(filePath)) {
    return {
      supervisorActive: false,
      supervisorPid: null,
      startedAt: null,
      tunnelMode: 'manual',
      publicUrl: process.env.PUBLIC_BASE_URL?.trim() || null,
      webhookUrl: process.env.PUBLIC_BASE_URL?.trim()
        ? `${process.env.PUBLIC_BASE_URL.trim().replace(/\/+$/, '')}/webhook/line`
        : null,
      webhookVerified: false,
      lastWebhookSyncAt: null,
      lastHealthCheckAt: null,
      botRestarts: 0,
      tunnelRestarts: 0,
      autostartInstalled,
      lastError: null,
    };
  }

  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<RuntimeStatusPayload>;
    const pid = typeof raw.supervisorPid === 'number' ? raw.supervisorPid : null;
    const alive = Boolean(raw.supervisorActive) && isPidAlive(pid);
    return {
      supervisorActive: alive,
      supervisorPid: alive ? pid : null,
      startedAt: raw.startedAt ?? null,
      tunnelMode: raw.tunnelMode ?? 'quick',
      publicUrl: raw.publicUrl ?? null,
      webhookUrl: raw.webhookUrl ?? null,
      webhookVerified: Boolean(raw.webhookVerified),
      lastWebhookSyncAt: raw.lastWebhookSyncAt ?? null,
      lastHealthCheckAt: raw.lastHealthCheckAt ?? null,
      botRestarts: Number(raw.botRestarts ?? 0),
      tunnelRestarts: Number(raw.tunnelRestarts ?? 0),
      autostartInstalled,
      lastError: raw.lastError ?? null,
    };
  } catch {
    return {
      supervisorActive: false,
      supervisorPid: null,
      startedAt: null,
      tunnelMode: 'manual',
      publicUrl: null,
      webhookUrl: null,
      webhookVerified: false,
      lastWebhookSyncAt: null,
      lastHealthCheckAt: null,
      botRestarts: 0,
      tunnelRestarts: 0,
      autostartInstalled,
      lastError: null,
    };
  }
}
