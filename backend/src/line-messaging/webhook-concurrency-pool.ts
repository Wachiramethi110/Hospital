/**
 * @file backend/src/line-messaging/webhook-concurrency-pool.ts
 * @description คิวประมวลผลข้อความแบบขนานความเร็วสูง (High-Concurrency Webhook Worker Pool)
 *   - รองรับการตอบแชทผู้ป่วยหลายสิบ-หลายร้อยคนพร้อมกัน (ค่าเริ่มต้น 32 ช่องทางขนาน)
 *   - ล็อกลำดับเฉพาะผู้ใช้คนเดียวกัน (Per-User FIFO) เพื่อไม่ให้ข้อความจากคนเดิมแซงกัน
 *   - ผู้ป่วยต่างคนกันจะถูกประมวลผลและตอบกลับพร้อมกันทันทีโดยไม่รอคิวกัน
 *   - มีสถิติสด (activeWorkers, queuedEvents, peakConcurrency, totalProcessed) สำหรับแสดงในหน้า #livechat
 */

export interface ConcurrencyPoolStats {
  maxConcurrency: number;
  activeWorkers: number;
  queuedEvents: number;
  totalProcessed: number;
  totalErrors: number;
  peakConcurrency: number;
  avgProcessMs: number;
}

interface QueuedJob {
  userKey: string;
  task: () => Promise<void>;
  resolve: () => void;
}

export class WebhookConcurrencyPool {
  private readonly maxConcurrency: number;
  private readonly maxQueueSize: number;
  private readonly queue: QueuedJob[] = [];
  private readonly activeUserKeys = new Set<string>();
  private readonly drainWaiters: Array<() => void> = [];

  private activeWorkers = 0;
  private totalProcessed = 0;
  private totalErrors = 0;
  private peakConcurrency = 0;
  private totalProcessMs = 0;

  constructor(options?: { maxConcurrency?: number; maxQueueSize?: number }) {
    this.maxConcurrency = Math.max(1, options?.maxConcurrency ?? 32);
    this.maxQueueSize = Math.max(100, options?.maxQueueSize ?? 5000);
  }

  /**
   * นำงานตอบข้อความเข้าคิวขนาน:
   * - หากคิวยังว่างจะเริ่มประมวลผลทันทีใน Event Loop รอบนี้
   * - คืน Promise ที่เสร็จเมื่อข้อความนี้ถูกประมวลผลจบ (ใช้ได้ทั้งโหมด non-blocking และ await ในเทส)
   */
  public enqueue(userKey: string, task: () => Promise<void>): Promise<void> {
    if (this.queue.length >= this.maxQueueSize) {
      this.totalErrors += 1;
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.queue.push({ userKey, task, resolve });
      this.pump();
    });
  }

  /** ดึงงานที่พร้อมทำขึ้นมาประมวลผลแบบขนานสูงสุดตาม maxConcurrency โดยไม่ให้ userKey ซ้ำกันรันพร้อมกัน */
  private pump(): void {
    while (this.activeWorkers < this.maxConcurrency && this.queue.length > 0) {
      const nextIdx = this.queue.findIndex((job) => !this.activeUserKeys.has(job.userKey));
      if (nextIdx === -1) break;

      const [job] = this.queue.splice(nextIdx, 1);
      if (!job) break;

      this.activeWorkers += 1;
      if (this.activeWorkers > this.peakConcurrency) {
        this.peakConcurrency = this.activeWorkers;
      }
      this.activeUserKeys.add(job.userKey);

      const startedAt = performance.now();
      void Promise.resolve()
        .then(() => job.task())
        .catch(() => {
          this.totalErrors += 1;
        })
        .finally(() => {
          this.totalProcessed += 1;
          this.totalProcessMs += Math.max(1, performance.now() - startedAt);
          this.activeWorkers -= 1;
          this.activeUserKeys.delete(job.userKey);
          job.resolve();
          this.pump();
          this.notifyDrainIfIdle();
        });
    }
  }

  private notifyDrainIfIdle(): void {
    if (this.activeWorkers === 0 && this.queue.length === 0 && this.drainWaiters.length > 0) {
      const waiters = this.drainWaiters.splice(0, this.drainWaiters.length);
      for (const fn of waiters) fn();
    }
  }

  /** รอจนกว่าข้อความที่ค้างอยู่ในคิวทั้งหมดจะตอบกลับเรียบร้อย (ใช้ตอน Graceful Shutdown) */
  public async drain(timeoutMs = 8000): Promise<void> {
    if (this.activeWorkers === 0 && this.queue.length === 0) return;
    await Promise.race([
      new Promise<void>((resolve) => {
        this.drainWaiters.push(resolve);
      }),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  /** คืนสถิติการทำงานแบบขนานปัจจุบันสำหรับแดชบอร์ดและ /ready */
  public getStats(): ConcurrencyPoolStats {
    return {
      maxConcurrency: this.maxConcurrency,
      activeWorkers: this.activeWorkers,
      queuedEvents: this.queue.length,
      totalProcessed: this.totalProcessed,
      totalErrors: this.totalErrors,
      peakConcurrency: this.peakConcurrency,
      avgProcessMs:
        this.totalProcessed > 0 ? Math.round(this.totalProcessMs / this.totalProcessed) : 0,
    };
  }
}
