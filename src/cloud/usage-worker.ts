import axios from 'axios';
import { z } from 'zod';
import { readAccountUsage } from '@/providers/account-usage';
import { createUsageAdapters, parseUsageCredentials, privateUsageAdapters } from '@/usage/adapters';
import { alertNotification, createUsageNotifier, notificationChannels } from '@/usage/notifications';
import { instant, projectSchema, serviceSchema } from '@/usage/types';
import { readLimitedBody } from '@/utils/limited-body';
import { useWorkerPublicFetch } from '@/utils/public-fetch';

axios.defaults.adapter = 'fetch';
useWorkerPublicFetch();
const input = z.object({ service: serviceSchema, projects: z.array(projectSchema).max(24), now: instant });
const notification = z.object({ alert: alertNotification, channels: notificationChannels });
const allowed = new Set<string>(privateUsageAdapters);

export default {
  async fetch(request: Request, env: { FSH_USAGE_CREDENTIALS?: string }) {
    const url = new URL(request.url);
    if (url.hostname !== 'usage.internal') return new Response(null, { status: 404 });
    const [, path, id] = url.pathname.split('/');
    const credentials = parseUsageCredentials(env.FSH_USAGE_CREDENTIALS);
    try {
      if (url.pathname === '/notifications') {
        const notifier = createUsageNotifier(credentials);
        if (request.method === 'GET') return Response.json(await notifier.channels());
        if (request.method === 'POST') {
          const payload = await readLimitedBody(request.body, 4096);
          const { alert, channels } = notification.parse(JSON.parse(payload.toString('utf8')));
          return Response.json(await notifier.send(alert, channels));
        }
      }
      if (request.method === 'GET' && path === 'account' && (id === 'scrapingbee' || id === 'searchapi')) {
        const token = id === 'scrapingbee' ? credentials.usageScrapingbee : credentials.usageSearchapi;
        if (!token) return new Response(null, { status: 404 });
        return Response.json(await readAccountUsage(id, token, 5000));
      }
      if (request.method === 'POST' && path === 'collect' && id && allowed.has(id)) {
        const payload = await readLimitedBody(request.body, 32 * 1024);
        const { service, projects, now } = input.parse(JSON.parse(payload.toString('utf8')));
        const adapter = createUsageAdapters(credentials)[id]!;
        return Response.json(await adapter.collect({ service, projects, now: new Date(now) }));
      }
      return new Response(null, { status: 404 });
    } catch {
      return new Response(null, { status: 502 });
    }
  },
};
