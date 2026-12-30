/**
 * @file backend/src/line-messaging/line-api-sender.ts
 * @description ตัวเชื่อมต่อ LINE Messaging API SDK สำหรับ:
 *   - ตรวจสอบลายเซ็น HMAC-SHA256 จาก LINE Webhook
 *   - ตอบกลับข้อความ (replyMessage) และส่งข้อความเชิงรุก (pushMessage สำหรับแชทสดเจ้าหน้าที่)
 *   - ดึงชื่อและรูปโปรไฟล์ LINE ของผู้ป่วย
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

export class LineBotClient implements LineReplySender {
  private readonly apiClient: messagingApi.MessagingApiClient | null;
  private readonly channelSecret: string;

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

  public async replyMessage(
    replyToken: string,
    messages: messagingApi.Message[],
  ): Promise<void> {
    if (!this.apiClient) {
      throw new Error('LINE Messaging API client is not configured');
    }
    await this.apiClient.replyMessage({
      replyToken,
      messages,
    });
  }

  public async pushMessage(
    to: string,
    messages: messagingApi.Message[],
  ): Promise<void> {
    if (!this.apiClient) {
      throw new Error('LINE Messaging API client is not configured');
    }
    await this.apiClient.pushMessage({
      to,
      messages,
    });
  }

  public async getUserProfile(userId: string): Promise<LineUserProfileInfo | null> {
    if (!this.apiClient || !userId || userId === 'anonymous') return null;
    try {
      const profile = await this.apiClient.getProfile(userId);
      return {
        displayName: profile.displayName || '',
        pictureUrl: profile.pictureUrl,
      };
    } catch {
      return null;
    }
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
