/**
 * @file backend/src/line-messaging/line-api-sender.ts
 * @description ตัวเชื่อมต่อ LINE Messaging API SDK ความเร็วสูงสำหรับรับ-ส่งแชทจำนวนมาก:
 *   - ตรวจสอบลายเซ็น HMAC-SHA256 จาก LINE Webhook
 *   - ตอบกลับข้อความ (replyMessage) และส่งข้อความเชิงรุก (pushMessage) พร้อม Retry อัตโนมัติเมื่อเจอ 429/5xx
 *   - แคชชื่อและรูปโปรไฟล์ผู้ป่วยใน RAM พร้อม In-Flight Deduplication กันยิงซ้ำเมื่อมีแชทเข้าพร้อมกัน
 *   - แสดงจุดกำลังพิมพ์ (showLoadingAnimation) ฟรีโดยไม่เสียโควตาข้อความ
 */

import { messagingApi, validateSignature } from '@line/bot-sdk';

export interface LineUserProfileInfo {
  displayName: string;
  pictureUrl?: string;
}

export interface LineReplySender {
  isConfigured(): boolean;
  verifySignature(rawBody: Buffer | string, signature: string): boolean;
  replyMessage(replyToken: string, messages: messagingApi.Message[]): Promise<void>;
  pushMessage(to: string, messages: messagingApi.Message[]): Promise<void>;
  getUserProfile(userId: string): Promise<LineUserProfileInfo | null>;
  showLoadingAnimation?(userId: string, loadingSeconds?: number): Promise<void>;
}

const PROFILE_CACHE_TTL_MS = 10 * 60_000;
const PROFILE_CACHE_MAX_SIZE = 2000;

/** ตรวจสอบว่าเป็น Error ชั่วคราวจากเครือข่าย/อัตราเรียกถี่ (429/5xx) ที่ควรลองส่งซ้ำ 1 ครั้งหรือไม่ */
function isTransientLineError(err: unknown): boolean {
  const status = (err as { statusCode?: number; status?: number } | undefined)?.statusCode ??
    (err as { status?: number } | undefined)?.status;
  if (status && (status === 429 || status >= 500)) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /429|500|502|503|504|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up/i.test(msg);
}

export class LineBotClient implements LineReplySender {
  private readonly apiClient: messagingApi.MessagingApiClient | null;
  private readonly channelSecret: string;
  private readonly profileCache = new Map<string, { info: LineUserProfileInfo; expiresAt: number }>();
  private readonly inFlightProfiles = new Map<string, Promise<LineUserProfileInfo | null>>();

  constructor(channelSecret: string, channelAccessToken: string) {
    this.channelSecret = channelSecret.trim();
    const token = channelAccessToken.trim();
    this.apiClient = token
      ? new messagingApi.MessagingApiClient({ channelAccessToken: token })
      : null;
  }

  public isConfigured(): boolean {
    return this.channelSecret.length > 0 && this.apiClient !== null;
  }

  public verifySignature(rawBody: Buffer | string, signature: string): boolean {
    if (!this.channelSecret || !signature) return false;
    return validateSignature(rawBody, this.channelSecret, signature);
  }

  /** ส่งคำสั่งไปยัง LINE พร้อมลองซ้ำอัตโนมัติ 1 ครั้งเฉพาะกรณีเครือข่ายสะดุดหรือ 429/5xx */
  private async withTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!isTransientLineError(err)) throw err;
      await new Promise((r) => setTimeout(r, 250));
      return await fn();
    }
  }

  public async replyMessage(
    replyToken: string,
    messages: messagingApi.Message[],
  ): Promise<void> {
    if (!this.apiClient) {
      throw new Error('LINE Messaging API client is not configured');
    }
    const client = this.apiClient;
    await this.withTransientRetry(() =>
      client.replyMessage({
        replyToken,
        messages,
      }),
    );
  }

  public async pushMessage(
    to: string,
    messages: messagingApi.Message[],
  ): Promise<void> {
    if (!this.apiClient) {
      throw new Error('LINE Messaging API client is not configured');
    }
    const client = this.apiClient;
    await this.withTransientRetry(() =>
      client.pushMessage({
        to,
        messages,
      }),
    );
  }

  public async getUserProfile(userId: string): Promise<LineUserProfileInfo | null> {
    if (!this.apiClient || !userId || userId === 'anonymous') return null;

    const now = Date.now();
    const cached = this.profileCache.get(userId);
    if (cached && cached.expiresAt > now) {
      return cached.info;
    }

    const existing = this.inFlightProfiles.get(userId);
    if (existing) return existing;

    const client = this.apiClient;
    const req = client
      .getProfile(userId)
      .then((profile) => {
        const info: LineUserProfileInfo = {
          displayName: profile.displayName || '',
          pictureUrl: profile.pictureUrl,
        };
        if (this.profileCache.size >= PROFILE_CACHE_MAX_SIZE) {
          const oldestKey = this.profileCache.keys().next().value;
          if (oldestKey) this.profileCache.delete(oldestKey);
        }
        this.profileCache.set(userId, { info, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
        return info;
      })
      .catch(() => null)
      .finally(() => {
        this.inFlightProfiles.delete(userId);
      });

    this.inFlightProfiles.set(userId, req);
    return req;
  }

  /** แสดงแอนิเมชันจุดกำลังพิมพ์ (• • •) บนจอ LINE ทันทีฟรีโดยไม่เสียโควตาข้อความ เมื่อบอทกำลังประมวลผล AI */
  public async showLoadingAnimation(userId: string, loadingSeconds = 5): Promise<void> {
    if (!this.apiClient || !userId.startsWith('U')) return;
    try {
      await this.apiClient.showLoadingAnimation({
        chatId: userId,
        loadingSeconds: Math.min(60, Math.max(5, loadingSeconds)),
      });
    } catch {
      // ไม่ให้กระทบการตอบกลับหลักหากเป็นแชทกลุ่มหรือเน็ตสะดุดชั่วคราว
    }
  }
}
