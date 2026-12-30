/**
 * @file backend/src/chatbot/ai-assistant/ai-error-shield.ts
 * @description ระบบตัดวงจรป้องกัน AI ล่มหรือค้าง (Circuit Breaker)
 *   - ปกติ (CLOSED): ส่งคำถามเข้า Gemini AI ได้ตามปกติ
 *   - พักชั่วคราว (OPEN): หาก AI Error ติดกันครบกำหนด (ค่าเริ่มต้น 3 ครั้ง) จะหยุดเรียก AI 60 วินาทีเพื่อให้บอทตอบเร็วด้วยระบบ Fallback
 *   - ทดลองเชื่อมต่อใหม่ (HALF_OPEN): เมื่อครบเวลาพัก จะลองส่ง 1 คำขอ หากสำเร็จจะกลับมาทำงานปกติ
 */

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

/** ข้อมูลสรุปสถานะ Circuit Breaker สำหรับแสดงบนหน้าแดชบอร์ด */
export interface CircuitBreakerSnapshot {
  state: CircuitState;
  failureCount: number;
  lastFailureAt: string | null;
  openedUntil: string | null;
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failureCount = 0;
  private lastFailureMs = 0;
  private openedUntilMs = 0;

  constructor(
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 60_000,
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  /** ตรวจสอบว่าตอนนี้สามารถยิงคำขอไปหา AI ได้หรือไม่ */
  public canRequest(): boolean {
    const now = this.nowFn();
    if (this.state === 'CLOSED') return true;
    if (this.state === 'OPEN') {
      if (now >= this.openedUntilMs) {
        this.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }
    // โหมด HALF_OPEN อนุญาตให้ส่งทดสอบ 1 ครั้ง
    return true;
  }

  /** บันทึกเมื่อเรียก AI สำเร็จ — รีเซ็ตตัวนับ Error กลับเป็นปกติ */
  public recordSuccess(): void {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.openedUntilMs = 0;
  }

  /** บันทึกเมื่อเรียก AI ล้มเหลว — หากเกินเกณฑ์จะเปิดตัดวงจรพักชั่วคราว */
  public recordFailure(): void {
    const now = this.nowFn();
    this.lastFailureMs = now;
    this.failureCount += 1;

    if (this.state === 'HALF_OPEN' || this.failureCount >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedUntilMs = now + this.cooldownMs;
    }
  }

  /** คืนค่าสถานะปัจจุบันสำหรับหน้าตรวจสอบสุขภาพระบบ (/ready) */
  public getSnapshot(): CircuitBreakerSnapshot {
    // อัปเดตสถานะเป็น HALF_OPEN อัตโนมัติหากหมดเวลาพักแล้ว
    if (this.state === 'OPEN' && this.nowFn() >= this.openedUntilMs) {
      this.state = 'HALF_OPEN';
    }
    return {
      state: this.state,
      failureCount: this.failureCount,
      lastFailureAt: this.lastFailureMs ? new Date(this.lastFailureMs).toISOString() : null,
      openedUntil: this.openedUntilMs ? new Date(this.openedUntilMs).toISOString() : null,
    };
  }
}
