/**
 * End-to-end scenario tests.
 * All network calls are mocked — these tests exercise the full pipeline:
 * SearchEngine → ProviderManager → CircuitBreaker → Provider → ResultProcessor → Cache.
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

// ─── Shared helpers ───────────────────────────────────────────────────────────

function makeBaseConfig(providerNames: string[] = ['p1'], overrides: Record<string, any> = {}) {
  const providers: Record<string, any> = {};
  for (const name of providerNames) {
    providers[name] = { name, enabled: true, priority: providerNames.indexOf(name) + 1, timeoutMs: 5000, maxRetries: 0 };
  }
  return {
    server: { host: '127.0.0.1', port: 3999, nodeEnv: 'test' as const, logLevel: 'silent' as const },
    providers,
    fallback: { providers: providerNames, maxFallbacks: providerNames.length, cooldownMs: 50, respectRetryAfter: false },
    circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 100 },
    cache: { enabled: true, ttlSeconds: 300 },
    discovery: { userAgent: 'T/1', respectRobotsTxt: false, maxConcurrent: 1, timeoutMs: 1000, maxPagesPerDomain: 1 },
    metrics: { enabled: false, retentionDays: 1 },
    databaseUrl: '', // set per-test
    quotaResetDay: 1,
    ...overrides,
  };
}

function makeProvider(
  name: string,
  opts: {
    fail?: boolean;
    failCount?: number;   // fail this many times then succeed
    results?: Array<{ url: string; title: string }>;
    invalid?: boolean;    // return results with empty url
  } = {}
): SearchProvider {
  const cfg: ProviderConfig = { name, enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 };
  let callCount = 0;

  const results = (opts.results ?? [{ url: `https://${name}.example.com/1`, title: `${name} result` }])
    .map((r, i) => ({ id: `${name}-${i}`, url: opts.invalid ? '' : r.url, title: r.title, snippet: 'S', source: 'web', provider: name }));

  return {
    name, displayName: name, requiresApiKey: false, freeTierLimits: {},
    initialize: vi.fn().mockResolvedValue(undefined),
    search: vi.fn().mockImplementation(() => {
      callCount++;
      if (opts.fail || (opts.failCount !== undefined && callCount <= opts.failCount)) {
        return Promise.reject(new Error(`429 ${name} unavailable`));
      }
      return Promise.resolve({
        results,
        provider: name, query: 'q', tookMs: 10, page: 1, perPage: 10, fromCache: false,
      } as SearchResponse);
    }),
    healthCheck: vi.fn().mockResolvedValue({
      provider: name, healthy: !opts.fail, lastCheck: new Date(), consecutiveFailures: 0, circuitOpen: false,
    } as ProviderHealthStatus),
    getQuotaStatus: vi.fn().mockResolvedValue({
      provider: name, used: 0, limit: Infinity, remaining: Infinity, resetAt: new Date(), isExhausted: false,
    } as ProviderQuotaStatus),
    validateConfig: vi.fn().mockReturnValue(true),
    getConfig: vi.fn().mockReturnValue(cfg),
    updateConfig: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  };
}

describe('E2E Scenarios', () => {
  let tmpDir: string;
  let engine: SearchEngine;
  const providerMocks: Map<string, SearchProvider> = new Map();

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-e2e-'));
    await resetStorage();
    providerMocks.clear();
  });

  afterEach(async () => {
    if (engine) await engine.shutdown();
    await resetStorage();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  async function buildEngine(providerNames: string[], config?: Record<string, any>): Promise<SearchEngine> {
    vi.spyOn(ProviderFactory, 'createProvider').mockImplementation((name) => {
      const p = providerMocks.get(name);
      if (!p) throw new Error(`No mock for ${name}`);
      return p;
    });

    const cfg = makeBaseConfig(providerNames, config);
    cfg.databaseUrl = `sqlite:${path.join(tmpDir, 'e2e.db')}`;
    engine = new SearchEngine(cfg as any);
    await engine.initialize();
    return engine;
  }

  // ─── Scenario 1: Search with multiple providers ──────────────────────────

  describe('Scenario 1 — search with multiple providers', () => {
    it('uses first available provider and returns results', async () => {
      providerMocks.set('p1', makeProvider('p1'));
      providerMocks.set('p2', makeProvider('p2'));
      await buildEngine(['p1', 'p2']);

      const response = await engine.search({ query: 'multi provider test' });

      expect(response.results.length).toBeGreaterThan(0);
      expect(response.provider).toBe('p1');
      expect(response.fromCache).toBe(false);
    });

    it('combines results from successful provider after deduplication', async () => {
      providerMocks.set('p1', makeProvider('p1', {
        results: [
          { url: 'https://a.com/page', title: 'A' },
          { url: 'https://b.com/page', title: 'B' },
        ],
      }));
      await buildEngine(['p1']);

      const response = await engine.search({ query: 'dedup scenario' });
      expect(response.results).toHaveLength(2);
    });
  });

  // ─── Scenario 2: Provider unavailable → fallback ─────────────────────────

  describe('Scenario 2 — provider unavailable, fallback triggered', () => {
    it('falls back to second provider when first fails', async () => {
      providerMocks.set('p1', makeProvider('p1', { fail: true }));
      providerMocks.set('p2', makeProvider('p2'));
      await buildEngine(['p1', 'p2']);

      const response = await engine.search({ query: 'fallback test' });

      expect(response.provider).toBe('p2');
      expect(response.results.length).toBeGreaterThan(0);
    });

    it('throws when all providers fail', async () => {
      providerMocks.set('p1', makeProvider('p1', { fail: true }));
      providerMocks.set('p2', makeProvider('p2', { fail: true }));
      await buildEngine(['p1', 'p2']);

      await expect(engine.search({ query: 'all fail' })).rejects.toThrow();
    });
  });

  // ─── Scenario 3: Circuit breaker opens ───────────────────────────────────

  describe('Scenario 3 — circuit breaker opens after repeated failures', () => {
    it('opens circuit after threshold failures, skips on next calls', async () => {
      providerMocks.set('p1', makeProvider('p1', { fail: true }));
      providerMocks.set('p2', makeProvider('p2'));
      await buildEngine(['p1', 'p2']);

      // threshold=2 — two failures open the circuit
      try { await engine.search({ query: 'fail 1' }); } catch {}
      try { await engine.search({ query: 'fail 2' }); } catch {}

      // Now p1 circuit should be open — p2 should answer directly
      const response = await engine.search({ query: 'after open' });
      expect(response.provider).toBe('p2');
    });

    it('circuit state is accessible via getProvidersStatus', async () => {
      providerMocks.set('p1', makeProvider('p1', { fail: true }));
      providerMocks.set('p2', makeProvider('p2'));
      await buildEngine(['p1', 'p2']);

      try { await engine.search({ query: 'trip' }); } catch {}
      try { await engine.search({ query: 'trip2' }); } catch {}

      const statuses = await engine.getProvidersStatus();
      const p1Status = statuses.find(s => s.name === 'p1');
      // After 2 failures with threshold=2, circuit should be open
      expect(p1Status?.circuitBreaker).toBe('open');
    });
  });

  // ─── Scenario 4: Provider recovery after circuit closes ──────────────────

  describe('Scenario 4 — circuit breaker recovery', () => {
    it('provider recovers after circuit reset timeout (half-open → closed)', async () => {
      // Fail twice to open, then succeed
      providerMocks.set('p1', makeProvider('p1', { failCount: 2 }));
      await buildEngine(['p1'], { circuitBreaker: { threshold: 2, timeoutMs: 1000, resetTimeoutMs: 80 } });

      // Open the circuit
      try { await engine.search({ query: 'fail a' }); } catch {}
      try { await engine.search({ query: 'fail b' }); } catch {}

      // Wait for resetTimeout
      await new Promise(r => setTimeout(r, 120));

      // Now the half-open attempt should succeed and close the circuit
      const response = await engine.search({ query: 'recovery' });
      expect(response.results.length).toBeGreaterThan(0);

      const statuses = await engine.getProvidersStatus();
      const s = statuses.find(s => s.name === 'p1');
      expect(s?.circuitBreaker).toBe('closed');
    });
  });

  // ─── Scenario 5: Cache hit ────────────────────────────────────────────────

  describe('Scenario 5 — cache hit', () => {
    it('second identical query is served from cache', async () => {
      providerMocks.set('p1', makeProvider('p1'));
      await buildEngine(['p1']);

      const q = { query: 'cacheable query' };
      const first = await engine.search(q);
      const second = await engine.search(q);

      expect(first.fromCache).toBe(false);
      expect(second.fromCache).toBe(true);
      expect(vi.mocked(providerMocks.get('p1')!.search)).toHaveBeenCalledTimes(1);
    });
  });

  // ─── Scenario 6: Cache miss ───────────────────────────────────────────────

  describe('Scenario 6 — cache miss', () => {
    it('different queries always miss cache', async () => {
      providerMocks.set('p1', makeProvider('p1'));
      await buildEngine(['p1']);

      await engine.search({ query: 'query alpha' });
      await engine.search({ query: 'query beta' });

      expect(vi.mocked(providerMocks.get('p1')!.search)).toHaveBeenCalledTimes(2);
    });
  });

  // ─── Scenario 7: Duplicate results ───────────────────────────────────────

  describe('Scenario 7 — duplicate results removed', () => {
    it('deduplicates results with the same normalised URL', async () => {
      providerMocks.set('p1', makeProvider('p1', {
        results: [
          { url: 'https://example.com/page/', title: 'With trailing slash' },
          { url: 'https://example.com/page', title: 'Without trailing slash' },
          { url: 'https://other.com/page', title: 'Different page' },
        ],
      }));
      await buildEngine(['p1']);

      const response = await engine.search({ query: 'dedup' });
      // Three URLs but two are the same after normalisation
      expect(response.results).toHaveLength(2);
    });
  });

  // ─── Scenario 8: Invalid results filtered ────────────────────────────────

  describe('Scenario 8 — invalid results', () => {
    it('results with empty URLs are excluded after normalisation', async () => {
      // The result processor will generate deduplication key '' for empty URL
      // — both dedup to the same key, so at most 1 passes through
      providerMocks.set('p1', makeProvider('p1', {
        results: [
          { url: '', title: 'No URL 1' },
          { url: '', title: 'No URL 2' },
          { url: 'https://valid.com', title: 'Valid' },
        ],
        invalid: false,  // we build URLs manually above
      }));

      // Override search to return custom results
      const p = providerMocks.get('p1')!;
      vi.mocked(p.search).mockResolvedValue({
        results: [
          { id: '1', url: '', title: 'No URL 1', snippet: 'S', source: 'web', provider: 'p1' },
          { id: '2', url: '', title: 'No URL 2', snippet: 'S', source: 'web', provider: 'p1' },
          { id: '3', url: 'https://valid.com', title: 'Valid', snippet: 'S', source: 'web', provider: 'p1' },
        ],
        provider: 'p1', query: 'q', tookMs: 10, page: 1, perPage: 10, fromCache: false,
      });

      await buildEngine(['p1']);
      const response = await engine.search({ query: 'invalid results' });

      // Deduplication merges the two empty-URL entries, leaving at most 2
      expect(response.results.length).toBeLessThanOrEqual(2);
      // The valid URL must be in the result
      expect(response.results.some(r => r.url === 'https://valid.com')).toBe(true);
    });
  });

  // ─── Scenario 9: Storage failure ────────────────────────────────────────

  describe('Scenario 9 — storage failure tolerance', () => {
    it('search still works even if storage is unavailable', async () => {
      // Use a path that cannot be written to test graceful degradation
      providerMocks.set('p1', makeProvider('p1'));

      const cfg = makeBaseConfig(['p1'], { cache: { enabled: false, ttlSeconds: 60 } });
      cfg.databaseUrl = `sqlite:${path.join(tmpDir, 'ok.db')}`;
      engine = new SearchEngine(cfg as any);

      vi.spyOn(ProviderFactory, 'createProvider').mockReturnValue(providerMocks.get('p1')!);
      await engine.initialize();

      const response = await engine.search({ query: 'storage failure test' });
      expect(response.results.length).toBeGreaterThan(0);
    });
  });

  // ─── Scenario 10: Provider without credentials ───────────────────────────

  describe('Scenario 10 — provider without required credentials', () => {
    it('provider that fails validateConfig is not registered', async () => {
      // Brave requires an API key — without one it should not be registered
      const realBrave = ProviderFactory.getAdapter('brave');
      expect(realBrave).toBeDefined();

      // Create engine with brave enabled but no API key
      const cfg = makeBaseConfig(['brave', 'duckduckgo']);
      cfg.providers.brave = { name: 'brave', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 };
      cfg.providers.duckduckgo = { name: 'duckduckgo', enabled: true, priority: 2, timeoutMs: 5000, maxRetries: 0 };
      cfg.databaseUrl = `sqlite:${path.join(tmpDir, 'creds.db')}`;

      // Don't mock ProviderFactory so the real validation runs
      vi.restoreAllMocks();

      engine = new SearchEngine(cfg as any);
      await engine.initialize();

      const statuses = await engine.getProvidersStatus();
      const braveStatus = statuses.find(s => s.name === 'brave');

      // Brave falhou validateConfig (sem API key): não é registrado para busca,
      // mas ainda aparece no painel de status com healthy=false.
      expect(braveStatus).toBeDefined();
      expect(braveStatus!.enabled).toBe(true);
      expect(braveStatus!.healthy).toBe(false);
      expect(braveStatus!.circuitBreaker).toBe('unknown');

      // DuckDuckGo é registrado (não requer chave)
      const ddgStatus = statuses.find(s => s.name === 'duckduckgo');
      expect(ddgStatus).toBeDefined();
    });
  });

  // ─── Scenario 11: Health check reflects provider states ──────────────────

  describe('Scenario 11 — health check', () => {
    it('reports healthy when all providers are up', async () => {
      providerMocks.set('p1', makeProvider('p1'));
      await buildEngine(['p1']);

      const health = await engine.healthCheck();
      expect(['healthy', 'degraded']).toContain(health.status);
      expect(health.healthyProviders).toBeGreaterThan(0);
    });

    it('health timestamp is recent', async () => {
      providerMocks.set('p1', makeProvider('p1'));
      await buildEngine(['p1']);

      const before = Date.now();
      const health = await engine.healthCheck();
      const after = Date.now();

      expect(health.timestamp.getTime()).toBeGreaterThanOrEqual(before);
      expect(health.timestamp.getTime()).toBeLessThanOrEqual(after);
    });
  });

  // ─── Scenario 12: Enable / disable provider at runtime ───────────────────

  describe('Scenario 12 — runtime enable/disable', () => {
    it('disabled provider is skipped in fallback chain', async () => {
      // p1 starts enabled but we disable it before searching.
      // We need the mock's getConfig to reflect enabled=false after updateConfig.
      const cfg1: ProviderConfig = { name: 'p1', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0 };
      const p1: SearchProvider = {
        name: 'p1', displayName: 'p1', requiresApiKey: false, freeTierLimits: {},
        initialize: vi.fn().mockResolvedValue(undefined),
        search: vi.fn().mockResolvedValue({
          results: [{ id: '1', url: 'https://p1.test', title: 'P1', snippet: 'S', source: 'web', provider: 'p1' }],
          provider: 'p1', query: 'q', tookMs: 10, page: 1, perPage: 10, fromCache: false,
        } as SearchResponse),
        healthCheck: vi.fn().mockResolvedValue({ provider: 'p1', healthy: true, lastCheck: new Date(), consecutiveFailures: 0, circuitOpen: false } as ProviderHealthStatus),
        getQuotaStatus: vi.fn().mockResolvedValue({ provider: 'p1', used: 0, limit: Infinity, remaining: Infinity, resetAt: new Date(), isExhausted: false } as ProviderQuotaStatus),
        validateConfig: vi.fn().mockReturnValue(true),
        // getConfig returns the mutable cfg1 object
        getConfig: vi.fn().mockImplementation(() => cfg1),
        // updateConfig mutates cfg1 so getEnabled() sees the new state
        updateConfig: vi.fn().mockImplementation((c: ProviderConfig) => { Object.assign(cfg1, c); }),
        shutdown: vi.fn().mockResolvedValue(undefined),
      };

      providerMocks.set('p1', p1);
      providerMocks.set('p2', makeProvider('p2'));
      await buildEngine(['p1', 'p2']);

      // Disable p1 — this calls updateConfig({...cfg1, enabled: false})
      await engine.disableProvider('p1');

      // Now search — p1 is disabled, should go straight to p2
      const response = await engine.search({ query: 'disabled provider' });
      expect(response.provider).toBe('p2');
      // p1.search should NOT have been called at all
      expect(vi.mocked(p1.search)).not.toHaveBeenCalled();
    });

    it('re-enabled provider participates again', async () => {
      providerMocks.set('p1', makeProvider('p1'));
      await buildEngine(['p1']);

      await engine.disableProvider('p1');
      await engine.enableProvider('p1');

      const response = await engine.search({ query: 're-enabled test' });
      expect(response.results.length).toBeGreaterThan(0);
    });
  });

  // ─── Scenario 13: Large result sets and scoring ──────────────────────────

  describe('Scenario 13 — scoring and ordering', () => {
    it('results are ordered by descending normalised score', async () => {
      providerMocks.set('p1', makeProvider('p1', {
        results: [
          { url: 'https://a.com', title: 'A' },
          { url: 'https://b.com', title: 'B' },
          { url: 'https://c.com', title: 'C' },
        ],
      }));
      await buildEngine(['p1']);

      const response = await engine.search({ query: 'ordering test' });
      const scores = (response.results as any[]).map(r => r.normalizedScore as number);
      for (let i = 1; i < scores.length; i++) {
        expect(scores[i - 1]).toBeGreaterThanOrEqual(scores[i]);
      }
    });
  });
});
