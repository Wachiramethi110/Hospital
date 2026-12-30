/**
 * @file frontend/src/screens/DashboardPage.tsx
 * @description หน้าภาพรวมระบบ (Dashboard Overview) แสดงสถานะคลินิกที่เปิดอยู่ตอนนี้,
 *   จำนวนแชทที่รอเจ้าหน้าที่, สถิติการตอบคำถาม, สถานะระบบ 24/7 และประวัติคำถามล่าสุด
 */

'use client';

import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { ClinicStatusResult, OverviewResponse, WorkspaceId } from '@/helpers/data-types';

interface OverviewViewProps {
  data: OverviewResponse | null;
  isSuperadmin?: boolean;
  onRefresh: () => void;
  onVerifyAll: () => Promise<void>;
  onSyncWebhook: () => Promise<void>;
  onNavigate: (ws: WorkspaceId, sub?: string) => void;
  onToast: (msg: string) => void;
}

const STAGE_LABELS: Record<string, string> = {
  STAGE_0_EMERGENCY: 'แจ้งเตือนฉุกเฉิน 1669',
  STAGE_1_POSTBACK: 'กดเมนู / ปุ่มลัด LINE',
  STAGE_1_SCHEDULE: 'เช็คตารางคลินิกสด',
  STAGE_2_FAQ: 'คลังความรู้ FAQ',
  STAGE_3_AI: 'Gemini AI (อ้างอิงฐานข้อมูล)',
  HUMAN_HANDOVER: 'ส่งต่อเจ้าหน้าที่แชทสด',
  FALLBACK: 'รอเจ้าหน้าที่เพิ่มเติมข้อมูล',
};

function StatusPill({ status, label }: { status: ClinicStatusResult['status']; label: string }) {
  if (status === 'OPEN_24H' || status === 'OPEN' || status === 'OPEN_ON_DATE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
        {label.replace(/^[🟢🏥]\s*/, '')}
      </span>
    );
  }
  if (status === 'REGISTRATION_CLOSED') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-3 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
        <span className="h-2 w-2 rounded-full bg-amber-500" />
        {label.replace(/^🟡\s*/, '')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-zinc-500/10 px-3 py-1 text-xs font-medium text-zinc-500 dark:bg-white/[0.06] dark:text-zinc-400">
      {label.replace(/^🔴\s*/, '')}
    </span>
  );
}

export function OverviewView({
  data,
  isSuperadmin = false,
  onRefresh,
  onVerifyAll,
  onSyncWebhook,
  onNavigate,
  onToast,
}: OverviewViewProps) {
  const [clinicView, setClinicView] = useState<'open' | 'all'>('open');
  const [verifying, setVerifying] = useState(false);
  const [syncing, setSyncing] = useState(false);

  if (!data) {
    return (
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((k) => (
          <div
            key={k}
            className="h-32 animate-pulse rounded-2xl border border-zinc-200/70 bg-white dark:border-white/[0.06] dark:bg-[#111216]"
          />
        ))}
      </div>
    );
  }

  const rt = data.runtimeStatus;
  const unverifiedTotal = data.counts.clinicsUnverified + data.counts.faqsUnverified;
  const totalFeedback = data.analytics.helpful_yes + data.analytics.helpful_no;
  const satisfaction =
    totalFeedback > 0
      ? `${Math.round((data.analytics.helpful_yes / totalFeedback) * 100)}%`
      : '100%';

  const allClinics = data.liveSnapshot.results || [];
  const visibleClinics =
    clinicView === 'open' ? allClinics.filter((r) => r.status !== 'CLOSED') : allClinics;

  const stages = Object.entries(data.analytics.by_stage || {});
  const maxStage = Math.max(1, ...stages.map(([, c]) => Number(c)));

  return (
    <div className="space-y-6">
      {/* Unverified Notice (only shown if needed) */}
      {unverifiedTotal > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] px-5 py-3.5 text-sm">
          <div className="flex items-center gap-3 text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />
            <span>
              รอตรวจสอบข้อมูล: คลินิก{' '}
              <strong className="tabular-nums">{data.counts.clinicsUnverified}</strong> แห่ง • FAQ{' '}
              <strong className="tabular-nums">{data.counts.faqsUnverified}</strong> ข้อ
            </span>
          </div>
          <button
            type="button"
            disabled={verifying}
            onClick={async () => {
              setVerifying(true);
              try {
                await onVerifyAll();
              } finally {
                setVerifying(false);
              }
            }}
            className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {verifying ? 'กำลังยืนยัน...' : 'ยืนยันทั้งหมด'}
          </button>
        </div>
      )}

      {/* Clean Single-Line 24/7 Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200/80 bg-white px-5 py-4 dark:border-white/[0.08] dark:bg-[#111216]">
        <div className="flex items-center gap-3.5">
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
            <ShieldCheck className="h-5.5 w-5.5" />
            <span className="absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-[#111216]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                {rt?.supervisorActive ? 'ระบบบอท 24 ชม. กำลังทำงานปกติ' : 'เซิร์ฟเวอร์บอทออนไลน์'}
              </span>
              {rt?.webhookVerified && (
                <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  เชื่อมต่อ LINE OA แล้ว
                </span>
              )}
            </div>
            <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              {rt?.autostartInstalled
                ? 'เปิดอัตโนมัติพร้อม Windows และซ่อมตัวเองทุก 5 นาที'
                : 'เชื่อมต่อ LINE Webhook พร้อมให้บริการ'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isSuperadmin && rt?.webhookUrl && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(rt.webhookUrl!);
                onToast('คัดลอกลิงก์ Webhook แล้ว');
              }}
              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.09] dark:bg-white/[0.04] dark:text-zinc-200 dark:hover:bg-white/[0.08]"
            >
              <Copy className="h-4 w-4" />
              คัดลอก Webhook
            </button>
          )}
          {isSuperadmin && (
            <button
              type="button"
              disabled={syncing}
              onClick={async () => {
                setSyncing(true);
                try {
                  await onSyncWebhook();
                } finally {
                  setSyncing(false);
                }
              }}
              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-zinc-100 dark:hover:bg-white/[0.1]"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              ซิงค์ LINE
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 text-zinc-500 hover:text-zinc-900 dark:border-white/[0.09] dark:text-zinc-400 dark:hover:text-white"
            title="รีเฟรชข้อมูล"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 4 Clear KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('clinics', 'clinics')}
          className="transition active:scale-[0.98] disabled:active:scale-100 group rounded-2xl border border-zinc-200/80 bg-white p-5 text-left hover:border-teal-500/45 dark:border-white/[0.08] dark:bg-[#111216] dark:hover:border-teal-500/45"
        >
          <div className="flex items-center justify-between text-sm font-medium text-zinc-500 dark:text-zinc-400">
            <span>คลินิกเปิดตอนนี้</span>
            <Activity className="h-5 w-5 text-emerald-500" />
          </div>
          <div className="tabular-nums mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {data.counts.openNowCount}
            </span>
            <span className="text-sm text-zinc-400">/ {data.counts.clinicsTotal} แผนก</span>
          </div>
        </button>

        <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#111216]">
          <div className="flex items-center justify-between text-sm font-medium text-zinc-500 dark:text-zinc-400">
            <span>คำถามทั้งหมด</span>
            <MessageSquare className="h-5 w-5 text-teal-500" />
          </div>
          <div className="tabular-nums mt-3 flex items-baseline gap-2.5">
            <span className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {data.analytics.total_interactions}
            </span>
            <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">
              +{data.analytics.last_24h_interactions} วันนี้
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 dark:border-white/[0.08] dark:bg-[#111216]">
          <div className="flex items-center justify-between text-sm font-medium text-zinc-500 dark:text-zinc-400">
            <span>ความเร็วเฉลี่ย</span>
            <Zap className="h-5 w-5 text-amber-500" />
          </div>
          <div className="tabular-nums mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {data.analytics.avg_latency_ms}
            </span>
            <span className="text-sm text-zinc-400">ms • พึงพอใจ {satisfaction}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('knowledge', 'inbox')}
          className="transition active:scale-[0.98] disabled:active:scale-100 group rounded-2xl border border-zinc-200/80 bg-white p-5 text-left hover:border-teal-500/45 dark:border-white/[0.08] dark:bg-[#111216] dark:hover:border-teal-500/45"
        >
          <div className="flex items-center justify-between text-sm font-medium text-zinc-500 dark:text-zinc-400">
            <span>คำถามรอเพิ่ม FAQ</span>
            <ArrowUpRight className="h-5 w-5 text-zinc-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </div>
          <div className="tabular-nums mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {data.analytics.unanswered_pending}
            </span>
            <span className="text-sm text-zinc-400">รายการค้าง</span>
          </div>
        </button>
      </div>

      {/* Main 2-Col Bento */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Live Clinics Status */}
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-7 dark:border-white/[0.08] dark:bg-[#111216]">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-zinc-900 dark:text-white">
                สถานะคลินิกขณะนี้
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                อัปเดตตามเวลาไทยและวันหยุดราชการอัตโนมัติ
              </p>
            </div>
            <div className="inline-flex rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 text-sm dark:border-white/[0.08] dark:bg-zinc-900">
              <button
                type="button"
                onClick={() => setClinicView('open')}
                className={`rounded-lg px-3.5 py-1.5 font-medium transition-colors ${
                  clinicView === 'open'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                }`}
              >
                เปิดตอนนี้ ({data.counts.openNowCount})
              </button>
              <button
                type="button"
                onClick={() => setClinicView('all')}
                className={`rounded-lg px-3.5 py-1.5 font-medium transition-colors ${
                  clinicView === 'all'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                }`}
              >
                ทั้งหมด ({data.counts.clinicsTotal})
              </button>
            </div>
          </div>

          <div className="max-h-[400px] space-y-2.5 overflow-y-auto pr-1">
            {visibleClinics.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 py-10 text-center text-sm text-zinc-400 dark:border-white/[0.08]">
                ไม่มีคลินิกเปิดในขณะนี้ กด &ldquo;ทั้งหมด&rdquo; เพื่อดูรอบเปิดถัดไป
              </div>
            ) : (
              visibleClinics.map((r) => (
                <div
                  key={r.clinic.id}
                  className="flex items-center justify-between gap-4 rounded-xl border border-zinc-100 bg-zinc-50/60 px-4 py-3 dark:border-white/[0.06] dark:bg-white/[0.025]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                      {r.clinic.name_th}
                    </div>
                    <div className="tabular-nums mt-0.5 truncate text-sm text-zinc-500 dark:text-zinc-400">
                      {r.reasonTh}
                      {r.nextOpen
                        ? ` • ถัดไป ${r.nextOpen.dateLabelTh} ${r.nextOpen.open_time} น.`
                        : ''}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusPill status={r.status} label={r.statusBadgeTh} />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Hybrid Engine Distribution */}
        <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-5 dark:border-white/[0.08] dark:bg-[#111216]">
          <div>
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-zinc-900 dark:text-white">
                  สัดส่วนการตอบคำถาม
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  แยกตามระบบที่ตอบกลับผู้ป่วย
                </p>
              </div>
              <Sparkles className="h-5 w-5 text-teal-500" />
            </div>

            {stages.length === 0 ? (
              <div className="py-12 text-center text-sm text-zinc-400">ยังไม่มีสถิติการสนทนา</div>
            ) : (
              <div className="space-y-4">
                {stages.map(([stage, count]) => {
                  const pct = Math.round((Number(count) / maxStage) * 100);
                  return (
                    <div key={stage}>
                      <div className="mb-1.5 flex items-center justify-between text-sm">
                        <span className="font-medium text-zinc-700 dark:text-zinc-200">
                          {STAGE_LABELS[stage] || stage}
                        </span>
                        <span className="tabular-nums font-bold text-zinc-900 dark:text-white">
                          {count}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/[0.07]">
                        <div
                          className="h-full rounded-full bg-teal-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-4 text-xs text-zinc-500 dark:border-white/[0.07] dark:text-zinc-400">
            <span className="rounded-lg bg-zinc-100 px-3 py-1 font-medium dark:bg-white/[0.06]">
              SQLite WAL Mode
            </span>
            <span className="rounded-lg bg-zinc-100 px-3 py-1 font-medium dark:bg-white/[0.06]">
              {data.status.aiConfigured ? 'Gemini AI พร้อมใช้' : 'โหมดแม่นยำ 100% (ฟรี 0฿)'}
            </span>
          </div>
        </div>
      </div>

      {/* Recent Queries Table — Concise 4-Column View */}
      <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 dark:border-white/[0.08] dark:bg-[#111216]">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-zinc-900 dark:text-white">คำถามล่าสุด</h2>
          <span className="text-xs text-zinc-400">8 รายการล่าสุด</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-100 text-xs font-semibold text-zinc-400 dark:border-white/[0.07]">
                <th className="pb-3 pr-4">เวลา</th>
                <th className="pb-3 pr-4">คำถามจากผู้ป่วย</th>
                <th className="pb-3 pr-4">ระบบที่ตอบ</th>
                <th className="pb-3 text-right">ความเร็ว</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
              {data.recentLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-zinc-400">
                    ยังไม่มีประวัติคำถาม
                  </td>
                </tr>
              ) : (
                data.recentLogs.slice(0, 8).map((log) => (
                  <tr key={log.id} className="hover:bg-zinc-50/70 dark:hover:bg-white/[0.02]">
                    <td className="tabular-nums py-3 pr-4 whitespace-nowrap text-zinc-500">
                      {new Date(log.created_at).toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="max-w-[460px] truncate py-3 pr-4 font-medium text-zinc-900 dark:text-zinc-100">
                      {log.query_text}
                    </td>
                    <td className="py-3 pr-4 text-zinc-500 dark:text-zinc-400">
                      {STAGE_LABELS[log.stage_used] || log.stage_used}
                    </td>
                    <td className="tabular-nums py-3 text-right font-medium text-zinc-500">
                      {log.latency_ms} ms
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
