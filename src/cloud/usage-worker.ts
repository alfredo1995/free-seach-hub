import axios from 'axios';
import { z } from 'zod';
import { readAccountUsage } from '@/providers/account-usage';
import { createUsageAdapters, parseUsageCredentials } from '@/usage/adapters';
import { instant, projectSchema, serviceSchema } from '@/usage/types';
import { readLimitedBody } from '@/utils/limited-body';

axios.defaults.adapter = 'fetch';
const input = z.object({ service: serviceSchema, projects: z.array(projectSchema).max(24), now: instant });
const allowed = new Set(['cloudflare', 'vercel', 'supabase', 'openrouter', 'inngest', 'groq', 'openai', 'gemini', 'huggingface']);

export default {
  async fetch(request: Request, env: { FSH_USAGE_CREDENTIALS?: string }) {
    const url = new URL(request.url);
    if (url.hostname !== 'usage.internal') return new Response(null, { status: 404 });
    const [, path, id] = url.pathname.split('/');
    const credentials = parseUsageCredentials(env.FSH_USAGE_CREDENTIALS);
    try {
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
