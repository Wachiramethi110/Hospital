import type { messagingApi } from '@line/bot-sdk';
import type { QuickReplyChip } from '../domain/bot/response.types.js';

function truncateLabel(label: string, maxLen = 20): string {
  const clean = label.trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1) + '…';
}

export function buildQuickReply(
  chips: QuickReplyChip[],
  feedbackLogId?: number,
): messagingApi.QuickReply | undefined {
  const items: messagingApi.QuickReplyItem[] = [];

  for (const chip of chips) {
    if (items.length >= 10) break;
    if (chip.type === 'postback' && chip.data) {
      items.push({
        type: 'action',
        action: {
          type: 'postback',
          label: truncateLabel(chip.label),
          data: chip.data,
          displayText: truncateLabel(chip.label, 40),
        },
      });
    } else if (chip.type === 'message' && chip.text) {
      items.push({
        type: 'action',
        action: {
          type: 'message',
          label: truncateLabel(chip.label),
          text: chip.text,
        },
      });
    }
  }

  if (feedbackLogId && feedbackLogId > 0 && items.length <= 11) {
    items.push(
      {
        type: 'action',
        action: {
          type: 'postback',
          label: '👍 ตอบตรงประเด็น',
          data: `action=feedback&logId=${feedbackLogId}&helpful=1`,
        },
      },
      {
        type: 'action',
        action: {
          type: 'postback',
          label: '👎 ยังไม่ตรง',
          data: `action=feedback&logId=${feedbackLogId}&helpful=0`,
        },
      },
    );
  }

  return items.length > 0 ? { items } : undefined;
}
