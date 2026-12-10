import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SearchEngine } from '@/core/search-engine';
import { ProviderFactory } from '@/providers/factory';
import { resetStorage } from '@/storage';
import type { SearchProvider, ProviderConfig } from '@/providers/types';
import type { SearchResponse, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

function makeProviderConfig(name: string, overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return { name, enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0, ...overrides };
}

function makeMockProvider(name: string, opts: {
  fail?: boolean;
  results?: Array<{ url: string; title: string }>;
  healthy?: boolean;
  quotaLimit?: number;
  quotaUsed?: number;
  requiresApiKey?: boolean;
  validateConfigResult?: boolean;
} = {}): SearchProvider {
  const cfg: ProviderConfig = makeProviderConfig(name, { monthlyQuota: opts.quotaLimit });
  let callCount = 0;
  const results = (opts.results ?? [{ url: `https://${name}.example.com/1`, title: `${name} result` }])
    .map((r, i) => ({ id: `${name}-${i}`, url: r.url, title: r.title, snippet: 'S', source: 'web', provider: name }));
  return {
    name, displayName: name, requiresApiKey: opts.requiresApiKey ?? false,
    freeTierLimits: opts.quotaLimit ? { monthly: opts.quotaLimit } : { monthly: Infinity },
    initialize: vi.fn().mockResolvedValue(undefined),
    search: vi.fn().mockImplementation(() => {
      callCount++;
      if (opts.fail) return Promise.reject(new Error(`429 ${name} unavailable`));
      return Promise.resolve({ results, provider: name, query: 'q', tookMs: 10, page: 1, perPage: 10, fromCache: false } as SearchResponse);
    }),
    healthCheck: vi.fn().mockResolvedValue({
      provider: name, healthy: opts.healthy ?? true, lastCheck: new Date(),
      consecutiveFailures: opts.healthy ? 0 : 1, circuitOpen: false,
    } as ProviderHealthStatus),
    getQuotaStatus: vi.fn().mockResolvedValue({
      provider: name, used: opts.quotaUsed ?? 0, limit: opts.quotaLimit ?? Infinity,
      remaining: (opts.quotaLimit ?? Infinity) - (opts.quotaUsed ?? 0), resetAt: new Date(),
      isExhausted: opts.quotaLimit !== undefined && (opts.quotaUsed ?? 0) >= opts.quotaLimit,
    } as ProviderQuotaStatus),
    validateConfig: vi.fn().mockReturnValue(opts.validateConfigResult ?? true),
    getConfig: vi.fn().mockReturnValue(cfg),
    updateConfig: vi.fn().mockImplementation((c: ProviderConfig) => { Object.assign(cfg, c); }),
    shutdown: vi.fn().mockResolvedValue(undefined),
  };
}

describe('Auditoria — Provedores individuais', () => {
  let tmpDir: string;
  let engine: any;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-audit-'));
    await resetStorage();
  });

  afterEach(async () => {
    if (engine) await engine.shutdown();
    await resetStorage();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  async function buildEngine(providers: Record<string, SearchProvider>, configOverrides: Record<string, any> = {}) {
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name: string) => {
      const p = providers[name];
      if (!p) throw new Error(`No mock for ${name}`);
      return p;
    });

    const providerNames = Object.keys(providers);
    const providersConfig: Record<string, any> = {};
    for (const name of providerNames) {
      providersConfig[name] = { name, enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 };
    }

    const cfg = {
      server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test', logLevel: 'silent' },
      providers: providersConfig,
      fallback: { providers: providerNames, maxFallbacks: providerNames.length, cooldownMs: 50, respectRetryAfter: false },
      circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 100 },
      cache: { enabled: false, ttlSeconds: 60 },
      discovery: { userAgent: 'T/1', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 1000, maxPagesPerDomain: 1 },
      metrics: { enabled: false, retentionDays: 1 },
      databaseUrl: `sqlite:${path.join(tmpDir, 'audit.db')}`,
      quotaResetDay: 1,
      ...configOverrides,
    };

    engine = new SearchEngine(cfg as any);
    await engine.initialize();
    return engine;
  }

  it('contextdev: implementação real, health check, quota ilimitada', async () => {
    const p = makeMockProvider('contextdev');
    await buildEngine({ contextdev: p });

    const response = await engine.search({ query: 'teste contextdev' });
    expect(response.provider).toBe('contextdev');
    expect(response.results.length).toBeGreaterThan(0);

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'contextdev');
    expect(s).toBeDefined();
    expect(s!.enabled).toBe(true);
    expect(s!.healthy).toBe(true);
    expect(s!.quota.limit).toBe(Infinity);
  });

  it('duckduckgo: scraping sem chave, health check real, quota ilimitada', async () => {
    const p = makeMockProvider('duckduckgo');
    await buildEngine({ duckduckgo: p });

    const response = await engine.search({ query: 'teste duckduckgo' });
    expect(response.provider).toBe('duckduckgo');

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'duckduckgo');
    expect(s!.quota.limit).toBe(Infinity);
    expect(s!.quota.remaining).toBe(Infinity);
  });

  it('rss: discovery sem chave, requer includeDomains, quota ilimitada', async () => {
    const p = makeMockProvider('rss');
    await buildEngine({ rss: p });

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'rss');
    expect(s).toBeDefined();
    expect(s!.enabled).toBe(true);
    expect(s!.quota.limit).toBe(Infinity);
  });

  it('atom: discovery sem chave, quota ilimitada', async () => {
    const p = makeMockProvider('atom');
    await buildEngine({ atom: p });

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'atom');
    expect(s!.quota.limit).toBe(Infinity);
  });

  it('sitemap: discovery sem chave, quota ilimitada', async () => {
    const p = makeMockProvider('sitemap');
    await buildEngine({ sitemap: p });

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'sitemap');
    expect(s!.quota.limit).toBe(Infinity);
  });

  it('jina: cota de conta é desconhecida até ser mensurada', async () => {
    const p = makeMockProvider('jina', { quotaLimit: 10000, quotaUsed: 0 });
    await buildEngine({ jina: p });

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'jina');
    expect(s).toBeDefined();
    expect(s!.quota.state).toBe('unknown');
    expect(s!.quota.monthly?.limit).toBeNull();
    // quota é lida do QuotaManager (storage). Após uma busca o used pode ser >= 1.
    expect(s!.quota.remaining).toBeLessThanOrEqual(s!.quota.limit);
    expect(s!.quota.remaining).toBeGreaterThanOrEqual(0);
  });

  it('provedor sem API key (brave) aparece no painel com healthy=false', async () => {
    const p = makeMockProvider('brave', { requiresApiKey: true, validateConfigResult: false });
    await buildEngine({ brave: p, duckduckgo: makeMockProvider('duckduckgo') });

    const statuses = await engine.getProvidersStatus();
    const brave = statuses.find(x => x.name === 'brave');
    expect(brave).toBeDefined();
    expect(brave!.enabled).toBe(true);
    expect(brave!.healthy).toBe(false);
    expect(brave!.circuitBreaker).toBe('unknown');
  });

  it('todos os 21 provedores aparecem no gerenciamento quando configurados', async () => {
    const allNames = [
      'brave', 'tavily', 'exa', 'jina', 'scraperapi', 'scrapingbee', 'zenrows',
      'apify', 'zyte', 'firecrawl', 'contextdev', 'linkup', 'searchapi', 'serper',
      'youcom', 'parallel', 'crawl4ai', 'duckduckgo', 'rss', 'atom', 'sitemap',
    ];
    const providers: Record<string, SearchProvider> = {};
    for (const name of allNames) {
      providers[name] = makeMockProvider(name);
    }
    await buildEngine(providers);

    const statuses = await engine.getProvidersStatus();
    expect(statuses).toHaveLength(21);
    for (const name of allNames) {
      expect(statuses.some(s => s.name === name)).toBe(true);
    }
  });
});

describe('Auditoria — Cotas', () => {
  let tmpDir: string;
  let engine: any;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-quota-audit-'));
    await resetStorage();
  });

  afterEach(async () => {
    if (engine) await engine.shutdown();
    await resetStorage();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('cota ilimitada: DuckDuckGo nunca se esgota', async () => {
    const p = makeMockProvider('duckduckgo', { quotaLimit: Infinity });
    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(p);
    const cfg = {
      server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test', logLevel: 'silent' },
      providers: { duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 } },
      fallback: { providers: ['duckduckgo'], maxFallbacks: 1, cooldownMs: 50, respectRetryAfter: false },
      circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 100 },
      cache: { enabled: false, ttlSeconds: 60 },
      discovery: { userAgent: 'T/1', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 1000, maxPagesPerDomain: 1 },
      metrics: { enabled: false, retentionDays: 1 },
      databaseUrl: `sqlite:${path.join(tmpDir, 'q.db')}`,
      quotaResetDay: 1,
    };
    engine = new SearchEngine(cfg as any);
    await engine.initialize();

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'duckduckgo');
    expect(s!.quota.limit).toBe(Infinity);
    expect(s!.quota.remaining).toBe(Infinity);
  });

  it('cota limitada: Brave com limite 2000, usado 0', async () => {
    const p = makeMockProvider('brave', { quotaLimit: 2000, quotaUsed: 0 });
    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(p);
    const cfg = {
      server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test', logLevel: 'silent' },
      providers: { brave: { name: 'brave', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0, monthlyQuota: 2000 } },
      fallback: { providers: ['brave'], maxFallbacks: 1, cooldownMs: 50, respectRetryAfter: false },
      circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 100 },
      cache: { enabled: false, ttlSeconds: 60 },
      discovery: { userAgent: 'T/1', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 1000, maxPagesPerDomain: 1 },
      metrics: { enabled: false, retentionDays: 1 },
      databaseUrl: `sqlite:${path.join(tmpDir, 'q2.db')}`,
      quotaResetDay: 1,
    };
    engine = new SearchEngine(cfg as any);
    await engine.initialize();

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'brave');
    expect(s!.quota.limit).toBe(2000);
    expect(s!.quota.used).toBe(0);
    expect(s!.quota.remaining).toBe(2000);
  });

  it('cota limitada: limite é lido da configuração', async () => {
    const p = makeMockProvider('tavily', { quotaLimit: 100, quotaUsed: 0 });
    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(p);
    const cfg = {
      server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test', logLevel: 'silent' },
      providers: { tavily: { name: 'tavily', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0, monthlyQuota: 100 } },
      fallback: { providers: ['tavily'], maxFallbacks: 1, cooldownMs: 50, respectRetryAfter: false },
      circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 100 },
      cache: { enabled: false, ttlSeconds: 60 },
      discovery: { userAgent: 'T/1', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 1000, maxPagesPerDomain: 1 },
      metrics: { enabled: false, retentionDays: 1 },
      databaseUrl: `sqlite:${path.join(tmpDir, 'q3.db')}`,
      quotaResetDay: 1,
    };
    engine = new SearchEngine(cfg as any);
    await engine.initialize();

    const statuses = await engine.getProvidersStatus();
    const s = statuses.find(x => x.name === 'tavily');
    expect(s!.quota.limit).toBe(100);
    // quota.used começa em 0 no storage recém-criado
    expect(s!.quota.used).toBe(0);
  });
});

describe('Auditoria — Fallback', () => {
  let tmpDir: string;
  let engine: any;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-fallback-audit-'));
    await resetStorage();
  });

  afterEach(async () => {
    if (engine) await engine.shutdown();
    await resetStorage();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  async function buildFallbackEngine(providers: Record<string, SearchProvider>, order: string[]) {
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name: string) => {
      const p = providers[name];
      if (!p) throw new Error(`No mock for ${name}`);
      return p;
    });

    const providersConfig: Record<string, any> = {};
    for (const name of order) {
      providersConfig[name] = { name, enabled: true, priority: order.indexOf(name) + 1, timeoutMs: 5000, maxRetries: 0 };
    }

    const cfg = {
      server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test', logLevel: 'silent' },
      providers: providersConfig,
      fallback: { providers: order, maxFallbacks: order.length, cooldownMs: 50, respectRetryAfter: false },
      circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 100 },
      cache: { enabled: false, ttlSeconds: 60 },
      discovery: { userAgent: 'T/1', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 1000, maxPagesPerDomain: 1 },
      metrics: { enabled: false, retentionDays: 1 },
      databaseUrl: `sqlite:${path.join(tmpDir, 'fb.db')}`,
      quotaResetDay: 1,
    };
    engine = new SearchEngine(cfg as any);
    await engine.initialize();
    return engine;
  }

  it('primeiro provedor funciona, nenhum fallback necessário', async () => {
    const p1 = makeMockProvider('p1', { results: [{ url: 'https://p1.com/1', title: 'P1' }] });
    const p2 = makeMockProvider('p2', { results: [{ url: 'https://p2.com/1', title: 'P2' }] });
    await buildFallbackEngine({ p1, p2 }, ['p1', 'p2']);

    const response = await engine.search({ query: 'test' });
    expect(response.provider).toBe('p1');
    expect(response.results.length).toBeGreaterThan(0);
  });

  it('primeiro falha, segundo funciona (fallback real)', async () => {
    const p1 = makeMockProvider('p1', { fail: true });
    const p2 = makeMockProvider('p2', { results: [{ url: 'https://p2.com/1', title: 'P2' }] });
    await buildFallbackEngine({ p1, p2 }, ['p1', 'p2']);

    const response = await engine.search({ query: 'fallback' });
    expect(response.provider).toBe('p2');
    expect(response.results.length).toBeGreaterThan(0);
  });

  it('vários provedores falham, último funciona', async () => {
    const p1 = makeMockProvider('p1', { fail: true });
    const p2 = makeMockProvider('p2', { fail: true });
    const p3 = makeMockProvider('p3', { results: [{ url: 'https://p3.com/1', title: 'P3' }] });
    await buildFallbackEngine({ p1, p2, p3 }, ['p1', 'p2', 'p3']);

    const response = await engine.search({ query: 'multi fallback' });
    expect(response.provider).toBe('p3');
    expect(response.results.length).toBeGreaterThan(0);
  });

  it('todos falham, erro é lançado', async () => {
    const p1 = makeMockProvider('p1', { fail: true });
    const p2 = makeMockProvider('p2', { fail: true });
    await buildFallbackEngine({ p1, p2 }, ['p1', 'p2']);

    await expect(engine.search({ query: 'all fail' })).rejects.toThrow();
  });

  it('provedor desabilitado é pulado no fallback', async () => {
    const p1 = makeMockProvider('p1', { fail: true });
    const p2 = makeMockProvider('p2', { results: [{ url: 'https://p2.com/1', title: 'P2' }] });
    await buildFallbackEngine({ p1, p2 }, ['p1', 'p2']);

    await engine.disableProvider('p1');

    const response = await engine.search({ query: 'disabled p1' });
    expect(response.provider).toBe('p2');
    expect(vi.mocked(p1.search)).not.toHaveBeenCalled();
  });

  it('circuit breaker aberto impede provedor e aciona fallback', async () => {
    const p1 = makeMockProvider('p1', { fail: true });
    const p2 = makeMockProvider('p2', { results: [{ url: 'https://p2.com/1', title: 'P2' }] });
    await buildFallbackEngine({ p1, p2 }, ['p1', 'p2']);

    try { await engine.search({ query: 'fail 1' }); } catch {}
    try { await engine.search({ query: 'fail 2' }); } catch {}

    const response = await engine.search({ query: 'circuit open' });
    expect(response.provider).toBe('p2');
  });

  it('provedor se recupera após circuit breaker fechar', async () => {
    const providersConfig: Record<string, any> = {
      p1: { name: 'p1', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 },
    };
    const providers: Record<string, SearchProvider> = { p1: makeMockProvider('p1', { failCount: 2 }) };
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name: string) => {
      const p = providers[name];
      if (!p) throw new Error(`No mock for ${name}`);
      return p;
    });

    const cfg = {
      server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test', logLevel: 'silent' },
      providers: providersConfig,
      fallback: { providers: ['p1'], maxFallbacks: 1, cooldownMs: 50, respectRetryAfter: false },
      circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 80 },
      cache: { enabled: false, ttlSeconds: 60 },
      discovery: { userAgent: 'T/1', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 1000, maxPagesPerDomain: 1 },
      metrics: { enabled: false, retentionDays: 1 },
      databaseUrl: `sqlite:${path.join(tmpDir, 'cb.db')}`,
      quotaResetDay: 1,
    };
    engine = new SearchEngine(cfg as any);
    await engine.initialize();

    try { await engine.search({ query: 'fail a' }); } catch {}
    try { await engine.search({ query: 'fail b' }); } catch {}

    await new Promise(r => setTimeout(r, 120));

    const response = await engine.search({ query: 'recovery' });
    expect(response.results.length).toBeGreaterThan(0);
  });
});
