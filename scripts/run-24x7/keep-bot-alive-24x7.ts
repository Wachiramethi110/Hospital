import { spawn, execSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { messagingApi } from '@line/bot-sdk';
import { loadEnv } from '../../backend/src/settings/env-config.js';
import {
  getRuntimeStatusFilePath,
  isWindowsAutostartInstalled,
  type RuntimeStatusPayload,
} from '../../backend/src/settings/bot-24x7-status.js';

/**
 * 24/7 Zero-Cost Self-Healing Supervisor for Kalasin Hospital LINE OA Bot.
 * - Keeps Fastify Bot Server (`dist/server.js`) alive 24/7 with auto-restart.
 * - Keeps Cloudflare HTTPS Tunnel (`cloudflared`) alive 24/7.
 * - Automatically detects new `trycloudflare.com` (or Named Tunnel) URLs,
 *   waits for QUIC readiness, and auto-updates + verifies LINE OA Webhook!
 */

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const PID_FILE = path.join(DATA_DIR, 'supervisor.pid');
const LOG_FILE = path.join(DATA_DIR, 'supervisor.log');

fs.mkdirSync(DATA_DIR, { recursive: true });

const env = loadEnv();
const PORT = env.PORT;
const PG_PORT = 5432;
const PG_BIN_DIR = 'C:\\Program Files\\PostgreSQL\\17\\bin';
const PG_DATA_DIR = path.join(DATA_DIR, 'postgres17');
const CF_METRICS_ADDR = '127.0.0.1:20249';
const NAMED_TUNNEL_TOKEN = (process.env.CLOUDFLARE_TUNNEL_TOKEN || '').trim();
const CONFIGURED_PUBLIC_URL = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

let shuttingDown = false;
let botProc: ChildProcess | null = null;
let pgProc: ChildProcess | null = null;
let tunnelProc: ChildProcess | null = null;
let tunnelHealthFailures = 0;
let webhookSyncFailures = 0;
let syncingWebhook = false;

const state: RuntimeStatusPayload = {
  supervisorActive: true,
  supervisorPid: process.pid,
  startedAt: new Date().toISOString(),
  tunnelMode: NAMED_TUNNEL_TOKEN ? 'named' : 'quick',
  publicUrl: CONFIGURED_PUBLIC_URL || null,
  webhookUrl: CONFIGURED_PUBLIC_URL ? `${CONFIGURED_PUBLIC_URL}/webhook/line` : null,
  webhookVerified: false,
  lastWebhookSyncAt: null,
  lastHealthCheckAt: null,
  botRestarts: 0,
  tunnelRestarts: 0,
  autostartInstalled: isWindowsAutostartInstalled(),
  lastError: null,
};

function log(msg: string): void {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) {
      fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
    }
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch {
    // ignore file logging error
  }
}

function saveStatus(): void {
  state.autostartInstalled = isWindowsAutostartInstalled();
  const statusFile = getRuntimeStatusFilePath();
  const tmp = `${statusFile}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, statusFile);
  } catch {
    // ignore transient write collision
  }
}

function resolveCloudflaredBin(): string | null {
  const candidates = [
    'cloudflared',
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ];
  for (const bin of candidates) {
    try {
      if (bin.includes('\\')) {
        if (fs.existsSync(bin)) return bin;
      } else {
        execSync(`${process.platform === 'win32' ? 'where' : 'which'} ${bin}`, {
          stdio: 'ignore',
        });
        return bin;
      }
    } catch {
      // try next
    }
  }
  return null;
}

function cleanupPreviousSupervisorAndPort(): void {
  if (fs.existsSync(PID_FILE)) {
    try {
      const oldPid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
      if (oldPid && oldPid !== process.pid) {
        try {
          process.kill(oldPid, 'SIGTERM');
          log(`Stopped previous supervisor PID ${oldPid}`);
        } catch {
          // already stopped
        }
      }
    } catch {
      // ignore
    }
  }

  if (process.platform === 'win32') {
    for (const targetPort of [PORT, 20249]) {
      try {
        const netstat = execSync(`netstat -ano | findstr :${targetPort}`, { encoding: 'utf8' });
        for (const line of netstat.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed.includes('LISTENING')) continue;
          const parts = trimmed.split(/\s+/);
          const pid = Number(parts[parts.length - 1]);
          if (pid && pid !== process.pid) {
            try {
              process.kill(pid, 'SIGTERM');
              log(`Freed port ${targetPort} from previous process PID ${pid}`);
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // no process listening on port
      }
    }
  }

  fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
}

function ensureBuilt(): void {
  const serverEntry = path.resolve(ROOT_DIR, 'backend', 'dist', 'start-server.js');
  if (!fs.existsSync(serverEntry)) {
    log('backend/dist/start-server.js not found — building project...');
    execSync('npm run build', { cwd: ROOT_DIR, stdio: 'inherit' });
  }
}

async function checkUrlOk(url: string, timeoutMs = 6000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function isTcpPortListening(port: number): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8' });
    return out.split(/\r?\n/).some((l) => l.includes('LISTENING'));
  } catch {
    return false;
  }
}

function startPostgresIfAvailable(): void {
  if (shuttingDown) return;
  const postgresExe = path.join(PG_BIN_DIR, 'postgres.exe');
  const pgConf = path.join(PG_DATA_DIR, 'postgresql.conf');
  if (!fs.existsSync(postgresExe) || !fs.existsSync(pgConf)) return;
  if (isTcpPortListening(PG_PORT)) {
    log(`PostgreSQL 17 is already listening on localhost:${PG_PORT}`);
    return;
  }

  // Remove stale postmaster.pid if previous hard reboot left one behind
  const pidLock = path.join(PG_DATA_DIR, 'postmaster.pid');
  if (fs.existsSync(pidLock) && !isTcpPortListening(PG_PORT)) {
    try {
      fs.unlinkSync(pidLock);
    } catch {
      // ignore
    }
  }

  log(`Starting PostgreSQL 17 Server on localhost:${PG_PORT} (${PG_DATA_DIR})...`);
  const child = spawn(postgresExe, ['-D', PG_DATA_DIR, '-p', String(PG_PORT), '-h', 'localhost'], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  pgProc = child;

  child.on('exit', (code, signal) => {
    pgProc = null;
    if (shuttingDown) return;
    log(`PostgreSQL 17 exited (code=${code}, signal=${signal}). Restarting in 4s...`);
    setTimeout(() => startPostgresIfAvailable(), 4000);
  });
}

function startBotServer(isRestart = false): void {
  if (shuttingDown) return;
  if (isRestart) {
    state.botRestarts += 1;
    saveStatus();
  }

  const serverEntry = path.resolve(ROOT_DIR, 'backend', 'dist', 'start-server.js');
  log(`Starting Bot Server (${serverEntry}) on port ${PORT}...`);

  const child = spawn(process.execPath, ['--no-warnings', serverEntry], {
    cwd: ROOT_DIR,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  botProc = child;

  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8').trim();
    if (text && text.includes('ready at')) log(`[BOT] ${text}`);
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8').trim();
    if (text) log(`[BOT:ERR] ${text}`);
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    log(`Bot Server exited (code=${code}, signal=${signal}). Restarting in 2s...`);
    botProc = null;
    setTimeout(() => startBotServer(true), 2000);
  });
}

async function syncLineWebhookWithRetry(publicBaseUrl: string): Promise<void> {
  if (syncingWebhook || shuttingDown) return;
  syncingWebhook = true;

  const cleanBase = publicBaseUrl.replace(/\/+$/, '');
  const webhookEndpoint = `${cleanBase}/webhook/line`;
  state.publicUrl = cleanBase;
  state.webhookUrl = webhookEndpoint;
  state.webhookVerified = false;
  saveStatus();

  try {
    for (let attempt = 1; attempt <= 6; attempt++) {
      if (shuttingDown) return;
      const edgeReady = await checkUrlOk(`http://${CF_METRICS_ADDR}/ready`, 2500);
      if (edgeReady) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    await new Promise((r) => setTimeout(r, 2000));

    const freshEnv = loadEnv();
    const token = freshEnv.LINE_CHANNEL_ACCESS_TOKEN.trim();
    if (!token) {
      log('LINE_CHANNEL_ACCESS_TOKEN is empty; skipping automatic LINE webhook sync.');
      return;
    }

    const client = new messagingApi.MessagingApiClient({ channelAccessToken: token });
    log(`Auto-updating LINE Webhook URL -> ${webhookEndpoint}`);

    for (let i = 1; i <= 6; i++) {
      if (shuttingDown) return;
      try {
        await client.setWebhookEndpoint({ endpoint: webhookEndpoint });
        const verifyRes = await client.testWebhookEndpoint({ endpoint: webhookEndpoint });
        if (verifyRes.success) {
          state.webhookVerified = true;
          state.lastWebhookSyncAt = new Date().toISOString();
          state.lastError = null;
          tunnelHealthFailures = 0;
          webhookSyncFailures = 0;
          saveStatus();
          log(`✅ LINE Webhook auto-synced & verified (200 OK): ${webhookEndpoint}`);
          return;
        }
        state.lastError = `LINE verify returned ${verifyRes.reason || verifyRes.statusCode}`;
      } catch (err) {
        state.lastError = err instanceof Error ? err.message : String(err);
      }
      await new Promise((r) => setTimeout(r, 4000));
    }

    webhookSyncFailures += 1;
    saveStatus();
    log(`WARN: Webhook saved, waiting for DNS propagation (${webhookSyncFailures}/6): ${state.lastError}`);
    if (webhookSyncFailures >= 6 && !NAMED_TUNNEL_TOKEN && tunnelProc) {
      webhookSyncFailures = 0;
      state.publicUrl = null;
      log('Quick Tunnel DNS failed to propagate after 6 cycles — rotating Cloudflare Quick Tunnel...');
      try {
        tunnelProc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    saveStatus();
    log(`ERROR syncing LINE webhook: ${state.lastError}`);
  } finally {
    syncingWebhook = false;
  }
}

async function fetchQuickTunnelUrl(): Promise<string | null> {
  try {
    const res = await fetch(`http://${CF_METRICS_ADDR}/quicktunnel`);
    if (!res.ok) return null;
    const data = (await res.json()) as { hostname?: string };
    if (data?.hostname && data.hostname.includes('trycloudflare.com')) {
      return `https://${data.hostname.replace(/^https?:\/\//, '')}`;
    }
  } catch {
    // metrics server not ready yet
  }
  return null;
}

function startCloudflareTunnel(isRestart = false): void {
  if (shuttingDown) return;
  const bin = resolveCloudflaredBin();
  if (!bin) {
    state.tunnelMode = 'manual';
    state.lastError = 'ไม่พบโปรแกรม cloudflared ในเครื่อง (รันเฉพาะ Localhost:3000)';
    saveStatus();
    log(`WARN: ${state.lastError}`);
    return;
  }

  if (isRestart) {
    state.tunnelRestarts += 1;
    saveStatus();
  }

  const args = NAMED_TUNNEL_TOKEN
    ? ['tunnel', '--metrics', CF_METRICS_ADDR, '--no-autoupdate', 'run', '--token', NAMED_TUNNEL_TOKEN]
    : ['tunnel', '--metrics', CF_METRICS_ADDR, '--url', `http://localhost:${PORT}`, '--no-autoupdate'];

  log(`Starting Cloudflare Tunnel (${NAMED_TUNNEL_TOKEN ? 'Named Tunnel' : 'Free Quick Tunnel'})...`);
  const child = spawn(bin, args, {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  tunnelProc = child;

  const handleOutput = (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    const match = /https:\/\/[a-z0-9.-]+\.trycloudflare\.com/i.exec(text);
    if (match && match[0] && match[0] !== state.publicUrl) {
      const detectedUrl = match[0];
      log(`Detected new Cloudflare Quick Tunnel URL: ${detectedUrl}`);
      void syncLineWebhookWithRetry(detectedUrl);
    }
  };

  child.stdout?.on('data', handleOutput);
  child.stderr?.on('data', handleOutput);

  if (NAMED_TUNNEL_TOKEN && CONFIGURED_PUBLIC_URL) {
    setTimeout(() => {
      void syncLineWebhookWithRetry(CONFIGURED_PUBLIC_URL);
    }, 5000);
  }

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    log(`Cloudflare Tunnel exited (code=${code}, signal=${signal}). Restarting in 4s...`);
    tunnelProc = null;
    setTimeout(() => startCloudflareTunnel(true), 4000);
  });
}

async function runHealthWatchdog(): Promise<void> {
  if (shuttingDown) return;
  state.lastHealthCheckAt = new Date().toISOString();

  const localOk = await checkUrlOk(`http://127.0.0.1:${PORT}/health`, 5000);
  if (!localOk && botProc) {
    log('Watchdog: Local Bot Server /health failed! Restarting Bot Server...');
    try {
      botProc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }

  if (tunnelProc) {
    const edgeOk = await checkUrlOk(`http://${CF_METRICS_ADDR}/ready`, 4000);
    if (!edgeOk) {
      tunnelHealthFailures += 1;
      log(`Watchdog: cloudflared edge /ready check failed (${tunnelHealthFailures}/2)`);
      if (tunnelHealthFailures >= 2) {
        tunnelHealthFailures = 0;
        log('Watchdog: cloudflared edge disconnected twice — restarting tunnel & auto-syncing LINE webhook...');
        try {
          tunnelProc.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    } else {
      tunnelHealthFailures = 0;
      if (!state.publicUrl && !NAMED_TUNNEL_TOKEN) {
        const discovered = await fetchQuickTunnelUrl();
        if (discovered) {
          log(`Discovered Quick Tunnel URL via metrics API: ${discovered}`);
          void syncLineWebhookWithRetry(discovered);
        }
      } else if (state.publicUrl && !state.webhookVerified && !syncingWebhook) {
        void syncLineWebhookWithRetry(state.publicUrl);
      }
    }
  }

  saveStatus();
}

function gracefulShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`Received ${signal} — shutting down 24/7 supervisor cleanly...`);

  state.supervisorActive = false;
  state.supervisorPid = null;
  saveStatus();

  try {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  } catch {
    // ignore
  }

  if (tunnelProc) {
    try {
      tunnelProc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  if (botProc) {
    try {
      botProc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  if (pgProc) {
    try {
      pgProc.kill('SIGINT');
    } catch {
      // ignore
    }
  }

  setTimeout(() => process.exit(0), 800);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

function isPidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  // Idempotent Watchdog Mode (--ensure): if supervisor & /health are already healthy, exit silently
  if (process.argv.includes('--ensure')) {
    let existingAlive = false;
    if (fs.existsSync(PID_FILE)) {
      const existingPid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
      existingAlive = isPidAlive(existingPid);
    }
    if (existingAlive && (await checkUrlOk(`http://127.0.0.1:${PORT}/health`, 2500))) {
      process.exit(0);
    }
  }

  log('=== Kalasin Hospital LINE Bot 24/7 Free Self-Healing Supervisor Starting ===');
  cleanupPreviousSupervisorAndPort();
  ensureBuilt();
  saveStatus();

  startPostgresIfAvailable();
  startBotServer(false);

  for (let i = 0; i < 12; i++) {
    if (await checkUrlOk(`http://127.0.0.1:${PORT}/health`, 1500)) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  startCloudflareTunnel(false);

  const timer = setInterval(() => {
    void runHealthWatchdog();
  }, 45_000);
  timer.unref();
}

main().catch((err) => {
  log(`FATAL supervisor error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
