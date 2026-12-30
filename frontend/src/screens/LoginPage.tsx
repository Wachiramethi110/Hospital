/**
 * @file frontend/src/screens/LoginPage.tsx
 * @description หน้าเข้าสู่ระบบสำหรับเจ้าหน้าที่ผู้ดูแล (Admin Login)
 */

'use client';

import React, { useState } from 'react';
import { Activity, ArrowRight, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { apiFetch } from '@/helpers/backend-api';
import type { AdminRole } from '@/helpers/data-types';

interface LoginScreenProps {
  onSuccess: (user: { username: string; display_name?: string; role: AdminRole }) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

export function LoginScreen({ onSuccess, isDark, onToggleTheme }: LoginScreenProps) {
  const [username, setUsername] = useState('Admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        username: string;
        display_name?: string;
        role: AdminRole;
      }>('/admin/api/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      onSuccess({
        username: res.username,
        display_name: res.display_name,
        role: res.role || 'admin',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-zinc-50 px-5 dark:bg-[#09090b]">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 h-[440px] w-[700px] -translate-x-1/2 rounded-full bg-teal-500/10 blur-[120px] dark:bg-teal-500/[0.12]"
      />

      <button
        type="button"
        onClick={onToggleTheme}
        className="transition active:scale-[0.98] disabled:active:scale-100 absolute top-6 right-6 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 dark:border-white/[0.09] dark:bg-[#111216] dark:text-zinc-300 dark:hover:text-white"
        title="สลับโหมดสี"
      >
        {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
      </button>

      <div className="relative w-full max-w-[440px] rounded-3xl border border-zinc-200/80 bg-white p-8 shadow-[0_12px_40px_rgba(0,0,0,0.05)] dark:border-white/[0.09] dark:bg-[#111216] dark:shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
        <div className="mb-7 flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-sm dark:bg-teal-500 dark:text-zinc-950">
            <Activity className="h-6 w-6 stroke-[2.4]" />
          </div>
          <div>
            <div className="text-xs font-semibold tracking-wider text-teal-600 uppercase dark:text-teal-400">
              โรงพยาบาลกาฬสินธุ์
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              LINE OA Control Center
            </h1>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="mb-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              ชื่อผู้ดูแลระบบ
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              className="h-12 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 px-4 text-base text-zinc-900 outline-none transition-colors focus:border-teal-600 focus:bg-white dark:border-white/[0.1] dark:bg-[#161821] dark:text-zinc-100 dark:focus:border-teal-400 dark:focus:bg-[#1a1d28]"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              รหัสผ่าน
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-4 h-4.5 w-4.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoFocus
                autoComplete="current-password"
                placeholder="กรอกรหัสผ่าน..."
                className="h-12 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 pr-4 pl-11 text-base text-zinc-900 outline-none transition-colors focus:border-teal-600 focus:bg-white dark:border-white/[0.1] dark:bg-[#161821] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-teal-400 dark:focus:bg-[#1a1d28]"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="transition active:scale-[0.98] disabled:active:scale-100 mt-1 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-600 text-base font-semibold text-white hover:bg-teal-500 disabled:opacity-50 dark:bg-teal-500 dark:text-zinc-950 dark:hover:bg-teal-400"
          >
            <span>{loading ? 'กำลังตรวจสอบ...' : 'เข้าสู่ระบบ'}</span>
            {!loading && <ArrowRight className="h-5 w-5" />}
          </button>
        </form>

        <div className="mt-7 flex items-center justify-between border-t border-zinc-100 pt-4 text-xs text-zinc-400 dark:border-white/[0.07] dark:text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-teal-500" />
            ระบบออนไลน์ 24 ชม.
          </span>
          <span>Kalasin Hospital</span>
        </div>
      </div>
    </div>
  );
}
