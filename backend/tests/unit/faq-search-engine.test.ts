import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createDatabase, type DatabaseContext } from '../../src/database/index.js';
import { KnowledgeIndex } from '../../src/chatbot/faq-search/faq-search-engine.js';

describe('KnowledgeIndex (Thai BM25 + Synonym)', () => {
  let db: DatabaseContext;
  let index: KnowledgeIndex;

  beforeEach(() => {
    db = createDatabase(':memory:', true);
    index = new KnowledgeIndex(db);
  });

  afterEach(() => {
    db.client.close();
  });

  it('retrieves visiting hours FAQ accurately', () => {
    const hits = index.searchFaqs('เวลาเยี่ยมไข้ผู้ป่วยในกี่โมงครับ');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.faq.category).toBe('visiting');
    expect(hits[0]?.score).toBeGreaterThanOrEqual(3.0);
  });

  it('retrieves documents & rights FAQ using colloquial "บัตร 30 บาท"', () => {
    const hits = index.searchFaqs('ใช้บัตร 30 บาทต้องเตรียมเอกสารอะไรบ้าง');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.faq.category).toBe('rights');
    expect(hits[0]?.score).toBeGreaterThanOrEqual(3.0);
  });

  it('immediately reflects newly added FAQs after rebuild()', () => {
    db.knowledge.createFaq({
      category: 'general',
      question_th: 'ที่จอดรถโรงพยาบาลกาฬสินธุ์จอดตรงไหนได้บ้าง?',
      keywords: ['ที่จอดรถ', 'จอดรถ', 'ลานจอดรถ'],
      answer_th: 'สามารถจอดได้ที่ลานจอดรถด้านหน้าอาคารผู้ป่วยนอกและอาคารจอดรถของโรงพยาบาลครับ',
      verified: true,
    });
    index.rebuild();

    const hits = index.searchFaqs('จอดรถตรงไหนครับ');
    expect(hits[0]?.faq.question_th).toContain('ที่จอดรถ');
    expect(hits[0]?.score).toBeGreaterThanOrEqual(3.0);
  });
});
