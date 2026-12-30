/**
 * @file backend/src/line-messaging/live-chat-events.ts
 * @description ตัวกระจายเหตุการณ์แชทสดแบบเรียลไทม์ (Real-Time Event Bus สำหรับ SSE)
 *   ทันทีที่มีผู้ป่วยทัก LINE บอทตอบกลับ หรือเจ้าหน้าที่เปลี่ยนโหมด จะผลักสัญญาณไปหน้า #livechat ใน < 50 ms
 *   โดยไม่ต้องรอ Polling ทุก 3 วินาที
 */

import { EventEmitter } from 'node:events';

export interface LiveChatRealtimeEvent {
  type: 'message' | 'mode' | 'profile' | 'read';
  userId: string;
  sender?: 'user' | 'bot' | 'staff';
  at: string;
}

class LiveChatEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    // รองรับหน้าจอแอดมินเปิดพร้อมกันได้หลายแท็บ/หลายเครื่องโดยไม่ขึ้นคำเตือน MaxListeners
    this.emitter.setMaxListeners(100);
  }

  public emitUpdate(event: Omit<LiveChatRealtimeEvent, 'at'>): void {
    this.emitter.emit('update', {
      ...event,
      at: new Date().toISOString(),
    } satisfies LiveChatRealtimeEvent);
  }

  public subscribe(listener: (event: LiveChatRealtimeEvent) => void): () => void {
    this.emitter.on('update', listener);
    return () => {
      this.emitter.off('update', listener);
    };
  }
}

export const liveChatBus = new LiveChatEventBus();
