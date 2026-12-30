/**
 * @file backend/src/chatbot/faq-search/faq-search-engine.ts
 * @description ระบบค้นหาคำถาม-คำตอบภาษาไทยความเร็วสูง (BM25 + Keyword Scoring)
 *   - ค้นหาคำตอบตรงประเด็นโดยไม่เสียค่า AI
 *   - คัดกรองเฉพาะข้อมูลที่เกี่ยวข้องที่สุด 5–10 อันดับแรก (Top-K Context) ส่งให้ Gemini AI
 */

import type { DatabaseContext } from '../../database/index.js';
import type { ClinicWithSchedules, FaqRecord } from '../../database/database-types.js';
import { normalizeThaiText, tokenizeThai } from './thai-word-splitter.js';

export interface FaqSearchHit {
  faq: FaqRecord;
  score: number;
  matchedTerms: string[];
  matchedKeywordCount: number;
  questionMatchedTerms: number;
}

interface IndexedFaqDoc {
  faq: FaqRecord;
  termFreqs: Map<string, number>;
  questionTerms: Set<string>;
  length: number;
  normalizedKeywords: string[];
  normalizedQuestion: string;
}

export class KnowledgeIndex {
  private faqDocs: IndexedFaqDoc[] = [];
  private docFreq = new Map<string, number>();
  private avgDocLen = 1;
  private clinics: ClinicWithSchedules[] = [];

  constructor(private readonly db: DatabaseContext) {
    this.rebuild();
  }

  public rebuild(): void {
    const faqs = this.db.knowledge.listFaqs(false);
    this.clinics = this.db.clinics.listAll(false);

    this.faqDocs = [];
    this.docFreq.clear();

    let totalLen = 0;

    for (const faq of faqs) {
      // Weight question & keywords higher than body text by repeating tokens
      const weightedText = [
        faq.question_th,
        faq.question_th,
        faq.keywords.join(' '),
        faq.keywords.join(' '),
        faq.keywords.join(' '),
        faq.answer_th,
      ].join(' ');

      const tokens = tokenizeThai(weightedText, true);
      const tf = new Map<string, number>();
      for (const t of tokens) {
        tf.set(t, (tf.get(t) ?? 0) + 1);
      }
      for (const uniqueTerm of tf.keys()) {
        this.docFreq.set(uniqueTerm, (this.docFreq.get(uniqueTerm) ?? 0) + 1);
      }

      const questionTerms = new Set(tokenizeThai(faq.question_th, true));

      totalLen += tokens.length;
      this.faqDocs.push({
        faq,
        termFreqs: tf,
        questionTerms,
        length: Math.max(1, tokens.length),
        normalizedKeywords: faq.keywords.map((k) => k.toLowerCase().trim()).filter(Boolean),
        normalizedQuestion: normalizeThaiText(faq.question_th),
      });
    }

    this.avgDocLen = this.faqDocs.length > 0 ? totalLen / this.faqDocs.length : 1;
  }

  public getActiveClinics(): ClinicWithSchedules[] {
    return this.clinics;
  }

  public searchFaqs(rawQuery: string, limit = 5): FaqSearchHit[] {
    const queryLower = rawQuery.toLowerCase().trim();
    const queryTokens = tokenizeThai(rawQuery, true);
    if (queryTokens.length === 0 && !queryLower) return [];

    const N = Math.max(1, this.faqDocs.length);
    const k1 = 1.5;
    const b = 0.75;

    const hits: FaqSearchHit[] = [];

    for (const doc of this.faqDocs) {
      let score = 0;
      const matchedTerms = new Set<string>();
      let questionMatchedTerms = 0;

      for (const term of queryTokens) {
        const tf = doc.termFreqs.get(term) ?? 0;
        if (tf === 0) continue;
        const df = this.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / this.avgDocLen)));
        score += bm25;
        matchedTerms.add(term);
        if (doc.questionTerms.has(term)) {
          questionMatchedTerms += 1;
        }
      }

      // Strong exact-phrase boost on curated FAQ keywords (critical for Thai compound words)
      let keywordHits = 0;
      for (const kw of doc.normalizedKeywords) {
        if (kw.length < 2) continue;

        let matched = false;
        // ป้องกันคีย์เวิร์ดภาษาอังกฤษสั้น 2-4 ตัวอักษร (เช่น ct, er, qr, icu, mri, anc) ไปชนกลางคำภาษาอังกฤษอื่น
        if (/^[a-z0-9-]+$/.test(kw) && kw.length <= 4) {
          const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          matched = new RegExp(`\\b${escaped}\\b`, 'i').test(queryLower);
        } else {
          matched = queryLower.includes(kw);
        }

        if (matched) {
          keywordHits += 1;
          matchedTerms.add(kw);
          score += kw.length >= 6 ? 4.2 : kw.length >= 4 ? 3.3 : 2.2;
        }
      }

      // Direct match on normalized question
      if (queryLower.length >= 4 && doc.normalizedQuestion.includes(normalizeThaiText(queryLower))) {
        score += 3.0;
      }

      if (score > 0 || keywordHits > 0) {
        hits.push({
          faq: doc.faq,
          score: Number(score.toFixed(3)),
          matchedTerms: [...matchedTerms],
          matchedKeywordCount: keywordHits,
          questionMatchedTerms,
        });
      }
    }

    hits.sort((a, bHit) => bHit.score - a.score);
    return hits.slice(0, limit);
  }

  /**
   * Keyword Scoring Context Selector (Top 5–10 อันดับแรก)
   * คัดกรองเฉพาะข้อมูลคำถาม-คำตอบและคลินิกที่เกี่ยวข้องกับข้อความผู้ป่วยมากที่สุด
   * เพื่อส่งเป็น Grounded Context กระชับและประหยัด Token ให้ Google Gemini
   */
  public selectTopGroundedContext(rawQuery: string, topK = 8): {
    hits: FaqSearchHit[];
    formattedContextText: string;
  } {
    const safeLimit = Math.min(10, Math.max(5, topK));
    const hits = this.searchFaqs(rawQuery, safeLimit);

    if (hits.length === 0) {
      // กรณีไม่มีคำพ้องตรงกับ FAQ เลย (เช่น ผู้ป่วยพิมพ์เล่าอาการ) ส่งสรุปหมวดหลัก 5 หมวดพื้นฐานเป็นสมอยึดไม่ให้ AI เดาข้อมูลเอง
      const fallbackFaqs = this.faqDocs.slice(0, 5).map((d) => d.faq);
      const fallbackText = fallbackFaqs
        .map(
          (f) =>
            `[faq:${f.id}] คำถาม: ${f.question_th}\nคำตอบอ้างอิง: ${f.answer_th}`,
        )
        .join('\n\n');
      return { hits: [], formattedContextText: fallbackText };
    }

    const formattedContextText = hits
      .map(
        (h, idx) =>
          `#${idx + 1} [faq:${h.faq.id} | คะแนนความเกี่ยวข้อง: ${h.score}]\nคำถาม: ${h.faq.question_th}\nคีย์เวิร์ด: ${h.faq.keywords.slice(0, 10).join(', ')}\nคำตอบอ้างอิง: ${h.faq.answer_th}`,
      )
      .join('\n\n');

    return { hits, formattedContextText };
  }
}
