import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface RuntimeStatusPayload {
  supervisorActive: boolean;
  supervisorPid: number | null;
  startedAt: string | null;
  tunnelMode: 'named' | 'quick' | 'manual';
  publicUrl: string | null;
  webhookUrl: string | null;
  webhookVerified: boolean;
  lastWebhookSyncAt: string | null;
  lastHealthCheckAt: string | null;
  botRestarts: number;
  tunnelRestarts: number;
  autostartInstalled: boolean;
  lastError: string | null;
}

export function getRuntimeStatusFilePath(): string {
  return path.resolve(process.cwd(), 'data', 'runtime-status.json');
}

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

function isPidAlive(pid: number | null | undefined): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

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
