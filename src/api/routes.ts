import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { SearchEngine } from '@/core/search-engine';
import { errorMessage, SearchExecutionError } from '@/core/operations';
import { DiscoveryEngine, discoveryProjectSchema } from '@/discovery/engine';
import { discoveryProductivity } from '@/discovery/productivity';
import { resolveAppConfig } from '@/config';
import { getLogger } from '@/utils/logger';
import type { AppConfig } from '@/types';
import { supportedAccountUsage } from '@/providers/account-usage';
import type { StorageBackend } from '@/storage';

const logger = getLogger().child({ component: 'api' });
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const domain = z.string().regex(/^[a-z0-9.-]+$/i).max(253);
const sourceTypes = ['rss', 'atom', 'sitemap'];
const categories = z.enum(['search', 'scraping', 'crawling', 'discovery']);
const daysByRange = { day: 1, week: 7, month: 30, year: 365, all: undefined };
const searchInput = z.object({
  query: z.string().max(500),
  provider: slug.optional(),
  options: z.object({
    provider: slug.optional(),
    category: categories.optional(),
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
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
function localBrowser(request: HubRequest) {
  const ip = request.remoteAddress;
  const host = typeof request.headers.host === 'string' ? request.headers.host : '';
  const origin = request.headers.origin;
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip ?? '')
    && /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
    && (!origin || origin === `http://${host}` || origin === `https://${host}`)
    && (!request.headers['sec-fetch-site'] || request.headers['sec-fetch-site'] === 'same-origin');
}
function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

export interface HubRequest {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  path: string;
  remoteAddress?: string;
  body?: unknown;
  query?: unknown;
  params: Record<string, string>;
  consumer?: string;
  session?: { username: string; exp: number };
}

export type HubMethod = 'GET' | 'POST' | 'PUT' | 'PATCH';
interface HubReply {
  code(status: number): HubReply;
  send(payload: unknown): HubReply;
  header(name: string, value: string): HubReply;
}
type HubHandler = (request: HubRequest, reply: HubReply) => unknown;
interface HubRoute { method: HubMethod; path: string; handle: HubHandler }

interface ServiceOptions {
  storage?: StorageBackend;
  scheduleDiscovery?: boolean;
}

const SESSION_COOKIE_NAME = 'fsh_admin_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map<string, { count: number; firstAttempt: number }>();

function cleanupLoginAttempts() {
  const now = Date.now();
  for (const [ip, data] of loginAttempts.entries()) {
    if (now - data.firstAttempt > LOGIN_WINDOW_MS) {
      loginAttempts.delete(ip);
    }
  }
}

function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfter?: number } {
  cleanupLoginAttempts();
  const data = loginAttempts.get(ip);
  if (!data) return { allowed: true };
  if (data.count >= MAX_LOGIN_ATTEMPTS) {
    const retryAfter = Math.ceil((data.firstAttempt + LOGIN_WINDOW_MS - Date.now()) / 1000);
    return { allowed: false, retryAfter: Math.max(1, retryAfter) };
  }
  return { allowed: true };
}

function recordLoginAttempt(ip: string, success: boolean) {
  if (success) {
    loginAttempts.delete(ip);
    return;
  }
  const now = Date.now();
  const data = loginAttempts.get(ip);
  if (!data) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
  } else {
    data.count += 1;
  }
}

function getSessionSecret(adminKey?: string): string {
  const secret = process.env.SESSION_SECRET;
  if (secret && secret.length >= 32) {
    return secret;
  }
  const adminApiKey = process.env.ADMIN_API_KEY || process.env.FREE_SEARCH_HUB_ADMIN_API_KEY || adminKey;
  if (!adminApiKey) {
    throw new Error('Chave administrativa ausente');
  }
  return createHash('sha256').update(adminApiKey + 'session-signing').digest('hex');
}

function getAdminCredentials(): { username: string; password: string } {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) {
    throw new Error('ADMIN_USERNAME and ADMIN_PASSWORD must be set');
  }
  return { username, password };
}

function signSession(data: object, adminKey?: string): string {
  const secret = getSessionSecret(adminKey);
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  const signature = createHash('sha256').update(payload + '.' + secret).digest('base64url');
  return payload + '.' + signature;
}

function verifySession(token: string, adminKey?: string): { username: string; exp: number } | null {
  try {
    const secret = getSessionSecret(adminKey);
    const [payload, signature] = token.split('.');
    if (!payload || !signature) return null;
    const expected = createHash('sha256').update(payload + '.' + secret).digest('base64url');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (typeof data.username !== 'string' || typeof data.exp !== 'number') return null;
    if (Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | string[] | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  const header = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.split('=');
    if (name && rest.length) {
      cookies[name.trim()] = rest.join('=').trim();
    }
  }
  return cookies;
}

function getClientIp(request: HubRequest): string {
  return request.remoteAddress ?? request.headers['x-forwarded-for'] as string ?? 'unknown';
}

function setSessionCookie(reply: HubReply, token: string, maxAge: number) {
  reply.header('Set-Cookie', `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`);
}

export async function createHubService(config?: Partial<AppConfig>, options: ServiceOptions = {}) {
  const app = resolveAppConfig(config);
  const hub = new SearchEngine({ ...app, server: { ...app.server, zeroCostOnly: true } }, true, options.storage);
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
  await discovery.initialize(options.scheduleDiscovery);
  const routes: HubRoute[] = [];
  const register = (method: HubMethod) => (path: string, handle: HubHandler) => { routes.push({ method, path, handle }); };
  const server = { get: register('GET'), post: register('POST'), put: register('PUT'), patch: register('PATCH') };

  function authorize(request: HubRequest) {
    const { path } = request;
    if (!path.startsWith('/api/')) return;
    if (path === '/api/health' || path === '/api/admin/login' || path === '/api/admin/logout') return;

    const cookies = parseCookies(request.headers.cookie);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (sessionToken) {
      const session = verifySession(sessionToken, admin());
      if (session) {
        request.session = session;
        return;
      }
    }

    const auth = request.headers.authorization;
    const provided = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined;
    if (path === '/api/admin/session') {
      if (equal(provided, admin())) request.session = { username: 'Administrador', exp: 0 };
      return;
    }
    const privileged = path.startsWith('/api/admin/') || ['/api/history', '/api/logs'].includes(path)
      || (request.method !== 'GET' && path.startsWith('/api/providers/'));
    if (equal(provided, admin()) || (!privileged && equal(provided, key()))) return;
    if (provided?.startsWith('fsh_') &&
      ((path === '/api/search' && request.method === 'POST') || (path === '/api/metrics' && request.method === 'GET'))) {
      const hash = tokenHash(provided);
      const consumer = hub.managedSettings().consumers?.find(row => equal(row.tokenHash, hash) ||
        Boolean(row.validationKey && row.validationKey.expiresAt > Date.now() && equal(row.validationKey.tokenHash, hash)));
      if (consumer) {
        request.consumer = consumer.id;
        return;
      }
    }
    return {
      status: provided && privileged ? 403 : 401,
      message: privileged ? 'Informe a chave administrativa' : 'Informe uma chave válida do Hub',
    };
  }

  server.post('/api/admin/login', async (request, reply) => {
    const ip = getClientIp(request);
    const rateLimit = checkLoginRateLimit(ip);
    if (!rateLimit.allowed) {
      return reply.code(429).send({ message: `Muitas tentativas. Tente novamente em ${rateLimit.retryAfter} segundos.` });
    }

    const input = z.object({
      username: z.string().min(1).max(256),
      password: z.string().min(1).max(256),
    }).strict().parse(request.body);

    let success = false;
    try {
      const credentials = getAdminCredentials();
      if (equal(input.username, credentials.username) && equal(input.password, credentials.password)) {
        success = true;
        const sessionData = { username: credentials.username, exp: Date.now() + SESSION_TTL_SECONDS * 1000 };
        const signedToken = signSession(sessionData, admin());
        setSessionCookie(reply, signedToken, SESSION_TTL_SECONDS);
        return { authenticated: true, username: credentials.username, sessionToken: signedToken };
      }
    } finally {
      recordLoginAttempt(ip, success);
    }
    return reply.code(401).send({ message: 'Credenciais inválidas' });
  });

  server.post('/api/admin/logout', async (_request, reply) => {
    setSessionCookie(reply, '', 0);
    return { success: true };
  });

  server.get('/api/admin/session', async request => {
    if (request.session) {
      return { authenticated: true, username: request.session.username };
    }
    return { authenticated: false };
  });

  server.post('/api/admin/session', async (request, reply) => {
    const auth = request.headers.authorization;
    if (typeof auth === 'string' && auth.startsWith('Bearer ') && equal(auth.slice(7), admin())) {
      const username = 'Administrador';
      setSessionCookie(reply, signSession({ username, exp: Date.now() + SESSION_TTL_SECONDS * 1000 }, admin()), SESSION_TTL_SECONDS);
      return { authenticated: true, username };
    }
    if (!request.headers['x-hub-local'] || !localBrowser(request) || app.server.nodeEnv === 'production' || app.server.adminApiKey) {
      throw httpError('Entre com a chave administrativa', 403);
    }
    return { adminApiKey: admin() };
  });

  server.get('/api/health', async (_request, reply) => {
    const state = await hub.healthCheck();
    reply.code(state.status === 'unhealthy' ? 503 : 200);
    return state;
  });
  server.post('/api/search', async request => hub.search(searchInput.parse(request.body), { consumer: request.consumer }));
  const inventory = async () => ({ providers: await hub.getProvidersStatus() });
  server.get('/api/providers', inventory);
  server.get('/api/providers/status', inventory);
  server.get('/api/providers/quotas', async () => ({
    quotas: (await hub.getProvidersStatus()).map(row => ({ name: row.name, ...row.quota })),
  }));
  server.get('/api/metrics', async request => hub.getMetrics(request.consumer));

  for (const action of ['enable', 'disable'] as const) {
    server.post(`/api/providers/:provider/${action}`, async request => {
      const name = request.params.provider!;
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
  server.patch('/api/providers/:provider', async request => {
    const name = request.params.provider!;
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
  server.post('/api/providers/:provider/test', async request => {
    const parsed = searchInput.parse({ ...(request.body as object), provider: request.params.provider });
    return hub.search({ ...parsed, options: { ...parsed.options, provider: request.params.provider } });
  });
  server.post('/api/providers/:provider/account', async request => {
    const name = z.enum(supportedAccountUsage).parse(request.params.provider);
    try { return await hub.refreshAccountUsage(name); }
    catch (error) { throw httpError(errorMessage(error), 502); }
  });

  server.get('/api/admin/settings', async () => ({ apiKey: key(), adminApiKey: admin(), allowedOrigins: origins() }));
  server.get('/api/admin/consumers', async () => ({
    consumers: (hub.managedSettings().consumers ?? []).map(({ id, label, createdAt }) => ({ id, label, createdAt })),
  }));
  server.post('/api/admin/consumers', async request => {
    const input = z.object({ id: slug, label: z.string().trim().min(1).max(100) }).strict().parse(request.body);
    const apiKey = `fsh_${randomBytes(32).toString('base64url')}`;
    const row = { ...input, createdAt: new Date().toISOString() };
    await hub.updateSettings(saved => {
      const consumers = saved.consumers ?? [];
      if (consumers.some(entry => entry.id === row.id)) throw httpError('Consumidor já cadastrado', 409);
      return { ...saved, consumers: [...consumers, { ...row, tokenHash: tokenHash(apiKey) }] };
    });
    return { ...row, apiKey };
  });
  server.post('/api/admin/consumers/:id/validation-key', async request => {
    const id = slug.parse(request.params.id);
    const apiKey = `fsh_${randomBytes(32).toString('base64url')}`;
    const expiresAt = Date.now() + 15 * 60000;
    const validationKey = { tokenHash: tokenHash(apiKey), expiresAt };
    await hub.updateSettings(saved => {
      const consumers = saved.consumers ?? [];
      const consumer = consumers.find(row => row.id === id);
      if (!consumer) throw httpError('Consumidor inexistente', 404);
      if (consumer.validationKey && consumer.validationKey.expiresAt > Date.now()) {
        throw httpError('O consumidor já possui uma chave de validação vigente', 409);
      }
      return { ...saved, consumers: consumers.map(row => row.id === id ? { ...row, validationKey } : row) };
    });
    return { id, apiKey, expiresAt: new Date(expiresAt).toISOString() };
  });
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
    return {
      providers, metrics: await hub.getMetrics(), health: await hub.healthCheck(providers),
      productivity: discoveryProductivity(discovery, hub.searchHistory(), hub.managedSettings().consumers ?? []),
    };
  });
  server.get('/api/admin/fallback', async request => {
    const { category } = z.object({ category: categories.default('search') }).parse(request.query);
    const { order, effectiveOrder, skipped } = await hub.fallbackPlan({
      query: '', options: { category, ...(category === 'discovery' ? { sourceUrls: ['https://example.org/'] } : {}) },
    });
    return { order, effectiveOrder, skipped, category };
  });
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
  server.post('/api/discovery/projects/:id/run', async request => discovery.run(slug.parse(request.params.id)));
  server.get('/api/discovery/sources', async request => {
    const query = pageInput.parse(request.query);
    const items = discovery.sources(query.project).filter(row => !query.q || `${row.title} ${row.url}`.toLowerCase().includes(query.q.toLowerCase()));
    return page(items.slice().sort((a, b) => b.score - a.score || b.lastSeen.localeCompare(a.lastSeen)), query);
  });
  server.get('/api/discovery/runs', async request => {
    const query = pageInput.parse(request.query);
    return page(discovery.runs(query.project).filter(row => !query.status || row.status === query.status), query);
  });
  const close = async () => { await discovery.close(); await hub.shutdown(); };
  return { routes, authorize, origins, close, discovery };
}

export function apiError(error: unknown, request: { method: string; route?: string; id: string }) {
  if (error instanceof z.ZodError) return { status: 400, payload: { message: 'Dados inválidos', issues: error.issues } };
  if (error instanceof SearchExecutionError) return { status: 503, payload: { message: error.message, execution: error.execution } };
  const code = (error as { statusCode?: number } | null)?.statusCode;
  const status = typeof code === 'number' && code >= 400 && code < 600 ? code : 500;
  if (status >= 500) logger.error({ error: errorMessage(error), method: request.method,
    route: request.route, requestId: request.id, status }, 'Request failed');
  return { status, payload: status === 500
    ? { message: 'O Hub não conseguiu concluir a operação. Tente novamente', requestId: request.id }
    : { message: errorMessage(error) } };
}
