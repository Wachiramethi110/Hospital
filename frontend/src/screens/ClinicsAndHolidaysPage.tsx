/**
 * @file frontend/src/screens/ClinicsAndHolidaysPage.tsx
 * @description หน้าจัดการคลินิก, ตารางเวลาเปิด-ปิดรายสัปดาห์, ปฏิทินวันหยุดราชการ,
 *   วันปิด/เปิดพิเศษเฉพาะวัน และประกาศแจ้งเตือนผู้ป่วย
 */

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarOff,
  CheckCircle2,
  Clock,
  Edit3,
  Megaphone,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, summarizeClinicHours } from '@/helpers/backend-api';
import type {
  Announcement,
  Clinic,
  ClinicCategory,
  ClinicSchedule,
  Holiday,
  HolidayPolicy,
  ScheduleOverride,
} from '@/helpers/data-types';

export type ClinicsSubTab = 'clinics' | 'holidays' | 'announcements';

interface ClinicsHoursViewProps {
  clinics: Clinic[];
  subTab?: string;
  onRefreshAll: () => Promise<void>;
  onToast: (msg: string) => void;
}

const DOW_OPTIONS = [
  { value: 1, label: 'จันทร์' },
  { value: 2, label: 'อังคาร' },
  { value: 3, label: 'พุธ' },
  { value: 4, label: 'พฤหัสบดี' },
  { value: 5, label: 'ศุกร์' },
  { value: 6, label: 'เสาร์' },
  { value: 0, label: 'อาทิตย์' },
  { value: 7, label: 'วันหยุดนักขัตฤกษ์' },
];

const CATEGORY_LABELS: Record<ClinicCategory, string> = {
  emergency: 'ฉุกเฉิน 24 ชม.',
  general: 'ผู้ป่วยนอกทั่วไป',
  smc: 'คลินิกนอกเวลา SMC',
  specialty: 'คลินิกเฉพาะทาง',
  support: 'บริการสนับสนุน',
};

const HOLIDAY_POLICY_LABELS: Record<HolidayPolicy, string> = {
  closed: 'หยุดวันนักขัตฤกษ์',
  open_24h: 'เปิดตลอด 24 ชม.',
  weekend_hours: 'ใช้เวลาเสาร์-อาทิตย์',
  custom: 'ตามรอบวันหยุดพิเศษ',
};

interface ClinicDraft {
  id: string;
  code: string;
  name_th: string;
  short_name_th: string;
  category: ClinicCategory;
  aliasesText: string;
  building: string;
  phone_ext: string;
  direct_phone: string;
  is_24h: boolean;
  holiday_policy: HolidayPolicy;
  notes_th: string;
  verified: boolean;
  is_active: boolean;
  sort_order: number;
  schedules: ClinicSchedule[];
}

function emptyClinicDraft(): ClinicDraft {
  return {
    id: '',
    code: '',
    name_th: '',
    short_name_th: '',
    category: 'specialty',
    aliasesText: '',
    building: 'อาคารผู้ป่วยนอก',
    phone_ext: '',
    direct_phone: '',
    is_24h: false,
    holiday_policy: 'closed',
    notes_th: '',
    verified: true,
    is_active: true,
    sort_order: 100,
    schedules: [1, 2, 3, 4, 5].map((dow) => ({
      day_of_week: dow,
      session_label: 'ในเวลาราชการ',
      open_time: '08:00',
      close_time: '16:00',
      last_reg_time: '15:30',
      is_closed: false,
    })),
  };
}

function clinicToDraft(c: Clinic): ClinicDraft {
  return {
    id: c.id,
    code: c.code,
    name_th: c.name_th,
    short_name_th: c.short_name_th,
    category: c.category,
    aliasesText: (c.aliases || []).join(', '),
    building: c.building || '',
    phone_ext: c.phone_ext || '',
    direct_phone: c.direct_phone || '',
    is_24h: c.is_24h,
    holiday_policy: c.holiday_policy,
    notes_th: c.notes_th || '',
    verified: c.verified,
    is_active: c.is_active,
    sort_order: c.sort_order ?? 100,
    schedules: (c.schedules || []).map((s) => ({
      day_of_week: s.day_of_week,
      session_label: s.session_label || '',
      open_time: s.open_time,
      close_time: s.close_time,
      last_reg_time: s.last_reg_time || null,
      is_closed: Boolean(s.is_closed),
    })),
  };
}

export function ClinicsHoursView({
  clinics,
  subTab,
  onRefreshAll,
  onToast,
}: ClinicsHoursViewProps) {
  const [activeTab, setActiveTab] = useState<ClinicsSubTab>('clinics');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<
    'all' | 'general_smc' | 'specialty' | 'support' | 'unverified'
  >('all');

  const [editingMode, setEditingMode] = useState<'create' | 'edit' | null>(null);
  const [draft, setDraft] = useState<ClinicDraft>(emptyClinicDraft());
  const [savingClinic, setSavingClinic] = useState(false);

  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [overrides, setOverrides] = useState<ScheduleOverride[]>([]);
  const [holidaySearch, setHolidaySearch] = useState('');
  const [holDate, setHolDate] = useState('');
  const [holName, setHolName] = useState('');
  const [holNotes, setHolNotes] = useState('');

  const [ovClinicId, setOvClinicId] = useState('');
  const [ovDate, setOvDate] = useState('');
  const [ovClosed, setOvClosed] = useState(true);
  const [ovOpen, setOvOpen] = useState('08:30');
  const [ovClose, setOvClose] = useState('12:00');
  const [ovLastReg, setOvLastReg] = useState('11:30');
  const [ovReason, setOvReason] = useState('');

  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annSeverity, setAnnSeverity] = useState<'info' | 'warning' | 'urgent'>('info');
  const [annClinicId, setAnnClinicId] = useState('');
  const [annStart, setAnnStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [annEnd, setAnnEnd] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });

  useEffect(() => {
    if (subTab === 'clinics' || subTab === 'holidays' || subTab === 'announcements') {
      setActiveTab(subTab);
    }
  }, [subTab]);

  async function loadSecondaryData() {
    try {
      const [h, o, a] = await Promise.all([
        apiFetch<Holiday[]>('/admin/api/holidays'),
        apiFetch<ScheduleOverride[]>('/admin/api/overrides'),
        apiFetch<Announcement[]>('/admin/api/announcements'),
      ]);
      setHolidays(h);
      setOverrides(o);
      setAnnouncements(a);
    } catch {
      // silent
    }
  }

  useEffect(() => {
    void loadSecondaryData();
  }, []);

  const unverifiedCount = useMemo(() => clinics.filter((c) => !c.verified).length, [clinics]);

  const filteredClinics = useMemo(() => {
    return clinics.filter((c) => {
      if (catFilter === 'general_smc' && !['emergency', 'general', 'smc'].includes(c.category)) {
        return false;
      }
      if (catFilter === 'specialty' && c.category !== 'specialty') return false;
      if (catFilter === 'support' && c.category !== 'support') return false;
      if (catFilter === 'unverified' && c.verified) return false;
      const q = search.trim().toLowerCase();
      if (q) {
        const hay = `${c.name_th} ${c.short_name_th} ${c.code} ${c.building} ${(c.aliases || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clinics, catFilter, search]);

  const filteredHolidays = useMemo(() => {
    const q = holidaySearch.trim().toLowerCase();
    if (!q) return holidays;
    return holidays.filter(
      (h) =>
        h.date.includes(q) ||
        h.name_th.toLowerCase().includes(q) ||
        (h.notes_th || '').toLowerCase().includes(q),
    );
  }, [holidays, holidaySearch]);

  async function handleToggleVerify(c: Clinic) {
    try {
      await apiFetch(`/admin/api/clinics/${encodeURIComponent(c.id)}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ verified: !c.verified }),
      });
      await onRefreshAll();
      onToast(!c.verified ? `ยืนยัน "${c.short_name_th}" แล้ว` : 'ปรับเป็นรอตรวจสอบ');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'อัปเดตไม่สำเร็จ');
    }
  }

  async function handleVerifyAllClinics() {
    try {
      await apiFetch('/admin/api/clinics/verify-all', { method: 'POST', body: '{}' });
      await onRefreshAll();
      onToast('ยืนยันข้อมูลคลินิกทั้งหมดเรียบร้อย');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'ยืนยันไม่สำเร็จ');
    }
  }

  async function handleDeleteClinic(c: Clinic) {
    if (!window.confirm(`ยืนยันการลบ "${c.name_th}"?`)) return;
    try {
      await apiFetch(`/admin/api/clinics/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
      await onRefreshAll();
      onToast(`ลบคลินิก "${c.short_name_th}" แล้ว`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'ลบไม่สำเร็จ');
    }
  }

  async function handleSaveClinic(e: React.FormEvent) {
    e.preventDefault();
    setSavingClinic(true);
    try {
      const cleanId = draft.id.trim().toLowerCase();
      const payload = {
        id: cleanId,
        code: draft.code.trim().toUpperCase(),
        name_th: draft.name_th.trim(),
        short_name_th: draft.short_name_th.trim() || draft.name_th.trim().slice(0, 50),
        category: draft.category,
        aliases: draft.aliasesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        building: draft.building.trim(),
        phone_ext: draft.phone_ext.trim(),
        direct_phone: draft.direct_phone.trim(),
        is_24h: draft.is_24h,
        holiday_policy: draft.is_24h ? 'open_24h' : draft.holiday_policy,
        notes_th: draft.notes_th.trim(),
        verified: draft.verified,
        is_active: draft.is_active,
        sort_order: Number(draft.sort_order) || 100,
      };

      if (editingMode === 'create') {
        await apiFetch('/admin/api/clinics', { method: 'POST', body: JSON.stringify(payload) });
      } else {
        await apiFetch(`/admin/api/clinics/${encodeURIComponent(cleanId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      }

      const schedulesToSave = draft.is_24h
        ? []
        : draft.schedules.map((s) => ({
            day_of_week: Number(s.day_of_week),
            session_label: s.session_label.trim(),
            open_time: s.open_time,
            close_time: s.close_time,
            last_reg_time: s.last_reg_time?.trim() ? s.last_reg_time.trim() : null,
            is_closed: Boolean(s.is_closed),
          }));

      await apiFetch(`/admin/api/clinics/${encodeURIComponent(cleanId)}/schedules`, {
        method: 'PUT',
        body: JSON.stringify({ schedules: schedulesToSave }),
      });

      setEditingMode(null);
      await onRefreshAll();
      onToast('บันทึกข้อมูลคลินิกและตารางเวลาเรียบร้อย');
    } catch (err) {
      onToast('บันทึกไม่สำเร็จ: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSavingClinic(false);
    }
  }

  function applySchedulePreset(kind: 'office' | 'split' | 'smc') {
    if (kind === 'office') {
      setDraft((d) => ({
        ...d,
        is_24h: false,
        schedules: [1, 2, 3, 4, 5].map((dow) => ({
          day_of_week: dow,
          session_label: 'ในเวลาราชการ',
          open_time: '08:00',
          close_time: '16:00',
          last_reg_time: '15:30',
          is_closed: false,
        })),
      }));
      return;
    }
    if (kind === 'split') {
      const rows: ClinicSchedule[] = [];
      for (const dow of [1, 2, 3, 4, 5]) {
        rows.push({
          day_of_week: dow,
          session_label: 'รอบเช้า',
          open_time: '08:30',
          close_time: '12:00',
          last_reg_time: '11:00',
          is_closed: false,
        });
        rows.push({
          day_of_week: dow,
          session_label: 'รอบบ่าย',
          open_time: '13:00',
          close_time: '16:00',
          last_reg_time: '15:00',
          is_closed: false,
        });
      }
      setDraft((d) => ({ ...d, is_24h: false, schedules: rows }));
      return;
    }
    const rows: ClinicSchedule[] = [
      ...[1, 2, 3, 4, 5].map((dow) => ({
        day_of_week: dow,
        session_label: 'นอกเวลา (เย็น)',
        open_time: '16:30',
        close_time: '20:30',
        last_reg_time: '19:45',
        is_closed: false,
      })),
      ...[6, 0].map((dow) => ({
        day_of_week: dow,
        session_label: 'นอกเวลา (เช้า)',
        open_time: '08:30',
        close_time: '12:30',
        last_reg_time: '11:30',
        is_closed: false,
      })),
    ];
    setDraft((d) => ({ ...d, is_24h: false, schedules: rows }));
  }

  return (
    <div className="space-y-6">
      {/* Header + Segmented Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white">
            คลินิก เวลาทำการ & วันหยุด
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            แก้ไขเวลาเปิด-ปิด วันหยุด และประกาศแจ้งเตือนได้ทันทีโดยไม่ต้องรีสตาร์ทบอท
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-xl border border-zinc-200/80 bg-zinc-100/90 p-1 text-sm dark:border-white/[0.08] dark:bg-[#111216]">
            {(
              [
                ['clinics', `คลินิก (${clinics.length})`, Building2],
                ['holidays', `วันหยุด & ปิดพิเศษ`, CalendarOff],
                ['announcements', `ประกาศ (${announcements.length})`, Megaphone],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 font-medium transition-colors ${
                  activeTab === id
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {activeTab === 'clinics' && (
            <button
              type="button"
              onClick={() => {
                setDraft(emptyClinicDraft());
                setEditingMode('create');
              }}
              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-10 items-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-500 dark:bg-teal-500 dark:text-zinc-950"
            >
              <Plus className="h-4 w-4" />
              เพิ่มคลินิก
            </button>
          )}
        </div>
      </div>

      {/* SUB-TAB 1: CLINICS */}
      {activeTab === 'clinics' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-white/[0.08] dark:bg-[#111216]">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'ทั้งหมด'],
                  ['general_smc', 'ฉุกเฉิน / OPD / นอกเวลา'],
                  ['specialty', 'เฉพาะทาง'],
                  ['support', 'สนับสนุน'],
                  ['unverified', `รอยืนยัน (${unverifiedCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCatFilter(key)}
                  className={`transition active:scale-[0.98] disabled:active:scale-100 rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${
                    catFilter === key
                      ? 'bg-teal-500/15 font-semibold text-teal-700 dark:text-teal-300'
                      : 'text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2.5">
              <div className="relative w-64 sm:w-72">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาชื่อคลินิก ตึก หรือคำค้น..."
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 pr-3.5 pl-10 text-sm outline-none focus:border-teal-500 dark:border-white/[0.09] dark:bg-[#161821]"
                />
              </div>
              {unverifiedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleVerifyAllClinics()}
                  className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-10 items-center gap-2 rounded-xl bg-amber-500/15 px-4 text-sm font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  ยืนยันทั้งหมด
                </button>
              )}
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#111216]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 bg-zinc-50/60 text-xs font-semibold text-zinc-500 dark:border-white/[0.07] dark:bg-white/[0.02] dark:text-zinc-400">
                    <th className="px-5 py-3.5">คลินิก / แผนก</th>
                    <th className="px-5 py-3.5">สถานที่ & เบอร์โทร</th>
                    <th className="px-5 py-3.5">ตารางเวลาทำการ</th>
                    <th className="px-5 py-3.5">สถานะ</th>
                    <th className="px-5 py-3.5 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                  {filteredClinics.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-14 text-center text-zinc-400">
                        ไม่พบคลินิกที่ค้นหา
                      </td>
                    </tr>
                  ) : (
                    filteredClinics.map((c) => (
                      <tr
                        key={c.id}
                        className="transition-colors hover:bg-zinc-50/70 dark:hover:bg-white/[0.025]"
                      >
                        <td className="px-5 py-4 align-top">
                          <div className="flex items-center gap-2">
                            <span className="text-[15px] font-semibold text-zinc-900 dark:text-white">
                              {c.name_th}
                            </span>
                            <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-xs text-zinc-500 dark:bg-white/[0.07] dark:text-zinc-400">
                              {c.code}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                            {CATEGORY_LABELS[c.category]}
                            {!c.is_active ? ' • (ซ่อนชั่วคราว)' : ''}
                          </div>
                        </td>

                        <td className="px-5 py-4 align-top text-zinc-700 dark:text-zinc-200">
                          <div>{c.building || '-'}</div>
                          <div className="tabular-nums mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                            {c.direct_phone
                              ? c.direct_phone
                              : c.phone_ext
                                ? `ต่อ ${c.phone_ext}`
                                : '-'}
                          </div>
                        </td>

                        <td className="max-w-sm px-5 py-4 align-top">
                          <div className="tabular-nums font-medium text-zinc-800 dark:text-zinc-100">
                            {summarizeClinicHours(c)}
                          </div>
                          <div className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                            {HOLIDAY_POLICY_LABELS[c.holiday_policy]}
                          </div>
                        </td>

                        <td className="px-5 py-4 align-top">
                          <button
                            type="button"
                            onClick={() => void handleToggleVerify(c)}
                            className={`transition active:scale-[0.98] disabled:active:scale-100 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                              c.verified
                                ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {c.verified ? 'ยืนยันแล้ว' : 'รอยืนยัน'}
                          </button>
                        </td>

                        <td className="px-5 py-4 text-right align-top">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setDraft(clinicToDraft(c));
                                setEditingMode('edit');
                              }}
                              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 px-3.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-white/[0.09] dark:text-zinc-200 dark:hover:bg-white/[0.07]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              แก้ไข
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteClinic(c)}
                              className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 w-9 items-center justify-center rounded-xl text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500"
                              title="ลบคลินิก"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: HOLIDAYS & OVERRIDES */}
      {activeTab === 'holidays' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Special Overrides */}
          <div className="space-y-4 rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-5 dark:border-white/[0.08] dark:bg-[#111216]">
            <div>
              <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                แจ้งปิดพิเศษ / เปลี่ยนเวลาเฉพาะวัน
              </h3>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                ใช้กรณีงดตรวจชั่วคราว หรือเปิดรอบพิเศษเฉพาะวันที่ระบุ
              </p>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!ovDate || !ovReason.trim()) return;
                try {
                  await apiFetch('/admin/api/overrides', {
                    method: 'POST',
                    body: JSON.stringify({
                      clinic_id: ovClinicId || null,
                      date: ovDate,
                      is_closed: ovClosed,
                      open_time: ovClosed ? null : ovOpen,
                      close_time: ovClosed ? null : ovClose,
                      last_reg_time: ovClosed ? null : ovLastReg || null,
                      reason_th: ovReason.trim(),
                    }),
                  });
                  setOvReason('');
                  await loadSecondaryData();
                  await onRefreshAll();
                  onToast('บันทึกตารางพิเศษเรียบร้อย');
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
                }
              }}
              className="space-y-3.5 rounded-xl border border-zinc-100 bg-zinc-50/50 p-4 dark:border-white/[0.07] dark:bg-white/[0.02]"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">คลินิก</label>
                  <select
                    value={ovClinicId}
                    onChange={(e) => setOvClinicId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  >
                    <option value="">ทุกคลินิกทั้งโรงพยาบาล</option>
                    {clinics.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.short_name_th}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">วันที่</label>
                  <input
                    type="date"
                    required
                    value={ovDate}
                    onChange={(e) => setOvDate(e.target.value)}
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-zinc-200/70 p-1 text-sm dark:bg-zinc-900">
                <button
                  type="button"
                  onClick={() => setOvClosed(true)}
                  className={`rounded-lg py-2 font-medium ${
                    ovClosed
                      ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                      : 'text-zinc-500'
                  }`}
                >
                  ปิดทำการวันนี้
                </button>
                <button
                  type="button"
                  onClick={() => setOvClosed(false)}
                  className={`rounded-lg py-2 font-medium ${
                    !ovClosed
                      ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                      : 'text-zinc-500'
                  }`}
                >
                  เปิดเวลาพิเศษ
                </button>
              </div>

              {!ovClosed && (
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="mb-1 block text-xs text-zinc-500">เปิด</label>
                    <input
                      type="time"
                      value={ovOpen}
                      onChange={(e) => setOvOpen(e.target.value)}
                      className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-sm dark:border-white/10 dark:bg-[#161821]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-zinc-500">ปิด</label>
                    <input
                      type="time"
                      value={ovClose}
                      onChange={(e) => setOvClose(e.target.value)}
                      className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-sm dark:border-white/10 dark:bg-[#161821]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-zinc-500">ตัดคิว</label>
                    <input
                      type="time"
                      value={ovLastReg}
                      onChange={(e) => setOvLastReg(e.target.value)}
                      className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-white px-2.5 text-sm dark:border-white/10 dark:bg-[#161821]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                  สาเหตุที่แจ้งผู้ป่วย
                </label>
                <input
                  type="text"
                  required
                  value={ovReason}
                  onChange={(e) => setOvReason(e.target.value)}
                  placeholder="เช่น แพทย์ติดประชุมวิชาการ"
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <button
                type="submit"
                className="transition active:scale-[0.98] disabled:active:scale-100 h-10 w-full rounded-xl bg-teal-600 text-sm font-semibold text-white hover:bg-teal-500 dark:bg-teal-500 dark:text-zinc-950"
              >
                + บันทึกรายการพิเศษ
              </button>
            </form>

            <div className="max-h-[300px] space-y-2.5 overflow-y-auto">
              {overrides.length === 0 ? (
                <div className="py-6 text-center text-sm text-zinc-400">
                  ยังไม่มีรายการปิดพิเศษเฉพาะวัน
                </div>
              ) : (
                overrides.map((ov) => {
                  const clinicName = ov.clinic_id
                    ? clinics.find((c) => c.id === ov.clinic_id)?.short_name_th || ov.clinic_id
                    : 'ทั้งโรงพยาบาล';
                  return (
                    <div
                      key={ov.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-zinc-100 p-3.5 text-sm dark:border-white/[0.07]"
                    >
                      <div>
                        <div className="font-semibold text-zinc-900 dark:text-white">
                          <span className="tabular-nums">{ov.date}</span> • {clinicName}
                        </div>
                        <div className="mt-0.5 text-zinc-500 dark:text-zinc-400">
                          {ov.is_closed ? 'ปิดทำการ' : `เปิด ${ov.open_time}–${ov.close_time}`} —{' '}
                          {ov.reason_th}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/admin/api/overrides/${ov.id}`, { method: 'DELETE' });
                          await loadSecondaryData();
                          await onRefreshAll();
                          onToast('ลบรายการพิเศษแล้ว');
                        }}
                        className="text-zinc-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Thai Public Holidays */}
          <div className="space-y-4 rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-7 dark:border-white/[0.08] dark:bg-[#111216]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-zinc-900 dark:text-white">
                  ปฏิทินวันหยุดราชการ ({holidays.length} วัน)
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  ใช้คำนวณวันหยุดคลินิกในเวลาและคลินิกนอกเวลา SMC อัตโนมัติ
                </p>
              </div>
              <div className="relative w-56">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={holidaySearch}
                  onChange={(e) => setHolidaySearch(e.target.value)}
                  placeholder="ค้นหาวันหยุด..."
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-zinc-50 pr-3 pl-9.5 text-sm outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!holDate || !holName.trim()) return;
                try {
                  await apiFetch('/admin/api/holidays', {
                    method: 'POST',
                    body: JSON.stringify({
                      date: holDate,
                      name_th: holName.trim(),
                      is_official_holiday: true,
                      notes_th: holNotes.trim(),
                    }),
                  });
                  setHolDate('');
                  setHolName('');
                  setHolNotes('');
                  await loadSecondaryData();
                  onToast('เพิ่มวันหยุดราชการแล้ว');
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'เพิ่มไม่สำเร็จ');
                }
              }}
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-12"
            >
              <input
                type="date"
                required
                value={holDate}
                onChange={(e) => setHolDate(e.target.value)}
                className="tabular-nums h-10 rounded-xl border border-zinc-200 bg-transparent px-3 text-sm outline-none focus:border-teal-500 sm:col-span-3 dark:border-white/10 dark:bg-[#161821]"
              />
              <input
                type="text"
                required
                value={holName}
                onChange={(e) => setHolName(e.target.value)}
                placeholder="ชื่อวันหยุด เช่น วันสงกรานต์"
                className="h-10 rounded-xl border border-zinc-200 bg-transparent px-3.5 text-sm outline-none focus:border-teal-500 sm:col-span-6 dark:border-white/10 dark:bg-[#161821]"
              />
              <button
                type="submit"
                className="transition active:scale-[0.98] disabled:active:scale-100 h-10 rounded-xl bg-zinc-900 text-sm font-semibold text-white hover:bg-zinc-800 sm:col-span-3 dark:bg-white dark:text-zinc-950"
              >
                + เพิ่มวันหยุด
              </button>
            </form>

            <div className="max-h-[450px] overflow-y-auto rounded-xl border border-zinc-100 dark:border-white/[0.07]">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-zinc-50 text-xs font-semibold text-zinc-500 dark:bg-[#16171d] dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">วันที่</th>
                    <th className="px-4 py-3">ชื่อวันหยุดราชการ</th>
                    <th className="px-4 py-3 text-right">ลบ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                  {filteredHolidays.map((h) => (
                    <tr key={h.date} className="hover:bg-zinc-50/70 dark:hover:bg-white/[0.02]">
                      <td className="tabular-nums px-4 py-3 font-mono text-xs text-zinc-500">
                        {h.date}
                      </td>
                      <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">
                        {h.name_th}
                        {h.notes_th && (
                          <span className="ml-2 text-xs text-zinc-400">({h.notes_th})</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/admin/api/holidays/${encodeURIComponent(h.date)}`, {
                              method: 'DELETE',
                            });
                            await loadSecondaryData();
                            onToast(`ลบวันหยุด ${h.date} แล้ว`);
                          }}
                          className="text-zinc-400 hover:text-rose-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: ANNOUNCEMENTS */}
      {activeTab === 'announcements' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-5 dark:border-white/[0.08] dark:bg-[#111216]">
            <h3 className="text-base font-bold text-zinc-900 dark:text-white">
              สร้างประกาศแจ้งเตือน
            </h3>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              แนบแสดงใต้คำตอบบอทอัตโนมัติในช่วงวันที่กำหนด
            </p>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!annTitle.trim() || !annBody.trim()) return;
                try {
                  await apiFetch('/admin/api/announcements', {
                    method: 'POST',
                    body: JSON.stringify({
                      title_th: annTitle.trim(),
                      body_th: annBody.trim(),
                      severity: annSeverity,
                      clinic_id: annClinicId || null,
                      start_date: annStart,
                      end_date: annEnd,
                      is_active: true,
                    }),
                  });
                  setAnnTitle('');
                  setAnnBody('');
                  await loadSecondaryData();
                  onToast('เผยแพร่ประกาศเรียบร้อย');
                } catch (err) {
                  onToast(err instanceof Error ? err.message : 'สร้างประกาศไม่สำเร็จ');
                }
              }}
              className="mt-4 space-y-4 text-sm"
            >
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">หัวข้อประกาศ</label>
                <input
                  type="text"
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="เช่น แจ้งย้ายจุดเจาะเลือดชั่วคราว"
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">ระดับ</label>
                  <select
                    value={annSeverity}
                    onChange={(e) =>
                      setAnnSeverity(e.target.value as 'info' | 'warning' | 'urgent')
                    }
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  >
                    <option value="info">ทั่วไป</option>
                    <option value="warning">สำคัญ</option>
                    <option value="urgent">เร่งด่วน</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">คลินิก</label>
                  <select
                    value={annClinicId}
                    onChange={(e) => setAnnClinicId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  >
                    <option value="">ทุกคลินิก</option>
                    {clinics.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.short_name_th}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">เริ่มวันที่</label>
                  <input
                    type="date"
                    required
                    value={annStart}
                    onChange={(e) => setAnnStart(e.target.value)}
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">ถึงวันที่</label>
                  <input
                    type="date"
                    required
                    value={annEnd}
                    onChange={(e) => setAnnEnd(e.target.value)}
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">รายละเอียด</label>
                <textarea
                  rows={3}
                  required
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder="ระบุข้อความสั้นกระชับสำหรับผู้ป่วย..."
                  className="w-full rounded-xl border border-zinc-200 bg-transparent p-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <button
                type="submit"
                className="transition active:scale-[0.98] disabled:active:scale-100 h-11 w-full rounded-xl bg-teal-600 text-sm font-semibold text-white hover:bg-teal-500 dark:bg-teal-500 dark:text-zinc-950"
              >
                เผยแพร่ประกาศ
              </button>
            </form>
          </div>

          <div className="space-y-4 rounded-2xl border border-zinc-200/80 bg-white p-6 lg:col-span-7 dark:border-white/[0.08] dark:bg-[#111216]">
            <h3 className="text-base font-bold text-zinc-900 dark:text-white">
              ประกาศทั้งหมด ({announcements.length})
            </h3>
            {announcements.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 py-16 text-center text-sm text-zinc-400 dark:border-white/[0.08]">
                ยังไม่มีประกาศแจ้งเตือนในขณะนี้
              </div>
            ) : (
              <div className="space-y-3">
                {announcements.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-start justify-between gap-4 rounded-xl border border-zinc-100 bg-zinc-50/50 p-4 dark:border-white/[0.07] dark:bg-white/[0.02]"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-md px-2.5 py-0.5 text-xs font-semibold uppercase ${
                            a.severity === 'urgent'
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                              : a.severity === 'warning'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                          }`}
                        >
                          {a.severity}
                        </span>
                        <span className="text-[15px] font-semibold text-zinc-900 dark:text-white">
                          {a.title_th}
                        </span>
                      </div>
                      <p className="text-sm text-zinc-600 dark:text-zinc-300">{a.body_th}</p>
                      <div className="tabular-nums text-xs text-zinc-400">
                        แสดงผล: {a.start_date} ถึง {a.end_date}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/admin/api/announcements/${a.id}`, { method: 'DELETE' });
                        await loadSecondaryData();
                        onToast('ลบประกาศแล้ว');
                      }}
                      className="text-zinc-400 hover:text-rose-500"
                    >
                      <Trash2 className="h-4.5 w-4.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* CLINIC & SCHEDULE MODAL */}
      {editingMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setEditingMode(null)}
        >
          <div
            className="animate-pop max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#14151b]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-5 flex items-center justify-between border-b border-zinc-100 pb-4 dark:border-white/[0.08]">
              <div>
                <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
                  {editingMode === 'create' ? 'เพิ่มคลินิกใหม่' : `แก้ไข: ${draft.name_th}`}
                </h3>
                <p className="text-xs text-zinc-500">
                  บันทึกแล้วบอทจะใช้ตารางเวลาใหม่ทันทีโดยไม่ต้องรีสตาร์ท
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMode(null)}
                className="rounded-lg p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveClinic} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                    รหัสอ้างอิง (a-z, -)
                  </label>
                  <input
                    type="text"
                    required
                    disabled={editingMode === 'edit'}
                    pattern="^[a-z0-9-]+$"
                    value={draft.id}
                    onChange={(e) => setDraft({ ...draft, id: e.target.value.toLowerCase() })}
                    placeholder="เช่น eye-clinic"
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 font-mono outline-none focus:border-teal-500 disabled:opacity-50 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">รหัสย่อ</label>
                  <input
                    type="text"
                    required
                    value={draft.code}
                    onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                    placeholder="เช่น EYE"
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 font-mono outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">หมวดหมู่</label>
                  <select
                    value={draft.category}
                    onChange={(e) =>
                      setDraft({ ...draft, category: e.target.value as ClinicCategory })
                    }
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">ชื่อคลินิกเต็ม</label>
                  <input
                    type="text"
                    required
                    value={draft.name_th}
                    onChange={(e) => setDraft({ ...draft, name_th: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                    ชื่อสั้น (แสดงบนปุ่ม LINE)
                  </label>
                  <input
                    type="text"
                    required
                    value={draft.short_name_th}
                    onChange={(e) => setDraft({ ...draft, short_name_th: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">อาคาร / ชั้น</label>
                  <input
                    type="text"
                    value={draft.building}
                    onChange={(e) => setDraft({ ...draft, building: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">เบอร์ต่อภายใน</label>
                  <input
                    type="text"
                    value={draft.phone_ext}
                    onChange={(e) => setDraft({ ...draft, phone_ext: e.target.value })}
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">เบอร์สายตรง</label>
                  <input
                    type="text"
                    value={draft.direct_phone}
                    onChange={(e) => setDraft({ ...draft, direct_phone: e.target.value })}
                    className="tabular-nums h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                  คำค้นพ้องความหมาย (คั่นด้วยลูกน้ำ ,)
                </label>
                <input
                  type="text"
                  value={draft.aliasesText}
                  onChange={(e) => setDraft({ ...draft, aliasesText: e.target.value })}
                  placeholder="เช่น หมอตา, ตรวจตา, ต้อกระจก"
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                    นโยบายวันหยุดนักขัตฤกษ์
                  </label>
                  <select
                    value={draft.holiday_policy}
                    disabled={draft.is_24h}
                    onChange={(e) =>
                      setDraft({ ...draft, holiday_policy: e.target.value as HolidayPolicy })
                    }
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 outline-none focus:border-teal-500 disabled:opacity-50 dark:border-white/10 dark:bg-[#161821]"
                  >
                    {Object.entries(HOLIDAY_POLICY_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap items-end gap-5 pb-2">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.is_24h}
                      onChange={(e) => setDraft({ ...draft, is_24h: e.target.checked })}
                      className="h-4 w-4 accent-teal-500"
                    />
                    <span>เปิด 24 ชม.</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.verified}
                      onChange={(e) => setDraft({ ...draft, verified: e.target.checked })}
                      className="h-4 w-4 accent-teal-500"
                    />
                    <span>ยืนยันแล้ว</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.is_active}
                      onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })}
                      className="h-4 w-4 accent-teal-500"
                    />
                    <span>เปิดแสดงผล</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                  คำแนะนำเพิ่มเติมสำหรับผู้ป่วย
                </label>
                <input
                  type="text"
                  value={draft.notes_th}
                  onChange={(e) => setDraft({ ...draft, notes_th: e.target.value })}
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              {!draft.is_24h && (
                <div className="space-y-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.02]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-white">
                      <Clock className="h-4 w-4 text-teal-500" />
                      <span>ตารางเวลา ({draft.schedules.length} รอบ)</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => applySchedulePreset('office')}
                        className="transition active:scale-[0.98] disabled:active:scale-100 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-50 dark:border-white/10 dark:bg-zinc-900"
                      >
                        จ.–ศ. 08:00–16:00
                      </button>
                      <button
                        type="button"
                        onClick={() => applySchedulePreset('split')}
                        className="transition active:scale-[0.98] disabled:active:scale-100 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-50 dark:border-white/10 dark:bg-zinc-900"
                      >
                        เช้า+บ่าย จ.–ศ.
                      </button>
                      <button
                        type="button"
                        onClick={() => applySchedulePreset('smc')}
                        className="transition active:scale-[0.98] disabled:active:scale-100 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-50 dark:border-white/10 dark:bg-zinc-900"
                      >
                        นอกเวลา SMC
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            schedules: [
                              ...d.schedules,
                              {
                                day_of_week: 1,
                                session_label: 'ในเวลาราชการ',
                                open_time: '08:00',
                                close_time: '16:00',
                                last_reg_time: '15:30',
                                is_closed: false,
                              },
                            ],
                          }))
                        }
                        className="transition active:scale-[0.98] disabled:active:scale-100 rounded-lg bg-teal-500/15 px-3 py-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300"
                      >
                        + เพิ่มรอบ
                      </button>
                    </div>
                  </div>

                  {draft.schedules.length === 0 ? (
                    <div className="flex items-center gap-2 py-3 text-amber-600 dark:text-amber-400">
                      <AlertCircle className="h-4 w-4" />
                      <span>ยังไม่มีรอบเวลา (คลินิกจะแสดงเป็นปิดทำการ)</span>
                    </div>
                  ) : (
                    <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                      {draft.schedules.map((slot, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-12 items-center gap-2 rounded-xl bg-white p-2.5 dark:bg-[#161821]"
                        >
                          <select
                            value={slot.day_of_week}
                            onChange={(e) => {
                              const next = [...draft.schedules];
                              next[idx] = { ...slot, day_of_week: Number(e.target.value) };
                              setDraft({ ...draft, schedules: next });
                            }}
                            className="col-span-3 h-9 rounded-lg border border-zinc-200 bg-transparent px-2 text-xs dark:border-white/10"
                          >
                            {DOW_OPTIONS.map((d) => (
                              <option key={d.value} value={d.value}>
                                {d.label}
                              </option>
                            ))}
                          </select>

                          <input
                            type="text"
                            value={slot.session_label}
                            onChange={(e) => {
                              const next = [...draft.schedules];
                              next[idx] = { ...slot, session_label: e.target.value };
                              setDraft({ ...draft, schedules: next });
                            }}
                            placeholder="ชื่อรอบ"
                            className="col-span-3 h-9 rounded-lg border border-zinc-200 bg-transparent px-2.5 text-xs dark:border-white/10"
                          />

                          <input
                            type="time"
                            value={slot.open_time}
                            onChange={(e) => {
                              const next = [...draft.schedules];
                              next[idx] = { ...slot, open_time: e.target.value };
                              setDraft({ ...draft, schedules: next });
                            }}
                            className="tabular-nums col-span-2 h-9 rounded-lg border border-zinc-200 bg-transparent px-2 text-xs dark:border-white/10"
                          />

                          <input
                            type="time"
                            value={slot.close_time}
                            onChange={(e) => {
                              const next = [...draft.schedules];
                              next[idx] = { ...slot, close_time: e.target.value };
                              setDraft({ ...draft, schedules: next });
                            }}
                            className="tabular-nums col-span-2 h-9 rounded-lg border border-zinc-200 bg-transparent px-2 text-xs dark:border-white/10"
                          />

                          <input
                            type="time"
                            value={slot.last_reg_time || ''}
                            title="เวลาตัดคิว"
                            onChange={(e) => {
                              const next = [...draft.schedules];
                              next[idx] = { ...slot, last_reg_time: e.target.value || null };
                              setDraft({ ...draft, schedules: next });
                            }}
                            className="tabular-nums col-span-1 h-9 rounded-lg border border-zinc-200 bg-transparent px-1 text-xs dark:border-white/10"
                          />

                          <button
                            type="button"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                schedules: draft.schedules.filter((_, i) => i !== idx),
                              })
                            }
                            className="col-span-1 flex justify-center text-zinc-400 hover:text-rose-500"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMode(null)}
                  className="transition active:scale-[0.98] disabled:active:scale-100 h-10 rounded-xl border border-zinc-200 px-5 font-medium dark:border-white/10"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={savingClinic}
                  className="transition active:scale-[0.98] disabled:active:scale-100 h-10 rounded-xl bg-teal-600 px-6 font-semibold text-white hover:bg-teal-500 disabled:opacity-50 dark:bg-teal-500 dark:text-zinc-950"
                >
                  {savingClinic ? 'กำลังบันทึก...' : 'บันทึกข้อมูล'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
