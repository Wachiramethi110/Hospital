/**
 * @file frontend/src/screens/FaqKnowledgePage.tsx
 * @description หน้าจัดการคลังความรู้ FAQ 27 หมวดหมู่ และกล่องคำถามรอนำเข้า (Active Learning PDPA)
 *   แอดมินสามารถค้นหา แก้ไข กดยืนยันข้อมูล หรือแปลงคำถามที่ตอบไม่ได้เป็น FAQ ใหม่ได้ใน 1 คลิก
 */

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Edit3,
  Inbox,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/helpers/backend-api';
import type { Clinic, Faq, FaqCategory, InteractionLog } from '@/helpers/data-types';

export type KnowledgeSubTab = 'faqs' | 'inbox';

interface KnowledgeViewProps {
  clinics: Clinic[];
  subTab?: string;
  onRefreshOverview: () => Promise<void>;
  onToast: (msg: string) => void;
}

const FAQ_CAT_LABELS: Record<FaqCategory, string> = {
  general: 'ทั่วไป & ออนไลน์',
  hours: 'เวลาเปิด & ตารางแพทย์',
  appointments: 'นัดหมาย & ห้องบัตร',
  rights: 'สิทธิ ใบส่งตัว & การเงิน',
  pharmacy_lab: 'ห้องยา แล็บ & เอกซเรย์',
  clinical: 'คลินิก วัคซีน ฟัน กายภาพ & จิตเวช',
  documents: 'ตรวจสุขภาพ & เอกสารรับรอง',
  visiting: 'ผู้ป่วยใน ผู้สูงอายุ & บริจาคเลือด',
  location: 'สถานที่ & จอดรถ',
  contact: 'ติดต่อ & ร้องเรียน',
};

interface FaqDraft {
  id?: number;
  convertFromLogId?: number;
  category: FaqCategory;
  question_th: string;
  keywordsText: string;
  answer_th: string;
  related_clinic_id: string;
  verified: boolean;
  is_active: boolean;
}

function emptyFaqDraft(): FaqDraft {
  return {
    category: 'general',
    question_th: '',
    keywordsText: '',
    answer_th: '',
    related_clinic_id: '',
    verified: true,
    is_active: true,
  };
}

export function KnowledgeView({
  clinics,
  subTab,
  onRefreshOverview,
  onToast,
}: KnowledgeViewProps) {
  const [activeTab, setActiveTab] = useState<KnowledgeSubTab>('faqs');
  const [faqs, setFaqs] = useState<Faq[]>([]);
  const [unanswered, setUnanswered] = useState<InteractionLog[]>([]);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | 'unverified' | FaqCategory>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<FaqDraft>(emptyFaqDraft());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (subTab === 'faqs' || subTab === 'inbox') {
      setActiveTab(subTab);
    }
  }, [subTab]);

  async function loadData() {
    try {
      const [f, u] = await Promise.all([
        apiFetch<Faq[]>('/admin/api/faqs'),
        apiFetch<InteractionLog[]>('/admin/api/unanswered'),
      ]);
      setFaqs(f);
      setUnanswered(u);
    } catch {
      // silent
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const unverifiedCount = useMemo(() => faqs.filter((f) => !f.verified).length, [faqs]);

  const filteredFaqs = useMemo(() => {
    return faqs.filter((f) => {
      if (catFilter === 'unverified' && f.verified) return false;
      if (catFilter !== 'all' && catFilter !== 'unverified' && f.category !== catFilter) {
        return false;
      }
      const q = search.trim().toLowerCase();
      if (q) {
        const hay = `${f.question_th} ${f.answer_th} ${(f.keywords || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [faqs, catFilter, search]);

  async function handleSaveFaq(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        category: draft.category,
        question_th: draft.question_th.trim(),
        keywords: draft.keywordsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        answer_th: draft.answer_th.trim(),
        related_clinic_id: draft.related_clinic_id || null,
        verified: draft.verified,
        is_active: draft.is_active,
      };

      if (draft.convertFromLogId) {
        await apiFetch(`/admin/api/unanswered/${draft.convertFromLogId}/convert-faq`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast('เพิ่มเข้าคลัง FAQ สำเร็จ บอทพร้อมตอบทันที');
      } else if (draft.id) {
        await apiFetch(`/admin/api/faqs/${draft.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onToast('อัปเดต FAQ เรียบร้อย');
      } else {
        await apiFetch('/admin/api/faqs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onToast('เพิ่ม FAQ ใหม่เรียบร้อย');
      }

      setModalOpen(false);
      await loadData();
      await onRefreshOverview();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white">
            คลังความรู้ FAQ & คำถามรอนำเข้า
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            บอทค้นหาคำตอบอัตโนมัติ + Active Learning บันทึกคำถามที่ตอบไม่ได้ตามหลัก PDPA (ไม่เก็บข้อมูลส่วนตัวผู้ป่วย)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-xl border border-zinc-200/80 bg-zinc-100/90 p-1 text-sm dark:border-white/[0.08] dark:bg-[#111216]">
            <button
              type="button"
              onClick={() => setActiveTab('faqs')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors ${
                activeTab === 'faqs'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
              }`}
            >
              <BookOpen className="h-4 w-4" />
              <span>คลัง FAQ ({faqs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('inbox')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors ${
                activeTab === 'inbox'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/12 dark:text-white'
                  : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
              }`}
            >
              <Inbox className="h-4 w-4" />
              <span>รอนำเข้า</span>
              {unanswered.length > 0 && (
                <span className="tabular-nums rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-zinc-950">
                  {unanswered.length}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setDraft(emptyFaqDraft());
              setModalOpen(true);
            }}
            className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-10 items-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-500 dark:bg-teal-500 dark:text-zinc-950"
          >
            <Plus className="h-4 w-4" />
            เพิ่ม FAQ
          </button>
        </div>
      </div>

      {/* SUB-TAB: FAQS */}
      {activeTab === 'faqs' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-white/[0.08] dark:bg-[#111216]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCatFilter('all')}
                className={`transition active:scale-[0.98] disabled:active:scale-100 rounded-xl px-3 py-1.5 text-sm font-medium ${
                  catFilter === 'all'
                    ? 'bg-teal-500/15 font-semibold text-teal-700 dark:text-teal-300'
                    : 'text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/[0.06]'
                }`}
              >
                ทั้งหมด
              </button>
              {Object.entries(FAQ_CAT_LABELS).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCatFilter(k as FaqCategory)}
                  className={`transition active:scale-[0.98] disabled:active:scale-100 rounded-xl px-3 py-1.5 text-sm font-medium ${
                    catFilter === k
                      ? 'bg-teal-500/15 font-semibold text-teal-700 dark:text-teal-300'
                      : 'text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {v}
                </button>
              ))}
              {unverifiedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setCatFilter('unverified')}
                  className={`transition active:scale-[0.98] disabled:active:scale-100 rounded-xl px-3 py-1.5 text-sm font-medium ${
                    catFilter === 'unverified'
                      ? 'bg-amber-500/20 font-semibold text-amber-700 dark:text-amber-300'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  รอยืนยัน ({unverifiedCount})
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <div className="relative w-64">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาคำถามหรือคีย์เวิร์ด..."
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-zinc-50/70 pr-3.5 pl-10 text-sm outline-none focus:border-teal-500 dark:border-white/[0.09] dark:bg-[#161821]"
                />
              </div>
              {unverifiedCount > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch('/admin/api/faqs/verify-all', { method: 'POST', body: '{}' });
                    await loadData();
                    await onRefreshOverview();
                    onToast('ยืนยัน FAQ ทั้งหมดเรียบร้อย');
                  }}
                  className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-10 items-center gap-2 rounded-xl bg-amber-500/15 px-4 text-sm font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  ยืนยันทั้งหมด
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filteredFaqs.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-dashed border-zinc-200 py-16 text-center text-sm text-zinc-400 dark:border-white/[0.08]">
                ไม่พบคำถาม FAQ ที่ค้นหา
              </div>
            ) : (
              filteredFaqs.map((f) => (
                <div
                  key={f.id}
                  className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-white p-5 transition-colors hover:border-zinc-300 dark:border-white/[0.08] dark:bg-[#111216] dark:hover:border-white/[0.15]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600 dark:bg-white/[0.07] dark:text-zinc-300">
                        {FAQ_CAT_LABELS[f.category] || f.category}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/admin/api/faqs/${f.id}/verify`, {
                            method: 'PATCH',
                            body: JSON.stringify({ verified: !f.verified }),
                          });
                          await loadData();
                          await onRefreshOverview();
                          onToast(!f.verified ? 'ยืนยัน FAQ แล้ว' : 'เปลี่ยนเป็นรอยืนยัน');
                        }}
                        className={`transition active:scale-[0.98] disabled:active:scale-100 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                          f.verified
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {f.verified ? 'ยืนยันแล้ว' : 'รอยืนยัน'}
                      </button>
                    </div>

                    <h3 className="mt-3 text-base font-bold text-zinc-900 dark:text-white">
                      {f.question_th}
                    </h3>
                    <p className="mt-2 line-clamp-3 text-sm leading-relaxed whitespace-pre-line text-zinc-600 dark:text-zinc-300">
                      {f.answer_th}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-zinc-100 pt-3.5 dark:border-white/[0.06]">
                    <div className="flex flex-wrap gap-1.5 overflow-hidden">
                      {(f.keywords || []).slice(0, 4).map((kw, idx) => (
                        <span
                          key={idx}
                          className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-500 dark:bg-white/[0.05] dark:text-zinc-400"
                        >
                          #{kw}
                        </span>
                      ))}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setDraft({
                            id: f.id,
                            category: f.category,
                            question_th: f.question_th,
                            keywordsText: (f.keywords || []).join(', '),
                            answer_th: f.answer_th,
                            related_clinic_id: f.related_clinic_id || '',
                            verified: f.verified,
                            is_active: f.is_active,
                          });
                          setModalOpen(true);
                        }}
                        className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-zinc-200 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/[0.09] dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        แก้ไข
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`ลบ FAQ "${f.question_th}"?`)) return;
                          try {
                            await apiFetch(`/admin/api/faqs/${f.id}`, { method: 'DELETE' });
                            await loadData();
                            await onRefreshOverview();
                            onToast('ลบ FAQ แล้ว');
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : 'ลบ FAQ ไม่สำเร็จ');
                          }
                        }}
                        className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-8.5 w-8.5 items-center justify-center rounded-xl text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB: UNANSWERED INBOX */}
      {activeTab === 'inbox' && (
        <div className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:border-white/[0.08] dark:bg-[#111216]">
          {unanswered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-500">
                <Sparkles className="h-6 w-6" />
              </div>
              <div className="text-base font-semibold text-zinc-900 dark:text-white">
                ไม่มีคำถามตกค้าง
              </div>
              <p className="mt-1 text-sm text-zinc-400">
                ทุกคำถามที่ผู้ป่วยถามเข้ามาได้รับการตอบครบถ้วนแล้ว
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 bg-zinc-50/60 text-xs font-semibold text-zinc-500 dark:border-white/[0.07] dark:bg-white/[0.02]">
                    <th className="px-5 py-3.5">เวลา</th>
                    <th className="px-5 py-3.5">ข้อความที่บอทยังไม่แน่ใจ</th>
                    <th className="px-5 py-3.5 text-right">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
                  {unanswered.map((item) => (
                    <tr key={item.id} className="hover:bg-zinc-50/70 dark:hover:bg-white/[0.02]">
                      <td className="tabular-nums px-5 py-4 whitespace-nowrap text-zinc-500">
                        {new Date(item.created_at).toLocaleString('th-TH', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-5 py-4 text-[15px] font-medium text-zinc-900 dark:text-white">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{item.query_text}</span>
                          {(item.occurrence_count ?? 1) > 1 && (
                            <span className="tabular-nums rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                              ถามซ้ำ {item.occurrence_count} ครั้ง
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setDraft({
                                ...emptyFaqDraft(),
                                convertFromLogId: item.id,
                                question_th: item.query_text,
                              });
                              setModalOpen(true);
                            }}
                            className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 text-sm font-semibold text-white hover:bg-teal-500 dark:bg-teal-500 dark:text-zinc-950"
                          >
                            <Plus className="h-4 w-4" />
                            สอนเป็น FAQ
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiFetch(`/admin/api/unanswered/${item.id}`, {
                                  method: 'DELETE',
                                });
                                await loadData();
                                await onRefreshOverview();
                                onToast('ปิดรายการแล้ว');
                              } catch (err) {
                                await loadData();
                                onToast(err instanceof Error ? err.message : 'ปิดรายการไม่สำเร็จ');
                              }
                            }}
                            className="transition active:scale-[0.98] disabled:active:scale-100 inline-flex h-9 items-center rounded-xl border border-zinc-200 px-3.5 text-sm text-zinc-500 hover:text-zinc-900 dark:border-white/10 dark:text-zinc-300"
                          >
                            ปิดเรื่อง
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* FAQ MODAL */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="animate-pop w-full max-w-xl rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-white/[0.1] dark:bg-[#14151b]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-5 flex items-center justify-between">
              <h3 className="text-lg font-bold text-zinc-900 dark:text-white">
                {draft.convertFromLogId
                  ? 'สอนคำถามใหม่เข้าคลัง FAQ'
                  : draft.id
                    ? 'แก้ไขคำถาม FAQ'
                    : 'เพิ่มคำถาม FAQ ใหม่'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFaq} className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">หมวดหมู่</label>
                  <select
                    value={draft.category}
                    onChange={(e) =>
                      setDraft({ ...draft, category: e.target.value as FaqCategory })
                    }
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  >
                    {Object.entries(FAQ_CAT_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                    ผูกกับคลินิก (ถ้ามี)
                  </label>
                  <select
                    value={draft.related_clinic_id}
                    onChange={(e) => setDraft({ ...draft, related_clinic_id: e.target.value })}
                    className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                  >
                    <option value="">ไม่ระบุคลินิกเฉพาะ</option>
                    {clinics.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.short_name_th}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">หัวข้อคำถาม</label>
                <input
                  type="text"
                  required
                  value={draft.question_th}
                  onChange={(e) => setDraft({ ...draft, question_th: e.target.value })}
                  placeholder="เช่น เวลาเข้าเยี่ยมผู้ป่วยใน รพ.กาฬสินธุ์ กี่โมง?"
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">
                  คำสำคัญจับคำถาม (คั่นด้วยลูกน้ำ ,)
                </label>
                <input
                  type="text"
                  value={draft.keywordsText}
                  onChange={(e) => setDraft({ ...draft, keywordsText: e.target.value })}
                  placeholder="เช่น เยี่ยมไข้, เวลาเยี่ยม, หอผู้ป่วยใน"
                  className="h-10 w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-500">คำตอบ</label>
                <textarea
                  rows={5}
                  required
                  value={draft.answer_th}
                  onChange={(e) => setDraft({ ...draft, answer_th: e.target.value })}
                  placeholder="พิมพ์คำตอบที่ชัดเจน ตรงประเด็น..."
                  className="w-full rounded-xl border border-zinc-200 bg-transparent p-3.5 leading-relaxed outline-none focus:border-teal-500 dark:border-white/10 dark:bg-[#161821]"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.verified}
                    onChange={(e) => setDraft({ ...draft, verified: e.target.checked })}
                    className="h-4 w-4 accent-teal-500"
                  />
                  <span className="font-medium">ยืนยันความถูกต้องแล้ว</span>
                </label>

                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="transition active:scale-[0.98] disabled:active:scale-100 h-10 rounded-xl border border-zinc-200 px-5 font-medium dark:border-white/10"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="transition active:scale-[0.98] disabled:active:scale-100 h-10 rounded-xl bg-teal-600 px-6 font-semibold text-white hover:bg-teal-500 disabled:opacity-50 dark:bg-teal-500 dark:text-zinc-950"
                  >
                    {saving ? 'กำลังบันทึก...' : 'บันทึก FAQ'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
