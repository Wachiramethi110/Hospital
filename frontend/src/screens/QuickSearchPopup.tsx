/**
 * @file frontend/src/screens/QuickSearchPopup.tsx
 * @description หน้าต่างค้นหาด่วน (Command Palette — กด Ctrl+K)
 *   ใช้กระโดดไปยังหน้าต่างๆ, ค้นหาคลินิก, เปิดห้องแชทผู้ป่วย หรือสั่งซิงค์ Webhook ได้ทันใจ
 */

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  Download,
  LayoutDashboard,
  MessageSquare,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import type { ChatSession, Clinic, WorkspaceId } from '@/helpers/data-types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (ws: WorkspaceId, sub?: string) => void;
  isSuperadmin?: boolean;
  clinics: Clinic[];
  sessions: ChatSession[];
  onSelectChatUser: (userId: string) => void;
  onSyncWebhook: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

interface CommandItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  isSuperadmin = false,
  clinics,
  sessions,
  onSelectChatUser,
  onSyncWebhook,
  isDark,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: 'nav-overview',
        group: 'เมนูหลัก',
        title: 'ภาพรวมระบบ',
        icon: <LayoutDashboard className="h-4.5 w-4.5" />,
        action: () => onNavigate('overview'),
      },
      {
        id: 'nav-livechat',
        group: 'เมนูหลัก',
        title: 'ศูนย์แชทสดผู้ป่วย',
        icon: <MessageSquare className="h-4.5 w-4.5" />,
        action: () => onNavigate('livechat'),
      },
      {
        id: 'nav-clinics',
        group: 'เมนูหลัก',
        title: 'คลินิก & เวลาทำการ',
        icon: <Building2 className="h-4.5 w-4.5" />,
        action: () => onNavigate('clinics', 'clinics'),
      },
      {
        id: 'nav-holidays',
        group: 'เมนูหลัก',
        title: 'วันหยุดราชการ & ปิดพิเศษ',
        icon: <Building2 className="h-4.5 w-4.5" />,
        action: () => onNavigate('clinics', 'holidays'),
      },
      {
        id: 'nav-announcements',
        group: 'เมนูหลัก',
        title: 'ประกาศแจ้งเตือน',
        icon: <Building2 className="h-4.5 w-4.5" />,
        action: () => onNavigate('clinics', 'announcements'),
      },
      {
        id: 'nav-knowledge',
        group: 'เมนูหลัก',
        title: 'คลังความรู้ FAQ & คำถามรอนำเข้า',
        icon: <BookOpen className="h-4.5 w-4.5" />,
        action: () => onNavigate('knowledge'),
      },
      ...(isSuperadmin
        ? [
            {
              id: 'nav-sim',
              group: 'เมนูหลัก (Superadmin)',
              title: 'ทดสอบแชท LINE & ตั้งค่าระบบ',
              icon: <Settings className="h-4.5 w-4.5" />,
              action: () => onNavigate('system'),
            },
            {
              id: 'act-sync',
              group: 'คำสั่งด่วน (Superadmin)',
              title: 'ซิงค์ LINE Webhook เดี๋ยวนี้',
              icon: <RefreshCw className="h-4.5 w-4.5 text-teal-500" />,
              action: () => onSyncWebhook(),
            },
            {
              id: 'act-backup',
              group: 'คำสั่งด่วน (Superadmin)',
              title: 'ดาวน์โหลดไฟล์สำรองข้อมูล (.json)',
              icon: <Download className="h-4.5 w-4.5" />,
              action: () => {
                window.location.href = '/admin/api/backup';
              },
            },
          ]
        : []),
      {
        id: 'act-theme',
        group: 'คำสั่งด่วน',
        title: isDark ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด',
        icon: isDark ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />,
        action: () => onToggleTheme(),
      },
    ];

    for (const s of sessions.slice(0, 6)) {
      const name = s.display_name || `ผู้ใช้ ${s.user_id.slice(0, 10)}`;
      list.push({
        id: `chat-${s.user_id}`,
        group: 'แชทล่าสุด',
        title: name,
        subtitle: s.last_message || s.mode,
        icon: <MessageSquare className="h-4.5 w-4.5 text-teal-500" />,
        action: () => {
          onSelectChatUser(s.user_id);
          onNavigate('livechat');
        },
      });
    }

    for (const c of clinics) {
      list.push({
        id: `clinic-${c.id}`,
        group: 'คลินิก',
        title: c.name_th,
        subtitle: c.building || c.code,
        icon: <Building2 className="h-4.5 w-4.5 text-zinc-400" />,
        action: () => onNavigate('clinics', 'clinics'),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 12);
    return list.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.subtitle && i.subtitle.toLowerCase().includes(q)) ||
        i.group.toLowerCase().includes(q),
    );
  }, [clinics, sessions, isDark, isSuperadmin, query, onNavigate, onSelectChatUser, onSyncWebhook, onToggleTheme]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((prev) => (items.length ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[selectedIdx]) {
      e.preventDefault();
      items[selectedIdx].action();
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-white/[0.12] dark:bg-[#131419]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3.5 border-b border-zinc-100 px-5 py-4 dark:border-white/[0.08]">
          <Search className="h-5 w-5 text-zinc-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            placeholder="พิมพ์ค้นหาหน้า คลินิก ชื่อผู้ป่วย หรือคำสั่งด่วน..."
            className="w-full bg-transparent text-base text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
          />
          <kbd className="rounded-md border border-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-400 dark:border-white/10">
            ESC
          </kbd>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-2.5">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-400">ไม่พบรายการที่ค้นหา</div>
          ) : (
            items.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    item.action();
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition-colors ${
                    active
                      ? 'bg-teal-500/12 text-teal-700 dark:bg-teal-500/18 dark:text-teal-300'
                      : 'text-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <span className="shrink-0 text-zinc-400">{item.icon}</span>
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-medium">{item.title}</div>
                      {item.subtitle && (
                        <div className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-500 dark:bg-white/[0.06] dark:text-zinc-400">
                    {item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
