'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Database,
  Download,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Terminal,
  Upload,
} from 'lucide-react';
import { apiFetch } from '@/helpers/backend-api';
import type { DatabaseStats, RuntimeStatus } from '@/helpers/data-types';

export type SystemSubTab = 'simulator' | 'settings';

interface SystemSimViewProps {
  runtimeStatus: RuntimeStatus | null;
  subTab?: string;
  onSyncWebhook: () => Promise<void>;
  onRefreshOverview: () => Promise<void>;
  onToast: (msg: string) => void;
}

interface SimQuickReply {
  label: string;
  text?: string;
  postbackData?: string;
}

interface SimChatItem {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  meta?: string;
  quickReplies?: SimQuickReply[];
}

interface SimResponse {
  stage: string;
  intent: string;
  confidence: number;
  latencyMs: number;
  isUnanswered: boolean;
  suppressReply: boolean;
  sessionMode: string;
  simulatedBangkokNow: { date: string; time: string; dayNameTh?: string };
  plan: {
    kind: string;
    plainText: string;
    quickReplies: SimQuickReply[];
  };
  lineMessages: unknown[];
}

const TIME_PRESETS = [
  { label: 'เวลาจริงตอนนี้', value: '' },
  { label: 'จ. 10:00 (ในเวลา)', value: '2026-12-21T10:00' },
  { label: 'จ. 15:45 (หลังตัดคิว)', value: '2026-12-21T15:45' },
  { label: 'จ. 18:30 (นอกเวลา SMC)', value: '2026-12-21T18:30' },
  { label: 'อา. 10:00 (SMC ส.–อา.)', value: '2026-12-20T10:00' },
  { label: '13 เม.ย. 09:30 (สงกรานต์)', value: '2026-04-13T09:30' },
];

const RICH_MENU_TILES = [
  {
    title: 'เช็คเปิด-ปิดตอนนี้',
    data: 'action=open_now',
    display: 'เช็คสถานะเปิด-ปิดโรงพยาบาลตอนนี้',
  },
  {
    title: 'ตารางคลินิก',
    data: 'action=clinics_menu',
    display: 'ดูตารางคลินิกทั้งหมด',
  },
  {
    title: 'นอกเวลา SMC',
    data: 'action=clinic&id=smc',
    display: 'คลินิกพิเศษเฉพาะทางนอกเวลา SMC',
  },
  {
    title: 'วันหยุด & ประกาศ',
    data: 'action=holidays',
    display: 'วันหยุดราชการและประกาศโรงพยาบาล',
  },
  {
    title: 'เบอร์โทร & แผนที่',
    data: 'action=contact',
    display: 'เบอร์โทรและแผนที่โรงพยาบาลกาฬสินธุ์',
  },
  {
    title: 'ฉุกเฉิน / เจ้าหน้าที่',
    data: 'action=handover',
    display: 'ติดต่อเจ้าหน้าที่ / ฉุกเฉิน 24 ชม.',
  },
];

const SAMPLE_PROMPTS = [
  'มื้ออื่นคลินิกแข่วเปิดจักโมง',
  'พ่อแสบท้องจุกเสียดมาหลายมื้อ ควรไปตรวจแผนกใด๋ ต้องเตรียมหยังไปพบหมอแหน่',
  'วันหยุดราชการห้องบัตรเปิดไหม?',
  'ต้องการเลื่อนนัดต้องทำอย่างไร?',
  'ใช้บัตรทองรักษาที่นี่ได้ไหม?',
  'เจาะเลือดต้องงดอาหารกี่ชั่วโมง?',
  'ถอนฟันใช้สิทธิบัตรทองได้หรือไม่?',
  'ถูกสุนัขกัดต้องไปที่ไหน?',
  'ขอเอกสารเคลมประกันได้ไหม?',
  'อีพ่อเจ็บเอิก หายใจบ่ออก',
];

export function SystemSimView({
  runtimeStatus,
  subTab,
  onSyncWebhook,
  onRefreshOverview,
  onToast,
}: SystemSimViewProps) {
  const [activeTab, setActiveTab] = useState<SystemSubTab>('simulator');

  const [simTime, setSimTime] = useState('');
  const [simInput, setSimInput] = useState('');
  const [showRichMenu, setShowRichMenu] = useState(true);
  const [showRawJson, setShowRawJson] = useState(false);
  const [simLoading, setSimLoading] = useState(false);
  const [lastDebug, setLastDebug] = useState<SimResponse | null>(null);
  const [chatItems, setChatItems] = useState<SimChatItem[]>([
    {
      id: 'welcome',
      sender: 'bot',
      text: 'พร้อมทดสอบระบบจำลอง LINE OA แล้วครับ\nลองเลือกช่วงเวลาจำลองด้านขวา หรือกดเมนู Rich Menu ด้านล่างได้เลยครับ',
    },
  ]);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  const [settings, setSettings] = useState<Record<string, string>>({});
  const [dbStats, setDbStats] = useState<DatabaseStats | null>(null);
  const [optimizingDb, setOptimizingDb] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncingWebhook, setSyncingWebhook] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (subTab === 'simulator' || subTab === 'settings') {
      setActiveTab(subTab);
    }
  }, [subTab]);

  useEffect(() => {
    apiFetch<Record<string, string>>('/admin/api/settings')
      .then((res) => setSettings(res))
      .catch(() => {});
    apiFetch<DatabaseStats>('/admin/api/db/stats')
      .then((res) => setDbStats(res))
      .catch(() => {});
  }, []);

  async function runSimulation(opts: {
    message?: string;
    postbackData?: string;
    displayLabel?: string;
  }) {
    const userLabel = opts.displayLabel || opts.message || opts.postbackData || '';
    if (!userLabel.trim() || simLoading) return;

    setChatItems((prev) => [...prev, { id: 'u-' + Date.now(), sender: 'user', text: userLabel }]);
    setSimLoading(true);

    try {
      const res = await apiFetch<SimResponse>('/admin/api/simulate', {
        method: 'POST',
        body: JSON.stringify({
          message: opts.message,
          postbackData: opts.postbackData,
          eventType: opts.postbackData ? 'postback' : 'message',
          simulatedTime: simTime || undefined,
        }),
      });

      setLastDebug(res);
      const replyText = res.suppressReply
        ? '[โหมดพนักงานดูแลแชท — บอทพักการตอบอัตโนมัติ]'
        : res.plan.plainText;

      setChatItems((prev) => [
        ...prev,
        {
          id: 'b-' + Date.now(),
          sender: 'bot',
          text: replyText,
          meta: `${res.latencyMs} ms • เวลาจำลอง ${res.simulatedBangkokNow.date} ${res.simulatedBangkokNow.time} น.`,
          quickReplies: res.plan.quickReplies || [],
        },
      ]);

      requestAnimationFrame(() => {
        if (chatScrollRef.current) {
          chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
        }
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'จำลองแชทไม่สำเร็จ');
    } finally {
      setSimLoading(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await apiFetch<Record<string, string>>('/admin/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(updated);
      await onRefreshOverview();
      onToast('บันทึกข้อมูลโรงพยาบาลเรียบร้อย');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!window.confirm(`ยืนยันการกู้คืนข้อมูลจาก "${file.name}"?`)) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiFetch('/admin/api/restore', { method: 'POST', body: JSON.stringify(parsed) });
      await onRefreshOverview();
      onToast('กู้คืนฐานข้อมูลสำเร็จ');
    } catch (err) {
      onToast('กู้คืนไม่สำเร็จ: ' + (err instanceof Error ? err.message : String(err)));
    }
  }

  const latestQuickReplies =
    [...chatItems].reverse().find((c) => c.sender === 'bot' && c.quickReplies?.length)
      ?.quickReplies || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white">
            ทดสอบบอท & ตั้งค่าระบบ
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            จำลองแชทข้ามเวลา ตั้งค่าข้อมูลโรงพยาบาล และจัดการฐานข้อมูล
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-zinc-200/80 bg-zinc-100/90 p-1 text-sm dark:border-white/[0.08] dark:bg-[#111216]">
          <button
            type="button"
            onClick={() => setActiveTab('simulator')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors ${
              activeTab === 'simulator'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
            }`}
          >
            <Smartphone className="h-4 w-4" />
            <span>LINE Simulator</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors ${
              activeTab === 'settings'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
            }`}
          >
            <Settings className="h-4 w-4" />
            <span>ตั้งค่า & ฐานข้อมูล</span>
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: LINE SIMULATOR */}
      {activeTab === 'simulator' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="flex flex-col overflow-hidden rounded-3xl border border-zinc-200/90 bg-white shadow-sm lg:col-span-5 dark:border-white/[0.1] dark:bg-[#111216]">
            <div className="flex items-center justify-between bg-[#1b2432] px-5 py-3.5 text-white">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-500 text-xs font-bold text-zinc-950">
                  รพ
                </span>
                <div>
                  <div className="text-sm font-semibold">รพ.กาฬสินธุ์ (จำลอง LINE)</div>
                  <div className="tabular-nums text-xs text-emerald-300">
                    {simTime ? `จำลองเวลา ${simTime.replace('T', ' ')}` : 'เวลาจริง (ประเทศไทย)'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setChatItems([
                    {
                      id: 'reset-' + Date.now(),
                      sender: 'bot',
                      text: 'ล้างแชทจำลองเรียบร้อย พิมพ์คำถามทดสอบต่อได้เลยครับ',
                    },
                  ])
                }
                className="rounded-lg bg-white/10 px-3 py-1 text-xs hover:bg-white/20"
              >
                ล้างแชท
              </button>
            </div>

            <div
              ref={chatScrollRef}
              className="h-[380px] space-y-3 overflow-y-auto bg-[#8cabd9]/25 p-4 dark:bg-[#0c0d12]"
            >
              {chatItems.map((item) => {
                const isUser = item.sender === 'user';
                return (
                  <div
                    key={item.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[86%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap shadow-2xs ${
                        isUser
                          ? 'rounded-br-xs bg-[#7ad957] font-medium text-zinc-950'
                          : 'rounded-bl-xs border border-zinc-200/70 bg-white text-zinc-900 dark:border-white/[0.09] dark:bg-[#191b23] dark:text-zinc-100'
                      }`}
                    >
                      {item.text}
                    </div>
                    {item.meta && (
                      <span className="tabular-nums mt-1 px-1 text-xs text-zinc-500">
                        {item.meta}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {latestQuickReplies.length > 0 && (
              <div className="flex gap-2 overflow-x-auto border-t border-zinc-100 bg-zinc-50 px-3.5 py-2.5 dark:border-white/[0.07] dark:bg-[#14151c]">
                {latestQuickReplies.map((qr, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      void runSimulation({
                        message: qr.text,
                        postbackData: qr.postbackData,
                        displayLabel: qr.label,
                      })
                    }
                    className="pressable shrink-0 rounded-full border border-teal-500/35 bg-white px-3 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50 dark:bg-zinc-900 dark:text-teal-300"
                  >
                    {qr.label}
                  </button>
                ))}
              </div>
            )}

            <div className="border-t border-zinc-200/80 bg-zinc-100/70 dark:border-white/[0.08] dark:bg-[#15171e]">
              <button
                type="button"
                onClick={() => setShowRichMenu((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400"
              >
                <span>เมนูบริการ (Rich Menu 6 ช่อง)</span>
                <span>{showRichMenu ? 'ซ่อน ▾' : 'เปิดเมนู ▴'}</span>
              </button>

              {showRichMenu && (
                <div className="grid grid-cols-3 gap-px bg-zinc-200/80 p-px dark:bg-white/[0.08]">
                  {RICH_MENU_TILES.map((tile) => (
                    <button
                      key={tile.data}
                      type="button"
                      onClick={() =>
                        void runSimulation({
                          postbackData: tile.data,
                          displayLabel: tile.display,
                        })
                      }
                      className="pressable flex items-center justify-center bg-white px-2.5 py-3.5 text-center text-xs font-semibold text-zinc-800 hover:bg-teal-50/70 dark:bg-[#111216] dark:text-zinc-100 dark:hover:bg-white/[0.05]"
                    >
                      {tile.title}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!simInput.trim()) return;
                const msg = simInput.trim();
                setSimInput('');
                void runSimulation({ message: msg });
              }}
              className="flex items-center gap-2.5 border-t border-zinc-200/80 bg-white p-3 dark:border-white/[0.08] dark:bg-[#111216]"
            >
              <input
                type="text"
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                placeholder="พิมพ์คำถามทดสอบบอท..."
                className="h-10 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
              />
              <button
                type="submit"
                disabled={!simInput.trim() || simLoading}
                className="pressable inline-flex h-10 w-10 items-center justify-center rounded-xl bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-40 dark:bg-teal-500 dark:text-zinc-950"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>

          <div className="space-y-5 lg:col-span-7">
            <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 dark:border-white/[0.08] dark:bg-[#111216]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Clock className="h-5 w-5 text-teal-500" />
                  <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                    จำลองวันและเวลา (Time-Travel)
                  </h3>
                </div>
                <input
                  type="datetime-local"
                  value={simTime}
                  onChange={(e) => setSimTime(e.target.value)}
                  className="tabular-nums h-10 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {TIME_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setSimTime(p.value)}
                    className={`pressable rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                      simTime === p.value
                        ? 'bg-teal-600 text-white dark:bg-teal-500 dark:text-zinc-950'
                        : 'border border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.09] dark:bg-white/[0.04] dark:text-zinc-200'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="mt-5 border-t border-zinc-100 pt-4 dark:border-white/[0.07]">
                <div className="mb-2.5 text-xs font-medium text-zinc-400">
                  ประโยคทดสอบยอดนิยม (คลิกเพื่อส่งทันที):
                </div>
                <div className="flex flex-wrap gap-2">
                  {SAMPLE_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void runSimulation({ message: q })}
                      className="pressable rounded-full border border-zinc-200 px-3.5 py-1.5 text-sm text-zinc-700 hover:border-teal-500/50 hover:text-teal-600 dark:border-white/10 dark:text-zinc-200 dark:hover:text-teal-300"
                    >
                      &ldquo;{q}&rdquo;
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 dark:border-white/[0.08] dark:bg-[#111216]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className="h-5 w-5 text-teal-500" />
                  <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                    ผลวิเคราะห์การทำงาน
                  </h3>
                </div>
                {lastDebug && (
                  <button
                    type="button"
                    onClick={() => setShowRawJson((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-teal-600 hover:underline dark:text-teal-400"
                  >
                    <Code2 className="h-4 w-4" />
                    {showRawJson ? 'ซ่อน Flex JSON' : 'ดู LINE Flex JSON'}
                  </button>
                )}
              </div>

              {!lastDebug ? (
                <div className="py-10 text-center text-sm text-zinc-400">
                  ลองส่งข้อความทดสอบด้านซ้ายเพื่อดูรายละเอียดความเร็วและความมั่นใจ
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl bg-zinc-50 p-3.5 dark:bg-white/[0.03]">
                      <div className="text-xs text-zinc-400">Stage</div>
                      <div className="mt-1 truncate font-mono text-sm font-semibold text-teal-600 dark:text-teal-400">
                        {lastDebug.stage}
                      </div>
                    </div>
                    <div className="rounded-xl bg-zinc-50 p-3.5 dark:bg-white/[0.03]">
                      <div className="text-xs text-zinc-400">Intent</div>
                      <div className="mt-1 truncate font-mono text-sm font-semibold">
                        {lastDebug.intent}
                      </div>
                    </div>
                    <div className="rounded-xl bg-zinc-50 p-3.5 dark:bg-white/[0.03]">
                      <div className="text-xs text-zinc-400">ความมั่นใจ</div>
                      <div className="tabular-nums mt-1 text-sm font-bold">
                        {Math.round(lastDebug.confidence * 100)}%
                      </div>
                    </div>
                    <div className="rounded-xl bg-zinc-50 p-3.5 dark:bg-white/[0.03]">
                      <div className="text-xs text-zinc-400">ความเร็ว</div>
                      <div className="tabular-nums mt-1 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        {lastDebug.latencyMs} ms
                      </div>
                    </div>
                  </div>

                  {showRawJson && (
                    <pre className="max-h-72 overflow-auto rounded-xl bg-zinc-950 p-4 font-mono text-xs text-zinc-200">
                      {JSON.stringify(lastDebug.lineMessages, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: SETTINGS & DATABASE */}
      {activeTab === 'settings' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 dark:border-white/[0.08] dark:bg-[#111216]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <ShieldCheck className="h-6 w-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                      ระบบรัน 24 ชั่วโมง (ฟรี 100%)
                    </h3>
                    {runtimeStatus?.webhookVerified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Webhook ปกติ
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                    ซ่อมตัวเองและอัปเดตลิงก์ LINE Webhook ให้อัตโนมัติเมื่ออินเทอร์เน็ตหลุดหรือเปิดเครื่องใหม่
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                {runtimeStatus?.webhookUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(runtimeStatus.webhookUrl!);
                      onToast('คัดลอก Webhook URL แล้ว');
                    }}
                    className="pressable inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 px-4 text-sm font-medium hover:bg-zinc-50 dark:border-white/10 dark:hover:bg-white/[0.06]"
                  >
                    <Copy className="h-4 w-4" />
                    คัดลอก URL
                  </button>
                )}
                <button
                  type="button"
                  disabled={syncingWebhook}
                  onClick={async () => {
                    setSyncingWebhook(true);
                    try {
                      await onSyncWebhook();
                    } finally {
                      setSyncingWebhook(false);
                    }
                  }}
                  className="pressable inline-flex h-10 items-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50 dark:bg-teal-500 dark:text-zinc-950"
                >
                  <RefreshCw className={`h-4 w-4 ${syncingWebhook ? 'animate-spin' : ''}`} />
                  ซิงค์ LINE Webhook
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Hospital Profile */}
            <form
              onSubmit={handleSaveSettings}
              className="space-y-4 rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-7 dark:border-white/[0.08] dark:bg-[#111216]"
            >
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  ข้อมูลพื้นฐานโรงพยาบาลกาฬสินธุ์
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  แสดงในการ์ดติดต่อ แผนที่ และข้อความต้อนรับ LINE OA
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3.5 text-sm sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">ชื่อโรงพยาบาล</label>
                  <input
                    type="text"
                    value={settings.hospital_name || ''}
                    onChange={(e) => setSettings({ ...settings, hospital_name: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">ชื่อย่อ</label>
                  <input
                    type="text"
                    value={settings.hospital_short_name || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, hospital_short_name: e.target.value })
                    }
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">เบอร์โทรหลัก</label>
                  <input
                    type="text"
                    value={settings.main_phone || ''}
                    onChange={(e) => setSettings({ ...settings, main_phone: e.target.value })}
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                    เบอร์คลินิกนอกเวลา (SMC)
                  </label>
                  <input
                    type="text"
                    value={settings.smc_phone || ''}
                    onChange={(e) => setSettings({ ...settings, smc_phone: e.target.value })}
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">สายด่วนฉุกเฉิน</label>
                  <input
                    type="text"
                    value={settings.emergency_phone || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, emergency_phone: e.target.value })
                    }
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">เว็บไซต์</label>
                  <input
                    type="text"
                    value={settings.website || ''}
                    onChange={(e) => setSettings({ ...settings, website: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">ที่อยู่</label>
                  <input
                    type="text"
                    value={settings.address || ''}
                    onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                    ลิงก์ Google Maps
                  </label>
                  <input
                    type="text"
                    value={settings.maps_url || ''}
                    onChange={(e) => setSettings({ ...settings, maps_url: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="pressable h-11 rounded-xl bg-teal-600 px-6 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50 dark:bg-teal-500 dark:text-zinc-950"
                >
                  {savingSettings ? 'กำลังบันทึก...' : 'บันทึกข้อมูลโรงพยาบาล'}
                </button>
              </div>
            </form>

            {/* Database & Backup */}
            <div className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-5 dark:border-white/[0.08] dark:bg-[#111216]">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Database className="h-5 w-5 text-teal-500" />
                    <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                      ฐานข้อมูล & สำรองข้อมูล
                    </h3>
                  </div>
                  {dbStats && (
                    <span className="tabular-nums rounded-lg bg-emerald-500/12 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      {dbStats.journalMode.toUpperCase()} • {(dbStats.fileSizeBytes / 1024).toFixed(0)} KB
                    </span>
                  )}
                </div>

                {dbStats && (
                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-zinc-100 bg-zinc-50/70 p-3.5 text-center dark:border-white/[0.07] dark:bg-white/[0.025]">
                    <div>
                      <div className="tabular-nums text-base font-bold text-zinc-900 dark:text-white">
                        {dbStats.tableCounts.clinics ?? 0}
                      </div>
                      <div className="text-xs text-zinc-500">คลินิก</div>
                    </div>
                    <div>
                      <div className="tabular-nums text-base font-bold text-zinc-900 dark:text-white">
                        {dbStats.tableCounts.faqs ?? 0}
                      </div>
                      <div className="text-xs text-zinc-500">FAQ</div>
                    </div>
                    <div>
                      <div className="tabular-nums text-base font-bold text-zinc-900 dark:text-white">
                        {dbStats.totalRows}
                      </div>
                      <div className="text-xs text-zinc-500">รวม 11 ตาราง</div>
                    </div>
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    disabled={optimizingDb}
                    onClick={async () => {
                      setOptimizingDb(true);
                      try {
                        const res = await apiFetch<{ ok: boolean; stats: DatabaseStats }>(
                          '/admin/api/db/optimize',
                          { method: 'POST', body: JSON.stringify({ vacuum: true }) },
                        );
                        setDbStats(res.stats);
                        onToast(
                          res.ok
                            ? 'จัดระเบียบฐานข้อมูล (VACUUM + WAL) เรียบร้อย'
                            : 'จัดระเบียบเสร็จสิ้น',
                        );
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : 'Optimize ไม่สำเร็จ');
                      } finally {
                        setOptimizingDb(false);
                      }
                    }}
                    className="pressable flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-500/15 text-sm font-semibold text-teal-700 hover:bg-teal-500/25 disabled:opacity-50 dark:text-teal-300"
                  >
                    <RefreshCw className={`h-4 w-4 ${optimizingDb ? 'animate-spin' : ''}`} />
                    {optimizingDb ? 'กำลังจัดระเบียบ...' : 'จัดระเบียบ & Optimize ฐานข้อมูล'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      window.location.href = '/admin/api/backup';
                    }}
                    className="pressable flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 text-sm font-semibold text-zinc-800 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/[0.04] dark:text-zinc-100 dark:hover:bg-white/[0.08]"
                  >
                    <Download className="h-4 w-4 text-teal-500" />
                    ดาวน์โหลดไฟล์สำรอง (.json)
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleRestoreFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="pressable flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-300 text-sm font-medium text-zinc-600 hover:border-teal-500 hover:text-teal-600 dark:border-white/15 dark:text-zinc-300"
                  >
                    <Upload className="h-4 w-4" />
                    อัปโหลดไฟล์ .json กู้คืนข้อมูล
                  </button>
                </div>
              </div>

              <div className="mt-5 rounded-xl border border-zinc-100 bg-zinc-50/70 p-3.5 text-xs text-zinc-500 dark:border-white/[0.07] dark:bg-white/[0.02] dark:text-zinc-400">
                <div>• SQLite Live: ./data/hospital.sqlite (สำรองรายวันอัตโนมัติ)</div>
                <div className="mt-1">• PostgreSQL 17: localhost:5432 / kalasin_hospital</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
