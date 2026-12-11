import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHubService, type HubRequest } from '@/api/routes';
import { JsonStorageManager } from '@/storage';
import { createUsageAdapters, reading, UsageMonitor, projectSchema, serviceSchema } from '@/usage';

const directories: string[] = [];
const origin = '2026-08-15T08:00:00Z';
const future = '2026-08-16T00:00:00Z';
let now = Date.parse(origin);

afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
  now = Date.parse(origin);
});

async function path() {
  const directory = await mkdtemp(join(tmpdir(), 'fsh-usage-test-'));
  directories.push(directory);
  return join(directory, 'state.json');
}

const seed = {
  projects: [
    projectSchema.parse({ id: 'jobs', name: 'Vagas', consumer: 'jobs' }),
    projectSchema.parse({ id: 'poker', name: 'Poker', consumer: 'poker' }),
  ],
  services: [serviceSchema.parse({ id: 'provider', name: 'Provedor', category: 'API', url: 'https://example.com',
    adapter: 'events', projects: ['jobs', 'poker'], metrics: [
      { id: 'tokens', label: 'Tokens', unit: 'tokens', window: 'day', limit: 100 },
      { id: 'invoice', label: 'Fatura', unit: 'USD', window: 'month', kind: 'cost' },
    ],
  })],
};

async function open(filename: string) {
  const storage = new JsonStorageManager({ path: filename });
  await storage.initialize();
  const adapters = createUsageAdapters();
  adapters.fixture = {
    label: 'Fixture',
    collect: async ({ now }) => ({ readings: [reading(now, 'requests', 'Requisições', 'requisições',
      { source: 'official', evidence: 'Fixture' }, { used: 0, limit: 20, window: 'day', resetAt: future })] }),
  };
  const monitor = new UsageMonitor(storage, adapters, seed, () => now);
  await monitor.initialize();
  return { monitor, storage };
}

describe('Usage Monitor', () => {
  it('consulta o endpoint público com redirecionamentos manuais e recusa respostas de redirecionamento', async () => {
    const project = seed.projects[0]!;
    const service = serviceSchema.parse({ id: 'job-production', name: 'Aplicação', category: 'Operação', url: 'https://example.com',
      adapter: 'production-health', target: 'job-agent-ai' });
    const context = { service, now: new Date(now), projects: [{ ...project, id: 'job-agent-ai' }] };
    const adapter = createUsageAdapters({}, async (url, options) => {
      expect(String(url)).toBe('https://job-agent-ai.alfredogomes1995.workers.dev/api/health');
      expect(options?.redirect).toBe('manual');
      return Response.json({ status: 'ok' });
    });
    expect((await adapter['production-health']!.collect(context)).readings).toMatchObject([{ used: 1 }]);
    const redirected = createUsageAdapters({}, async () => Response.redirect('https://example.com', 302));
    await expect(redirected['production-health']!.collect(context)).rejects.toThrow('HTTP 302');
  });

  it('registra eventos de forma idempotente, atribui por chave, retoma após renovar e persiste após reinício', async () => {
    const filename = await path();
    const { monitor, storage } = await open(filename);
    const event = { id: '1', service: 'provider', metric: 'tokens', project: 'jobs', used: 50, resetAt: future };
    const receipts = await Promise.all([monitor.ingest(event, 'jobs'), monitor.ingest(event, 'jobs')]);
    expect(receipts.map(row => row.duplicate)).toEqual([false, true]);
    await expect(monitor.ingest({ ...event, project: 'poker' }, 'jobs')).rejects.toMatchObject({ statusCode: 404 });
    await expect(monitor.ingest({ ...event, metric: 'invoice' }, 'jobs')).rejects.toMatchObject({ statusCode: 422 });
    await monitor.ingest({ ...event, id: 'shared', project: undefined, used: 99 });
    now += 30 * 60000;
    await monitor.ingest({ ...event, id: '2', used: 75 }, 'jobs');
    now += 30 * 60000;
    await monitor.ingest({ ...event, id: '3', used: 95 }, 'jobs');
    expect((await monitor.forecasts({ consumer: 'jobs' }))[0]?.projection).toMatchObject({ perHour: 45, sampleIntervals: 2 });
    expect(await monitor.forecasts({ consumer: 'poker' })).toEqual([]);
    expect((await monitor.alerts({ consumer: 'jobs' })).map(row => row.detail).sort()).toEqual(['50%', '75%', '90%', '95%']);
    expect((await monitor.views({ consumer: 'jobs' }))[0]?.quotas).toMatchObject([{ project: 'jobs', attribution: 'project', available: 5 }]);
    expect((await monitor.views({ project: 'jobs' }))[0]?.quotas).toEqual(expect.arrayContaining([expect.objectContaining({ attribution: 'shared' })]));
    now = Date.parse(future);
    expect((await monitor.views({ consumer: 'jobs' }))[0]?.quotas[0]).toMatchObject({ status: 'awaiting-renewal', percent: null });
    await monitor.ingest({ ...event, id: 'renewed', used: 4, resetAt: '2026-08-17T00:00:00Z' }, 'jobs');
    expect((await monitor.alerts({ consumer: 'jobs' })).map(row => row.kind)).toContain('renewal');
    expect((await monitor.forecasts({ consumer: 'jobs' }))[0]?.projection).toBeNull();
    await storage.close();
    const reopened = await open(filename);
    expect((await reopened.monitor.views({ consumer: 'jobs' }))[0]?.quotas[0]).toMatchObject({ used: 4, available: 96 });
    expect((await reopened.monitor.history({ consumer: 'jobs' }, 'week'))).toHaveLength(1);
    await reopened.storage.close();
  });

  it('cadastra adaptadores sem deploy e mantém custo compartilhado fora do total do projeto', async () => {
    const { monitor, storage } = await open(await path());
    await monitor.saveProject({ id: 'new', name: 'Novo projeto' }, []);
    await monitor.saveService({ id: 'new-service', name: 'Novo serviço', url: 'https://example.com', category: 'API',
      adapter: 'fixture', projects: ['new'], intervalMinutes: 5 });
    const first = await monitor.sync('cron');
    expect(first.collected).toContain('new-service');
    expect((await monitor.views({ service: 'new-service' }))[0]).toMatchObject({ coverage: 'monitored', quotas: [{ used: 0, available: 20 }] });
    expect((await monitor.sync('cron')).collected).toEqual([]);
    now += 5 * 60000;
    expect((await monitor.sync('cron')).collected).toContain('new-service');
    expect((await monitor.overview()).recentCycles).toHaveLength(3);
    const cost = { id: 'invoice-1', service: 'provider', metric: 'invoice', used: 6, periodStart: '2026-08-01T00:00:00Z',
      resetAt: '2026-09-01T00:00:00Z' };
    await monitor.ingest(cost);
    expect((await monitor.billing({})).totals).toEqual({ USD: 6 });
    expect((await monitor.billing({ project: 'jobs' })).totals).toBeNull();
    await monitor.ingest({ ...cost, id: 'invoice-2', project: 'jobs', used: 2 });
    expect((await monitor.billing({ project: 'jobs' })).totals).toEqual({ USD: 2 });
    expect((await monitor.billing({})).totals).toEqual({ USD: 6 });
    expect(() => monitor.saveService({ id: 'wrong', name: 'Incorreto', url: 'http://example.com', category: 'API' })).toThrow();
    await storage.close();
  });

  it('restringe a API de consumo global e evita uso da chave genérica como identidade de projeto', async () => {
    const storage = new JsonStorageManager({ path: await path() });
    const service = await createHubService(undefined, { storage, scheduleDiscovery: false });
    try {
      const snapshot = await storage.get<{ apiKey: string; adminApiKey: string }>('hub:settings');
      const authorization = (path: string, token?: string, method = 'GET') => {
        const request: HubRequest = { path, method, headers: { authorization: token && 'Bearer ' + token }, params: {} };
        return { request, error: service.authorize(request) };
      };
      expect(authorization('/api/usage/overview').error).toMatchObject({ status: 401 });
      expect(authorization('/api/usage/overview', snapshot?.apiKey).error).toMatchObject({ status: 403 });
      expect(authorization('/api/usage/events', snapshot?.apiKey, 'POST').error).toMatchObject({ status: 403 });
      expect(authorization('/api/usage/overview', snapshot?.adminApiKey).error).toBeUndefined();
    } finally { await service.close(); }
  });
});
