/**
 * @file frontend/src/screens/LiveChatPage.tsx
 * @description หน้าศูนย์แชทสดผู้ป่วย (Bot + Human Handover)
 *   - มีโหมดขยายอ่านแชทเต็มจอ, ปรับขนาดตัวอักษรใหญ่, เมนูดรอปดาวน์ข้อความด่วน/ส่งการ์ดคลินิก
 *   - ช่องพิมพ์ตอบขยายสูงอัตโนมัติ (กด Enter ส่งทันที) และปุ่มพักบอท/คืนให้บอทดูแลต่อ
 */

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  BookOpen,
  Bot,
  Building2,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  Tag,
  Type,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch, formatRelativeTh } from '@/helpers/backend-api';
import type {
  ChatDepartmentTag,
  ChatMessage,
  ChatPriority,
  ChatSession,
  Clinic,
  ConcurrencyStats,
  FaqCategory,
  LiveAvailabilityStatus,
  StaffTemplate,
} from '@/helpers/data-types';

const DEPARTMENT_TAGS: ChatDepartmentTag[] = [
  'นัดหมาย',
  'ห้องบัตร',
  'สิทธิ/ใบส่งตัว',
  'ห้องยา/แล็บ',
  'ทันตกรรม',
  'ฝากครรภ์/เด็ก',
  'อาการป่วย/คัดกรอง',
  'ทั่วไป',
];

interface LiveChatViewProps {
  sessions: ChatSession[];
  clinics: Clinic[];
  concurrency?: ConcurrencyStats | null;
  liveAvailability?: LiveAvailabilityStatus | null;
  currentUsername: string;
  realtimeSignal?: { tick: number; userId: string };
  sseConnected?: boolean;
  selectedUserId: string | null;
  subTab?: string;
  onSelectUser: (userId: string) => void;
  onRefreshSessions: () => Promise<void>;
  onToast: (msg: string) => void;
  isActiveView: boolean;
}

type OpenPopover = 'none' | 'templates' | 'clinics';

export function LiveChatView({
  sessions,
  clinics,
  concurrency,
  liveAvailability,
  currentUsername,
  realtimeSignal,
  sseConnected,
  selectedUserId,
  subTab,
  onSelectUser,
  onRefreshSessions,
  onToast,
  isActiveView,
}: LiveChatViewProps) {
  const [filter, setFilter] = useState<'all' | 'human' | 'unread'>('all');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [visibleSessionsLimit, setVisibleSessionsLimit] = useState(50);
  const [returningAll, setReturningAll] = useState(false);

  // 1-Click Save-to-FAQ modal state
  const [faqModalOpen, setFaqModalOpen] = useState(false);
  const [savingFaq, setSavingFaq] = useState(false);
  const [faqDraft, setFaqDraft] = useState<{
    question_th: string;
    answer_th: string;
    keywordsText: string;
    category: FaqCategory;
  }>({
    question_th: '',
    answer_th: '',
    keywordsText: '',
    category: 'general',
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeSession, setActiveSession] = useState<ChatSession | null>(null);
  const [templates, setTemplates] = useState<StaffTemplate[]>([]);
  const [instantSend, setInstantSend] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);

  // Ergonomic reading & popover states
  const [expandChat, setExpandChat] = useState(false);
  const [largeText, setLargeText] = useState(false);
  const [openPopover, setOpenPopover] = useState<OpenPopover>('none');
  const [clinicSearch, setClinicSearch] = useState('');
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Add template modal
  const [showTplModal, setShowTplModal] = useState(false);
  const [newTplLabel, setNewTplLabel] = useState('');
  const [newTplText, setNewTplText] = useState('');

  const streamRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const popoverContainerRef = useRef<HTMLDivElement>(null);
  const lastMsgSigRef = useRef('');

  // Sync subTab filter from Sidebar dropdown ("ทั้งหมด" / "รอเจ้าหน้าที่ตอบ" / "ยังไม่อ่าน")
  useEffect(() => {
    if (subTab === 'all' || subTab === 'human' || subTab === 'unread') {
      setFilter(subTab);
    }
  }, [subTab]);

  useEffect(() => {
    apiFetch<{ templates: StaffTemplate[] }>('/admin/api/handover/templates')
      .then((res) => setTemplates(res.templates || []))
      .catch(() => {});
  }, []);

  // Close popovers on outside click or Escape
  useEffect(() => {
    if (openPopover === 'none') return;
    function onDocClick(e: MouseEvent) {
      if (popoverContainerRef.current && !popoverContainerRef.current.contains(e.target as Node)) {
        setOpenPopover('none');
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpenPopover('none');
    }
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [openPopover]);

  // Auto-grow composer textarea cleanly between 44px and 150px
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(150, Math.max(44, el.scrollHeight))}px`;
  }, [replyText]);

  function scrollToBottom(smooth = false) {
    const el = streamRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    setShowScrollBottom(false);
  }

  function handleStreamScroll() {
    const el = streamRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distFromBottom > 140);
  }

  async function fetchMessages(userId: string, silent = false) {
    const shouldMarkRead =
      !silent || (isActiveView && document.visibilityState === 'visible' && document.hasFocus());
    const qs = shouldMarkRead ? '?markRead=1' : '?markRead=0';
    const data = await apiFetch<{ session: ChatSession | null; messages: ChatMessage[] }>(
      `/admin/api/handover/sessions/${encodeURIComponent(userId)}/messages${qs}`,
    );
    setActiveSession(data.session);
    const list = data.messages || [];
    const lastId = list.length > 0 ? list[list.length - 1]!.id : 0;
    const sig = `${userId}:${list.length}:${lastId}`;
    if (sig !== lastMsgSigRef.current) {
      lastMsgSigRef.current = sig;
      setMessages(list);
      requestAnimationFrame(() => scrollToBottom(false));
    }
  }

  useEffect(() => {
    if (!selectedUserId) return;
    lastMsgSigRef.current = '';
    fetchMessages(selectedUserId, false)
      .then(() => onRefreshSessions())
      .catch(() => {});
    inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUserId]);

  // ดึงข้อความใหม่ทันที (< 50ms) เมื่อ SSE แจ้งเตือนว่ามีข้อความเข้าห้องที่เปิดอยู่
  useEffect(() => {
    if (!isActiveView || !selectedUserId || !realtimeSignal?.tick) return;
    if (realtimeSignal.userId === '*' || realtimeSignal.userId === selectedUserId) {
      fetchMessages(selectedUserId, true).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realtimeSignal?.tick, selectedUserId, isActiveView]);

  // โพลสำรองทุก 12 วินาที (เผื่อกรณีเบราว์เซอร์ตัด SSE ชั่วคราว)
  useEffect(() => {
    if (!isActiveView || !selectedUserId) return;
    const t = setInterval(() => {
      fetchMessages(selectedUserId, true).catch(() => {});
    }, 12000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveView, selectedUserId]);

  async function sendReply(opts: {
    text?: string;
    clinicId?: string;
    closeAndReturnToBot?: boolean;
  }) {
    if (!selectedUserId) return;
    setSending(true);
    setOpenPopover('none');

    const tempId = -Date.now();
    if (opts.text) {
      setMessages((prev) => [
        ...prev,
        {
          id: tempId,
          user_id: selectedUserId,
          sender: 'staff',
          message_text: opts.text!,
          created_at: new Date().toISOString(),
        },
      ]);
      requestAnimationFrame(() => scrollToBottom(true));
    }

    try {
      await apiFetch(`/admin/api/handover/sessions/${encodeURIComponent(selectedUserId)}/reply`, {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      onToast(
        opts.closeAndReturnToBot
          ? 'ส่งข้อความและคืนให้บอทดูแลต่อแล้ว'
          : opts.clinicId
            ? 'ส่งข้อมูลคลินิกเข้า LINE ผู้ป่วยแล้ว'
            : 'ส่งข้อความเข้า LINE เรียบร้อย',
      );
      lastMsgSigRef.current = '';
      await fetchMessages(selectedUserId, false);
      await onRefreshSessions();
    } catch (err) {
      if (opts.text) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
      }
      onToast('ส่งไม่สำเร็จ: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  async function switchMode(mode: 'BOT' | 'HUMAN') {
    if (!selectedUserId) return;
    try {
      await apiFetch(`/admin/api/handover/sessions/${encodeURIComponent(selectedUserId)}/mode`, {
        method: 'POST',
        body: JSON.stringify({ mode, notifyUser: true }),
      });
      onToast(mode === 'HUMAN' ? 'พักบอทชั่วคราวแล้ว' : 'ปิดเคสและคืนให้บอทดูแลต่อแล้ว');
      lastMsgSigRef.current = '';
      await fetchMessages(selectedUserId, false);
      await onRefreshSessions();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'เปลี่ยนโหมดไม่สำเร็จ');
    }
  }

  async function returnAllWaitingToBot() {
    setReturningAll(true);
    try {
      const res = await apiFetch<{ ok: boolean; updatedCount: number }>(
        '/admin/api/handover/return-all-bot',
        { method: 'POST', body: '{}' },
      );
      onToast(`คืนโหมดบอทอัตโนมัติทั้งหมด (${res.updatedCount} ห้อง) เรียบร้อย`);
      lastMsgSigRef.current = '';
      if (selectedUserId) await fetchMessages(selectedUserId, false);
      await onRefreshSessions();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'คืนโหมดบอททั้งหมดไม่สำเร็จ');
    } finally {
      setReturningAll(false);
    }
  }

  async function assignOrTakeOver(release = false) {
    if (!selectedUserId) return;
    try {
      const res = await apiFetch<{ ok: boolean; session: ChatSession }>(
        `/admin/api/handover/sessions/${encodeURIComponent(selectedUserId)}/assign`,
        { method: 'POST', body: JSON.stringify({ release }) },
      );
      setActiveSession(res.session);
      await onRefreshSessions();
      onToast(release ? 'ปล่อยเคสให้ทีมแล้ว' : `รับดูแลเคสในชื่อ ${currentUsername} แล้ว`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'รับเคสไม่สำเร็จ');
    }
  }

  async function updateRoomMeta(patch: {
    department_tag?: ChatDepartmentTag;
    priority?: ChatPriority;
  }) {
    if (!selectedUserId) return;
    try {
      const res = await apiFetch<{ ok: boolean; session: ChatSession }>(
        `/admin/api/handover/sessions/${encodeURIComponent(selectedUserId)}/meta`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      setActiveSession(res.session);
      await onRefreshSessions();
      onToast('อัปเดตแท็กห้องแชทเรียบร้อย');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'อัปเดตแท็กไม่สำเร็จ');
    }
  }

  function openSaveFaqModal(staffMsgIndex: number) {
    const staffMsg = messages[staffMsgIndex];
    if (!staffMsg) return;
    let prevUserQuestion = '';
    for (let i = staffMsgIndex - 1; i >= 0; i--) {
      if (messages[i]?.sender === 'user') {
        prevUserQuestion = messages[i]!.message_text;
        break;
      }
    }
    const tag = activeSession?.department_tag;
    const mappedCategory: FaqCategory =
      tag === 'นัดหมาย'
        ? 'appointments'
        : tag === 'สิทธิ/ใบส่งตัว'
          ? 'rights'
          : tag === 'ห้องยา/แล็บ'
            ? 'pharmacy_lab'
            : tag === 'ทันตกรรม' || tag === 'ฝากครรภ์/เด็ก' || tag === 'อาการป่วย/คัดกรอง'
              ? 'clinical'
              : 'general';

    setFaqDraft({
      question_th: prevUserQuestion.slice(0, 280),
      answer_th: staffMsg.message_text.slice(0, 3400),
      keywordsText: '',
      category: mappedCategory,
    });
    setFaqModalOpen(true);
  }

  async function saveTemplates(next: StaffTemplate[]) {
    await apiFetch('/admin/api/handover/templates', {
      method: 'PUT',
      body: JSON.stringify({ templates: next }),
    });
    setTemplates(next);
  }

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (filter === 'human' && s.mode !== 'HUMAN') return false;
      if (filter === 'unread' && !(s.unread_count > 0)) return false;
      if (deptFilter === 'urgent' && s.priority !== 'urgent') return false;
      if (deptFilter !== 'all' && deptFilter !== 'urgent' && s.department_tag !== deptFilter) {
        return false;
      }
      const q = search.trim().toLowerCase();
      if (q) {
        const hay = `${s.display_name} ${s.last_message} ${s.department_tag} ${s.assigned_to} ${s.user_id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sessions, filter, deptFilter, search]);

  const lockedByOtherStaff = Boolean(
    activeSession?.assigned_to && activeSession.assigned_to !== currentUsername,
  );

  const filteredClinics = useMemo(() => {
    const q = clinicSearch.trim().toLowerCase();
    if (!q) return clinics;
    return clinics.filter((c) =>
      `${c.name_th} ${c.short_name_th} ${c.code} ${(c.aliases || []).join(' ')}`
        .toLowerCase()
        .includes(q),
    );
  }, [clinics, clinicSearch]);

  const waitingCount = useMemo(
    () => sessions.filter((s) => s.mode === 'HUMAN').length,
    [sessions],
  );
  const unreadSessionCount = useMemo(
    () => sessions.filter((s) => s.unread_count > 0).length,
    [sessions],
  );

  return (
    <div className="flex h-[calc(100vh-5.25rem)] min-h-[540px] gap-3">
      {/* Left Patient List — ซ่อนได้ใน 1 คลิกเพื่อขยายหน้าอ่านแชทเต็มจอ */}
      {!expandChat && (
        <div className="flex w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white lg:w-[300px] xl:w-[325px] dark:border-white/[0.08] dark:bg-[#111216]">
          {/* Compact Inbox Header */}
          <div className="space-y-2.5 border-b border-zinc-100 p-3 dark:border-white/[0.07]">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-zinc-900 dark:text-white">
                รายชื่อผู้ป่วย ({filteredSessions.length})
              </div>
              <div className="flex items-center gap-1">
                {waitingCount >= 2 && (
                  <button
                    type="button"
                    disabled={returningAll}
                    onClick={() => void returnAllWaitingToBot()}
                    title="คืนห้องที่รอเจ้าหน้าที่ทั้งหมดกลับเป็นบอทอัตโนมัติ"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 text-xs font-medium text-emerald-700 transition hover:bg-emerald-500/20 active:scale-[0.98] disabled:opacity-50 dark:text-emerald-400"
                  >
                    <Bot className="h-3.5 w-3.5" />
                    <span>คืนบอททั้งหมด</span>
                  </button>
                )}
                <a
                  href="https://chat.line.biz"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="เปิด chat.line.biz"
                  className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 px-2 text-xs font-medium text-zinc-600 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-300 dark:hover:bg-white/[0.06]"
                >
                  <span>LINE</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                <button
                  type="button"
                  onClick={() => onRefreshSessions()}
                  className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 text-zinc-500 hover:text-zinc-900 dark:border-white/[0.09] dark:text-zinc-300 dark:hover:bg-white/[0.06]"
                  title="รีเฟรชรายการแชท"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {concurrency && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-200/70 bg-zinc-50/80 px-2.5 py-1.5 text-[11px] text-zinc-500 dark:border-white/[0.07] dark:bg-zinc-900/70 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      sseConnected ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                  {sseConnected ? 'เรียลไทม์' : 'กำลังเชื่อม'} • {concurrency.maxConcurrency} คิว
                </span>
                {liveAvailability && (
                  <span
                    title={liveAvailability.reasonTh}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                      liveAvailability.isOnline
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                        : 'bg-zinc-200/80 text-zinc-600 dark:bg-white/10 dark:text-zinc-300'
                    }`}
                  >
                    {liveAvailability.isOnline ? 'ในเวลารับแชท' : 'นอกเวลาทำการ'}
                  </span>
                )}
              </div>
            )}

            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาชื่อ แผนก หรือข้อความ..."
                  className="h-9 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 pr-3 pl-9 text-xs text-zinc-900 outline-none focus:border-teal-500 dark:border-white/[0.09] dark:bg-[#161821] dark:text-zinc-100"
                />
              </div>
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                title="กรองตามแผนกหรือความเร่งด่วน"
                className="h-9 max-w-[116px] rounded-xl border border-zinc-200 bg-zinc-50/70 px-2 text-xs font-medium text-zinc-700 outline-none focus:border-teal-500 dark:border-white/[0.09] dark:bg-[#161821] dark:text-zinc-200"
              >
                <option value="all">ทุกแผนก</option>
                <option value="urgent">เฉพาะด่วน</option>
                {DEPARTMENT_TAGS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100/90 p-1 text-xs dark:bg-zinc-900">
              {(
                [
                  ['all', 'ทั้งหมด', 0],
                  ['human', 'รอพนักงาน', waitingCount],
                  ['unread', 'ยังไม่อ่าน', unreadSessionCount],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`flex items-center justify-center gap-1 rounded-lg py-1.5 font-medium transition-colors ${
                    filter === key
                      ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  <span>{label}</span>
                  {count > 0 && (
                    <span className="tabular-nums rounded-full bg-rose-500/15 px-1.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                      {count}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {filteredSessions.length === 0 ? (
              <div className="py-14 text-center text-sm text-zinc-400">
                ไม่มีรายการแชทในหมวดนี้
              </div>
            ) : (
              <>
                {filteredSessions.slice(0, visibleSessionsLimit).map((s) => {
                const selected = s.user_id === selectedUserId;
                const isHuman = s.mode === 'HUMAN';
                return (
                  <button
                    key={s.user_id}
                    type="button"
                    onClick={() => onSelectUser(s.user_id)}
                    className={`flex w-full items-start gap-3 rounded-xl p-2.5 text-left transition-colors ${
                      selected
                        ? 'bg-teal-500/12 ring-1 ring-teal-500/35 dark:bg-teal-500/15'
                        : 'hover:bg-zinc-50 dark:hover:bg-white/[0.035]'
                    }`}
                  >
                    <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-200 text-sm font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {s.picture_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.picture_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        (s.display_name || 'U').slice(0, 1)
                      )}
                      {isHuman && (
                        <span className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-amber-500 dark:border-[#111216]" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {s.display_name || `ผู้ใช้ ${s.user_id.slice(0, 8)}`}
                        </span>
                        <span className="tabular-nums shrink-0 text-[11px] text-zinc-400">
                          {formatRelativeTh(s.last_message_at)}
                        </span>
                      </div>

                      <div className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {s.last_message || '-'}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {s.priority === 'urgent' && (
                          <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                            ด่วน
                          </span>
                        )}
                        {s.unread_count > 0 && (
                          <span className="tabular-nums rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            {s.unread_count} ใหม่
                          </span>
                        )}
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                            isHuman
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                              : 'bg-zinc-100 text-zinc-500 dark:bg-white/[0.07] dark:text-zinc-400'
                          }`}
                        >
                          {isHuman ? 'โหมดพนักงาน' : 'บอทดูแล'}
                        </span>
                        {s.department_tag && s.department_tag !== 'ทั่วไป' && (
                          <span className="rounded-md bg-teal-500/10 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 dark:text-teal-300">
                            {s.department_tag}
                          </span>
                        )}
                        {s.assigned_to && (
                          <span className="rounded-md bg-indigo-500/12 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                            ดูแล: {s.assigned_to}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
                {filteredSessions.length > visibleSessionsLimit && (
                  <button
                    type="button"
                    onClick={() => setVisibleSessionsLimit((n) => n + 50)}
                    className="mt-1 w-full rounded-xl border border-zinc-200 py-2 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 dark:border-white/[0.08] dark:text-zinc-300 dark:hover:bg-white/[0.05]"
                  >
                    แสดงแชทเพิ่มเติม ({filteredSessions.length - visibleSessionsLimit} ห้อง)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Right Spacious Chat Reading & Reply Workspace */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#111216]">
        {!selectedUserId ? (
          <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-400 dark:bg-white/[0.05]">
              <MessageSquare className="h-6 w-6" />
            </div>
            <div className="text-base font-semibold text-zinc-800 dark:text-zinc-100">
              เลือกผู้ป่วยจากรายการด้านซ้าย
            </div>
            <p className="mt-1.5 max-w-sm text-sm text-zinc-500 dark:text-zinc-400">
              อ่านข้อความสะดวก ตอบกลับทันที ส่งข้อความด่วน หรือส่งข้อมูลเวลาทำการคลินิกเข้า LINE ได้ใน 1 คลิก
            </p>
          </div>
        ) : (
          <>
            {/* Compact & Functional Chat Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-2.5 dark:border-white/[0.07]">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-200 text-sm font-semibold dark:bg-zinc-800">
                  {activeSession?.picture_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={activeSession.picture_url}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    '👤'
                  )}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-bold text-zinc-900 dark:text-white">
                    {activeSession?.display_name || `ผู้ใช้ ${selectedUserId.slice(0, 10)}`}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs">
                    {activeSession?.mode === 'HUMAN' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
                        <UserCheck className="h-3.5 w-3.5" />
                        พนักงานกำลังดูแล (บอทพักอยู่)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                        <Bot className="h-3.5 w-3.5" />
                        บอทดูแลอัตโนมัติ
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Reading Ergonomics + Department Tag + Assign + Bot Mode Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                {activeSession && (
                  <>
                    <div className="inline-flex h-9 items-center gap-1 rounded-xl border border-zinc-200 bg-zinc-50/70 px-2 dark:border-white/[0.09] dark:bg-[#161821]">
                      <Tag className="h-3.5 w-3.5 text-teal-500" />
                      <select
                        value={activeSession.department_tag || 'ทั่วไป'}
                        onChange={(e) =>
                          void updateRoomMeta({
                            department_tag: e.target.value as ChatDepartmentTag,
                          })
                        }
                        title="เปลี่ยนแท็กแผนกของเคสนี้"
                        className="bg-transparent text-xs font-medium text-zinc-700 outline-none dark:text-zinc-200"
                      >
                        {DEPARTMENT_TAGS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        void updateRoomMeta({
                          priority: activeSession.priority === 'urgent' ? 'normal' : 'urgent',
                        })
                      }
                      title="สลับป้ายเคสด่วน"
                      className={`inline-flex h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition active:scale-[0.98] ${
                        activeSession.priority === 'urgent'
                          ? 'border-rose-500/40 bg-rose-500/12 text-rose-600 dark:text-rose-400'
                          : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-300 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span className="hidden xl:inline">
                        {activeSession.priority === 'urgent' ? 'ด่วน' : 'ปกติ'}
                      </span>
                    </button>

                    {activeSession.assigned_to === currentUsername ? (
                      <button
                        type="button"
                        onClick={() => void assignOrTakeOver(true)}
                        title="ปล่อยเคสให้เจ้าหน้าที่อื่นรับต่อได้"
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-2.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-500/20 active:scale-[0.98] dark:text-indigo-300"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>ดูแลโดยคุณ</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void assignOrTakeOver(false)}
                        title={
                          activeSession.assigned_to
                            ? `รับช่วงต่อจาก ${activeSession.assigned_to}`
                            : 'กดรับดูแลเคสนี้เพื่อกันตอบชนกัน'
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 px-2.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-50 active:scale-[0.98] dark:border-white/[0.09] dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                      >
                        <UserCheck className="h-3.5 w-3.5 text-teal-500" />
                        <span>{activeSession.assigned_to ? 'รับช่วงต่อ' : 'รับเคสนี้'}</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setLargeText((v) => !v)}
                  title="สลับขนาดตัวอักษรอ่านแชท (ปกติ / ใหญ่)"
                  className={`transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                    largeText
                      ? 'border-teal-500/40 bg-teal-500/12 text-teal-700 dark:text-teal-300'
                      : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-300 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <Type className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{largeText ? 'อักษรใหญ่' : 'ขนาดอักษร'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setExpandChat((v) => !v)}
                  title={expandChat ? 'แสดงรายชื่อผู้ป่วยด้านซ้าย' : 'ซ่อนรายชื่อเพื่ออ่านแชทเต็มจอ'}
                  className={`transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                    expandChat
                      ? 'border-teal-500/40 bg-teal-500/12 text-teal-700 dark:text-teal-300'
                      : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-300 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {expandChat ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">แสดงรายชื่อ</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">ขยายอ่านแชท</span>
                    </>
                  )}
                </button>

                {activeSession?.mode !== 'HUMAN' ? (
                  <button
                    type="button"
                    onClick={() => switchMode('HUMAN')}
                    className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                  >
                    <PauseCircle className="h-4 w-4 text-amber-500" />
                    <span>พักบอท</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchMode('BOT')}
                    className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>ปิดเคสคืนบอท</span>
                  </button>
                )}
              </div>
            </div>

            {/* Spacious Message Stream (พื้นที่อ่านแชทหลัก ~75% ของจอ!) */}
            <div className="relative min-h-0 flex-1">
              <div
                ref={streamRef}
                onScroll={handleStreamScroll}
                className="h-full space-y-4 overflow-y-auto bg-zinc-50/70 px-5 py-5 dark:bg-[#0c0d11]"
              >
                {messages.length === 0 ? (
                  <div className="py-20 text-center text-sm text-zinc-400">
                    ยังไม่มีประวัติข้อความในห้องแชทนี้
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const isUser = m.sender === 'user';
                    const isStaff = m.sender === 'staff';
                    const currDay = new Date(m.created_at).toLocaleDateString('th-TH', {
                      day: 'numeric',
                      month: 'short',
                      year: '2-digit',
                    });
                    const prevDay =
                      idx > 0
                        ? new Date(messages[idx - 1]!.created_at).toLocaleDateString('th-TH', {
                            day: 'numeric',
                            month: 'short',
                            year: '2-digit',
                          })
                        : null;

                    return (
                      <React.Fragment key={m.id}>
                        {currDay !== prevDay && (
                          <div className="flex justify-center py-1">
                            <span className="rounded-full border border-zinc-200/80 bg-white px-3 py-0.5 text-[11px] font-medium text-zinc-500 dark:border-white/[0.08] dark:bg-[#151720] dark:text-zinc-400">
                              {currDay}
                            </span>
                          </div>
                        )}

                        <div
                          className={`flex flex-col ${isUser ? 'items-start' : 'items-end'}`}
                        >
                          <div
                            className={`max-w-[84%] rounded-2xl px-4 py-3 leading-relaxed whitespace-pre-wrap ${
                              largeText ? 'text-[17px]' : 'text-[15px]'
                            } ${
                              isUser
                                ? 'rounded-bl-sm border border-zinc-200 bg-white text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100'
                                : isStaff
                                  ? 'rounded-br-sm bg-teal-700 text-white dark:bg-teal-600 dark:text-white'
                                  : 'rounded-br-sm border border-zinc-200/80 bg-zinc-100 text-zinc-800 dark:border-zinc-800 dark:bg-zinc-800/80 dark:text-zinc-100'
                            }`}
                          >
                            {m.message_text}
                          </div>
                          <div className="mt-1 flex items-center gap-2 px-1 text-xs text-zinc-400">
                            <span className="tabular-nums">
                              {isUser ? 'ผู้ป่วย' : isStaff ? 'เจ้าหน้าที่' : 'ระบบอัตโนมัติ'} •{' '}
                              {new Date(m.created_at).toLocaleTimeString('th-TH', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            {isStaff && (
                              <button
                                type="button"
                                onClick={() => openSaveFaqModal(idx)}
                                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-teal-600 transition hover:bg-teal-500/10 dark:text-teal-400"
                                title="บันทึกคำถามและคำตอบนี้เข้าคลัง FAQ เพื่อให้บอทตอบแทนในครั้งถัดไป"
                              >
                                <BookOpen className="h-3 w-3" />
                                เก็บเป็น FAQ
                              </button>
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
              </div>

              {/* Scroll-to-latest Floating Button */}
              {showScrollBottom && (
                <button
                  type="button"
                  onClick={() => scrollToBottom(true)}
                  className="transition active:scale-[0.98] disabled:active:scale-100 animate-pop absolute right-5 bottom-4 inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white/95 px-3.5 py-2 text-xs font-semibold text-zinc-700 shadow-lg backdrop-blur-sm hover:border-teal-500 hover:text-teal-600 dark:border-white/15 dark:bg-[#181b25]/95 dark:text-zinc-100"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>ไปข้อความล่าสุด</span>
                </button>
              )}
            </div>

            {/* Sleek Compact Composer + Floating Popover Dropdowns (ประหยัดพื้นที่แนวตั้งกว่า 150px!) */}
            <div
              ref={popoverContainerRef}
              className="relative border-t border-zinc-100 bg-white px-4 pt-2.5 pb-3 dark:border-white/[0.07] dark:bg-[#111216]"
            >
              {/* Upward Popover 1: ข้อความด่วน */}
              {openPopover === 'templates' && (
                <div className="animate-pop absolute right-4 bottom-full left-4 z-30 mb-2 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl sm:right-auto sm:w-[460px] dark:border-white/[0.12] dark:bg-[#151720]">
                  <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-4 py-2.5 dark:border-white/[0.07]">
                    <div className="flex items-center gap-3 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-bold text-zinc-800 dark:text-white">
                        <Zap className="h-3.5 w-3.5 text-amber-500" />
                        ข้อความตอบด่วน ({templates.length})
                      </span>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                        <input
                          type="checkbox"
                          checked={instantSend}
                          onChange={(e) => setInstantSend(e.target.checked)}
                          className="h-3.5 w-3.5 accent-teal-500"
                        />
                        <span>คลิกแล้วส่งทันที</span>
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenPopover('none');
                          setNewTplLabel('');
                          setNewTplText('');
                          setShowTplModal(true);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-teal-600 hover:underline dark:text-teal-400"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        เพิ่มใหม่
                      </button>
                      <button
                        type="button"
                        onClick={() => setOpenPopover('none')}
                        className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="max-h-72 divide-y divide-zinc-100 overflow-y-auto p-1.5 dark:divide-white/[0.05]">
                    {templates.map((t) => (
                      <div
                        key={t.id}
                        className="group flex items-start justify-between gap-2 rounded-xl px-3 py-2.5 hover:bg-zinc-50 dark:hover:bg-white/[0.04]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (instantSend) {
                              void sendReply({ text: t.text });
                            } else {
                              setReplyText(t.text);
                              setOpenPopover('none');
                              inputRef.current?.focus();
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-sm font-semibold text-zinc-900 group-hover:text-teal-600 dark:text-zinc-100 dark:group-hover:text-teal-300">
                            {t.label}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-xs text-zinc-500 dark:text-zinc-400">
                            {t.text}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void saveTemplates(templates.filter((item) => item.id !== t.id))
                          }
                          className="mt-0.5 rounded-lg p-1 text-zinc-300 hover:bg-rose-500/10 hover:text-rose-500 dark:text-zinc-600"
                          title="ลบข้อความด่วนนี้"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Upward Popover 2: ส่งข้อมูลเวลาทำการคลินิกแบบสด (ค้นหา + ส่งใน 1 คลิก) */}
              {openPopover === 'clinics' && (
                <div className="animate-pop absolute right-4 bottom-full left-4 z-30 mb-2 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl sm:right-auto sm:left-32 sm:w-[420px] dark:border-white/[0.12] dark:bg-[#151720]">
                  <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2.5 dark:border-white/[0.07]">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-800 dark:text-white">
                      <Building2 className="h-3.5 w-3.5 text-teal-500" />
                      ส่งข้อมูลเวลาทำการคลินิกเข้า LINE (1 คลิก)
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenPopover('none')}
                      className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="border-b border-zinc-100 p-2.5 dark:border-white/[0.07]">
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                      <input
                        type="text"
                        autoFocus
                        value={clinicSearch}
                        onChange={(e) => setClinicSearch(e.target.value)}
                        placeholder="ค้นหาคลินิก เช่น ทันตกรรม, ห้องยา, SMC..."
                        className="h-9 w-full rounded-xl border border-zinc-200 bg-zinc-50 pr-3 pl-8.5 text-xs text-zinc-900 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#1a1d28] dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="max-h-64 divide-y divide-zinc-100 overflow-y-auto p-1.5 dark:divide-white/[0.05]">
                    {filteredClinics.length === 0 ? (
                      <div className="py-8 text-center text-xs text-zinc-400">
                        ไม่พบคลินิกที่ค้นหา
                      </div>
                    ) : (
                      filteredClinics.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          disabled={sending}
                          onClick={() => {
                            setClinicSearch('');
                            void sendReply({ clinicId: c.id });
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left hover:bg-teal-500/10 disabled:opacity-40"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                              {c.name_th}
                            </div>
                            <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                              {c.building || 'โรงพยาบาลกาฬสินธุ์'}
                            </div>
                          </div>
                          <span className="shrink-0 rounded-lg bg-teal-500/15 px-2.5 py-1 text-xs font-semibold text-teal-700 dark:text-teal-300">
                            ส่งข้อมูล
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* Slim Toolbar Row (Dropdown Triggers) */}
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenPopover((p) => (p === 'templates' ? 'none' : 'templates'))
                    }
                    className={`transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      openPopover === 'templates'
                        ? 'border-amber-500/50 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.09] dark:bg-[#171922] dark:text-zinc-200 dark:hover:bg-white/[0.07]'
                    }`}
                  >
                    <Zap className="h-3.5 w-3.5 text-amber-500" />
                    <span>ข้อความด่วน</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 opacity-70 transition-transform ${
                        openPopover === 'templates' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setOpenPopover((p) => (p === 'clinics' ? 'none' : 'clinics'))
                    }
                    className={`transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      openPopover === 'clinics'
                        ? 'border-teal-500/50 bg-teal-500/12 text-teal-700 dark:text-teal-300'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.09] dark:bg-[#171922] dark:text-zinc-200 dark:hover:bg-white/[0.07]'
                    }`}
                  >
                    <Building2 className="h-3.5 w-3.5 text-teal-500" />
                    <span>ส่งข้อมูลคลินิก</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 opacity-70 transition-transform ${
                        openPopover === 'clinics' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>

                <span className="hidden text-[11px] text-zinc-400 md:inline">
                  กด Enter ส่งทันที • Shift+Enter ขึ้นบรรทัดใหม่
                </span>
              </div>

              {/* Conflict Lock Banner (ป้องกันแอดมิน 2 คนพิมพ์ตอบชนกัน) */}
              {lockedByOtherStaff && (
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    เคสนี้กำลังดูแลโดย <strong>{activeSession?.assigned_to}</strong> (ล็อกช่องพิมพ์กันตอบชนกัน)
                  </span>
                  <button
                    type="button"
                    onClick={() => void assignOrTakeOver(false)}
                    className="rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400 active:scale-[0.98]"
                  >
                    รับช่วงต่อ (Take Over)
                  </button>
                </div>
              )}

              {/* Clean Single-Row Auto-Growing Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!replyText.trim() || sending || lockedByOtherStaff) return;
                  const txt = replyText.trim();
                  setReplyText('');
                  void sendReply({ text: txt });
                }}
                className="flex items-end gap-2"
              >
                <textarea
                  ref={inputRef}
                  rows={1}
                  disabled={lockedByOtherStaff}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (replyText.trim() && !sending && !lockedByOtherStaff) {
                        const txt = replyText.trim();
                        setReplyText('');
                        void sendReply({ text: txt });
                      }
                    }
                  }}
                  placeholder={
                    lockedByOtherStaff
                      ? `กำลังดูแลโดย ${activeSession?.assigned_to} — กด "รับช่วงต่อ" เพื่อตอบเคสนี้`
                      : 'พิมพ์ข้อความตอบผู้ป่วย...'
                  }
                  className="max-h-[150px] min-h-[44px] flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 outline-none transition-colors focus:border-teal-500 focus:bg-white disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/[0.1] dark:bg-[#161821] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-teal-400 dark:focus:bg-[#1a1d28]"
                />
                <button
                  type="submit"
                  disabled={!replyText.trim() || sending || lockedByOtherStaff}
                  className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-40 dark:bg-teal-500 dark:text-zinc-950"
                >
                  <Send className="h-4 w-4" />
                  <span>ส่งเข้า LINE</span>
                </button>
                <button
                  type="button"
                  disabled={sending || lockedByOtherStaff}
                  title="ส่งข้อความนี้พร้อมคืนระบบให้บอทดูแลต่อทันที"
                  onClick={() => {
                    const txt =
                      replyText.trim() ||
                      'ยินดีให้บริการครับ หากต้องการสอบถามข้อมูลเพิ่มเติมสามารถทักมาได้ตลอด 24 ชม. ครับ';
                    setReplyText('');
                    void sendReply({ text: txt, closeAndReturnToBot: true });
                  }}
                  className="transition active:scale-[0.98] disabled:active:scale-100 hidden h-11 shrink-0 items-center justify-center rounded-xl border border-zinc-200 px-3 text-xs font-semibold text-zinc-600 hover:bg-zinc-50 disabled:opacity-40 sm:inline-flex dark:border-white/[0.09] dark:text-zinc-300 dark:hover:bg-white/[0.06]"
                >
                  ส่ง + คืนบอท
                </button>
              </form>
            </div>
          </>
        )}
      </div>

      {/* 1-Click Save Staff Reply to FAQ Modal (สถานะรอหน่วยงานยืนยัน) */}
      {faqModalOpen && selectedUserId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setFaqModalOpen(false)}
        >
          <div
            className="animate-pop w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#14151b]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  เก็บคำตอบเป็นคลังความรู้ FAQ (1 คลิก)
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  บันทึกทันทีในสถานะ &ldquo;รอหน่วยงานยืนยัน&rdquo; เพื่อให้บอทช่วยตอบแทนในครั้งถัดไป
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFaqModalOpen(false)}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!faqDraft.question_th.trim() || !faqDraft.answer_th.trim()) return;
                setSavingFaq(true);
                try {
                  const keywords = faqDraft.keywordsText
                    .split(',')
                    .map((k) => k.trim())
                    .filter(Boolean);
                  await apiFetch(
                    `/admin/api/handover/sessions/${encodeURIComponent(selectedUserId)}/save-faq`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        category: faqDraft.category,
                        question_th: faqDraft.question_th.trim(),
                        answer_th: faqDraft.answer_th.trim(),
                        keywords,
                      }),
                    },
                  );
                  setFaqModalOpen(false);
                  onToast('บันทึกเข้าคลัง FAQ (รอหน่วยงานยืนยัน) และสอนบอททันทีแล้ว');
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'บันทึก FAQ ไม่สำเร็จ');
                } finally {
                  setSavingFaq(false);
                }
              }}
              className="space-y-3.5 text-sm"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-500">
                  คำถามจากผู้ป่วย
                </label>
                <input
                  type="text"
                  required
                  value={faqDraft.question_th}
                  onChange={(e) => setFaqDraft({ ...faqDraft, question_th: e.target.value })}
                  placeholder="เช่น ขอใบรับรองแพทย์ต้องติดต่อชั้นไหน?"
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-500">หมวดหมู่</label>
                  <select
                    value={faqDraft.category}
                    onChange={(e) =>
                      setFaqDraft({ ...faqDraft, category: e.target.value as FaqCategory })
                    }
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  >
                    <option value="general">ทั่วไป</option>
                    <option value="hours">เวลาทำการ</option>
                    <option value="appointments">นัดหมาย</option>
                    <option value="rights">สิทธิรักษา / ใบส่งตัว</option>
                    <option value="pharmacy_lab">ห้องยา / ห้องแล็บ</option>
                    <option value="clinical">คลินิก / อาการ</option>
                    <option value="documents">เอกสาร / ใบรับรอง</option>
                    <option value="location">สถานที่ / แผนที่</option>
                    <option value="contact">เบอร์โทรติดต่อ</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-500">
                    คีย์เวิร์ดเพิ่มเติม (คั่นด้วย ,)
                  </label>
                  <input
                    type="text"
                    value={faqDraft.keywordsText}
                    onChange={(e) => setFaqDraft({ ...faqDraft, keywordsText: e.target.value })}
                    placeholder="เว้นว่างให้สร้างอัตโนมัติ"
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-500">
                  คำตอบมาตรฐานสำหรับบอท
                </label>
                <textarea
                  rows={4}
                  required
                  value={faqDraft.answer_th}
                  onChange={(e) => setFaqDraft({ ...faqDraft, answer_th: e.target.value })}
                  className="w-full rounded-xl border border-zinc-200 bg-transparent p-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFaqModalOpen(false)}
                  className="h-10 rounded-xl border border-zinc-200 px-4 text-sm transition active:scale-[0.98] dark:border-white/10"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingFaq}
                  className="h-10 rounded-xl bg-teal-600 px-5 text-sm font-semibold text-white transition hover:bg-teal-500 active:scale-[0.98] disabled:opacity-50 dark:bg-teal-500 dark:text-zinc-950"
                >
                  {savingFaq ? 'กำลังบันทึก...' : 'บันทึกเป็น FAQ ทันที'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Quick Template Modal */}
      {showTplModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setShowTplModal(false)}
        >
          <div
            className="animate-pop w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#14151b]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-5 flex items-center justify-between">
              <h3 className="text-base font-bold">เพิ่มข้อความตอบด่วน</h3>
              <button
                type="button"
                onClick={() => setShowTplModal(false)}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newTplLabel.trim() || !newTplText.trim()) return;
                const next = [
                  ...templates,
                  {
                    id: 'tpl-' + Date.now().toString(36),
                    label: newTplLabel.trim(),
                    text: newTplText.trim(),
                  },
                ];
                await saveTemplates(next);
                setShowTplModal(false);
                onToast('บันทึกข้อความตอบด่วนแล้ว');
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1.5 block text-sm font-medium text-zinc-600 dark:text-zinc-300">
                  ชื่อปุ่มสั้นๆ
                </label>
                <input
                  type="text"
                  required
                  maxLength={35}
                  value={newTplLabel}
                  onChange={(e) => setNewTplLabel(e.target.value)}
                  placeholder="เช่น แจ้งเวลาเจาะเลือด"
                  className="h-11 w-full rounded-xl border border-zinc-200 bg-transparent px-4 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-zinc-600 dark:text-zinc-300">
                  ข้อความที่จะส่งให้ผู้ป่วย
                </label>
                <textarea
                  rows={4}
                  required
                  value={newTplText}
                  onChange={(e) => setNewTplText(e.target.value)}
                  placeholder="พิมพ์ข้อความ..."
                  className="w-full rounded-xl border border-zinc-200 bg-transparent p-3.5 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowTplModal(false)}
                  className="transition active:scale-[0.98] disabled:active:scale-100 h-10 rounded-xl border border-zinc-200 px-4 text-sm dark:border-white/10"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="transition active:scale-[0.98] disabled:active:scale-100 h-10 rounded-xl bg-teal-600 px-5 text-sm font-semibold text-white dark:bg-teal-500 dark:text-zinc-950"
                >
                  บันทึก
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
