import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { SearchEngine } from '@/core/search-engine';
import { errorMessage, SearchExecutionError } from '@/core/operations';
import { DiscoveryEngine, discoveryProjectSchema } from '@/discovery/engine';
import { resolveAppConfig } from '@/config';
import { getLogger } from '@/utils/logger';
import type { AppConfig } from '@/types';
import { supportedAccountUsage } from '@/providers/account-usage';

const dir = dirname(fileURLToPath(import.meta.url));
const publicDir = [join(dir, '..', 'public'), join(dir, '..', '..', 'public')].find(existsSync)!;
const logger = getLogger().child({ component: 'api' });
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const domain = z.string().regex(/^[a-z0-9.-]+$/i).max(253);
const sourceTypes = ['rss', 'atom', 'sitemap'];
const daysByRange = { day: 1, week: 7, month: 30, year: 365, all: undefined };
const searchInput = z.object({
  query: z.string().max(500),
  provider: slug.optional(),
  options: z.object({
    provider: slug.optional(),
    category: z.enum(['search', 'scraping', 'crawling', 'discovery']).optional(),
    bypassCache: z.boolean().optional(),
    sourceUrls: z.array(z.string().url().max(2000)).max(10).optional(),
    maxResults: z.coerce.number().int().min(1).max(50).default(10),
    language: z.string().regex(/^[a-z]{2,3}(-[a-z]{2})?$/i).optional(),
    region: z.string().regex(/^[a-z]{2}(-[a-z]{2})?$/i).optional(),
    safeSearch: z.boolean().default(true),
    timeRange: z.enum(['day', 'week', 'month', 'year', 'all']).optional(),
    includeDomains: z.array(domain).max(25).optional(),
    excludeDomains: z.array(domain).max(25).optional(),
    recencyDays: z.coerce.number().int().min(1).max(3650).optional(),
  }).default({}),
}).transform(({ query, options, provider }) => ({
  query, options: { ...options, provider: options.provider ?? provider, recencyDays: options.recencyDays ?? daysByRange[options.timeRange ?? 'all'] },
}))
  .refine(({ query, options }) => query.trim() || sourceTypes.includes(options.provider ?? '')
    || (!options.provider && options.sourceUrls?.length), 'Informe a consulta ou a URL da fonte');

const pageInput = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  provider: slug.optional(), project: slug.optional(), status: z.string().max(32).optional(), q: z.string().max(500).optional(),
});
function page<T>(items: T[], { page, limit }: z.infer<typeof pageInput>) {
  return { items: items.slice((page - 1) * limit, page * limit), total: items.length, page, limit };
}
function equal(value?: string, expected?: string) {
  if (!value || !expected) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
function localBrowser(request: FastifyRequest) {
  const ip = request.raw.socket.remoteAddress;
  const host = request.headers.host ?? '';
  const origin = request.headers.origin;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip ?? '')
    && /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
    && (!origin || origin === `http://${host}` || origin === `https://${host}`)
    && (!request.headers['sec-fetch-site'] || request.headers['sec-fetch-site'] === 'same-origin');
}
function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

export async function createServer(config?: Partial<AppConfig>): Promise<FastifyInstance> {
  const app = resolveAppConfig(config);
  const hub = new SearchEngine({ ...app, server: { ...app.server, zeroCostOnly: true } }, true);
  const server = Fastify({ logger: false, bodyLimit: 262144 });
  await hub.initialize();
  const key = () => hub.managedSettings().apiKey ?? app.server.apiKey;
  const admin = () => hub.managedSettings().adminApiKey ?? app.server.adminApiKey;
  const origins = () => hub.managedSettings().allowedOrigins ?? app.server.allowedOrigins ?? [];
  if (!key() || !admin()) {
    await hub.updateSettings(saved => ({
      ...saved,
      ...(!key() ? { apiKey: randomBytes(32).toString('base64url') } : {}),
      ...(!admin() ? { adminApiKey: randomBytes(32).toString('base64url') } : {}),
    }));
  }
  const discovery = new DiscoveryEngine(hub);
  await discovery.initialize();
  server.addHook('onClose', async () => { await discovery.close(); await hub.shutdown(); });
  await server.register(helmet, { contentSecurityPolicy: {
    directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'", "'unsafe-inline'"] },
  } });
  await server.register(cors, { origin: (origin, cb) => cb(null, Boolean(origin && origins().includes(origin))) });
  await server.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  await server.register(fastifyStatic, {
    root: publicDir,
    setHeaders: response => response.setHeader('Cache-Control', 'no-cache'),
  });

  server.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0]!;
    if (!path.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    if (path === '/api/health' || (path === '/api/admin/session' && request.method === 'POST')) return;
    const auth = request.headers.authorization;
    const provided = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
    const privileged = path.startsWith('/api/admin/') || ['/api/history', '/api/logs'].includes(path)
      || (request.method !== 'GET' && path.startsWith('/api/providers/'));
    if (equal(provided, admin()) || (!privileged && equal(provided, key()))) return;
    return reply.code(provided && privileged ? 403 : 401).send({
      message: privileged ? 'Informe a chave administrativa' : 'Informe uma chave válida do Hub',
    });
  });

  for (const route of ['/', '/admin', '/admin/*']) {
    server.get(route, (_request, reply) => reply.header('Cache-Control', 'no-cache').sendFile('index.html'));
  }
  server.post('/api/admin/session', async request => {
    if (!request.headers['x-hub-local'] || !localBrowser(request) || app.server.nodeEnv === 'production' || app.server.adminApiKey) {
      throw httpError('Entre com a chave administrativa', 403);
    }
    return { adminApiKey: admin() };
  });
  server.get('/api/admin/session', async () => ({ authenticated: true }));
  server.get('/api/health', async (_request, reply) => {
    const state = await hub.healthCheck();
    return reply.code(state.status === 'unhealthy' ? 503 : 200).send(state);
  });
  server.post('/api/search', async request => hub.search(searchInput.parse(request.body)));
  const inventory = async () => ({ providers: await hub.getProvidersStatus() });
  server.get('/api/providers', inventory);
  server.get('/api/providers/status', inventory);
  server.get('/api/providers/quotas', async () => ({
    quotas: (await hub.getProvidersStatus()).map(row => ({ name: row.name, ...row.quota })),
  }));
  server.get('/api/metrics', async () => hub.getMetrics());

  for (const action of ['enable', 'disable'] as const) {
    server.post<{ Params: { provider: string } }>(`/api/providers/:provider/${action}`, async request => {
      const name = request.params.provider;
      const success = await (action === 'enable' ? hub.enableProvider(name) : hub.disableProvider(name));
      if (!success) throw httpError('Provedor inexistente', 404);
      return { success };
    });
  }

  const cap = z.number().int().nonnegative().max(1000000000);
  const providerInput = z.object({
    apiKey: z.string().trim().max(2048).optional(), actorId: z.string().trim().max(256).optional(),
    priority: z.number().int().min(0).max(10000).optional(), dailyQuota: cap.optional(), monthlyQuota: cap.optional(),
    enabled: z.boolean().optional(), freeOnly: z.boolean().optional(),
  }).strict();
  server.patch<{ Params: { provider: string } }>('/api/providers/:provider', async request => {
    const name = request.params.provider;
    if (!Object.hasOwn(hub.getConfig().providers, name)) throw httpError('Provedor inexistente', 404);
    const patch = providerInput.parse(request.body);
    await hub.updateSettings(saved => ({
      ...saved,
      providers: { ...saved.providers, [name]: {
        ...saved.providers?.[name], ...patch,
        ...(patch.apiKey !== undefined ? { freeOnly: patch.freeOnly === true } : {}),
      } },
    }));
    return (await hub.getProvidersStatus()).find(row => row.name === name);
  });
  server.post<{ Params: { provider: string } }>('/api/providers/:provider/test', async request => {
    const parsed = searchInput.parse({ ...(request.body as object), provider: request.params.provider });
    return hub.search({ ...parsed, options: { ...parsed.options, provider: request.params.provider } });
  });
  server.post<{ Params: { provider: string } }>('/api/providers/:provider/account', async request => {
    const name = z.enum(supportedAccountUsage).parse(request.params.provider);
    try { return await hub.refreshAccountUsage(name); }
    catch (error) { throw httpError(errorMessage(error), 502); }
  });

  server.get('/api/admin/settings', async () => ({ apiKey: key(), adminApiKey: admin(), allowedOrigins: origins() }));
  const credential = z.string().trim().min(12).max(2048).regex(/^\S+$/);
  server.put('/api/admin/keys', async request => {
    const input = z.object({ apiKey: credential.optional(), adminApiKey: credential.optional() }).strict().parse(request.body);
    await hub.updateSettings(saved => {
      if (equal(input.apiKey ?? key(), input.adminApiKey ?? admin())) throw httpError('Use chaves distintas', 400);
      return { ...saved, ...input };
    });
    return { success: true };
  });
  const origin = z.string().url().refine(value => /^https?:\/\//.test(value) && new URL(value).origin === value, 'Use uma origem HTTP(S) sem caminho');
  server.put('/api/admin/origins', async request => {
    const input = z.object({ origins: z.array(origin).max(50) }).parse(request.body);
    await hub.updateSettings(saved => ({ ...saved, allowedOrigins: [...new Set(input.origins)] }));
    return { success: true };
  });
  server.get('/api/admin/dashboard', async () => {
    const providers = await hub.getProvidersStatus();
    return { providers, metrics: await hub.getMetrics(), health: await hub.healthCheck(providers) };
  });
  server.get('/api/admin/fallback', async () => ({ order: hub.fallbackOrder() }));
  server.put('/api/admin/fallback', async request => {
    const { order } = z.object({ order: z.array(slug).min(1).max(100) }).parse(request.body);
    if (order.some(name => !Object.hasOwn(hub.getConfig().providers, name))) throw httpError('Provedor inexistente na ordem', 400);
    await hub.updateSettings(saved => ({ ...saved, fallbackOrder: [...new Set(order)] }));
    return { order: hub.fallbackOrder() };
  });
  server.post('/api/admin/fallback/reset', async () => {
    await hub.resetFallback();
    return { order: hub.fallbackOrder() };
  });
  server.get('/api/history', async request => {
    const query = pageInput.parse(request.query);
    return page(hub.searchHistory().filter(run => (!query.provider || [run.provider, run.requestedProvider].includes(query.provider))
      && (!query.status || run.status === query.status) && (!query.q || run.query.toLowerCase().includes(query.q.toLowerCase()))), query);
  });
  server.get('/api/logs', async request => {
    const query = pageInput.parse(request.query);
    const entries = hub.searchHistory().flatMap(run => run.attempts.map(attempt => ({ id: run.id, timestamp: run.timestamp, ...attempt })));
    return page(entries.filter(row => (!query.provider || query.provider === row.provider)
      && (!query.status || query.status === row.status) && (!query.q || (row.reason ?? '').toLowerCase().includes(query.q.toLowerCase()))), query);
  });

  server.get('/api/discovery/projects', async () => ({ projects: discovery.projects() }));
  server.put('/api/discovery/projects', async request => discovery.saveProject(discoveryProjectSchema.parse(request.body)));
  server.post<{ Params: { id: string } }>('/api/discovery/projects/:id/run', async request => discovery.run(slug.parse(request.params.id)));
  server.get('/api/discovery/sources', async request => {
    const query = pageInput.parse(request.query);
    const items = discovery.sources(query.project).filter(row => !query.q || `${row.title} ${row.url}`.toLowerCase().includes(query.q.toLowerCase()));
    return page(items.slice().sort((a, b) => b.score - a.score || b.lastSeen.localeCompare(a.lastSeen)), query);
  });
  server.get('/api/discovery/runs', async request => {
    const query = pageInput.parse(request.query);
    return page(discovery.runs(query.project).filter(row => !query.status || row.status === query.status), query);
  });
  server.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ message: 'Dados inválidos', issues: error.issues });
    if (error instanceof SearchExecutionError) return reply.code(503).send({ message: error.message, execution: error.execution });
    const status = error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
    if (status >= 500) logger.error({ error: errorMessage(error), method: request.method,
      route: request.routeOptions.url, requestId: request.id, status }, 'Request failed');
    return reply.code(status).send(status === 500
      ? { message: 'O Hub não conseguiu concluir a operação. Tente novamente', requestId: request.id }
      : { message: error.message });
  });
  return server;
}

export async function startServer(config?: Partial<AppConfig>): Promise<FastifyInstance> {
  const server = await createServer(config);
  const { port, host } = resolveAppConfig(config).server;
  try {
    await server.listen({ port, host });
    logger.info({ port, host }, 'Server started');
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  startServer().then(server => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close(); });
  }).catch(error => {
    logger.fatal({ error: errorMessage(error) }, 'Failed to start server');
    process.exitCode = 1;
  });
}
