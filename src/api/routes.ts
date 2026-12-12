import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { SearchEngine } from '@/core/search-engine';
import { errorMessage, resultProof, SearchExecutionError } from '@/core/operations';
import { DiscoveryEngine, discoveryProjectSchema } from '@/discovery/engine';
import { feedbackStatus } from '@/discovery/quality';
import { publicUrl } from '@/utils/public-fetch';
import { discoveryProductivity } from '@/discovery/productivity';
import { resolveAppConfig } from '@/config';
import { getLogger } from '@/utils/logger';
import type { AppConfig } from '@/types';
import { supportedAccountUsage } from '@/providers/account-usage';
import type { StorageBackend } from '@/storage';
import { createHubUsage, type UsageTelemetryBinding } from '@/usage/hub';
import { consumerUsageRoute, usageRoutes } from '@/usage/routes';
import { createAccountControls, readAccountSession, signAccountSession } from './accounts';

const logger = getLogger().child({ component: 'api' });
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const registerInput = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,39}$/, 'Use de 3 a 40 letras minúsculas, números ou hífens'),
  project: z.string().trim().min(2).max(100),
  password: z.string().min(15).max(128),
}).strict();
const loginInput = z.object({
  username: z.string().trim().min(1).max(256),
  password: z.string().min(1).max(256),
  adminKey: z.string().max(2048).optional(),
}).strict();
const feedbackInput = z.object({
  searchId: z.string().uuid(), url: z.string().url().max(2000), status: feedbackStatus,
}).strict();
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
const sourcePageInput = pageInput.extend({
  minScore: z.coerce.number().min(0).max(100).optional(),
  sort: z.enum(['quality', 'recent', 'useful']).default('quality'),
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
function sessionSecure(request: HubRequest) {
  const proto = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim().toLowerCase();
  if (proto === 'https') return true;
  if (proto === 'http') return false;
  const host = typeof request.headers.host === 'string' ? request.headers.host : '';
  return !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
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
  account?: string;
}

export type HubMethod = 'GET' | 'POST' | 'PUT' | 'PATCH';
interface HubReply {
  code(status: number): HubReply;
  send(payload: unknown): HubReply;
  header(name: string, value: string): HubReply;
}
type HubHandler = (request: HubRequest, reply: HubReply) => unknown;
export interface HubRoute { method: HubMethod; path: string; handle: HubHandler }

interface ServiceOptions {
  storage?: StorageBackend;
  scheduleDiscovery?: boolean;
  cloud?: boolean;
  usageTelemetry?: UsageTelemetryBinding;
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

function getAdminCredentials() {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  return username && password ? { username, password } : undefined;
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
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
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

function setSessionCookie(reply: HubReply, token: string, maxAge: number, secure = true) {
  reply.header('Set-Cookie', `${SESSION_COOKIE_NAME}=${token}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Strict; Path=/; Max-Age=${maxAge}`);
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
  const accounts = createAccountControls(hub.storageBackend());
  const consumerById = (id: string) => hub.managedSettings().consumers?.find(row => row.id === id);
  const usage = await createHubUsage(hub, async project => {
    const consumer = project.consumer && consumerById(project.consumer);
    return consumer && (consumer.password || consumer.dailySearchLimit)
      ? accounts.quota(consumer.id, consumer.dailySearchLimit) : null;
  }, options.cloud === true, options.usageTelemetry);
  hub.setUsagePriority((provider, background) => {
    const settings = usage.settings();
    if (settings.mode !== 'automatic') return 0;
    const ratio = usage.providerBalance(provider);
    if (ratio === undefined) return 0;
    const priority = settings.prioritizeProviders ? -3 * ratio : 0;
    const reserve = background && ratio < settings.reservePercent / 100 ? 6 : 0;
    return priority + reserve;
  });
  const projectAccount = (id: string) => {
    const consumer = consumerById(id);
    return consumer?.password && !consumer.paused ? consumer : undefined;
  };
  const reserveProjectUse = (id: string) => {
    const consumer = consumerById(id);
    return consumer?.password || consumer?.dailySearchLimit ? accounts.reserveSearch(id, consumer.dailySearchLimit) : Promise.resolve(true);
  };
  const discovery = new DiscoveryEngine(hub, {
    active: id => !consumerById(id)?.paused,
    reserve: reserveProjectUse,
    resetAt: async id => (await accounts.quota(id)).resetAt,
    useCache: () => usage.settings().mode === 'automatic' && usage.settings().reuseDiscoveryCache,
    slowDiscovery: () => usage.settings().mode === 'automatic' && usage.settings().slowDiscovery,
  });
  await discovery.initialize(options.scheduleDiscovery);
  const routes = usageRoutes(usage, () => (hub.managedSettings().consumers ?? []).map(row => row.id));
  const register = (method: HubMethod) => (path: string, handle: HubHandler) => { routes.push({ method, path, handle }); };
  const server = { get: register('GET'), post: register('POST'), put: register('PUT'), patch: register('PATCH') };

  function authorize(request: HubRequest) {
    const { path } = request;
    if (!path.startsWith('/api/')) return;
    if (['/api/health', '/api/admin/login', '/api/admin/logout', '/api/login', '/api/register'].includes(path)) return;

    const cookies = parseCookies(request.headers.cookie);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    const accountRoute = path === '/api/account' || path.startsWith('/api/account/');
    const usagePath = path.startsWith('/api/usage/');
    const consumerRoute = request.method === 'POST' && ['/api/search', '/api/feedback', '/api/discovery/run'].includes(path)
      || ['GET', 'HEAD'].includes(request.method) && ['/api/metrics', '/api/sources', '/api/discovery/status', '/api/providers'].includes(path)
      || usagePath && consumerUsageRoute(path, request.method);
    const auth = request.headers.authorization;
    const provided = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined;
    if (sessionToken) {
      const account = readAccountSession(sessionToken, getSessionSecret(admin()));
      if (account && projectAccount(account)) {
        request.account = account;
        if (accountRoute || (consumerRoute && !provided)) {
          request.consumer = account;
          return;
        }
      }
      const session = accountRoute ? null : verifySession(sessionToken, admin());
      if (session) {
        request.session = session;
        return;
      }
    }

    if (accountRoute) return { status: 401, message: 'Entre na sua conta de projeto' };
    if (path === '/api/admin/session') {
      if (equal(provided, admin())) request.session = { username: 'Administrador', exp: 0 };
      return;
    }
    const privileged = usagePath || path.startsWith('/api/admin/') || ['/api/history', '/api/logs'].includes(path)
      || (request.method !== 'GET' && path.startsWith('/api/providers/'));
    if (equal(provided, admin()) || (!privileged && equal(provided, key()))) return;
    if (provided?.startsWith('fsh_') && consumerRoute) {
      const hash = tokenHash(provided);
      const consumer = hub.managedSettings().consumers?.find(row => !row.paused && (equal(row.tokenHash, hash) ||
        Boolean(row.validationKey && row.validationKey.expiresAt > Date.now() && equal(row.validationKey.tokenHash, hash))));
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

  function startAccountSession(id: string, reply: HubReply, request: HubRequest) {
    const token = signAccountSession(id, Date.now() + SESSION_TTL_SECONDS * 1000, getSessionSecret(admin()));
    setSessionCookie(reply, token, SESSION_TTL_SECONDS, sessionSecure(request));
    return { authenticated: true, username: id, role: 'account' };
  }

  async function login(request: HubRequest, reply: HubReply, allowAccounts: boolean) {
    const ip = getClientIp(request);
    const rateLimit = checkLoginRateLimit(ip);
    if (!rateLimit.allowed) {
      return reply.code(429).send({ message: `Muitas tentativas. Tente novamente em ${rateLimit.retryAfter} segundos.` });
    }

    const input = loginInput.parse(request.body);

    let success = false;
    try {
      const credentials = getAdminCredentials();
      const owner = hub.managedSettings().ownerLogin;
      const environmentAdmin = credentials && equal(input.username, credentials.username) && equal(input.password, credentials.password);
      const ownerAdmin = owner && equal(input.username.toLowerCase(), owner.username) && equal(input.adminKey, admin())
        && await accounts.matchesPassword(input.password, owner.password);
      if (environmentAdmin || ownerAdmin) {
        success = true;
        const sessionData = { username: input.username, exp: Date.now() + SESSION_TTL_SECONDS * 1000 };
        const signedToken = signSession(sessionData, admin());
        setSessionCookie(reply, signedToken, SESSION_TTL_SECONDS, sessionSecure(request));
        return allowAccounts ? { authenticated: true, username: sessionData.username, role: 'admin' }
          : { authenticated: true, username: sessionData.username, sessionToken: signedToken };
      }
      if (allowAccounts) {
        const account = projectAccount(input.username.toLowerCase());
        if (await accounts.matchesPassword(input.password, account?.password) && account) {
          success = true;
          return startAccountSession(account.id, reply, request);
        }
      }
    } finally {
      recordLoginAttempt(ip, success);
    }
    return reply.code(401).send({ message: 'Credenciais inválidas' });
  }
  server.post('/api/admin/login', (request, reply) => login(request, reply, false));
  server.post('/api/login', (request, reply) => login(request, reply, true));
  server.post('/api/register', async (request, reply) => {
    const { username, project, password } = registerInput.parse(request.body);
    if (!accounts.reserveSignup(getClientIp(request))) {
      throw httpError('Limite de cadastros atingido. Tente novamente na próxima hora.', 429);
    }
    if (['admin', 'administrador', getAdminCredentials()?.username.toLowerCase()].includes(username)) {
      throw httpError('Escolha outro nome de usuário', 409);
    }
    if (hub.managedSettings().consumers?.some(row => row.id === username)) {
      throw httpError('Esse nome de usuário já está em uso', 409);
    }
    const credentials = await accounts.hashPassword(password);
    await hub.updateSettings(saved => {
      const consumers = saved.consumers ?? [];
      if (consumers.some(row => row.id === username)) throw httpError('Esse nome de usuário já está em uso', 409);
      return {
        ...saved, consumers: [...consumers, { id: username, label: project, createdAt: new Date().toISOString(), password: credentials }],
      };
    });
    reply.code(201);
    return startAccountSession(username, reply, request);
  });

  server.post('/api/admin/logout', async (request, reply) => {
    setSessionCookie(reply, '', 0, sessionSecure(request));
    return { success: true };
  });

  server.get('/api/admin/session', async request => {
    if (request.session) {
      return { authenticated: true, username: request.session.username };
    }
    if (request.account) return { authenticated: false, projectAccount: true };
    return { authenticated: false };
  });

  server.post('/api/admin/session', async (request, reply) => {
    const auth = request.headers.authorization;
    if (typeof auth === 'string' && auth.startsWith('Bearer ') && equal(auth.slice(7), admin())) {
      const username = 'Administrador';
      setSessionCookie(reply, signSession({ username, exp: Date.now() + SESSION_TTL_SECONDS * 1000 }, admin()), SESSION_TTL_SECONDS, sessionSecure(request));
      return { authenticated: true, username };
    }
    throw httpError('Entre com a chave administrativa', 403);
  });

  server.get('/api/health', async (_request, reply) => {
    const state = await hub.healthCheck();
    reply.code(state.status === 'unhealthy' ? 503 : 200);
    return state;
  });
  server.post('/api/search', async request => {
    const input = searchInput.parse(request.body);
    if (request.consumer && !await reserveProjectUse(request.consumer)) {
      throw httpError('Cota diária de pesquisas atingida. A cota é renovada às 00:00 UTC.', 429);
    }
    return hub.search(input, { consumer: request.consumer });
  });
  server.get('/api/account', async request => {
    const account = projectAccount(request.account!);
    if (!account) throw httpError('Conta de projeto inexistente', 404);
    const { id, label, tokenHash: existingHash } = account;
    const [metrics, quota] = await Promise.all([hub.getMetrics(id), accounts.quota(id, account.dailySearchLimit)]);
    const project = discovery.projects().find(row => row.consumerId === id);
    return { id, label, hasKey: Boolean(existingHash), metrics, quota, project };
  });
  server.put('/api/account/project', async request => {
    const consumerId = request.account!;
    const existing = discovery.projects().find(row => row.consumerId === consumerId);
    const projectId = existing?.id ?? consumerId;
    if (!existing && discovery.projects().some(row => row.id === projectId)) {
      throw httpError('Identificador de descoberta indisponível', 409);
    }
    const project = discoveryProjectSchema.parse({
      ...(request.body as object), id: projectId, consumerId, searchProvider: undefined, maxQueries: 1,
    });
    if (project.intervalMinutes && project.intervalMinutes < 30) {
      throw httpError('Use um intervalo de pelo menos 30 minutos', 422);
    }
    if (project.seeds.length > 1) throw httpError('Informe até uma semente por projeto', 422);
    return discovery.saveProject(project);
  });
  server.post('/api/account/key', async request => {
    const { replace } = z.object({ replace: z.boolean().default(false) }).strict().parse(request.body ?? {});
    const apiKey = `fsh_${randomBytes(32).toString('base64url')}`;
    await hub.updateSettings(saved => {
      const consumers = saved.consumers ?? [];
      const account = consumers.find(row => row.id === request.account && row.password);
      if (!account) throw httpError('Conta de projeto inexistente', 404);
      if (account.tokenHash && !replace) throw httpError('O projeto já tem uma chave ativa', 409);
      return { ...saved, consumers: consumers.map(row => row.id === account.id ? { ...row, tokenHash: tokenHash(apiKey) } : row) };
    });
    return { apiKey };
  });
  const inventory = async (request: HubRequest) => {
    const providers = await hub.getProvidersStatus();
    return { providers: request.consumer ? providers.map(({ name, category, status, eligible }) => ({ name, category, status, eligible })) : providers };
  };
  server.get('/api/providers', inventory);
  server.get('/api/providers/status', inventory);
  server.get('/api/providers/quotas', async () => ({
    quotas: (await hub.getProvidersStatus()).map(row => ({ name: row.name, ...row.quota })),
  }));
  server.get('/api/metrics', async request => {
    const metrics = await hub.getMetrics(request.consumer);
    const feedback = discovery.feedback(request.consumer);
    const accepted = feedback.filter(row => row.status === 'accepted' || row.status === 'converted').length;
    return { ...metrics, feedback: { evaluated: feedback.length, accepted, rejected: feedback.length - accepted } };
  });
  const scopedProjects = (request: HubRequest, selected?: string) => discovery.projects()
    .filter(row => (!request.consumer || row.consumerId === request.consumer) && (!selected || row.id === selected));
  const sourceListing = async (request: HubRequest) => {
    const query = sourcePageInput.parse(request.query);
    const scope = new Set(scopedProjects(request, query.project).map(row => row.id));
    const rows = discovery.sources(query.project).filter(row => scope.has(row.project) &&
      (!query.status || row.quality.classification === query.status || row.availability === query.status) &&
      (query.minScore === undefined || row.quality.score >= query.minScore) &&
      (!query.q || `${row.title} ${row.url}`.toLowerCase().includes(query.q.toLowerCase())));
    return page(rows.sort((a, b) => {
      const byQuality = b.quality.score - a.quality.score;
      const byDate = b.lastSeen.localeCompare(a.lastSeen);
      if (query.sort === 'recent') return byDate || byQuality;
      if (query.sort === 'useful') return b.usefulResults - a.usefulResults || byQuality || byDate;
      return byQuality || byDate;
    }), query);
  };
  server.get('/api/sources', sourceListing);
  server.get('/api/discovery/status', async request => {
    const query = pageInput.parse(request.query);
    const projects = scopedProjects(request, query.project);
    const scope = new Set(projects.map(row => row.id));
    return { projects, runs: page(discovery.runs(query.project).filter(row => scope.has(row.project)), query) };
  });
  server.post('/api/discovery/run', async request => {
    const { project: requested } = z.object({ project: slug.optional() }).strict().parse(request.body ?? {});
    const scope = scopedProjects(request, requested);
    if (!scope.length) throw httpError('Projeto inexistente', 404);
    if (scope.length > 1) throw httpError('Informe o identificador do projeto', 422);
    return discovery.run(scope[0]!.id);
  });
  server.post('/api/feedback', async request => {
    if (!request.consumer) throw httpError('Use a chave ou a sessão do consumidor', 403);
    const batch = z.union([feedbackInput, z.object({ items: z.array(feedbackInput).min(1).max(50) }).strict()]).parse(request.body);
    const events = 'items' in batch ? batch.items : [batch];
    const searchIds = new Set(events.map(row => row.searchId));
    const runs = new Map(hub.searchHistory().filter(row => row.consumer === request.consumer && searchIds.has(row.id)).map(row => [row.id, row]));
    const records = events.map(({ searchId, url, status }) => {
      try { publicUrl(url); } catch { throw httpError('URL de resultado inválida', 422); }
      const run = runs.get(searchId);
      if (!run?.resultProofs?.includes(resultProof(url))) throw httpError('Resultado inexistente para este consumidor', 404);
      return { execution: run, url, status };
    });
    const result = await discovery.recordFeedbackBatch(records);
    return 'items' in batch ? { items: result } : result[0];
  });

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
  server.put('/api/admin/owner-login', async request => {
    const auth = request.headers.authorization;
    if (typeof auth !== 'string' || !equal(auth, `Bearer ${admin()}`)) throw httpError('Informe a chave administrativa', 403);
    const input = z.object({ username: z.string().email().max(254).toLowerCase(), password: z.string().min(4).max(128) })
      .strict().parse(request.body);
    const password = await accounts.hashPassword(input.password);
    await hub.updateSettings(saved => ({ ...saved, ownerLogin: { username: input.username, password } }));
    return { username: input.username, requiresAdminKey: true };
  });
  server.get('/api/admin/consumers', async () => ({
    consumers: (hub.managedSettings().consumers ?? []).filter(row => !row.removedAt)
      .map(({ id, label, createdAt, paused, dailySearchLimit, password }) => (
        { id, label, createdAt, paused: Boolean(paused), dailySearchLimit, hasPassword: Boolean(password) })),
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
  server.patch('/api/admin/consumers/:id', async request => {
    const id = slug.parse(request.params.id);
    const patch = z.object({ label: z.string().trim().min(1).max(100).optional(), paused: z.boolean().optional(),
      remove: z.literal(true).optional(), dailySearchLimit: z.number().int().min(1).max(20).nullable().optional() })
      .strict().parse(request.body);
    await hub.updateSettings(saved => {
      const consumers = saved.consumers ?? [];
      if (!consumers.some(row => row.id === id && !row.removedAt)) throw httpError('Consumidor inexistente', 404);
      return { ...saved, consumers: consumers.map(row => row.id !== id ? row : {
        ...row, label: patch.label ?? row.label, paused: patch.remove ? true : patch.paused ?? row.paused,
        removedAt: patch.remove ? new Date().toISOString() : undefined,
        dailySearchLimit: patch.dailySearchLimit === undefined ? row.dailySearchLimit : patch.dailySearchLimit ?? undefined,
      }) };
    });
    return { success: true };
  });
  server.put('/api/admin/consumers/:id/password', async request => {
    const id = slug.parse(request.params.id);
    const { password } = z.object({ password: z.string().min(15).max(128) }).strict().parse(request.body);
    const credentials = await accounts.hashPassword(password);
    await hub.updateSettings(saved => {
      const consumers = saved.consumers ?? [];
      if (!consumers.some(row => row.id === id && !row.removedAt)) throw httpError('Consumidor inexistente', 404);
      return { ...saved, consumers: consumers.map(row => row.id === id ? { ...row, password: credentials } : row) };
    });
    return { id, passwordSet: true };
  });
  server.post('/api/admin/consumers/:id/validation-key', async request => {
    const id = slug.parse(request.params.id);
    const apiKey = `fsh_${randomBytes(32).toString('base64url')}`;
    const expiresAt = Date.now() + 15 * 60000;
    const validationKey = { tokenHash: tokenHash(apiKey), expiresAt };
    await hub.updateSettings(saved => {
      const consumers = saved.consumers ?? [];
      const consumer = consumers.find(row => row.id === id);
      if (!consumer || consumer.paused) throw httpError('Consumidor inexistente ou pausado', 404);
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
    const metrics = await hub.getMetrics();
    const fallback = await hub.fallbackPlan({ query: '', options: { category: 'search' } });
    return {
      providers, metrics, health: await hub.healthCheck(providers), fallback,
      lastScheduledRun: discovery.runs().filter(run => run.trigger === 'scheduled')
        .reduce<{ started: string; status: string } | undefined>((latest, run) =>
          !latest || latest.started < run.started ? { started: run.started, status: run.status } : latest, undefined),
      productivity: discoveryProductivity(discovery, hub.searchHistory(), hub.managedSettings().consumers ?? [], metrics.aggregates.daily),
    };
  });
  server.get('/api/admin/fallback', async request => {
    const { category } = z.object({ category: categories.default('search') }).parse(request.query);
    const { order, effectiveOrder, skipped } = await hub.fallbackPlan({
      query: '', options: { category, ...(category === 'discovery' ? { sourceUrls: ['https://example.org/'] } : {}) },
    });
    const lastSuccess = hub.searchHistory().find(run => run.requestedProvider === 'auto' && !run.fromCache &&
      run.status === 'success' && run.provider);
    return { order, effectiveOrder, skipped, category, lastSuccess: lastSuccess &&
      { provider: lastSuccess.provider, timestamp: lastSuccess.timestamp } };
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
  server.get('/api/discovery/sources', sourceListing);
  server.get('/api/discovery/runs', async request => {
    const query = pageInput.parse(request.query);
    return page(discovery.runs(query.project).filter(row => !query.status || row.status === query.status), query);
  });
  let localSync: ReturnType<typeof usage.sync> | undefined;
  const usageTimer = options.scheduleDiscovery !== false ? setInterval(() => {
    localSync = usage.sync('local');
    void localSync.catch(() => logger.warn('Falha na coleta agendada de consumo'));
  }, 60000).unref() : undefined;
  const close = async () => {
    clearInterval(usageTimer);
    await localSync?.catch(() => undefined);
    await discovery.close();
    await hub.shutdown();
  };
  return { routes, authorize, origins, close, discovery, usage };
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
