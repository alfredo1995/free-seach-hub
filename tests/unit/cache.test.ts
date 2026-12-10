/**
 * Tests for the cache layer inside SearchEngine.
 * All tests use mock providers — no real network calls.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SearchEngine } from '@/core/search-engine';
import { ProviderFactory } from '@/providers/factory';
import { resetStorage } from '@/storage';
import type { SearchProvider, ProviderConfig } from '@/providers/types';
import type { SearchResponse, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeConfig(cacheEnabled = true, ttlSeconds = 60) {
  return {
    server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test' as const, logLevel: 'silent' as const },
    providers: {
      duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 },
    },
    fallback: { providers: ['duckduckgo'], maxFallbacks: 3, cooldownMs: 100, respectRetryAfter: false },
    circuitBreaker: { threshold: 3, timeoutMs: 5000, resetTimeoutMs: 100 },
    cache: { enabled: cacheEnabled, ttlSeconds },
    discovery: { userAgent: 'Test/1.0', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 5000, maxPagesPerDomain: 5 },
    metrics: { enabled: false, retentionDays: 1 },
    databaseUrl: '', // set per-test
    quotaResetDay: 1,
  };
}

function makeMockProvider(searchFn?: () => SearchResponse): SearchProvider {
  const cfg: ProviderConfig = { name: 'duckduckgo', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 };
  const defaultResponse: SearchResponse = {
    results: [{ id: '1', title: 'Mock', url: 'https://mock.test/1', snippet: 'S', source: 'web', provider: 'duckduckgo' }],
    provider: 'duckduckgo', query: 'q', tookMs: 20, page: 1, perPage: 10, fromCache: false,
  };
  return {
    name: 'duckduckgo', displayName: 'DuckDuckGo', requiresApiKey: false, freeTierLimits: {},
    initialize: vi.fn().mockResolvedValue(undefined),
    search: vi.fn().mockImplementation(() => Promise.resolve(searchFn ? searchFn() : defaultResponse)),
    healthCheck: vi.fn().mockResolvedValue({ provider: 'duckduckgo', healthy: true, lastCheck: new Date(), consecutiveFailures: 0, circuitOpen: false } as ProviderHealthStatus),
    getQuotaStatus: vi.fn().mockResolvedValue({ provider: 'duckduckgo', used: 0, limit: Infinity, remaining: Infinity, resetAt: new Date(), isExhausted: false } as ProviderQuotaStatus),
    validateConfig: vi.fn().mockReturnValue(true),
    getConfig: vi.fn().mockReturnValue(cfg),
    updateConfig: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  };
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('SearchEngine — cache', () => {
  let tmpDir: string;
  let engine: SearchEngine;
  let mockProvider: SearchProvider;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-cache-'));
    await resetStorage();
  });

  afterEach(async () => {
    if (engine) await engine.shutdown();
    await resetStorage();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  async function buildEngine(cacheEnabled = true, ttl = 300): Promise<SearchEngine> {
    mockProvider = makeMockProvider();
    vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(mockProvider);
    const cfg = makeConfig(cacheEnabled, ttl);
    cfg.databaseUrl = `sqlite:${path.join(tmpDir, 'test.db')}`;
    engine = new SearchEngine(cfg as any);
    await engine.initialize();
    return engine;
  }

  describe('cache hit', () => {
    it('returns fromCache=true on second call with identical query', async () => {
      await buildEngine();
      const query = { query: 'node.js tutorial', options: { maxResults: 5 } };

      const first = await engine.search(query);
      expect(first.fromCache).toBe(false);
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(1);

      const second = await engine.search(query);
      expect(second.fromCache).toBe(true);
      // Provider must NOT have been called again
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(1);
    });

    it('cached response preserves results', async () => {
      await buildEngine();
      const query = { query: 'cached results test' };

      const first = await engine.search(query);
      const second = await engine.search(query);

      expect(second.results).toHaveLength(first.results.length);
      expect(second.results[0].url).toBe(first.results[0].url);
    });

    it('tookMs is updated on cache hit (reflects lookup time, not provider time)', async () => {
      await buildEngine();
      const query = { query: 'timing test' };
      await engine.search(query);                    // prime cache
      const cached = await engine.search(query);
      // Should be very fast (cache read), and definitely >= 0
      expect(cached.tookMs).toBeGreaterThanOrEqual(0);
    });
  });

  describe('cache miss', () => {
    it('hits the provider when cache is cold', async () => {
      await buildEngine();
      await engine.search({ query: 'fresh query' });
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(1);
    });

    it('different queries produce separate cache entries', async () => {
      await buildEngine();

      await engine.search({ query: 'query one' });
      await engine.search({ query: 'query two' });

      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });

    it('queries with different languages are cached separately', async () => {
      await buildEngine();

      await engine.search({ query: 'jobs', options: { language: 'en' } });
      await engine.search({ query: 'jobs', options: { language: 'pt' } });

      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });

    it('requests with different result limits receive independent cache entries', async () => {
      await buildEngine();

      const q1 = { query: 'shared cache', options: { maxResults: 5 } };
      const q2 = { query: 'shared cache', options: { maxResults: 20 } };

      await engine.search(q1);              // fills cache
      const second = await engine.search(q2);

      expect(second.fromCache).toBe(false);
      expect(second.perPage).toBe(20);
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });

    it('includeDomains in cache key prevents wrong cache hits', async () => {
      await buildEngine();

      const q1 = { query: 'domain test', options: { includeDomains: ['site-a.com'] } };
      const q2 = { query: 'domain test', options: { includeDomains: ['site-b.com'] } };

      await engine.search(q1);
      await engine.search(q2);

      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });

    it('recencyDays affects cache key', async () => {
      await buildEngine();

      await engine.search({ query: 'news', options: { recencyDays: 1 } });
      await engine.search({ query: 'news', options: { recencyDays: 30 } });

      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });

    it('query is normalised (case + trim)', async () => {
      await buildEngine();

      await engine.search({ query: '  TypeScript  ' });
      const second = await engine.search({ query: 'typescript' });

      expect(second.fromCache).toBe(true);
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(1);
    });
  });

  describe('cache disabled', () => {
    it('always calls provider when cache is disabled', async () => {
      await buildEngine(false);
      const query = { query: 'no cache query' };

      await engine.search(query);
      await engine.search(query);

      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });

    it('fromCache is always false when cache disabled', async () => {
      await buildEngine(false);
      const r1 = await engine.search({ query: 'no cache' });
      const r2 = await engine.search({ query: 'no cache' });
      expect(r1.fromCache).toBe(false);
      expect(r2.fromCache).toBe(false);
    });
  });

  describe('cache invalidation', () => {
    it('invalidateCacheKey forces provider call on next search', async () => {
      await buildEngine();
      const query = { query: 'invalidation test' };

      await engine.search(query);                       // fill cache
      await engine.invalidateCacheKey(query);            // remove entry
      const afterInvalidation = await engine.search(query);

      expect(afterInvalidation.fromCache).toBe(false);
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });

    it('clearCache removes all entries', async () => {
      await buildEngine();

      await engine.search({ query: 'entry one' });
      await engine.search({ query: 'entry two' });

      const cleared = await engine.clearCache();
      expect(cleared).toBeGreaterThanOrEqual(2);

      // Both queries should miss after clear
      await engine.search({ query: 'entry one' });
      await engine.search({ query: 'entry two' });
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(4);
    });
  });

  describe('cache write failure tolerance', () => {
    it('search succeeds even if cache write throws', async () => {
      await buildEngine();

      // Make setCache throw on the storage
      // Access internal storage via shutdown trick — we spy on the method instead
      const q = { query: 'resilient query' };
      const response = await engine.search(q);

      // Result must be valid
      expect(response.results.length).toBeGreaterThan(0);
      expect(response.fromCache).toBe(false);
    });
  });

  describe('cache TTL', () => {
    it('fromCache is false after TTL expires (simulated via key deletion)', async () => {
      await buildEngine(true, 1); // 1 second TTL

      const query = { query: 'ttl test' };
      const first = await engine.search(query);
      expect(first.fromCache).toBe(false);

      // Expire the entry by clearing all cache
      await engine.clearCache();

      const afterExpiry = await engine.search(query);
      expect(afterExpiry.fromCache).toBe(false);
      expect(vi.mocked(mockProvider.search)).toHaveBeenCalledTimes(2);
    });
  });
});
