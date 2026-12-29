'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Building2,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  PauseCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch, formatRelativeTh } from '@/helpers/backend-api';
import type { ChatMessage, ChatSession, Clinic, StaffTemplate } from '@/helpers/data-types';

interface LiveChatViewProps {
  sessions: ChatSession[];
  clinics: Clinic[];
  selectedUserId: string | null;
  onSelectUser: (userId: string) => void;
  onRefreshSessions: () => Promise<void>;
  onToast: (msg: string) => void;
  isActiveView: boolean;
}

export function LiveChatView({
  sessions,
  clinics,
  selectedUserId,
  onSelectUser,
  onRefreshSessions,
  onToast,
  isActiveView,
}: LiveChatViewProps) {
  const [filter, setFilter] = useState<'all' | 'human' | 'unread'>('all');
  const [search, setSearch] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeSession, setActiveSession] = useState<ChatSession | null>(null);
  const [templates, setTemplates] = useState<StaffTemplate[]>([]);
  const [instantSend, setInstantSend] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [selectedClinicId, setSelectedClinicId] = useState('');
  const [sending, setSending] = useState(false);

  // Add template modal
  const [showTplModal, setShowTplModal] = useState(false);
  const [newTplLabel, setNewTplLabel] = useState('');
  const [newTplText, setNewTplText] = useState('');

  const streamRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastMsgSigRef = useRef('');

  useEffect(() => {
    apiFetch<{ templates: StaffTemplate[] }>('/admin/api/handover/templates')
      .then((res) => setTemplates(res.templates || []))
      .catch(() => {});
  }, []);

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
      requestAnimationFrame(() => {
        if (streamRef.current) {
          streamRef.current.scrollTop = streamRef.current.scrollHeight;
        }
      });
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

  useEffect(() => {
    if (!isActiveView || !selectedUserId) return;
    const t = setInterval(() => {
      fetchMessages(selectedUserId, true).catch(() => {});
    }, 3000);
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
      requestAnimationFrame(() => {
        if (streamRef.current) {
          streamRef.current.scrollTop = streamRef.current.scrollHeight;
        }
      });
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
            ? 'ส่งการ์ดคลินิกเข้า LINE ผู้ป่วยแล้ว'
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

  async function saveTemplates(next: StaffTemplate[]) {
    await apiFetch('/admin/api/handover/templates', {
      method: 'PUT',
      body: JSON.stringify({ templates: next }),
    });
    setTemplates(next);
  }

  const filteredSessions = sessions.filter((s) => {
    if (filter === 'human' && s.mode !== 'HUMAN') return false;
    if (filter === 'unread' && !(s.unread_count > 0)) return false;
    const q = search.trim().toLowerCase();
    if (q) {
      const hay = `${s.display_name} ${s.last_message} ${s.user_id}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="flex h-[calc(100vh-8rem)] min-h-[600px] flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white">
            แชทสดผู้ป่วย LINE OA
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            พิมพ์ตอบแล้วกด Enter เพื่อส่งทันที บอทจะพักให้อัตโนมัติไม่ตอบแทรก
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="https://chat.line.biz"
            target="_blank"
            rel="noopener noreferrer"
            className="pressable inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-200 dark:hover:bg-white/[0.06]"
          >
            <span>เปิด chat.line.biz</span>
            <ExternalLink className="h-4 w-4 text-zinc-400" />
          </a>
          <button
            type="button"
            onClick={() => onRefreshSessions()}
            className="pressable inline-flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900 dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-300"
            title="รีเฟรชรายการแชท"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Split Messenger Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Inbox */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white lg:col-span-4 dark:border-white/[0.08] dark:bg-[#111216]">
          <div className="space-y-3 border-b border-zinc-100 p-3.5 dark:border-white/[0.07]">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ค้นหาชื่อผู้ป่วยหรือข้อความ..."
                className="h-10 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 pr-3.5 pl-10 text-sm text-zinc-900 outline-none focus:border-teal-500 dark:border-white/[0.09] dark:bg-[#161821] dark:text-zinc-100"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100/90 p-1 text-sm dark:bg-zinc-900">
              {(
                [
                  ['all', 'ทั้งหมด'],
                  ['human', 'รอพนักงาน'],
                  ['unread', 'ยังไม่อ่าน'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-lg py-1.5 font-medium transition-colors ${
                    filter === key
                      ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                      : 'text-zinc-500 hover:text-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
            {filteredSessions.length === 0 ? (
              <div className="py-16 text-center text-sm text-zinc-400">
                ไม่มีรายการแชทในหมวดนี้
              </div>
            ) : (
              filteredSessions.map((s) => {
                const selected = s.user_id === selectedUserId;
                const isHuman = s.mode === 'HUMAN';
                return (
                  <button
                    key={s.user_id}
                    type="button"
                    onClick={() => onSelectUser(s.user_id)}
                    className={`flex w-full items-start gap-3.5 rounded-xl p-3 text-left transition-colors ${
                      selected
                        ? 'bg-teal-500/12 ring-1 ring-teal-500/35 dark:bg-teal-500/15'
                        : 'hover:bg-zinc-50 dark:hover:bg-white/[0.035]'
                    }`}
                  >
                    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-200 text-sm font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {s.picture_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={s.picture_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        (s.display_name || 'U').slice(0, 1)
                      )}
                      {isHuman && (
                        <span className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-white bg-amber-500 dark:border-[#111216]" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                          {s.display_name || `ผู้ใช้ ${s.user_id.slice(0, 8)}`}
                        </span>
                        <span className="tabular-nums shrink-0 text-xs text-zinc-400">
                          {formatRelativeTh(s.last_message_at)}
                        </span>
                      </div>

                      <div className="mt-0.5 truncate text-sm text-zinc-500 dark:text-zinc-400">
                        {s.last_message || '-'}
                      </div>

                      <div className="mt-2 flex items-center gap-2">
                        {s.unread_count > 0 && (
                          <span className="tabular-nums rounded-full bg-rose-500 px-2 py-0.5 text-xs font-bold text-white">
                            {s.unread_count} ใหม่
                          </span>
                        )}
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                            isHuman
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                              : 'bg-zinc-100 text-zinc-500 dark:bg-white/[0.07] dark:text-zinc-400'
                          }`}
                        >
                          {isHuman ? 'โหมดพนักงาน' : 'บอทดูแล'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Chat Workspace */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white lg:col-span-8 dark:border-white/[0.08] dark:bg-[#111216]">
          {!selectedUserId ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-400 dark:bg-white/[0.05]">
                <MessageSquare className="h-6 w-6" />
              </div>
              <div className="text-base font-semibold text-zinc-800 dark:text-zinc-100">
                เลือกผู้ป่วยจากรายการด้านซ้าย
              </div>
              <p className="mt-1.5 max-w-sm text-sm text-zinc-500 dark:text-zinc-400">
                ตอบแชท ส่งข้อความด่วน 1 คลิก หรือส่งการ์ดเวลาทำการคลินิกแบบสดเข้า LINE ได้ทันที
              </p>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 px-5 py-3.5 dark:border-white/[0.07]">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full bg-zinc-200 text-sm font-semibold dark:bg-zinc-800">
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
                  <div>
                    <div className="text-base font-bold text-zinc-900 dark:text-white">
                      {activeSession?.display_name || `ผู้ใช้ ${selectedUserId.slice(0, 10)}`}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                      {activeSession?.mode === 'HUMAN' ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-400">
                          <UserCheck className="h-3.5 w-3.5" />
                          พนักงานกำลังดูแล (บอทพักอยู่)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                          <Bot className="h-3.5 w-3.5" />
                          บอทดูแลอัตโนมัติ
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  {activeSession?.mode !== 'HUMAN' ? (
                    <button
                      type="button"
                      onClick={() => switchMode('HUMAN')}
                      className="pressable inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-200 px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                    >
                      <PauseCircle className="h-4 w-4 text-amber-500" />
                      พักบอท
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => switchMode('BOT')}
                      className="pressable inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      ปิดเคสคืนบอท
                    </button>
                  )}
                </div>
              </div>

              {/* Message Stream */}
              <div
                ref={streamRef}
                className="flex-1 space-y-3.5 overflow-y-auto bg-zinc-50/70 p-5 dark:bg-[#0c0d11]"
              >
                {messages.map((m) => {
                  const isUser = m.sender === 'user';
                  const isStaff = m.sender === 'staff';
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isUser ? 'items-start' : 'items-end'}`}
                    >
                      <div
                        className={`max-w-[78%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed whitespace-pre-wrap ${
                          isUser
                            ? 'rounded-bl-sm border border-zinc-200/80 bg-white text-zinc-900 dark:border-white/[0.09] dark:bg-[#171922] dark:text-zinc-100'
                            : isStaff
                              ? 'rounded-br-sm bg-teal-600 text-white dark:bg-teal-500 dark:font-medium dark:text-zinc-950'
                              : 'rounded-br-sm border border-teal-500/25 bg-teal-500/12 text-zinc-900 dark:text-teal-50'
                        }`}
                      >
                        {m.message_text}
                      </div>
                      <span className="tabular-nums mt-1 px-1.5 text-xs text-zinc-400">
                        {isUser ? 'ผู้ป่วย' : isStaff ? 'เจ้าหน้าที่' : 'บอทอัตโนมัติ'} •{' '}
                        {new Date(m.created_at).toLocaleTimeString('th-TH', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Quick Actions Toolbar */}
              <div className="space-y-2.5 border-t border-zinc-100 bg-zinc-50/60 px-4 py-3 dark:border-white/[0.07] dark:bg-[#131419]">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-3.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-600 dark:text-zinc-300">
                      <Zap className="h-3.5 w-3.5 text-amber-500" />
                      ข้อความด่วน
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
                  <button
                    type="button"
                    onClick={() => {
                      setNewTplLabel('');
                      setNewTplText('');
                      setShowTplModal(true);
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-teal-600 hover:underline dark:text-teal-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    เพิ่มข้อความด่วน
                  </button>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1">
                  {templates.map((t) => (
                    <div
                      key={t.id}
                      className="inline-flex shrink-0 items-center rounded-full border border-zinc-200 bg-white dark:border-white/[0.09] dark:bg-[#181a24]"
                    >
                      <button
                        type="button"
                        title={t.text}
                        onClick={() => {
                          if (instantSend) {
                            void sendReply({ text: t.text });
                          } else {
                            setReplyText(t.text);
                            inputRef.current?.focus();
                          }
                        }}
                        className="pressable px-3.5 py-1.5 text-xs font-medium text-zinc-700 hover:text-teal-600 dark:text-zinc-200 dark:hover:text-teal-300"
                      >
                        {t.label}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void saveTemplates(templates.filter((item) => item.id !== t.id))
                        }
                        className="pr-2.5 text-zinc-300 hover:text-rose-500 dark:text-zinc-500"
                        title="ลบ"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* 1-Click Clinic Card */}
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Building2 className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                    <select
                      value={selectedClinicId}
                      onChange={(e) => setSelectedClinicId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-zinc-200 bg-white pr-3 pl-9.5 text-sm text-zinc-800 outline-none focus:border-teal-500 dark:border-white/[0.09] dark:bg-[#161821] dark:text-zinc-100"
                    >
                      <option value="">ส่งการ์ดเวลาทำการคลินิกแบบสดเข้า LINE (1 คลิก)...</option>
                      {clinics.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name_th}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={!selectedClinicId || sending}
                    onClick={async () => {
                      if (!selectedClinicId) return;
                      await sendReply({ clinicId: selectedClinicId });
                      setSelectedClinicId('');
                    }}
                    className="pressable h-10 shrink-0 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 dark:border-white/[0.09] dark:bg-[#161821] dark:text-zinc-100"
                  >
                    ส่งการ์ด
                  </button>
                </div>
              </div>

              {/* Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!replyText.trim() || sending) return;
                  const txt = replyText.trim();
                  setReplyText('');
                  void sendReply({ text: txt });
                }}
                className="flex items-end gap-3 border-t border-zinc-100 bg-white p-4 dark:border-white/[0.07] dark:bg-[#111216]"
              >
                <textarea
                  ref={inputRef}
                  rows={2}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (replyText.trim() && !sending) {
                        const txt = replyText.trim();
                        setReplyText('');
                        void sendReply({ text: txt });
                      }
                    }
                  }}
                  placeholder="พิมพ์ข้อความตอบผู้ป่วย (Enter = ส่งทันที, Shift+Enter = ขึ้นบรรทัดใหม่)..."
                  className="flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50/70 px-4 py-3 text-[15px] text-zinc-900 placeholder:text-zinc-400 outline-none transition-colors focus:border-teal-500 focus:bg-white dark:border-white/[0.1] dark:bg-[#161821] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-teal-400 dark:focus:bg-[#1a1d28]"
                />
                <div className="flex flex-col gap-2">
                  <button
                    type="submit"
                    disabled={!replyText.trim() || sending}
                    className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-40 dark:bg-teal-500 dark:text-zinc-950"
                  >
                    <Send className="h-4 w-4" />
                    ส่งเข้า LINE
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => {
                      const txt =
                        replyText.trim() ||
                        'ยินดีให้บริการครับ หากต้องการสอบถามข้อมูลเพิ่มเติมสามารถทักมาได้ตลอด 24 ชม. ครับ';
                      setReplyText('');
                      void sendReply({ text: txt, closeAndReturnToBot: true });
                    }}
                    className="pressable inline-flex h-8.5 items-center justify-center rounded-xl border border-zinc-200 px-3 text-xs font-medium text-zinc-600 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-300 dark:hover:bg-white/[0.06]"
                  >
                    ส่ง + คืนบอท
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Add Quick Template Modal */}
      {showTplModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setShowTplModal(false)}
        >
          <div
            className="modal-animate w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#14151b]"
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
                  className="pressable h-10 rounded-xl border border-zinc-200 px-4 text-sm dark:border-white/10"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="pressable h-10 rounded-xl bg-teal-600 px-5 text-sm font-semibold text-white dark:bg-teal-500 dark:text-zinc-950"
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
