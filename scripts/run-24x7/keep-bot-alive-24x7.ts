/**
 * @file scripts/run-24x7/keep-bot-alive-24x7.ts
 * @description ตัวควบคุมให้แชทบอทโรงพยาบาลกาฬสินธุ์รันอัตโนมัติ 24 ชั่วโมง (ฟรี 100% แบบซ่อมตัวเองได้หลายชั้น):
 *   1. ดูแลฐานข้อมูล PostgreSQL 17 (พอร์ต 5432) และเซิร์ฟเวอร์บอท (พอร์ต 3000) ให้พร้อมทำงานตลอดเวลา
 *   2. ระบบอุโมงค์ HTTPS สาธารณะฟรีแบบสลับค่ายอัตโนมัติ (Multi-Provider Auto-Failover):
 *      - ค่ายที่ 1: Cloudflare Tunnel (cloudflared --protocol http2)
 *      - ค่ายที่ 2: Serveo Persistent SSH HTTPS Tunnel (ใช้กุญแจถาวร data/tunnel_ed25519 ได้ลิงก์คงที่และ DNS ทันที)
 *      - ค่ายที่ 3: localhost.run SSH HTTPS Tunnel (สำรองอัตโนมัติ)
 *   3. ตรวจสอบทั้ง DNS และ HTTPS /health จริงจากอินเทอร์เน็ตภายนอกทุก 30 วินาที (ช่วยอุ่นท่อให้ตอบ LINE ไวขึ้น)
 *   4. อัปเดตและกด Verify LINE OA Webhook ให้อัตโนมัติทันทีทุกครั้งที่ลิงก์เปลี่ยน
 */

import { spawn, execSync, type ChildProcess } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { messagingApi } from '@line/bot-sdk';
import { loadEnv } from '../../backend/src/settings/env-config.js';
import {
  getRuntimeStatusFilePath,
  isWindowsAutostartInstalled,
  type RuntimeStatusPayload,
} from '../../backend/src/settings/bot-24x7-status.js';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const PID_FILE = path.join(DATA_DIR, 'supervisor.pid');
const LOG_FILE = path.join(DATA_DIR, 'supervisor.log');
const SSH_KEY_FILE = path.join(DATA_DIR, 'tunnel_ed25519');

fs.mkdirSync(DATA_DIR, { recursive: true });

const env = loadEnv();
const PORT = env.PORT;
const PG_PORT = 5432;
const PG_BIN_DIR = 'C:\\Program Files\\PostgreSQL\\17\\bin';
const PG_DATA_DIR = path.join(DATA_DIR, 'postgres17');
const CF_METRICS_ADDR = '127.0.0.1:20249';
const NAMED_TUNNEL_TOKEN = (process.env.CLOUDFLARE_TUNNEL_TOKEN || '').trim();
const CONFIGURED_PUBLIC_URL = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

type FreeTunnelProvider = 'cloudflare' | 'serveo' | 'localhost-run';

let shuttingDown = false;
let botProc: ChildProcess | null = null;
let pgProc: ChildProcess | null = null;
let tunnelProc: ChildProcess | null = null;
let activeProvider: FreeTunnelProvider = 'cloudflare';
let cloudflareRetries = 0;
let tunnelSessionId = 0;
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

/** บันทึกข้อความลงทั้งหน้าจอและไฟล์ data/supervisor.log (หมุนไฟล์อัตโนมัติเมื่อเกิน 5 MB) */
function log(msg: string): void {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) {
      fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
    }
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch {
    // ไม่ให้ปัญหาการเขียน Log หยุดการทำงานของบอท
  }
}

/** บันทึกสถานะล่าสุดลงไฟล์ data/runtime-status.json แบบ Atomic Write */
function saveStatus(): void {
  state.autostartInstalled = isWindowsAutostartInstalled();
  const statusFile = getRuntimeStatusFilePath();
  const tmp = `${statusFile}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, statusFile);
  } catch {
    // ข้ามกรณีเขียนชนกันชั่วคราว
  }
}

/** ค้นหาโปรแกรม cloudflared ในเครื่อง */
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
      // ลองตัวถัดไป
    }
  }
  return null;
}

/** ค้นหาโปรแกรม OpenSSH (ssh.exe) ที่ติดมากับ Windows 10/11 */
function resolveSshBin(): string | null {
  const candidates = [
    'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
    'ssh',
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
      // ลองตัวถัดไป
    }
  }
  return null;
}

/** สร้างกุญแจ SSH ถาวรเก็บไว้ใน data/tunnel_ed25519 เพื่อให้ได้โดเมน HTTPS เดิมซ้ำทุกครั้งที่รีสตาร์ต */
function ensurePersistentTunnelSshKey(): string | null {
  if (fs.existsSync(SSH_KEY_FILE)) return SSH_KEY_FILE;
  const keygenCandidates = [
    'C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe',
    'ssh-keygen',
  ];
  for (const bin of keygenCandidates) {
    try {
      if (bin.includes('\\') && !fs.existsSync(bin)) continue;
      execSync(`"${bin}" -t ed25519 -N "" -f "${SSH_KEY_FILE}" -q`, {
        cwd: ROOT_DIR,
        stdio: 'ignore',
      });
      if (fs.existsSync(SSH_KEY_FILE)) {
        log(`Generated persistent tunnel SSH key at ${SSH_KEY_FILE}`);
        return SSH_KEY_FILE;
      }
    } catch {
      // ลองตัวถัดไป
    }
  }
  return null;
}

/** เคลียร์โปรเซสค้างเก่าก่อนเริ่มรอบใหม่ เพื่อไม่ให้พอร์ต 3000 หรือ 20249 ชนกัน */
function cleanupPreviousSupervisorAndPort(): void {
  if (fs.existsSync(PID_FILE)) {
    try {
      const oldPid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
      if (oldPid && oldPid !== process.pid) {
        try {
          process.kill(oldPid, 'SIGTERM');
          log(`Stopped previous supervisor PID ${oldPid}`);
        } catch {
          // ปิดไปแล้ว
        }
      }
    } catch {
      // ข้าม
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
              // ข้าม
            }
          }
        }
      } catch {
        // ไม่มีโปรเซสใช้พอร์ตนี้
      }
    }

    // เคลียร์โปรเซส ssh tunnel เก่าที่อาจค้างจากรอบก่อน (เฉพาะที่ผูกพอร์ตบอทนี้เท่านั้น)
    try {
      execSync(
        `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'ssh.exe' -and $_.CommandLine -like '*80:127.0.0.1:${PORT}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
        { stdio: 'ignore' },
      );
    } catch {
      // ข้าม
    }
  }

  fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
}

/** ตรวจสอบว่าโปรเจกต์คอมไพล์เป็น backend/dist/start-server.js เรียบร้อยแล้ว */
function ensureBuilt(): void {
  const serverEntry = path.resolve(ROOT_DIR, 'backend', 'dist', 'start-server.js');
  if (!fs.existsSync(serverEntry)) {
    log('backend/dist/start-server.js not found — building project...');
    execSync('npm run build', { cwd: ROOT_DIR, stdio: 'inherit' });
  }
}

/** ยิงตรวจสอบ URL ว่าตอบกลับ HTTP 200 OK ภายในเวลาที่กำหนดหรือไม่ */
async function checkUrlOk(url: string, timeoutMs = 5000): Promise<boolean> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Cache-Control': 'no-cache' },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** ตรวจสอบว่าโดเมน HTTPS สาธารณะมี DNS พร้อมใช้งานและเปิดเข้า /health ได้จริงจากภายนอก */
async function waitUntilPublicUrlReachable(
  publicBaseUrl: string,
  maxWaitMs: number,
  expectedSessionId: number,
): Promise<boolean> {
  const cleanBase = publicBaseUrl.replace(/\/+$/, '');
  let hostname = '';
  try {
    hostname = new URL(cleanBase).hostname;
  } catch {
    return false;
  }

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline && !shuttingDown && expectedSessionId === tunnelSessionId) {
    try {
      await dns.lookup(hostname);
      if (await checkUrlOk(`${cleanBase}/health`, 4000)) {
        return true;
      }
    } catch {
      // รอ DNS กระจายตัวในรอบถัดไป
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

/** ตรวจสอบว่ามีพอร์ต TCP เปิดรับการเชื่อมต่ออยู่หรือไม่ */
function isTcpPortListening(port: number): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf8' });
    return out.split(/\r?\n/).some((l) => l.includes('LISTENING'));
  } catch {
    return false;
  }
}

/** เปิดเซิร์ฟเวอร์ฐานข้อมูล PostgreSQL 17 อัตโนมัติ (สำหรับ DBeaver / pgAdmin และการซิงค์ตาราง admins) */
function startPostgresIfAvailable(silentIfRunning = false): void {
  if (shuttingDown) return;
  const postgresExe = path.join(PG_BIN_DIR, 'postgres.exe');
  const pgConf = path.join(PG_DATA_DIR, 'postgresql.conf');
  if (!fs.existsSync(postgresExe) || !fs.existsSync(pgConf)) return;
  if (isTcpPortListening(PG_PORT)) {
    if (!silentIfRunning) {
      log(`PostgreSQL 17 is already listening on localhost:${PG_PORT}`);
    }
    return;
  }

  const pidLock = path.join(PG_DATA_DIR, 'postmaster.pid');
  if (fs.existsSync(pidLock) && !isTcpPortListening(PG_PORT)) {
    try {
      fs.unlinkSync(pidLock);
    } catch {
      // ข้าม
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

/** เปิดเซิร์ฟเวอร์หลักของแชทบอทและหน้าแดชบอร์ด Next.js บนพอร์ต 3000 */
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
    log(`Bot Server exited (code=${code}, signal=${signal}). Restarting in 1.5s...`);
    botProc = null;
    setTimeout(() => startBotServer(true), 1500);
  });
}

/** อัปเดต Webhook URL ไปยัง LINE Messaging API และสั่ง LINE ทดสอบยิงจริงจนได้ 200 OK */
async function syncLineWebhookWithRetry(
  publicBaseUrl: string,
  expectedSessionId: number,
): Promise<boolean> {
  if (syncingWebhook || shuttingDown) return false;
  syncingWebhook = true;

  const cleanBase = publicBaseUrl.replace(/\/+$/, '');
  const webhookEndpoint = `${cleanBase}/webhook/line`;
  state.publicUrl = cleanBase;
  state.webhookUrl = webhookEndpoint;
  state.webhookVerified = false;
  saveStatus();

  try {
    // ตรวจสอบให้แน่ใจว่า URL สาธารณะมี DNS และเข้าถึง /health ได้จริงอย่างรวดเร็ว (ไม่รอค้างนาน)
    const waitMs = cleanBase.includes('trycloudflare.com') ? 6_000 : 6_000;
    const reachable = await waitUntilPublicUrlReachable(cleanBase, waitMs, expectedSessionId);
    if (!reachable) {
      state.lastError = `อุโมงค์ ${cleanBase} ยังไม่พร้อมใช้งาน (DNS/HTTPS ไม่ตอบสนอง) กำลังสลับช่องทางเร็วที่สุดอัตโนมัติ`;
      saveStatus();
      log(`WARN: ${state.lastError}`);
      return false;
    }

    const freshEnv = loadEnv();
    const token = freshEnv.LINE_CHANNEL_ACCESS_TOKEN.trim();
    if (!token) {
      log('LINE_CHANNEL_ACCESS_TOKEN is empty; skipping automatic LINE webhook sync.');
      return true;
    }

    const client = new messagingApi.MessagingApiClient({ channelAccessToken: token });
    log(`Auto-updating LINE Webhook URL -> ${webhookEndpoint}`);

    for (let attempt = 1; attempt <= 3; attempt++) {
      if (shuttingDown || expectedSessionId !== tunnelSessionId) return false;
      try {
        await client.setWebhookEndpoint({ endpoint: webhookEndpoint });
        const verifyRes = await client.testWebhookEndpoint({ endpoint: webhookEndpoint });
        if (verifyRes.success) {
          state.webhookVerified = true;
          state.lastWebhookSyncAt = new Date().toISOString();
          state.lastError = null;
          cloudflareRetries = 0;
          saveStatus();
          log(`✅ LINE Webhook auto-synced & verified (200 OK via ${activeProvider}): ${webhookEndpoint}`);
          return true;
        }
        state.lastError = `LINE verify failed (${verifyRes.reason || verifyRes.statusCode})`;
      } catch (err) {
        state.lastError = err instanceof Error ? err.message : String(err);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    saveStatus();
    log(`WARN: LINE Webhook verification did not pass on ${activeProvider}: ${state.lastError}`);
    return false;
  } finally {
    syncingWebhook = false;
  }
}

/** เลือกค่ายอุโมงค์ฟรีที่เร็วที่สุด: พยายามสุ่ม Cloudflare Bangkok Edge สูงสุด 3 รอบเร็วๆ ก่อนสลับไป Serveo (ข้าม localhost.run ที่หน่วง) */
function pickNextProvider(current: FreeTunnelProvider): FreeTunnelProvider {
  const cfAvailable = Boolean(resolveCloudflaredBin());
  const sshAvailable = Boolean(resolveSshBin());

  if (current === 'cloudflare') {
    if (cloudflareRetries < 2 && cfAvailable) {
      cloudflareRetries += 1;
      return 'cloudflare';
    }
    cloudflareRetries = 0;
    return sshAvailable ? 'serveo' : 'cloudflare';
  }
  if (current === 'serveo') {
    cloudflareRetries = 0;
    return cfAvailable ? 'cloudflare' : 'serveo';
  }
  return cfAvailable ? 'cloudflare' : 'serveo';
}

/** หยุดโปรเซสอุโมงค์ตัวปัจจุบันอย่างปลอดภัยก่อนสลับค่าย */
function stopActiveTunnelProcess(): void {
  if (!tunnelProc) return;
  const proc = tunnelProc;
  tunnelProc = null;
  try {
    proc.kill('SIGTERM');
  } catch {
    // ปิดไปแล้ว
  }
}

/** เปิดอุโมงค์ HTTPS สาธารณะฟรีพร้อมระบบตรวจสอบและสลับค่ายอัตโนมัติ (Self-Healing Multi-Tunnel) */
function startPublicTunnel(provider: FreeTunnelProvider, isRestart = false): void {
  if (shuttingDown) return;
  stopActiveTunnelProcess();

  tunnelSessionId += 1;
  const currentSession = tunnelSessionId;
  activeProvider = provider;
  state.publicUrl = null;
  state.webhookVerified = false;

  if (isRestart) {
    state.tunnelRestarts += 1;
    saveStatus();
  }

  // กรณีตั้งค่า Named Cloudflare Tunnel Token ถาวรไว้ใน .env
  if (NAMED_TUNNEL_TOKEN) {
    const cfBin = resolveCloudflaredBin();
    if (!cfBin) {
      state.tunnelMode = 'manual';
      state.lastError = 'ไม่พบโปรแกรม cloudflared สำหรับ Named Tunnel';
      saveStatus();
      return;
    }
    state.tunnelMode = 'named';
    log('Starting Cloudflare Named Tunnel...');
    const child = spawn(
      cfBin,
      ['tunnel', '--metrics', CF_METRICS_ADDR, '--protocol', 'http2', '--no-autoupdate', 'run', '--token', NAMED_TUNNEL_TOKEN],
      { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    tunnelProc = child;

    if (CONFIGURED_PUBLIC_URL) {
      setTimeout(() => {
        if (currentSession === tunnelSessionId) {
          void syncLineWebhookWithRetry(CONFIGURED_PUBLIC_URL, currentSession);
        }
      }, 4000);
    }

    child.on('exit', (code, signal) => {
      if (shuttingDown || currentSession !== tunnelSessionId) return;
      log(`Named Tunnel exited (code=${code}, signal=${signal}). Restarting in 3s...`);
      setTimeout(() => startPublicTunnel('cloudflare', true), 3000);
    });
    return;
  }

  state.tunnelMode = 'quick';
  let urlDetected = false;

  const onDetectedPublicUrl = async (detectedUrl: string) => {
    if (urlDetected || shuttingDown || currentSession !== tunnelSessionId) return;
    urlDetected = true;
    log(`Detected HTTPS Tunnel URL [${provider}]: ${detectedUrl}`);
    const ok = await syncLineWebhookWithRetry(detectedUrl, currentSession);
    if (!ok && !shuttingDown && currentSession === tunnelSessionId) {
      const next = pickNextProvider(provider);
      log(`Failover: Switching tunnel provider from [${provider}] -> [${next}] immediately...`);
      startPublicTunnel(next, true);
    }
  };

  if (provider === 'cloudflare') {
    const cfBin = resolveCloudflaredBin();
    if (!cfBin) {
      const sshBin = resolveSshBin();
      if (sshBin) {
        startPublicTunnel('serveo', isRestart);
        return;
      }
      state.tunnelMode = 'manual';
      state.lastError = 'ไม่พบโปรแกรมสร้าง HTTPS Tunnel ในเครื่อง';
      saveStatus();
      return;
    }

    log('Starting HTTPS Tunnel [Provider 1: Cloudflare Quick Tunnel (HTTP/2)]...');
    const child = spawn(
      cfBin,
      ['tunnel', '--metrics', CF_METRICS_ADDR, '--protocol', 'http2', '--url', `http://127.0.0.1:${PORT}`, '--no-autoupdate'],
      { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    tunnelProc = child;

    const handleCfOut = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const match = /https:\/\/[a-z0-9.-]+\.trycloudflare\.com/i.exec(text);
      if (match?.[0]) {
        void onDetectedPublicUrl(match[0]);
      }
    };
    child.stdout?.on('data', handleCfOut);
    child.stderr?.on('data', handleCfOut);

    child.on('exit', (code, signal) => {
      if (shuttingDown || currentSession !== tunnelSessionId) return;
      const next = state.webhookVerified ? 'cloudflare' : pickNextProvider('cloudflare');
      log(`Cloudflare Tunnel exited (code=${code}, signal=${signal}). Reconnecting via [${next}] in 2s...`);
      setTimeout(() => startPublicTunnel(next, true), 2000);
    });
  } else {
    const sshBin = resolveSshBin();
    if (!sshBin) {
      startPublicTunnel('cloudflare', isRestart);
      return;
    }
    const keyPath = ensurePersistentTunnelSshKey();
    const isServeo = provider === 'serveo';
    const remoteHost = isServeo ? 'serveo.net' : 'nokey@localhost.run';
    const urlRegex = isServeo
      ? /https:\/\/[a-z0-9.-]+\.(?:serveo\.net|serveousercontent\.com)/i
      : /https:\/\/[a-z0-9.-]+\.lhr\.life/i;

    const sshArgs: string[] = [
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'UserKnownHostsFile=NUL',
      '-o', 'ServerAliveInterval=20',
      '-o', 'ServerAliveCountMax=3',
      '-o', 'ExitOnForwardFailure=yes',
      '-o', 'ConnectTimeout=10',
      ...(keyPath ? ['-i', keyPath] : []),
      '-T',
      '-R', `80:127.0.0.1:${PORT}`,
      remoteHost,
    ];

    log(`Starting HTTPS Tunnel [Provider: ${provider} Persistent SSH HTTPS]...`);
    const child = spawn(sshBin, sshArgs, {
      cwd: ROOT_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    tunnelProc = child;

    const handleSshOut = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const match = urlRegex.exec(text);
      if (match?.[0]) {
        void onDetectedPublicUrl(match[0]);
      }
    };
    child.stdout?.on('data', handleSshOut);
    child.stderr?.on('data', handleSshOut);

    child.on('exit', (code, signal) => {
      if (shuttingDown || currentSession !== tunnelSessionId) return;
      const next = state.webhookVerified ? provider : pickNextProvider(provider);
      log(`SSH Tunnel [${provider}] exited (code=${code}, signal=${signal}). Reconnecting via [${next}] in 2s...`);
      setTimeout(() => startPublicTunnel(next, true), 2000);
    });
  }

  // หากภายใน 15 วินาทียังไม่ได้รับ URL จากค่ายนี้ ให้สลับค่ายถัดไปทันที
  setTimeout(() => {
    if (!shuttingDown && currentSession === tunnelSessionId && !urlDetected) {
      const next = pickNextProvider(provider);
      log(`Timeout waiting for URL from [${provider}] — switching to [${next}]...`);
      startPublicTunnel(next, true);
    }
  }, 15_000).unref();
}

/** ตรวจสอบสุขภาพระบบครบวงจรทุก 10 วินาที ซ่อมอุโมงค์ใน < 5 วินาที พร้อมอุ่นท่อ HTTPS ให้ตอบ LINE ไวที่สุด */
async function runHealthWatchdog(): Promise<void> {
  if (shuttingDown) return;
  state.lastHealthCheckAt = new Date().toISOString();

  // 1. ตรวจสอบฐานข้อมูล PostgreSQL 17 (เงียบเมื่อปกติ ไม่รกไฟล์ Log)
  startPostgresIfAvailable(true);

  // 2. ตรวจสอบเซิร์ฟเวอร์บอทในเครื่อง (127.0.0.1:3000)
  const localOk = await checkUrlOk(`http://127.0.0.1:${PORT}/health`, 3000);
  if (!localOk && botProc) {
    log('Watchdog: Local Bot Server /health failed! Restarting Bot Server...');
    try {
      botProc.kill('SIGTERM');
    } catch {
      // ข้าม
    }
  }

  // 3. ตรวจสอบ HTTPS สาธารณะจริง (End-to-End Fast Health Check + Warm Keep-Alive)
  if (!syncingWebhook && state.publicUrl) {
    let publicOk = await checkUrlOk(`${state.publicUrl}/health`, 3500);
    if (!publicOk) {
      // ตรวจซ้ำทันทีใน 1.2 วินาที แทนการรอ 60 วินาทีเหมือนรุ่นเก่า
      await new Promise((r) => setTimeout(r, 1200));
      publicOk = await checkUrlOk(`${state.publicUrl}/health`, 3500);
    }

    if (!publicOk) {
      const next = NAMED_TUNNEL_TOKEN ? 'cloudflare' : pickNextProvider(activeProvider);
      log(`Watchdog: Public HTTPS unreachable on [${activeProvider}] — auto-healing immediately via [${next}]...`);
      startPublicTunnel(next, true);
    } else if (!state.webhookVerified) {
      void syncLineWebhookWithRetry(state.publicUrl, tunnelSessionId);
    }
  }

  saveStatus();
}

/** ปิดการทำงานทุกโปรเซสอย่างสะอาดเมื่อสั่งหยุดระบบ */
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
    // ข้าม
  }

  stopActiveTunnelProcess();

  if (botProc) {
    try {
      botProc.kill('SIGTERM');
    } catch {
      // ข้าม
    }
  }
  if (pgProc) {
    try {
      pgProc.kill('SIGINT');
    } catch {
      // ข้าม
    }
  }

  setTimeout(() => process.exit(0), 800);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

/** เช็คว่า PID ของ Supervisor เดิมยังทำงานอยู่หรือไม่ */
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
  // โหมด Idempotent Watchdog (--ensure) สำหรับ Windows Task Scheduler ทุก 5 นาที:
  // หาก Supervisor เดิมยังทำงานดี และทั้ง Local + LINE Webhook ผ่านแล้ว จะออกเงียบๆ ทันทีโดยไม่รบกวนบอท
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

  log('=== Kalasin Hospital LINE Bot 24/7 Free Multi-Tunnel Self-Healing Supervisor Starting ===');
  cleanupPreviousSupervisorAndPort();
  ensureBuilt();
  saveStatus();

  startPostgresIfAvailable();
  startBotServer(false);

  for (let i = 0; i < 14; i++) {
    if (await checkUrlOk(`http://127.0.0.1:${PORT}/health`, 1500)) break;
    await new Promise((r) => setTimeout(r, 400));
  }

  startPublicTunnel('cloudflare', false);

  const timer = setInterval(() => {
    void runHealthWatchdog();
  }, 10_000);
  timer.unref();
}

main().catch((err) => {
  log(`FATAL supervisor error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
