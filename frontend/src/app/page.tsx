'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Activity,
  BookOpen,
  Building2,
  Command,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Search,
  Settings,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { LoginScreen } from '@/screens/LoginPage';
import { OverviewView } from '@/screens/DashboardPage';
import { apiFetch, playChime, UnauthorizedError } from '@/helpers/backend-api';
import type { ChatSession, Clinic, OverviewResponse, WorkspaceId } from '@/helpers/data-types';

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

const NAV_ITEMS: Array<{
  id: WorkspaceId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'ภาพรวมระบบ', icon: LayoutDashboard },
  { id: 'livechat', label: 'ศูนย์แชทสด', icon: MessageSquare },
  { id: 'clinics', label: 'คลินิก & วันหยุด', icon: Building2 },
  { id: 'knowledge', label: 'คลังความรู้ FAQ', icon: BookOpen },
  { id: 'system', label: 'ทดสอบ & ตั้งค่า', icon: Settings },
];

export default function AdminControlCenterPage() {
  const [authState, setAuthState] = useState<'checking' | 'guest' | 'authed'>('checking');
  const [username, setUsername] = useState('Admin');
  const [isDark, setIsDark] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [workspace, setWorkspace] = useState<WorkspaceId>('overview');
  const [subTab, setSubTab] = useState<string | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Shared Data
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [waitingCount, setWaitingCount] = useState(0);
  const [selectedChatUserId, setSelectedChatUserId] = useState<string | null>(null);

  // Live Clock + Notifications
  const [bangkokTimeStr, setBangkokTimeStr] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [incomingAlert, setIncomingAlert] = useState<IncomingAlert | null>(null);

  const lastSeenUserMsgIdRef = useRef<number | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 3200);
  }, []);

  // Theme Sync
  useEffect(() => {
    const savedTheme = localStorage.getItem('klsh_theme');
    const dark = savedTheme ? savedTheme === 'dark' : true;
    setIsDark(dark);
    document.documentElement.classList.toggle('dark', dark);

    const savedSound = localStorage.getItem('klsh_sound');
    if (savedSound === 'off') setSoundEnabled(false);

    const hash = window.location.hash.replace('#', '') as WorkspaceId;
    if (['overview', 'livechat', 'clinics', 'knowledge', 'system'].includes(hash)) {
      setWorkspace(hash);
    }
  }, []);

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

  const navigateTo = useCallback((ws: WorkspaceId, sub?: string) => {
    setWorkspace(ws);
    setSubTab(sub);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `#${ws}`);
    }
  }, []);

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
        sessions: ChatSession[];
      }>('/admin/api/handover/sessions');

      setSessions(res.sessions || []);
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
    apiFetch<{ authenticated: boolean; username?: string }>('/admin/api/me')
      .then((res) => {
        if (res.authenticated) {
          if (res.username) setUsername(res.username);
          setAuthState('authed');
        } else {
          setAuthState('guest');
        }
      })
      .catch(() => setAuthState('guest'));
  }, []);

  // Load & Poll when Authenticated
  useEffect(() => {
    if (authState !== 'authed') return;
    void loadCoreData();
    void pollHandoverSessions();

    const chatTimer = setInterval(() => {
      void pollHandoverSessions();
    }, 3000);

    const overviewTimer = setInterval(() => {
      void loadCoreData();
    }, 20000);

    return () => {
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
        onSuccess={() => {
          lastSeenUserMsgIdRef.current = null;
          setAuthState('authed');
        }}
        isDark={isDark}
        onToggleTheme={toggleTheme}
      />
    );
  }

  const unansweredBadge = overview?.analytics.unanswered_pending ?? 0;
  const chatBadge = totalUnread > 0 ? totalUnread : waitingCount;
  const currentNav = NAV_ITEMS.find((n) => n.id === workspace) || NAV_ITEMS[0]!;

  return (
    <div className="flex min-h-screen bg-zinc-50 text-zinc-900 dark:bg-[#09090b] dark:text-zinc-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Comfortable, Uncluttered Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[268px] shrink-0 flex-col justify-between border-r border-zinc-200/80 bg-white px-4 py-5 transition-transform duration-200 lg:static lg:translate-x-0 dark:border-white/[0.08] dark:bg-[#0d0e12] ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          {/* Brand */}
          <div className="mb-7 flex items-center justify-between px-2">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-600 text-white shadow-xs dark:bg-teal-500 dark:text-zinc-950">
                <Activity className="h-5 w-5 stroke-[2.4]" />
              </div>
              <div>
                <div className="text-base font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
                  รพ.กาฬสินธุ์
                </div>
                <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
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

          {/* 5 Clear Workspaces */}
          <nav className="space-y-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = workspace === item.id;
              const badge =
                item.id === 'livechat'
                  ? chatBadge
                  : item.id === 'knowledge'
                    ? unansweredBadge
                    : 0;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`pressable flex w-full items-center justify-between rounded-xl px-3.5 py-3 text-left text-[15px] font-medium transition-colors ${
                    active
                      ? 'bg-teal-500/12 font-semibold text-teal-700 dark:bg-teal-500/16 dark:text-teal-300'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon
                      className={`h-5 w-5 ${
                        active ? 'text-teal-600 dark:text-teal-400' : 'text-zinc-400'
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>

                  {badge > 0 && (
                    <span
                      className={`tabular-nums rounded-full px-2 py-0.5 text-xs font-bold ${
                        item.id === 'livechat' && totalUnread > 0
                          ? 'bg-rose-500 text-white'
                          : 'bg-amber-500 text-zinc-950'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer */}
        <div className="space-y-3 border-t border-zinc-100 pt-4 dark:border-white/[0.07]">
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
                className="pressable inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-200 text-zinc-500 hover:text-zinc-900 dark:border-white/[0.09] dark:text-zinc-400 dark:hover:text-white"
              >
                {soundEnabled ? (
                  <Volume2 className="h-4.5 w-4.5 text-teal-500" />
                ) : (
                  <VolumeX className="h-4.5 w-4.5" />
                )}
              </button>
              <span className="text-sm font-medium text-zinc-600 dark:text-zinc-300">
                {username}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="pressable inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-zinc-500 hover:bg-rose-500/10 hover:text-rose-500 dark:text-zinc-400"
            >
              <LogOut className="h-4 w-4" />
              <span>ออก</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Clean Header */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-zinc-200/80 bg-white/90 px-5 backdrop-blur-md sm:px-7 dark:border-white/[0.08] dark:bg-[#09090b]/90">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600 lg:hidden dark:border-white/10 dark:text-zinc-300"
            >
              <Menu className="h-5 w-5" />
            </button>

            <h1 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              {currentNav.label}
            </h1>

            <span className="hidden items-center gap-2 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-700 sm:inline-flex dark:bg-emerald-500/15 dark:text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              ออนไลน์ 24 ชม.
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="pressable inline-flex h-10 items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-sm text-zinc-500 hover:border-zinc-300 hover:text-zinc-900 dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-400 dark:hover:border-white/[0.18] dark:hover:text-zinc-100"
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
              className="pressable inline-flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-300 dark:hover:text-white"
            >
              {isDark ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />}
            </button>
          </div>
        </header>

        {/* Active Workspace Canvas */}
        <main className="mx-auto w-full max-w-[1520px] flex-1 p-5 sm:p-7">
          {workspace === 'overview' && (
            <OverviewView
              data={overview}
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
              selectedUserId={selectedChatUserId}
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

          {workspace === 'system' && (
            <SystemSimView
              runtimeStatus={overview?.runtimeStatus ?? null}
              subTab={subTab}
              onSyncWebhook={handleSyncWebhook}
              onRefreshOverview={loadCoreData}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* Instant Command Palette (Ctrl+K) */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigateTo}
        clinics={clinics}
        sessions={sessions}
        onSelectChatUser={(uid) => setSelectedChatUserId(uid)}
        onSyncWebhook={() => void handleSyncWebhook()}
        isDark={isDark}
        onToggleTheme={toggleTheme}
      />

      {/* Incoming Live Chat Alert */}
      {incomingAlert && workspace !== 'livechat' && (
        <div className="modal-animate fixed right-6 bottom-6 z-50 flex max-w-md items-start gap-3.5 rounded-2xl border border-teal-500/35 bg-white p-4 shadow-2xl dark:bg-[#15171f]">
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
        <div className="modal-animate fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-zinc-200 bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white shadow-xl dark:border-white/10 dark:bg-white dark:text-zinc-950">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
