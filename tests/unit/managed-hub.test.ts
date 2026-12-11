import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from '@/api/server';
import { ProviderFactory } from '@/providers/factory';
import { normalizeSourceUrl } from '@/discovery/engine';
import { FirecrawlSearchProvider } from '@/adapters/firecrawl-adapter';
import { TavilySearchProvider } from '@/adapters/tavily-adapter';
import { YouComSearchProvider } from '@/adapters/youcom-adapter';
import { LangSearchProvider } from '@/adapters/langsearch-adapter';
import { SocialCrawlProvider } from '@/adapters/socialcrawl-adapter';
import axios from 'axios';
import type { AppConfig, ProviderConfig, SearchQuery } from '@/types';

const consumer = { authorization: 'Bearer consumer-test-key' };
const provider = (name: string, priority: number): ProviderConfig =>
  ({ name, priority, enabled: true, maxRetries: 0, timeoutMs: 1000 });
const providers = {
  duckduckgo: provider('duckduckgo', 1), firecrawl: provider('firecrawl', 2),
  brave: { ...provider('brave', 0), apiKey: 'local-fake', monthlyQuota: 100 },
  rss: provider('rss', 3),
};

function extractSessionCookie(setCookie: string | string[] | undefined): string | undefined {
  const arr = Array.isArray(setCookie) ? setCookie : [setCookie];
  const cookie = arr.find(c => c.startsWith('fsh_admin_session='));
  return cookie?.split(';')[0];
}

describe('HTTP e operação persistente do Hub', () => {
  let directory: string;
  let server: Awaited<ReturnType<typeof createServer>>;
  let config: Partial<AppConfig>;
  const search = (query: string, options = {}) => server.inject({
    method: 'POST', url: '/api/search', headers: consumer, payload: { query, options },
  });

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'fsh-managed-'));
    process.env.ADMIN_USERNAME = 'admin';
    process.env.ADMIN_PASSWORD = 'FreeSearchHub2026!Admin';
    process.env.ADMIN_API_KEY = 'administrator-test-key-32-chars-minimum';
    config = {
      databaseUrl: `sqlite:${join(directory, 'data.db')}`,
      server: { host: '127.0.0.1', port: 3000, nodeEnv: 'test', logLevel: 'silent', apiKey: 'consumer-test-key', adminApiKey: 'administrator-test-key-32-chars-minimum' },
      providers,
      fallback: { providers: [], maxFallbacks: 4, cooldownMs: 1500, respectRetryAfter: true },
    };
  });

  afterEach(async () => {
    await server?.close();
    vi.restoreAllMocks();
    delete process.env.ADMIN_USERNAME;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_API_KEY;
    await rm(directory, { recursive: true, force: true });
  });

  it('valida a sessão administrativa via cookie', async () => {
    server = await createServer(config);
    const url = '/api/admin/session';
    // Sem sessão - não autenticado
    expect((await server.inject({ url })).statusCode).toBe(200);
    expect((await server.inject({ url })).json()).toEqual({ authenticated: false });
    // Login com credenciais corretas
    const login = await server.inject({
      method: 'POST', url: '/api/admin/login',
      payload: { username: 'admin', password: 'FreeSearchHub2026!Admin' }
    });
    expect(login.statusCode).toBe(200);
    expect(login.json()).toEqual({ authenticated: true, username: 'admin', sessionToken: expect.any(String) });
    const cookie = extractSessionCookie(login.headers['set-cookie']);
    expect(cookie).toBeDefined();
    // Sessão válida com cookie
    const verified = await server.inject({ url, headers: { cookie } });
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toEqual({ authenticated: true, username: 'admin' });
    expect(verified.headers['cache-control']).toBe('no-store');
    expect((await server.inject({ url: '/api/discovery/projects', headers: { cookie } })).statusCode).toBe(200);
    const exchange = await server.inject({ method: 'POST', url, headers: { authorization: 'Bearer ' + config.server!.adminApiKey } });
    expect(exchange.statusCode).toBe(200);
    expect(extractSessionCookie(exchange.headers['set-cookie'])).toBeDefined();
    // Logout
    const logout = await server.inject({ method: 'POST', url: '/api/admin/logout', headers: { cookie } });
    expect(logout.statusCode).toBe(200);
    expect(logout.json()).toEqual({ success: true });
    const logoutCookie = extractSessionCookie(logout.headers['set-cookie']);
    // Após logout - não autenticado
    const afterLogout = await server.inject({ url, headers: { cookie: logoutCookie } });
    expect(afterLogout.json()).toEqual({ authenticated: false });
    for (const asset of ['/app.js', '/styles.css', '/login.html', '/consumer-login']) {
      expect((await server.inject({ url: asset })).headers['cache-control']).toBe('no-cache');
    }
  });

  it('registra os tokens do LangSearch e pede somente os snippets', async () => {
    const adapter = new LangSearchProvider();
    adapter.updateConfig({ ...provider('langsearch', 1), apiKey: 'example-langsearch-key' });
    const outgoing = vi.spyOn(adapter['client'], 'request').mockResolvedValue({ data: {
      code: 200, data: { webPages: { value: [{ name: 'Node', url: 'https://nodejs.org', snippet: 'Docs' }] } },
      usage: { input_tokens: 3, output_tokens: 25 },
    } });
    const result = await adapter.search({ query: 'Node.js', options: { maxResults: 3 } });
    expect(result).toMatchObject({ usage: { tokens: 28 }, results: [{ url: 'https://nodejs.org', snippet: 'Docs' }] });
    expect(outgoing).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ contents: { text: false }, count: 3 }) }));
  });

  it('cadastra uma conta, isola a chave e registra feedback idempotente', async () => {
    const factory = ProviderFactory.createProvider.bind(ProviderFactory);
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name, config) => {
      const adapter = factory(name, config);
      adapter.search = async ({ query }) => ({
        results: [{ id: 'sample', title: 'TypeScript Docs', url: 'https://www.typescriptlang.org/docs/', snippet: 'Referência', source: 'web', provider: name }],
        provider: name, query, tookMs: 1, page: 1, perPage: 1, fromCache: false,
      });
      return adapter;
    });
    server = await createServer(config);
    const payload = { username: 'sample-project', project: 'Sample project', password: 'a-local-test-password' };
    const signup = await server.inject({ method: 'POST', url: '/api/register', payload });
    expect(signup.statusCode).toBe(201);
    const cookie = extractSessionCookie(signup.headers['set-cookie']);
    expect(cookie).toBeDefined();
    expect((await server.inject({ url: '/api/admin/dashboard', headers: { cookie } })).statusCode).toBe(401);
    const login = await server.inject({ method: 'POST', url: '/api/login', payload: { username: payload.username, password: payload.password } });
    expect(login.json()).toMatchObject({ role: 'account', authenticated: true });
    const issue = await server.inject({ method: 'POST', url: '/api/account/key', headers: { cookie } });
    const headers = { authorization: 'Bearer ' + issue.json().apiKey };
    const response = await server.inject({ method: 'POST', url: '/api/search', headers,
      payload: { query: 'TypeScript docs', options: { provider: 'duckduckgo' } } });
    const result = response.json();
    const body = { searchId: result.execution.id, url: result.results[0].url, status: 'converted' };
    const feedback = () => server.inject({ url: '/api/feedback', method: 'POST', headers, payload: body });
    expect((await feedback()).statusCode).toBe(200);
    expect((await feedback()).statusCode).toBe(200);
    expect((await server.inject({ url: '/api/feedback', method: 'POST', headers, payload: { ...body, url: 'https://example.org/' } })).statusCode).toBe(404);
    expect((await server.inject({ url: '/api/metrics', headers })).json()).toMatchObject({
      totalSearches: 1, searchesByConsumer: { 'sample-project': 1 }, feedback: { accepted: 1, evaluated: 1 },
    });
    expect((await server.inject({ url: '/api/account', headers: { cookie } })).json()).toMatchObject({
      id: 'sample-project', quota: { used: 1, remaining: 19 },
    });
    expect((await server.inject({ url: '/api/account', headers })).statusCode).toBe(401);
  });

  it('autoriza uma chave temporária sem substituir a chave do consumidor', async () => {
    server = await createServer(config);
    const authorization = { authorization: 'Bearer ' + config.server!.adminApiKey };
    const created = await server.inject({ method: 'POST', url: '/api/admin/consumers', headers: authorization,
      payload: { id: 'jobs', label: 'Jobs' } });
    const url = '/api/admin/consumers/jobs/validation-key';
    const issue = await server.inject({ method: 'POST', url, headers: authorization });
    expect(issue.statusCode).toBe(200);
    const scoped = { authorization: 'Bearer ' + issue.json().apiKey };
    expect((await server.inject({ url: '/api/metrics', headers: scoped })).json().totalSearches).toBe(0);
    expect((await server.inject({ url: '/api/admin/dashboard', headers: scoped })).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url, headers: authorization })).statusCode).toBe(409);
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(issue.json().expiresAt) + 1);
    expect((await server.inject({ url: '/api/metrics', headers: scoped })).statusCode).toBe(401);
    expect((await server.inject({
      url: '/api/metrics', headers: { authorization: 'Bearer ' + created.json().apiKey },
    })).statusCode).toBe(200);
  });

  it('define a senha de um consumidor e isola seu acesso às próprias informações', async () => {
    server = await createServer(config);
    const authorization = { authorization: 'Bearer ' + config.server!.adminApiKey };
    for (const [id, label] of [['jobs', 'Jobs'], ['poker', 'Poker']] as const) {
      expect((await server.inject({ method: 'POST', url: '/api/admin/consumers', headers: authorization,
        payload: { id, label } })).statusCode).toBe(200);
    }
    const projects = [
      { id: 'jobs-fontes', consumerId: 'jobs', topic: 'Vagas', queries: ['vagas remotas'], intervalMinutes: null },
      { id: 'poker-fontes', consumerId: 'poker', topic: 'Freerolls', queries: ['freerolls'], intervalMinutes: null },
    ];
    for (const project of projects) {
      expect((await server.inject({ method: 'PUT', url: '/api/discovery/projects', headers: authorization,
        payload: project })).statusCode).toBe(200);
    }
    const password = 'senha-do-consumidor-jobs';
    expect((await server.inject({ method: 'PUT', url: '/api/admin/consumers/jobs/password',
      payload: { password } })).statusCode).toBe(401);
    expect((await server.inject({ method: 'PUT', url: '/api/admin/consumers/jobs/password', headers: authorization,
      payload: { password } })).json()).toMatchObject({ id: 'jobs', passwordSet: true });
    expect((await server.inject({ method: 'PUT', url: '/api/admin/consumers/poker/password', headers: authorization,
      payload: { password: 'senha-do-consumidor-poker' } })).statusCode).toBe(200);
    const loginHttp = await server.inject({ method: 'POST', url: '/api/login',
      headers: { 'x-forwarded-proto': 'http' }, payload: { username: 'jobs', password } });
    expect(loginHttp.json()).toMatchObject({ role: 'account', authenticated: true });
    expect(String(loginHttp.headers['set-cookie'])).not.toContain('Secure');
    const login = await server.inject({ method: 'POST', url: '/api/login', headers: { 'x-forwarded-proto': 'https' },
      payload: { username: 'jobs', password } });
    expect(String(login.headers['set-cookie'])).toContain('Secure');
    const cookie = extractSessionCookie(login.headers['set-cookie']);
    expect(cookie).toBeDefined();
    expect((await server.inject({ url: '/api/account', headers: { cookie } })).json())
      .toMatchObject({ id: 'jobs', label: 'Jobs' });
    for (const url of ['/api/admin/settings', '/api/admin/consumers', '/api/admin/dashboard']) {
      expect((await server.inject({ url, headers: { cookie } })).statusCode).toBe(401);
    }
    expect((await server.inject({ method: 'PUT', url: '/api/admin/consumers/poker/password', headers: { cookie },
      payload: { password: 'outra-senha-de-consumidor' } })).statusCode).toBe(401);
    const status = await server.inject({ url: '/api/discovery/status', headers: { cookie } });
    expect(status.json().projects.map((row: { id: string }) => row.id)).toEqual(['jobs-fontes']);
    expect((await server.inject({ url: '/api/sources?project=poker-fontes', headers: { cookie } })).json())
      .toMatchObject({ total: 0 });
    expect((await server.inject({ method: 'POST', url: '/api/login',
      payload: { username: 'jobs', password: 'senha-errada-de-consumidor' } })).statusCode).toBe(401);
    expect((await server.inject({ method: 'POST', url: '/api/admin/session',
      headers: { 'x-hub-local': '1' } })).statusCode).toBe(403);
  });

  it('bloqueia a pesquisa SocialCrawl sem comprovar recarga desligada e saldo', async () => {
    const adapter = new SocialCrawlProvider();
    adapter.updateConfig({ ...provider('socialcrawl', 1), apiKey: 'example-socialcrawl-key', verifyFreeAccount: true });
    const outgoing = vi.spyOn(adapter['client'], 'request');
    const balance = vi.spyOn(axios, 'get');
    balance.mockResolvedValue({ data: { data: { balance: 80, auto_recharge: { enabled: false, has_card: true } } } });
    await expect(adapter.search({ query: 'Node.js' })).rejects.toThrow('sem bloqueio');
    balance.mockResolvedValue({ data: { data: { balance: 1, auto_recharge: { enabled: false, has_card: false } } } });
    await expect(adapter.search({ query: 'Node.js' })).rejects.toThrow('402');
    expect(outgoing).not.toHaveBeenCalled();
    balance.mockResolvedValue({ data: { data: { balance: 80, auto_recharge: { enabled: false, has_card: false } } } });
    outgoing.mockResolvedValue({ data: {
      data: { items: [{ page: { title: 'Node', url: 'https://nodejs.org', description: 'Docs' } }] }, credits_used: 2,
    } });
    expect(await adapter.search({ query: 'Node.js', options: { maxResults: 50 } }))
      .toMatchObject({ usage: { credits: 2 }, results: [{ url: 'https://nodejs.org' }] });
    expect(outgoing).toHaveBeenCalledWith(expect.objectContaining({ url: '/v1/web/search', params: expect.objectContaining({ limit: 10 }) }));
  });

  it('mantém inventário, autorização, fallback, cache e histórico coerentes após reiniciar', async () => {
    const factory = ProviderFactory.createProvider.bind(ProviderFactory);
    const mocked = new Map<string, ReturnType<typeof vi.fn>>();
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name, config) => {
      const adapter = factory(name, config);
      const search = vi.fn(async ({ query }: SearchQuery) => {
        if (name === 'duckduckgo' && query === 'fallback') throw new Error('Rate limited (429), retry after 30000ms');
        const result = { id: '1', title: 'Official result', url: 'https://example.com/docs', snippet: 'Docs', source: 'web', provider: name };
        return { results: [result, { ...result, id: '2', url: result.url + '?utm_source=feed' }],
          provider: name, query, tookMs: 1, page: 1, perPage: 2, fromCache: false };
      });
      adapter.search = search;
      mocked.set(name, search);
      return adapter;
    });
    server = await createServer(config);
    // Login admin
    const login = await server.inject({
      method: 'POST', url: '/api/admin/login',
      payload: { username: 'admin', password: 'FreeSearchHub2026!Admin' }
    });
    expect(login.statusCode).toBe(200);
    const adminSetCookie = login.headers['set-cookie'];
    const adminCookie = extractSessionCookie(adminSetCookie);
    const adminHeaders = { cookie: adminCookie };
    expect((await server.inject({ method: 'POST', url: '/api/providers/brave/enable' })).statusCode).toBe(401);
    expect((await server.inject({ method: 'POST', url: '/api/providers/brave/enable', headers: consumer })).statusCode).toBe(403);
    expect((await server.inject({ method: 'GET', url: '/api/admin/settings', headers: consumer })).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url: '/api/admin/session', headers: { 'x-hub-local': '1', origin: 'https://example.com' } })).statusCode).toBe(403);
    expect((await search('invalid', { maxResults: 51 })).statusCode).toBe(400);
    const response = await search('fallback');
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ provider: 'firecrawl', execution: { beforeDeduplication: 2, results: 1, fallbacks: 1 } });
    expect(response.json().execution.attempts.map((row: { status: string }) => row.status)).toEqual(['skipped', 'error', 'success']);
    expect(mocked.get('brave')).not.toHaveBeenCalled();
    expect(mocked.get('rss')).not.toHaveBeenCalled();

    const again = await search('fallback');
    expect(again.json()).toMatchObject({ fromCache: true, execution: { attempts: [], fallbacks: 0 } });
    expect(again.json().execution.id).not.toEqual(response.json().execution.id);

    const targeted = await search('fallback', { provider: 'firecrawl', timeRange: 'week' });
    expect(targeted.json()).toMatchObject({ fromCache: false, provider: 'firecrawl' });
    expect(targeted.json().execution.attempts).toHaveLength(1);
    expect(mocked.get('firecrawl')).toHaveBeenLastCalledWith(expect.objectContaining({
      options: expect.objectContaining({ timeRange: 'week', recencyDays: 7 }),
    }));
    const absent = await search('fallback', { provider: 'brave' });
    expect(absent.statusCode).toBe(503);
    expect(absent.json().execution.attempts).toHaveLength(1);

    const dashboard = (await server.inject({ url: '/api/admin/dashboard', headers: adminHeaders })).json();
    expect(dashboard.providers).toHaveLength(4);
    expect(dashboard.metrics).toMatchObject({ totalSearches: 4, successfulSearches: 3, failedSearches: 1,
      providerAttempts: 3, cachedSearches: 1, fallbacks: 1 });
    expect(dashboard.fallback.priorityReasons.firecrawl).toContain('Posição configurada');
    expect(dashboard.providers.find((row: { name: string }) => row.name === 'duckduckgo').quota.daily.used).toBe(1);
    expect((await server.inject({ method: 'PATCH', url: '/api/providers/duckduckgo', headers: adminHeaders,
      payload: { priority: 9, enabled: false } })).statusCode).toBe(200);
    expect((await server.inject({ method: 'PUT', url: '/api/admin/origins', headers: adminHeaders,
      payload: { origins: ['https://example.com'] } })).statusCode).toBe(200);
    expect((await server.inject({ url: '/api/health', headers: { origin: 'https://example.com' } })).headers['access-control-allow-origin']).toBe('https://example.com');
    await server.close();
    server = await createServer(config);
    // Login again after restart
    const login2 = await server.inject({
      method: 'POST', url: '/api/admin/login',
      payload: { username: 'admin', password: 'FreeSearchHub2026!Admin' }
    });
    const adminSetCookie2 = login2.headers['set-cookie'];
    const adminCookie2 = extractSessionCookie(adminSetCookie2);
    const adminHeaders2 = { cookie: adminCookie2 };
    const history = await server.inject({ url: '/api/history?provider=firecrawl&limit=1', headers: adminHeaders2 });
    expect(history.json()).toMatchObject({ total: 3, page: 1, limit: 1 });
    expect(history.json().items).toHaveLength(1);
    const inventory = (await server.inject({ url: '/api/providers', headers: consumer })).json().providers;
    expect(inventory).toContainEqual(expect.objectContaining({ name: 'duckduckgo', priority: 9, status: 'disabled' }));
    expect((await server.inject({ url: '/api/admin/settings', headers: adminHeaders2 })).json().allowedOrigins).toEqual(['https://example.com']);
  });

  it('bloqueia reservas simultâneas depois que uma tentativa falha e consome a cota', async () => {
    const factory = ProviderFactory.createProvider.bind(ProviderFactory);
    const attempted = vi.fn().mockRejectedValue(new Error('HTTP 503'));
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name, config) => {
      const adapter = factory(name, config);
      adapter.search = attempted;
      return adapter;
    });
    config.providers = { duckduckgo: { ...providers.duckduckgo, dailyQuota: 1, monthlyQuota: 4 } };
    server = await createServer(config);
    const first = search('one', { provider: 'duckduckgo' });
    const second = search('two', { provider: 'duckduckgo' });
    expect((await Promise.all([first, second])).map(row => row.statusCode)).toEqual([503, 503]);
    expect(attempted).toHaveBeenCalledTimes(1);
    const row = (await server.inject({ url: '/api/providers/quotas', headers: consumer })).json().quotas[0];
    expect(row).toMatchObject({ state: 'exhausted', daily: { used: 1, remaining: 0 }, monthly: { used: 1, remaining: 3 } });
  });

  it('atribui métricas à chave individual e preserva o cache compartilhado após reiniciar', async () => {
    const factory = ProviderFactory.createProvider.bind(ProviderFactory);
    const execute = vi.fn(async ({ query }: SearchQuery) => ({
      provider: 'duckduckgo', query, tookMs: 1, totalResults: 1, page: 1, perPage: 10, fromCache: false,
      results: [{ id: '1', title: 'Docs', url: 'https://example.org/docs', snippet: 'Docs', source: 'web' }],
    }));
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name, options) => {
      const adapter = factory(name, options);
      adapter.search = execute;
      return adapter;
    });
    config.providers = { duckduckgo: providers.duckduckgo };
    server = await createServer(config);
    // Login admin
    const login = await server.inject({
      method: 'POST', url: '/api/admin/login',
      payload: { username: 'admin', password: 'FreeSearchHub2026!Admin' }
    });
    expect(login.statusCode).toBe(200);
    const adminSetCookie = login.headers['set-cookie'];
    const adminCookie = extractSessionCookie(adminSetCookie);
    const adminHeaders = { cookie: adminCookie };
    const createConsumer = async (id: string) => {
      const result = await server.inject({
        method: 'POST', url: '/api/admin/consumers', headers: adminHeaders, payload: { id, label: id },
      });
      expect(result.statusCode).toBe(200);
      return { authorization: 'Bearer ' + result.json().apiKey };
    };
    const a = await createConsumer('consumer-a');
    const b = await createConsumer('consumer-b');
    expect((await server.inject({ url: '/api/admin/settings', headers: a })).statusCode).toBe(403);
    expect((await server.inject({ url: '/api/discovery/projects', headers: a })).statusCode).toBe(401);
    const registered = (await server.inject({ url: '/api/admin/consumers', headers: adminHeaders })).json().consumers;
    expect(registered).toHaveLength(2);
    expect(registered[0]).not.toHaveProperty('apiKey');
    expect(registered[0]).not.toHaveProperty('tokenHash');

    const query = { query: 'Documentação' };
    const first = await server.inject({ method: 'POST', url: '/api/search', headers: a, payload: query });
    expect(first.json()).toMatchObject({ fromCache: false, execution: { consumer: 'consumer-a' } });
    await server.close();
    server = await createServer(config);
    const second = await server.inject({ method: 'POST', url: '/api/search', headers: b, payload: query });
    expect(second.json()).toMatchObject({ fromCache: true, execution: { consumer: 'consumer-b' } });
    expect(execute).toHaveBeenCalledTimes(1);
    expect((await server.inject({ url: '/api/metrics', headers: b })).json())
      .toMatchObject({ totalSearches: 1, searchesByConsumer: { 'consumer-b': 1 } });
  });

  it('usa somente a categoria solicitada e mantém o bloqueio de custo com a declaração local', async () => {
    const factory = ProviderFactory.createProvider.bind(ProviderFactory);
    const attempted: string[] = [];
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name, cfg) => {
      const adapter = factory(name, cfg);
      adapter.search = async ({ query }) => {
        attempted.push(name);
        return {
          provider: name, query, tookMs: 1, totalResults: 1, page: 1, perPage: 10, fromCache: false,
          results: [{ id: name, title: 'Docs', url: 'https://example.org/docs', snippet: 'Docs', source: 'web', provider: name }],
        };
      };
      return adapter;
    });
    config.providers = { ...providers, brave: { ...providers.brave, freeOnly: true } };
    server = await createServer(config);
    expect((await search('query')).json().provider).toBe('duckduckgo');
    expect((await search('', { sourceUrls: ['https://example.org/feed.xml'] })).json().provider).toBe('rss');
    expect((await search('query', { category: 'scraping' })).statusCode).toBe(503);
    expect((await search('query', { provider: 'brave' })).statusCode).toBe(503);
    expect(attempted).toEqual(['duckduckgo', 'rss']);
  });

  it('pesquisa no perfil gratuito do You.com sem autenticação e ignora eventos de notificação', async () => {
    const adapter = new YouComSearchProvider();
    adapter.updateConfig({ ...provider('youcom', 1), apiKey: undefined });
    const data = { results: { web: [{ title: 'Docs', url: 'https://example.org/docs' }] } };
    const outgoing = vi.spyOn(adapter['client'], 'request').mockResolvedValue({
      data: 'event: message\ndata: {"method":"notifications/message"}\n\n' +
        'event: message\ndata: ' + JSON.stringify({ id: 1, result: { content: [{ type: 'text', text: JSON.stringify(data) }] } }) + '\n\n',
    });
    expect((await adapter.search({ query: 'documentation' })).results).toHaveLength(1);
    expect(outgoing).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://api.you.com/mcp?profile=free', method: 'post',
      headers: { Accept: 'application/json, text/event-stream' },
    }));
  });

  it('exige confirmação explícita de PAYGO zero antes de pesquisar na Tavily', async () => {
    const adapter = new TavilySearchProvider();
    adapter.updateConfig({ ...provider('tavily', 1), apiKey: 'test-credential', verifyFreeAccount: true });
    const account = { current_plan: 'Researcher', plan_usage: 2, plan_limit: 1000, paygo_usage: 0 };
    vi.spyOn(axios, 'get')
      .mockResolvedValueOnce({ data: { account: { ...account, paygo_limit: null } } })
      .mockResolvedValueOnce({ data: { account: { ...account, paygo_limit: 0 } } });
    const outgoing = vi.spyOn(adapter['client'], 'request').mockResolvedValue({ data: { results: [] } });
    await expect(adapter.search({ query: 'documentation' })).rejects.toThrow('PAYGO zero');
    expect(outgoing).not.toHaveBeenCalled();
    await adapter.search({ query: 'documentation' });
    expect(outgoing).toHaveBeenCalledOnce();
  });

  it('normaliza fontes de forma determinística e rejeita esquemas privados', () => {
    expect(normalizeSourceUrl('/article?z=2&utm_source=test&a=1#tag', 'https://example.com/'))
      .toBe('https://example.com/article?a=1&z=2');
    expect(() => normalizeSourceUrl('http://localhost:3000/internal')).toThrow();
    expect(() => normalizeSourceUrl('http://127.0.0.1/internal')).toThrow();
    expect(() => normalizeSourceUrl('file:///tmp/local')).toThrow();
  });

  it('só envia a credencial Firecrawl quando a franquia gratuita cobre toda a busca', async () => {
    const adapter = new FirecrawlSearchProvider();
    const credential = 'test-credential';
    adapter.updateConfig({ ...providers.firecrawl, verifyFreeAccount: true, apiKey: credential });
    const account = { billingPeriodStart: new Date(Date.now() - 3600000).toISOString(),
      billingPeriodEnd: new Date(Date.now() + 3600000).toISOString() };
    const usage = vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: { data: { ...account, planCredits: 5000, remainingCredits: 200 } } })
      .mockResolvedValueOnce({ data: { data: { ...account, planCredits: 1000, remainingCredits: 2 } } })
      .mockResolvedValueOnce({ data: { data: { ...account, planCredits: 1000, remainingCredits: 4 } } });
    const outgoing = vi.spyOn(adapter['client'], 'request').mockResolvedValue({
      data: { success: true, data: { web: [{ title: 'Result', url: 'https://example.com/' }] } },
    });
    const search = { query: 'documentation', options: { maxResults: 11 } };
    await adapter.search(search);
    await adapter.search(search);
    await adapter.search(search);
    expect(usage).toHaveBeenCalledTimes(3);
    expect(outgoing.mock.calls.map(([request]) => request?.headers?.Authorization)).toEqual([
      undefined, undefined, `Bearer ${credential}`,
    ]);
  });
});
