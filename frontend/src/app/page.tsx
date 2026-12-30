/**
 * @file frontend/src/app/page.tsx
 * @description หน้าควบคุมหลักของระบบจัดการ LINE OA โรงพยาบาลกาฬสินธุ์ (Control Center)
 *   - ตรวจสอบสถานะล็อกอินผู้ดูแล, จัดการแถบเมนูซ้ายแบบดรอปดาวน์และพับเก็บได้
 *   - มีเมนูดรอปดาวน์สลับหน้าด่วนด้านบน, แจ้งเตือนเสียงเมื่อมีแชทผู้ป่วยเข้า และปุ่มค้นหาด่วน (Ctrl+K)
 */

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Activity,
  BookOpen,
  Building2,
  ChevronDown,
  Command,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Shield,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { LoginScreen } from '@/screens/LoginPage';
import { OverviewView } from '@/screens/DashboardPage';
import { apiFetch, playChime, UnauthorizedError } from '@/helpers/backend-api';
import type {
  AdminRole,
  ChatSession,
  Clinic,
  ConcurrencyStats,
  LiveAvailabilityStatus,
  OverviewResponse,
  WorkspaceId,
} from '@/helpers/data-types';

function WorkspaceSkeleton() {
  return (
    <div className="space-y-5">
      <div className="h-12 w-72 animate-pulse rounded-2xl bg-zinc-200/70 dark:bg-white/[0.05]" />
      <div className="h-[460px] animate-pulse rounded-2xl border border-zinc-200/70 bg-white dark:border-white/[0.06] dark:bg-[#111216]" />
    </div>
  );
}

const LiveChatView = dynamic(
  () => import('@/screens/LiveChatPage').then((m) => m.LiveChatView),
  { loading: () => <WorkspaceSkeleton /> },
);
const ClinicsHoursView = dynamic(
  () => import('@/screens/ClinicsAndHolidaysPage').then((m) => m.ClinicsHoursView),
  { loading: () => <WorkspaceSkeleton /> },
);
const KnowledgeView = dynamic(
  () => import('@/screens/FaqKnowledgePage').then((m) => m.KnowledgeView),
  { loading: () => <WorkspaceSkeleton /> },
);
const SystemSimView = dynamic(
  () => import('@/screens/ChatSimulatorAndSettingsPage').then((m) => m.SystemSimView),
  { loading: () => <WorkspaceSkeleton /> },
);
const CommandPalette = dynamic(
  () => import('@/screens/QuickSearchPopup').then((m) => m.CommandPalette),
  { ssr: false },
);

interface IncomingAlert {
  userId: string;
  name: string;
  preview: string;
  urgent: boolean;
}

interface NavSubItem {
  subTab: string;
  label: string;
  badgeType?: 'waiting' | 'unread' | 'unanswered';
}

interface NavMenuItem {
  id: WorkspaceId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  defaultSubTab?: string;
  children?: NavSubItem[];
}

const NAV_ITEMS: NavMenuItem[] = [
  { id: 'overview', label: 'ภาพรวมระบบ', icon: LayoutDashboard },
  {
    id: 'livechat',
    label: 'ศูนย์แชทสด',
    icon: MessageSquare,
    defaultSubTab: 'all',
    children: [
      { subTab: 'all', label: 'แชทผู้ป่วยทั้งหมด' },
      { subTab: 'human', label: 'รอเจ้าหน้าที่ตอบ', badgeType: 'waiting' },
      { subTab: 'unread', label: 'ข้อความยังไม่อ่าน', badgeType: 'unread' },
    ],
  },
  {
    id: 'clinics',
    label: 'คลินิก & วันหยุด',
    icon: Building2,
    defaultSubTab: 'clinics',
    children: [
      { subTab: 'clinics', label: 'รายชื่อคลินิก & เวลาเปิด' },
      { subTab: 'holidays', label: 'วันหยุดราชการ & ปิดพิเศษ' },
      { subTab: 'announcements', label: 'ประกาศแจ้งเตือนผู้ป่วย' },
    ],
  },
  {
    id: 'knowledge',
    label: 'คลังความรู้ FAQ',
    icon: BookOpen,
    defaultSubTab: 'faqs',
    children: [
      { subTab: 'faqs', label: 'คลัง FAQ 27 หมวดบริการ' },
      { subTab: 'inbox', label: 'คำถามรอนำเข้า (PDPA)', badgeType: 'unanswered' },
    ],
  },
  {
    id: 'system',
    label: 'ทดสอบ & ตั้งค่า',
    icon: Settings,
    defaultSubTab: 'simulator',
    children: [
      { subTab: 'simulator', label: 'จำลองแชท LINE Simulator' },
      { subTab: 'admins', label: 'บัญชีผู้ใช้งาน (Admins)' },
      { subTab: 'settings', label: 'ตั้งค่า รพ. & ฐานข้อมูล' },
    ],
  },
];

export default function AdminControlCenterPage() {
  const [authState, setAuthState] = useState<'checking' | 'guest' | 'authed'>('checking');
  const [username, setUsername] = useState('Admin');
  const [userRole, setUserRole] = useState<AdminRole>('admin');
  const [isDark, setIsDark] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const isSuperadmin = userRole === 'superadmin';

  const [workspace, setWorkspace] = useState<WorkspaceId>('overview');
  const [subTab, setSubTab] = useState<string | undefined>(undefined);
  const [expandedMenus, setExpandedMenus] = useState<Record<string, boolean>>({
    livechat: true,
    clinics: false,
    knowledge: false,
    system: false,
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Shared Data
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [concurrency, setConcurrency] = useState<ConcurrencyStats | null>(null);
  const [liveAvailability, setLiveAvailability] = useState<LiveAvailabilityStatus | null>(null);
  const [realtimeSignal, setRealtimeSignal] = useState<{ tick: number; userId: string }>({
    tick: 0,
    userId: '',
  });
  const [sseConnected, setSseConnected] = useState(false);
  const [totalUnread, setTotalUnread] = useState(0);
  const [waitingCount, setWaitingCount] = useState(0);
  const [selectedChatUserId, setSelectedChatUserId] = useState<string | null>(null);

  // Live Clock + Notifications
  const [bangkokTimeStr, setBangkokTimeStr] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [incomingAlert, setIncomingAlert] = useState<IncomingAlert | null>(null);

  const headerDropdownRef = useRef<HTMLDivElement>(null);
  const lastSeenUserMsgIdRef = useRef<number | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 3200);
  }, []);

  // Theme & Hash Sync
  useEffect(() => {
    const savedTheme = localStorage.getItem('klsh_theme');
    const dark = savedTheme ? savedTheme === 'dark' : true;
    setIsDark(dark);
    document.documentElement.classList.toggle('dark', dark);

    const savedSound = localStorage.getItem('klsh_sound');
    if (savedSound === 'off') setSoundEnabled(false);

    const savedSidebar = localStorage.getItem('klsh_sidebar_collapsed');
    if (savedSidebar === '1') setSidebarCollapsed(true);

    const hash = window.location.hash.replace('#', '') as WorkspaceId;
    if (['overview', 'livechat', 'clinics', 'knowledge', 'system'].includes(hash)) {
      setWorkspace(hash);
      setExpandedMenus((prev) => ({ ...prev, [hash]: true }));
    }
  }, []);

  // Close top header menu dropdown on outside click
  useEffect(() => {
    if (!headerMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (headerDropdownRef.current && !headerDropdownRef.current.contains(e.target as Node)) {
        setHeaderMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [headerMenuOpen]);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      localStorage.setItem('klsh_theme', next ? 'dark' : 'light');
      document.documentElement.classList.toggle('dark', next);
      return next;
    });
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('klsh_sound', next ? 'on' : 'off');
      if (next) playChime(false);
      return next;
    });
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('klsh_sidebar_collapsed', next ? '1' : '0');
      return next;
    });
  }, []);

  const navigateTo = useCallback(
    (ws: WorkspaceId, sub?: string) => {
      // ป้องกันผู้ใช้ทั่วไป (Admin/Staff) กดเข้าเมนูทดสอบและตั้งค่าของ Superadmin
      if (ws === 'system' && userRole !== 'superadmin') {
        showToast('เมนูทดสอบและตั้งค่าสงวนสิทธิ์เฉพาะ Superadmin เท่านั้น');
        return;
      }
      const item = NAV_ITEMS.find((n) => n.id === ws);
      setWorkspace(ws);
      setSubTab(sub ?? item?.defaultSubTab);
      setExpandedMenus((prev) => ({ ...prev, [ws]: true }));
      setMobileMenuOpen(false);
      setHeaderMenuOpen(false);
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `#${ws}`);
      }
    },
    [userRole, showToast],
  );

  // Live Bangkok Clock
  useEffect(() => {
    function tick() {
      setBangkokTimeStr(
        new Intl.DateTimeFormat('th-TH', {
          timeZone: 'Asia/Bangkok',
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date()),
      );
    }
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  const loadCoreData = useCallback(async () => {
    try {
      const [ov, cl] = await Promise.all([
        apiFetch<OverviewResponse>('/admin/api/overview'),
        apiFetch<Clinic[]>('/admin/api/clinics'),
      ]);
      setOverview(ov);
      setClinics(cl);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setAuthState('guest');
      }
    }
  }, []);

  const pollHandoverSessions = useCallback(async () => {
    try {
      const res = await apiFetch<{
        waitingCount: number;
        totalUnread: number;
        latestUserMsgId: number;
        concurrency?: ConcurrencyStats;
        liveAvailability?: LiveAvailabilityStatus;
        sessions: ChatSession[];
      }>('/admin/api/handover/sessions');

      setSessions(res.sessions || []);
      if (res.concurrency) setConcurrency(res.concurrency);
      if (res.liveAvailability) setLiveAvailability(res.liveAvailability);
      setTotalUnread(res.totalUnread || 0);
      setWaitingCount(res.waitingCount || 0);
      setSelectedChatUserId((curr) => curr ?? res.sessions?.[0]?.user_id ?? null);

      const latestId = Number(res.latestUserMsgId || 0);
      if (lastSeenUserMsgIdRef.current === null) {
        lastSeenUserMsgIdRef.current = latestId;
      } else if (latestId > lastSeenUserMsgIdRef.current) {
        lastSeenUserMsgIdRef.current = latestId;
        const newest = res.sessions?.[0];
        if (newest) {
          const urgent = newest.mode === 'HUMAN';
          if (soundEnabledRef.current) playChime(urgent);
          setIncomingAlert({
            userId: newest.user_id,
            name: newest.display_name || `ผู้ป่วย ${newest.user_id.slice(0, 8)}`,
            preview: newest.last_message || 'ส่งข้อความใหม่เข้ามา',
            urgent,
          });
        }
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setAuthState('guest');
      }
    }
  }, []);

  // Initial Auth Check
  useEffect(() => {
    apiFetch<{ authenticated: boolean; username?: string; role?: AdminRole }>('/admin/api/me')
      .then((res) => {
        if (res.authenticated) {
          if (res.username) setUsername(res.username);
          setUserRole(res.role ?? 'admin');
          setAuthState('authed');
        } else {
          setAuthState('guest');
        }
      })
      .catch(() => setAuthState('guest'));
  }, []);

  // Load, Real-Time SSE Push (<50ms), & Safety Fallback Poll when Authenticated
  useEffect(() => {
    if (authState !== 'authed') return;
    void loadCoreData();
    void pollHandoverSessions();

    let sse: EventSource | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    if (typeof EventSource !== 'undefined') {
      sse = new EventSource('/admin/api/handover/stream');
      sse.addEventListener('connected', () => setSseConnected(true));
      sse.addEventListener('chat_update', (ev) => {
        setSseConnected(true);
        let uid = '*';
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as { userId?: string };
          if (parsed?.userId) uid = parsed.userId;
        } catch {
          // ignore
        }
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          void pollHandoverSessions();
          setRealtimeSignal((prev) => ({ tick: prev.tick + 1, userId: uid }));
        }, 50);
      });
      sse.onerror = () => {
        setSseConnected(false);
      };
    }

    // โพลสำรองเบาๆ ทุก 12 วินาที (เฉพาะกรณี SSE หลุดชั่วคราว)
    const chatTimer = setInterval(() => {
      void pollHandoverSessions();
    }, 12000);

    const overviewTimer = setInterval(() => {
      void loadCoreData();
    }, 20000);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      if (sse) sse.close();
      setSseConnected(false);
      clearInterval(chatTimer);
      clearInterval(overviewTimer);
    };
  }, [authState, loadCoreData, pollHandoverSessions]);

  // Browser Tab Badge
  useEffect(() => {
    const badge = totalUnread + waitingCount;
    document.title =
      badge > 0
        ? `(${totalUnread || waitingCount}) รพ.กาฬสินธุ์ — LINE OA Control`
        : 'รพ.กาฬสินธุ์ — LINE OA Control Center';
  }, [totalUnread, waitingCount]);

  // Global Keyboard Shortcuts (Ctrl+K, Alt+1..5)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (authState === 'authed') setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.altKey && authState === 'authed') {
        const map: Record<string, WorkspaceId> = {
          '1': 'overview',
          '2': 'livechat',
          '3': 'clinics',
          '4': 'knowledge',
          '5': 'system',
        };
        if (map[e.key]) {
          e.preventDefault();
          navigateTo(map[e.key]!);
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authState, navigateTo]);

  const handleVerifyAll = useCallback(async () => {
    await Promise.all([
      apiFetch('/admin/api/clinics/verify-all', { method: 'POST', body: '{}' }),
      apiFetch('/admin/api/faqs/verify-all', { method: 'POST', body: '{}' }),
    ]);
    await loadCoreData();
    showToast('ยืนยันความถูกต้องทั้งหมดเรียบร้อย');
  }, [loadCoreData, showToast]);

  const handleSyncWebhook = useCallback(async () => {
    try {
      const res = await apiFetch<{ ok: boolean; endpoint: string }>(
        '/admin/api/runtime/sync-webhook',
        { method: 'POST', body: '{}' },
      );
      await loadCoreData();
      showToast(res.ok ? 'ซิงค์ LINE Webhook สำเร็จ (200 OK)' : 'อัปเดต Webhook แล้ว');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'ซิงค์ Webhook ไม่สำเร็จ');
    }
  }, [loadCoreData, showToast]);

  async function handleLogout() {
    await apiFetch('/admin/api/logout', { method: 'POST', body: '{}' }).catch(() => {});
    lastSeenUserMsgIdRef.current = null;
    setAuthState('guest');
  }

  if (authState === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 dark:bg-[#09090b]">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-teal-500 border-t-transparent" />
      </div>
    );
  }

  if (authState === 'guest') {
    return (
      <LoginScreen
        onSuccess={(user) => {
          lastSeenUserMsgIdRef.current = null;
          setUsername(user.username);
          setUserRole(user.role);
          if (user.role !== 'superadmin' && workspace === 'system') {
            setWorkspace('overview');
          }
          setAuthState('authed');
        }}
        isDark={isDark}
        onToggleTheme={toggleTheme}
      />
    );
  }

  const visibleNavItems = isSuperadmin
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => item.id !== 'system');
  const unansweredBadge = overview?.analytics.unanswered_pending ?? 0;
  const chatBadge = totalUnread > 0 ? totalUnread : waitingCount;
  const currentNav = visibleNavItems.find((n) => n.id === workspace) || visibleNavItems[0]!;
  const currentSubItem = currentNav.children?.find(
    (c) => c.subTab === (subTab ?? currentNav.defaultSubTab),
  );

  function getSubBadge(badgeType?: NavSubItem['badgeType']): number {
    if (badgeType === 'waiting') return waitingCount;
    if (badgeType === 'unread') return totalUnread;
    if (badgeType === 'unanswered') return unansweredBadge;
    return 0;
  }

  return (
    <div className="flex min-h-screen bg-zinc-50 text-zinc-900 dark:bg-[#09090b] dark:text-zinc-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Collapsible Sidebar with Dropdown Menus */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex shrink-0 flex-col justify-between border-r border-zinc-200/80 bg-white transition-all duration-200 lg:static dark:border-white/[0.08] dark:bg-[#0d0e12] ${
          mobileMenuOpen ? 'w-[272px] translate-x-0 px-4 py-5' : '-translate-x-full'
        } ${
          sidebarCollapsed
            ? 'lg:w-0 lg:overflow-hidden lg:border-r-0 lg:px-0 lg:py-0 lg:opacity-0'
            : 'lg:w-[272px] lg:translate-x-0 lg:px-4 lg:py-5 lg:opacity-100'
        }`}
      >
        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
          {/* Brand */}
          <div className="mb-6 flex items-center justify-between px-2">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-white shadow-xs dark:bg-teal-500 dark:text-zinc-950">
                <Activity className="h-5 w-5 stroke-[2.4]" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                  รพ.กาฬสินธุ์
                </div>
                <div className="truncate text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  ระบบจัดการ LINE OA
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="rounded-lg p-1.5 text-zinc-400 lg:hidden"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Workspaces with Expandable Dropdown Sub-Menus (ซ่อนเมนูระบบสำหรับ Admin ทั่วไป) */}
          <nav className="space-y-1.5">
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              const active = workspace === item.id;
              const hasChildren = Boolean(item.children && item.children.length > 0);
              const isExpanded = Boolean(expandedMenus[item.id]);
              const badge =
                item.id === 'livechat'
                  ? chatBadge
                  : item.id === 'knowledge'
                    ? unansweredBadge
                    : 0;

              return (
                <div key={item.id} className="space-y-1">
                  <div
                    className={`flex items-center rounded-xl transition-colors ${
                      active
                        ? 'bg-teal-500/12 text-teal-700 dark:bg-teal-500/16 dark:text-teal-300'
                        : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (hasChildren && active) {
                          setExpandedMenus((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                        } else {
                          navigateTo(item.id);
                        }
                      }}
                      className="transition active:scale-[0.98] disabled:active:scale-100 flex min-w-0 flex-1 items-center justify-between px-3.5 py-2.5 text-left text-[15px] font-medium"
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <Icon
                          className={`h-5 w-5 shrink-0 ${
                            active ? 'text-teal-600 dark:text-teal-400' : 'text-zinc-400'
                          }`}
                        />
                        <span className={`truncate ${active ? 'font-semibold' : ''}`}>
                          {item.label}
                        </span>
                      </span>

                      {badge > 0 && (
                        <span
                          className={`tabular-nums ml-2 shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${
                            item.id === 'livechat' && totalUnread > 0
                              ? 'bg-rose-500 text-white'
                              : 'bg-amber-500 text-zinc-950'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                    </button>

                    {hasChildren && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMenus((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        aria-label={`เปิด-ปิดเมนูย่อย ${item.label}`}
                        className="mr-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-black/5 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-zinc-200"
                      >
                        <ChevronDown
                          className={`h-4 w-4 transition-transform duration-200 ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    )}
                  </div>

                  {/* Dropdown Children */}
                  {hasChildren && isExpanded && (
                    <div className="ml-5 space-y-0.5 border-l-2 border-zinc-200/80 pl-3 dark:border-white/[0.08]">
                      {item.children!.map((child) => {
                        const isChildActive =
                          active && (subTab ?? item.defaultSubTab) === child.subTab;
                        const childBadge = getSubBadge(child.badgeType);
                        return (
                          <button
                            key={child.subTab}
                            type="button"
                            onClick={() => navigateTo(item.id, child.subTab)}
                            className={`transition active:scale-[0.98] disabled:active:scale-100 flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                              isChildActive
                                ? 'bg-teal-500/10 font-semibold text-teal-700 dark:bg-teal-500/14 dark:text-teal-300'
                                : 'text-zinc-500 hover:bg-zinc-100/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.05] dark:hover:text-zinc-100'
                            }`}
                          >
                            <span className="truncate">{child.label}</span>
                            {childBadge > 0 && (
                              <span
                                className={`tabular-nums ml-2 rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                                  child.badgeType === 'unread'
                                    ? 'bg-rose-500 text-white'
                                    : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {childBadge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer */}
        <div className="mt-4 space-y-3 border-t border-zinc-100 pt-4 dark:border-white/[0.07]">
          <div className="rounded-xl bg-zinc-50 px-3.5 py-2.5 dark:bg-white/[0.03]">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">เวลาประเทศไทย</div>
            <div className="tabular-nums mt-0.5 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {bangkokTimeStr || '...'}
            </div>
          </div>

          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleSound}
                title={soundEnabled ? 'เปิดเสียงแจ้งเตือนอยู่' : 'ปิดเสียงแจ้งเตือนอยู่'}
                className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 text-zinc-500 hover:text-zinc-900 dark:border-white/[0.09] dark:text-zinc-400 dark:hover:text-white"
              >
                {soundEnabled ? (
                  <Volume2 className="h-4.5 w-4.5 text-teal-500" />
                ) : (
                  <VolumeX className="h-4.5 w-4.5" />
                )}
              </button>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-zinc-700 dark:text-zinc-200">
                  {username}
                </div>
                <div className="flex items-center gap-1 text-[11px] font-semibold">
                  {isSuperadmin ? (
                    <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                      <Shield className="h-3 w-3" />
                      Superadmin
                    </span>
                  ) : (
                    <span className="text-zinc-400">
                      {userRole === 'staff' ? 'เจ้าหน้าที่' : 'แอดมิน'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-zinc-500 hover:bg-rose-500/10 hover:text-rose-500 dark:text-zinc-400"
            >
              <LogOut className="h-4 w-4" />
              <span>ออก</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Clean Header with Quick Dropdown Menu & Sidebar Collapse */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-zinc-200/80 bg-white/95 px-4 backdrop-blur-md sm:px-6 dark:border-white/[0.08] dark:bg-[#09090b]/95">
          <div className="flex items-center gap-2.5">
            {/* Mobile Hamburger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600 lg:hidden dark:border-white/10 dark:text-zinc-300"
              title="เปิดเมนู"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>

            {/* Desktop Collapse/Expand Sidebar Button */}
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={sidebarCollapsed ? 'แสดงแถบเมนูด้านซ้าย' : 'ซ่อนแถบเมนูด้านซ้ายเพื่อเพิ่มพื้นที่อ่าน'}
              className="transition active:scale-[0.98] disabled:active:scale-100 hidden h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 lg:inline-flex dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4.5 w-4.5 text-teal-600 dark:text-teal-400" />
              ) : (
                <PanelLeftClose className="h-4.5 w-4.5" />
              )}
            </button>

            {/* Topbar Quick Workspace Dropdown Menu */}
            <div ref={headerDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setHeaderMenuOpen((v) => !v)}
                className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/90 px-3 text-sm font-bold text-zinc-900 hover:border-zinc-300 hover:bg-white dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-100 dark:hover:border-white/[0.18]"
              >
                <currentNav.icon className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>{currentNav.label}</span>
                {currentSubItem && (
                  <span className="hidden text-xs font-medium text-zinc-400 sm:inline">
                    / {currentSubItem.label}
                  </span>
                )}
                <ChevronDown
                  className={`h-4 w-4 text-zinc-400 transition-transform duration-150 ${
                    headerMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {headerMenuOpen && (
                <div className="animate-pop absolute top-11 left-0 z-50 w-72 overflow-hidden rounded-2xl border border-zinc-200 bg-white p-2 shadow-2xl dark:border-white/[0.1] dark:bg-[#14161e]">
                  <div className="px-2.5 py-1.5 text-xs font-semibold text-zinc-400">
                    สลับเมนูทำงานด่วน
                  </div>
                  <div className="max-h-[70vh] space-y-1 overflow-y-auto">
                    {visibleNavItems.map((item) => {
                      const Icon = item.icon;
                      const isActiveWs = workspace === item.id;
                      return (
                        <div key={item.id} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => navigateTo(item.id)}
                            className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-sm font-semibold transition-colors ${
                              isActiveWs
                                ? 'bg-teal-500/12 text-teal-700 dark:text-teal-300'
                                : 'text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/[0.06]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              <Icon className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                              <span>{item.label}</span>
                            </span>
                            {item.id === 'livechat' && chatBadge > 0 && (
                              <span className="tabular-nums rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-bold text-white">
                                {chatBadge}
                              </span>
                            )}
                            {item.id === 'knowledge' && unansweredBadge > 0 && (
                              <span className="tabular-nums rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-bold text-zinc-950">
                                {unansweredBadge}
                              </span>
                            )}
                          </button>

                          {item.children && (
                            <div className="ml-6 space-y-0.5 border-l border-zinc-200/80 pl-2.5 dark:border-white/[0.08]">
                              {item.children.map((child) => (
                                <button
                                  key={child.subTab}
                                  type="button"
                                  onClick={() => navigateTo(item.id, child.subTab)}
                                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.06] dark:hover:text-zinc-100"
                                >
                                  <span>{child.label}</span>
                                  {getSubBadge(child.badgeType) > 0 && (
                                    <span className="tabular-nums rounded-full bg-zinc-200 px-1.5 py-0.5 text-[10px] font-bold text-zinc-700 dark:bg-white/10 dark:text-zinc-200">
                                      {getSubBadge(child.badgeType)}
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <span className="hidden items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-1 text-xs font-semibold text-emerald-700 md:inline-flex dark:bg-emerald-500/15 dark:text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              ออนไลน์ 24 ชม.
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-500 hover:border-zinc-300 hover:text-zinc-900 dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-400 dark:hover:border-white/[0.18] dark:hover:text-zinc-100"
            >
              <Search className="h-4 w-4" />
              <span className="hidden sm:inline">ค้นหาด่วน...</span>
              <kbd className="inline-flex items-center gap-0.5 rounded-md border border-zinc-200 bg-white px-1.5 py-0.5 text-xs font-medium text-zinc-400 dark:border-white/10 dark:bg-white/[0.05]">
                <Command className="h-3 w-3" />K
              </kbd>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title="สลับโหมดมืด / สว่าง"
              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-300 dark:hover:text-white"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Active Workspace Canvas — หน้าแชทสดใช้พื้นที่เต็มความกว้างเพื่ออ่านข้อความสบายตา */}
        <main
          className={
            workspace === 'livechat'
              ? 'w-full flex-1 p-3 sm:p-4'
              : 'mx-auto w-full max-w-[1520px] flex-1 p-5 sm:p-7'
          }
        >
          {workspace === 'overview' && (
            <OverviewView
              data={overview}
              isSuperadmin={isSuperadmin}
              onRefresh={() => void loadCoreData()}
              onVerifyAll={handleVerifyAll}
              onSyncWebhook={handleSyncWebhook}
              onNavigate={navigateTo}
              onToast={showToast}
            />
          )}

          {workspace === 'livechat' && (
            <LiveChatView
              sessions={sessions}
              clinics={clinics}
              concurrency={concurrency}
              liveAvailability={liveAvailability}
              currentUsername={username}
              realtimeSignal={realtimeSignal}
              sseConnected={sseConnected}
              selectedUserId={selectedChatUserId}
              subTab={subTab}
              onSelectUser={(uid) => {
                setSelectedChatUserId(uid);
                setIncomingAlert(null);
              }}
              onRefreshSessions={pollHandoverSessions}
              onToast={showToast}
              isActiveView={workspace === 'livechat'}
            />
          )}

          {workspace === 'clinics' && (
            <ClinicsHoursView
              clinics={clinics}
              subTab={subTab}
              onRefreshAll={loadCoreData}
              onToast={showToast}
            />
          )}

          {workspace === 'knowledge' && (
            <KnowledgeView
              clinics={clinics}
              subTab={subTab}
              onRefreshOverview={loadCoreData}
              onToast={showToast}
            />
          )}

          {workspace === 'system' &&
            (isSuperadmin ? (
              <SystemSimView
                runtimeStatus={overview?.runtimeStatus ?? null}
                subTab={subTab}
                onSyncWebhook={handleSyncWebhook}
                onRefreshOverview={loadCoreData}
                onToast={showToast}
              />
            ) : (
              <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-zinc-200/80 bg-white p-8 text-center dark:border-white/[0.08] dark:bg-[#111216]">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
                  <Lock className="h-6 w-6" />
                </div>
                <h2 className="text-lg font-bold text-zinc-900 dark:text-white">
                  สงวนสิทธิ์เฉพาะ Superadmin เท่านั้น
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
                  เมนูทดสอบระบบ, ตั้งค่าโรงพยาบาล, ฐานข้อมูล และการจัดการบัญชีผู้ใช้สามารถแก้ไขได้โดยผู้ดูแลระบบสูงสุด (Superadmin) เท่านั้น หากพบปัญหาหรือต้องการเปลี่ยนรหัสผ่านกรุณาติดต่อ Superadmin
                </p>
                <button
                  type="button"
                  onClick={() => navigateTo('overview')}
                  className="mt-6 inline-flex h-10 items-center justify-center rounded-xl bg-teal-600 px-5 text-sm font-semibold text-white transition hover:bg-teal-500 active:scale-[0.98] dark:bg-teal-500 dark:text-zinc-950"
                >
                  กลับไปหน้าภาพรวมระบบ
                </button>
              </div>
            ))}
        </main>
      </div>

      {/* Instant Command Palette (Ctrl+K) */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigateTo}
        isSuperadmin={isSuperadmin}
        clinics={clinics}
        sessions={sessions}
        onSelectChatUser={(uid) => setSelectedChatUserId(uid)}
        onSyncWebhook={() => void handleSyncWebhook()}
        isDark={isDark}
        onToggleTheme={toggleTheme}
      />

      {/* Incoming Live Chat Alert */}
      {incomingAlert && workspace !== 'livechat' && (
        <div className="animate-pop fixed right-6 bottom-6 z-50 flex max-w-md items-start gap-3.5 rounded-2xl border border-teal-500/35 bg-white p-4 shadow-2xl dark:bg-[#15171f]">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400">
            <MessageSquare className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {incomingAlert.urgent ? 'ผู้ป่วยขอคุยเจ้าหน้าที่' : 'ข้อความใหม่'}:{' '}
                {incomingAlert.name}
              </span>
              <button
                type="button"
                onClick={() => setIncomingAlert(null)}
                className="text-zinc-400 hover:text-zinc-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 truncate text-sm text-zinc-500 dark:text-zinc-400">
              {incomingAlert.preview}
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedChatUserId(incomingAlert.userId);
                setIncomingAlert(null);
                navigateTo('livechat');
              }}
              className="mt-2.5 text-sm font-semibold text-teal-600 hover:underline dark:text-teal-400"
            >
              เปิดห้องแชทตอบกลับทันที →
            </button>
          </div>
        </div>
      )}

      {/* Clean Toast */}
      {toastMsg && (
        <div className="animate-pop fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-zinc-200 bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white shadow-xl dark:border-white/10 dark:bg-white dark:text-zinc-950">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
