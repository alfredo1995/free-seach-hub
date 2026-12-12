import { z } from 'zod';
import type { HubRoute } from '@/api/routes';
import { usageError, type UsageMonitor } from './monitor';
import { billingClass, eventSchema, identifier, windowType } from './types';

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1), limit: z.coerce.number().int().min(1).max(100).default(30),
  service: identifier.optional(), project: identifier.optional(), metric: identifier.optional(),
  period: z.enum(['day', 'week', 'month']).default('day'), window: windowType.optional(),
  billing: billingClass.optional(),
}).strict();

function page<T>(items: T[], query: { page: number; limit: number }) {
  const from = (query.page - 1) * query.limit;
  return { items: items.slice(from, from + query.limit), total: items.length, page: query.page, limit: query.limit };
}

const publicToConsumer = new Set(['services', 'services/:id', 'projects', 'projects/:id', 'quotas', 'history', 'forecast', 'renewals', 'alerts']);
export function consumerUsageRoute(path: string, method: string) {
  const suffix = path.slice('/api/usage/'.length);
  return (method === 'GET' || method === 'HEAD') && publicToConsumer.has(suffix) || method === 'POST' && suffix === 'events';
}

export function usageRoutes(monitor: UsageMonitor, consumers: () => string[]): HubRoute[] {
  const list = (path: string, handle: HubRoute['handle']): HubRoute => ({ method: 'GET', path: '/api/usage/' + path, handle });
  const quotas = async (scope: Parameters<UsageMonitor['views']>[0]) =>
    (await monitor.views(scope)).flatMap(service => service.quotas.map(row => ({ ...row, service: service.id, serviceName: service.name })));
  return [
    list('overview', () => monitor.overview()),
    list('notifications', () => monitor.notificationStatus()),
    list('services', async request => {
      const query = querySchema.parse(request.query ?? {});
      let services = await monitor.views({ ...query, consumer: request.consumer });
      if (query.billing) services = services.filter(row => 'billing' in row && row.billing === query.billing);
      return page(services, query);
    }),
    list('services/:id', async request => {
      const query = querySchema.parse(request.query ?? {});
      const scope = { service: identifier.parse(request.params.id), project: query.project, consumer: request.consumer };
      const [items, forecast, history, alerts] = await Promise.all([
        monitor.views(scope), monitor.forecasts(scope), monitor.history(scope, query.period), monitor.alerts(scope),
      ]);
      return { service: items[0], forecast: page(forecast, query), history: page(history, query), alerts: page(alerts, query) };
    }),
    list('projects', request => page(monitor.listProjects(request.consumer), querySchema.parse(request.query ?? {}))),
    list('projects/:id', async request => {
      const query = querySchema.parse(request.query ?? {});
      const project = identifier.parse(request.params.id);
      const scope = { project, consumer: request.consumer, service: query.service };
      const [services, forecast, history, billing, alerts] = await Promise.all([
        monitor.views(scope), monitor.forecasts(scope), monitor.history(scope, query.period), monitor.billing(scope), monitor.alerts(scope),
      ]);
      return { project: monitor.listProjects(request.consumer).find(row => row.id === project), services: page(services, query),
        forecast: page(forecast, query), history: page(history, query), billing, alerts: page(alerts, query) };
    }),
    list('quotas', async request => {
      const query = querySchema.parse(request.query ?? {});
      const rows = (await quotas({ ...query, consumer: request.consumer })).filter(row => !query.metric || row.id === query.metric);
      rows.sort((a, b) => Number(a.stale || a.source === 'unavailable') - Number(b.stale || b.source === 'unavailable'));
      return page(rows, query);
    }),
    list('history', async request => {
      const query = querySchema.parse(request.query ?? {});
      return page(await monitor.history({ ...query, consumer: request.consumer }, query.period, query.metric), query);
    }),
    list('forecast', async request => {
      const query = querySchema.parse(request.query ?? {});
      return page(await monitor.forecasts({ ...query, consumer: request.consumer }, query.metric), query);
    }),
    list('renewals', async request => {
      const query = querySchema.parse(request.query ?? {});
      const rows = (await quotas({ ...query, consumer: request.consumer })).filter(row => row.window !== 'point' && (!query.window || row.window === query.window));
      rows.sort((a, b) => (a.resetAt ?? 'z').localeCompare(b.resetAt ?? 'z'));
      return page(rows, query);
    }),
    list('alerts', async request => {
      const query = querySchema.parse(request.query ?? {});
      return page(await monitor.alerts({ ...query, consumer: request.consumer }), query);
    }),
    list('billing', async request => {
      const query = querySchema.parse(request.query ?? {});
      const billing = await monitor.billing(query);
      return { ...billing, plans: page(billing.plans, query), costs: page(billing.costs, query) };
    }),
    list('optimizer', () => monitor.recommendations()),
    list('adapters', () => ({ adapters: monitor.adapterCatalog() })),
    { method: 'PUT', path: '/api/usage/settings', handle: request => monitor.setSettings(request.body) },
    { method: 'PUT', path: '/api/usage/services', handle: request => monitor.saveService(request.body) },
    { method: 'PUT', path: '/api/usage/projects', handle: request => monitor.saveProject(request.body, consumers()) },
    { method: 'POST', path: '/api/usage/events', handle: async (request, reply) => {
      const result = await monitor.ingest(eventSchema.parse(request.body), request.consumer);
      return reply.code(result.duplicate ? 200 : 201).send(result);
    } },
    { method: 'POST', path: '/api/usage/sync', handle: request => {
      const { service } = z.object({ service: identifier.optional() }).strict().parse(request.body ?? {});
      if (request.consumer) throw usageError('Informe a chave administrativa', 403);
      return monitor.sync('manual', service);
    } },
  ];
}
