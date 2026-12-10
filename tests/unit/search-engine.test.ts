import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SearchEngine, createSearchEngine } from '@/core/search-engine';
import { ProviderFactory } from '@/providers/factory';
import type { SearchQuery, SearchResponse, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import type { SearchProvider, ProviderConfig } from '@/providers/types';
import { resetStorage } from '@/storage';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// Make a minimal AppConfig-compatible object
function makeConfig(providers: Record<string, { enabled?: boolean; apiKey?: string }> = {}) {
  return {
    server: {
      host: '127.0.0.1',
      port: 3999,
      nodeEnv: 'test' as const,
      logLevel: 'silent' as const,
    },
    providers: Object.fromEntries(
      ['brave', 'tavily', 'exa', 'jina', 'duckduckgo', 'rss', 'atom', 'sitemap'].map(name => [
        name,
        {
          name,
          enabled: providers[name]?.enabled ?? (name === 'duckduckgo'),
          apiKey: providers[name]?.apiKey,
          priority: 1,
          timeoutMs: 5000,
          maxRetries: 0,
        },
      ])
    ),
    fallback: {
      providers: ['duckduckgo'],
      maxFallbacks: 3,
      cooldownMs: 100,
      respectRetryAfter: false,
    },
    circuitBreaker: {
      threshold: 3,
      timeoutMs: 5000,
      resetTimeoutMs: 100,
    },
    cache: { enabled: false, ttlSeconds: 60 },
    discovery: {
      userAgent: 'Test/1.0',
      respectRobotsTxt: false,
      maxConcurrent: 1,
      timeoutMs: 5000,
      maxPagesPerDomain: 5,
    },
    metrics: { enabled: false, retentionDays: 1 },
    databaseUrl: 'sqlite:./test-search-engine.db',
    quotaResetDay: 1,
  };
}

describe('SearchEngine', () => {
  let tmpDir: string;
  let engine: SearchEngine;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-engine-'));
    await resetStorage();
  });

  afterEach(async () => {
    if (engine) {
      await engine.shutdown();
    }
    await resetStorage();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('initializes without error', async () => {
    const config = makeConfig();
    config.databaseUrl = `sqlite:${path.join(tmpDir, 'test.db')}`;
    engine = new SearchEngine(config as any);
    await expect(engine.initialize()).resolves.toBeUndefined();
  });

  it('does not re-initialize on second call', async () => {
    const config = makeConfig();
    config.databaseUrl = `sqlite:${path.join(tmpDir, 'test.db')}`;
    engine = new SearchEngine(config as any);
    await engine.initialize();
    // second call should be a no-op
    await expect(engine.initialize()).resolves.toBeUndefined();
  });

  it('returns search results from a mocked provider', async () => {
    const config = makeConfig({ duckduckgo: { enabled: true } });
    config.databaseUrl = `sqlite:${path.join(tmpDir, 'test.db')}`;

    // Mock the ProviderFactory to return a fake provider
    const fakeProvider: SearchProvider = {
      name: 'duckduckgo',
      displayName: 'DuckDuckGo',
      requiresApiKey: false,
      freeTierLimits: { monthly: Infinity },
      initialize: vi.fn().mockResolvedValue(undefined),
      search: vi.fn().mockResolvedValue({
        results: [
          { id: '1', title: 'Mock Result', url: 'https://mock.example.com', snippet: 'Mock snippet', source: 'web', provider: 'duckduckgo' },
        ],
        provider: 'duckduckgo',
        query: 'test',
        tookMs: 50,
        page: 1,
        perPage: 10,
        fromCache: false,
      } as SearchResponse),
      healthCheck: vi.fn().mockResolvedValue({ provider: 'duckduckgo', healthy: true, lastCheck: new Date(), consecutiveFailures: 0, circuitOpen: false } as ProviderHealthStatus),
      getQuotaStatus: vi.fn().mockResolvedValue({ provider: 'duckduckgo', used: 0, limit: Infinity, remaining: Infinity, resetAt: new Date(), isExhausted: false } as ProviderQuotaStatus),
      validateConfig: vi.fn().mockReturnValue(true),
      getConfig: vi.fn().mockReturnValue(config.providers.duckduckgo as ProviderConfig),
      updateConfig: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(fakeProvider);

    engine = new SearchEngine(config as any);
    await engine.initialize();

    const response = await engine.search({ query: 'test query' });
    expect(response.results.length).toBeGreaterThan(0);
    expect(response.results[0].title).toBe('Mock Result');
    expect(response.query).toBe('test query');
    expect(response.tookMs).toBeGreaterThanOrEqual(0);
  });

  it('throws when all providers fail', async () => {
    const config = makeConfig({ duckduckgo: { enabled: true } });
    config.databaseUrl = `sqlite:${path.join(tmpDir, 'test.db')}`;

    const failingProvider: SearchProvider = {
      name: 'duckduckgo',
      displayName: 'DuckDuckGo',
      requiresApiKey: false,
      freeTierLimits: {},
      initialize: vi.fn().mockResolvedValue(undefined),
      search: vi.fn().mockRejectedValue(new Error('Network error')),
      healthCheck: vi.fn().mockResolvedValue({ provider: 'duckduckgo', healthy: false, lastCheck: new Date(), consecutiveFailures: 1, circuitOpen: false }),
      getQuotaStatus: vi.fn().mockResolvedValue({ provider: 'duckduckgo', used: 0, limit: Infinity, remaining: Infinity, resetAt: new Date(), isExhausted: false }),
      validateConfig: vi.fn().mockReturnValue(true),
      getConfig: vi.fn().mockReturnValue(config.providers.duckduckgo as ProviderConfig),
      updateConfig: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(failingProvider);

    engine = new SearchEngine(config as any);
    await engine.initialize();

    await expect(engine.search({ query: 'fail query' })).rejects.toThrow();
  });

  it('reports provider status', async () => {
    const config = makeConfig({ duckduckgo: { enabled: true } });
    config.databaseUrl = `sqlite:${path.join(tmpDir, 'test.db')}`;

    const mockProvider: SearchProvider = {
      name: 'duckduckgo',
      displayName: 'DuckDuckGo',
      requiresApiKey: false,
      freeTierLimits: {},
      initialize: vi.fn().mockResolvedValue(undefined),
      search: vi.fn(),
      healthCheck: vi.fn().mockResolvedValue({ provider: 'duckduckgo', healthy: true, lastCheck: new Date(), consecutiveFailures: 0, circuitOpen: false }),
      getQuotaStatus: vi.fn().mockResolvedValue({ provider: 'duckduckgo', used: 10, limit: 2000, remaining: 1990, resetAt: new Date(), isExhausted: false }),
      validateConfig: vi.fn().mockReturnValue(true),
      getConfig: vi.fn().mockReturnValue(config.providers.duckduckgo as ProviderConfig),
      updateConfig: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(mockProvider);

    engine = new SearchEngine(config as any);
    await engine.initialize();

    const statuses = await engine.getProvidersStatus();
    expect(statuses.length).toBeGreaterThan(0);
    const ddgStatus = statuses.find(s => s.name === 'duckduckgo');
    expect(ddgStatus).toBeDefined();
    expect(ddgStatus!.enabled).toBe(true);
  });

  it('healthCheck returns overall status', async () => {
    const config = makeConfig({ duckduckgo: { enabled: true } });
    config.databaseUrl = `sqlite:${path.join(tmpDir, 'test.db')}`;

    const mockProvider: SearchProvider = {
      name: 'duckduckgo',
      displayName: 'DuckDuckGo',
      requiresApiKey: false,
      freeTierLimits: {},
      initialize: vi.fn().mockResolvedValue(undefined),
      search: vi.fn(),
      healthCheck: vi.fn().mockResolvedValue({ provider: 'duckduckgo', healthy: true, lastCheck: new Date(), consecutiveFailures: 0, circuitOpen: false }),
      getQuotaStatus: vi.fn().mockResolvedValue({ provider: 'duckduckgo', used: 0, limit: Infinity, remaining: Infinity, resetAt: new Date(), isExhausted: false }),
      validateConfig: vi.fn().mockReturnValue(true),
      getConfig: vi.fn().mockReturnValue(config.providers.duckduckgo as ProviderConfig),
      updateConfig: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };

    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(mockProvider);

    engine = new SearchEngine(config as any);
    await engine.initialize();

    const health = await engine.healthCheck();
    expect(['healthy', 'degraded', 'unhealthy']).toContain(health.status);
    expect(health.timestamp).toBeInstanceOf(Date);
  });
});
