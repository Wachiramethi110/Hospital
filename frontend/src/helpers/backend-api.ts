/**
 * @file frontend/src/helpers/backend-api.ts
 * @description ตัวจัดการการเชื่อมต่อ Backend REST API (/admin/api/*),
 *   ดักจับสถานะเซสชันหมดอายุ (401), สร้างเสียงแจ้งเตือนแชทใหม่ด้วย Web Audio API
 *   และฟังก์ชันย่อตารางเวลาทำการคลินิกให้อ่านง่ายในบรรทัดเดียว
 */

import type { Clinic } from './data-types';

export class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized');
    this.name = 'UnauthorizedError';
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const hasBody = options.body !== undefined && options.body !== null;
  const mergedHeaders: Record<string, string> = {
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    ...((options.headers as Record<string, string> | undefined) || {}),
  };

  const res = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    headers: mergedHeaders,
  });

  if (res.status === 401 && !url.includes('/login')) {
    throw new UnauthorizedError();
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      typeof data?.error === 'string'
        ? data.error
        : typeof data?.message === 'string'
          ? data.message
          : data?.error
            ? JSON.stringify(data.error)
            : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export function playChime(urgent = false): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = urgent ? [880, 1174.66, 1318.5] : [783.99, 1046.5];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.11 + 0.26);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.11);
      osc.stop(ctx.currentTime + i * 0.11 + 0.28);
    });
  } catch {
    // ignore browser autoplay restriction
  }
}

const SHORT_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'หยุดพิเศษ'];

export function summarizeClinicHours(clinic: Clinic): string {
  if (clinic.is_24h) return 'เปิดตลอด 24 ชม. ทุกวัน';
  if (!clinic.schedules || clinic.schedules.length === 0) return 'ยังไม่ได้กำหนดรอบเวลา';

  const bySig = new Map<string, number[]>();
  for (const s of clinic.schedules) {
    if (s.is_closed) continue;
    const sig =
      `${s.open_time}–${s.close_time}` +
      (s.last_reg_time ? ` (ตัดคิว ${s.last_reg_time})` : '');
    const list = bySig.get(sig) ?? [];
    list.push(s.day_of_week);
    bySig.set(sig, list);
  }

  const parts: string[] = [];
  for (const [sig, days] of bySig.entries()) {
    const sorted = [...new Set(days)].sort((a, b) => a - b);
    const key = sorted.join(',');
    const label =
      key === '1,2,3,4,5'
        ? 'จ.–ศ.'
        : key === '0,6'
          ? 'ส.–อา.'
          : sorted.map((d) => SHORT_DOW[d] ?? '').join(',');
    parts.push(`${label} ${sig}`);
  }
  return parts.join(' • ');
}

export function formatRelativeTh(iso?: string | null): string {
  if (!iso) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return 'เมื่อสักครู่';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} นาที`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} ชม.`;
  return new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
}
