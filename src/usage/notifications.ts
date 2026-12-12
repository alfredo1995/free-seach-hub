import { z } from 'zod';
import { postPublicJson, publicUrl } from '@/utils/public-fetch';
import type { UsageCredentials } from './adapters';
import { identifier, instant } from './types';

export const notificationChannels = z.array(z.enum(['webhook', 'telegram'])).max(2);
export const alertNotification = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  service: identifier,
  project: identifier.optional(),
  metric: identifier.optional(),
  kind: z.string().max(30),
  detail: z.string().max(500),
  at: instant,
});

export type AlertNotification = z.infer<typeof alertNotification>;
export type NotificationChannel = z.infer<typeof notificationChannels>[number];
export interface UsageNotifier {
  channels(): Promise<NotificationChannel[]>;
  send(alert: AlertNotification, channels: NotificationChannel[]): Promise<NotificationChannel[]>;
}

export function createUsageNotifier(credentials: UsageCredentials, post = postPublicJson): UsageNotifier {
  const { alertWebhook, alertTelegramToken, alertTelegramChat } = credentials;
  const destinations: Partial<Record<NotificationChannel, (alert: AlertNotification) => Promise<void>>> = {};
  if (alertWebhook) {
    try {
      const url = publicUrl(alertWebhook);
      if (url.protocol === 'https:' && !url.hash) {
        destinations.webhook = alert => post(url.href, { event: 'usage.alert', ...alert }, { timeoutMs: 3500 });
      }
    } catch { /* The channel stays unconfigured when the destination is invalid. */ }
  }
  if (alertTelegramToken && /^\d{5,20}:[\w-]{20,100}$/.test(alertTelegramToken) &&
      alertTelegramChat && /^-?\d{1,20}$/.test(alertTelegramChat)) {
    destinations.telegram = alert => post('https://api.telegram.org/bot' + alertTelegramToken + '/sendMessage', {
      chat_id: alertTelegramChat,
      text: ['Free Search Hub', alert.service, alert.project, alert.metric, alert.kind, alert.detail, alert.at]
        .filter(Boolean).join(' · '),
      link_preview_options: { is_disabled: true },
    }, { timeoutMs: 3500 });
  }
  return {
    async channels() { return notificationChannels.parse(Object.keys(destinations)); },
    async send(alert, channels) {
      const results = await Promise.allSettled(channels.map(async channel => destinations[channel]?.(alert)));
      return channels.filter((_, index) => results[index]?.status === 'rejected');
    },
  };
}
