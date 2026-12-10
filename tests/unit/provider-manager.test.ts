import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { ProviderManager } from '@/core/provider-manager';
import { QuotaManager } from '@/core/quota-manager';
import type { SearchProvider, ProviderConfig } from '@/providers/types';
import type { SearchQuery, SearchResponse, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';

function makeProvider(name: string, overrides: Partial<SearchProvider> = {}): SearchProvider {
  const config: ProviderConfig = {
    name,
    enabled: true,
    priority: 1,
    timeoutMs: 5000,
    maxRetries: 0,
  };
  return {
    name,
    displayName: name,
    requiresApiKey: false,
    freeTierLimits: { monthly: Infinity, daily: Infinity },
    initialize: vi.fn().mockResolvedValue(undefined),
    search: vi.fn().mockResolvedValue({
      results: [{ id: '1', title: 'Test', url: 'https://example.com', snippet: 'Test', source: 'web', provider: name }],
      provider: name,
      query: 'test',
      tookMs: 10,
      page: 1,
      perPage: 10,
      fromCache: false,
    } as SearchResponse),
    healthCheck: vi.fn().mockResolvedValue({
      provider: name,
      healthy: true,
      lastCheck: new Date(),
      consecutiveFailures: 0,
      circuitOpen: false,
    } as ProviderHealthStatus),
    getQuotaStatus: vi.fn().mockResolvedValue({
      provider: name,
      used: 0,
      limit: Infinity,
      remaining: Infinity,
      resetAt: new Date(),
      isExhausted: false,
    } as ProviderQuotaStatus),
    validateConfig: vi.fn().mockReturnValue(true),
    getConfig: vi.fn().mockReturnValue(config),
    updateConfig: vi.fn().mockImplementation((c: ProviderConfig) => {
      Object.assign(config, c);
    }),
    shutdown: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('ProviderManager', () => {
  let manager: ProviderManager;

  beforeEach(() => {
    manager = new ProviderManager({ threshold: 3, timeoutMs: 1000, resetTimeoutMs: 100 });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('register / get / getAll', () => {
    it('registers and retrieves a provider', () => {
      const p = makeProvider('p1');
      manager.register(p);
      expect(manager.get('p1')).toBe(p);
      expect(manager.getAll()).toHaveLength(1);
    });

    it('replaces duplicate providers', () => {
      const p1 = makeProvider('p1');
      const p2 = makeProvider('p1');
      manager.register(p1);
      manager.register(p2);
      expect(manager.get('p1')).toBe(p2);
      expect(manager.getAll()).toHaveLength(1);
    });

    it('unregisters a provider', () => {
      const p = makeProvider('p1');
      manager.register(p);
      manager.unregister('p1');
      expect(manager.get('p1')).toBeUndefined();
    });
  });

  describe('getByPriority', () => {
    it('returns providers sorted by priority', () => {
      const p1 = makeProvider('p1');
      const p2 = makeProvider('p2');
      vi.mocked(p1.getConfig).mockReturnValue({ name: 'p1', enabled: true, priority: 2, timeoutMs: 1000, maxRetries: 0 });
      vi.mocked(p2.getConfig).mockReturnValue({ name: 'p2', enabled: true, priority: 1, timeoutMs: 1000, maxRetries: 0 });
      manager.register(p1);
      manager.register(p2);
      const ordered = manager.getByPriority();
      expect(ordered[0].name).toBe('p2');
      expect(ordered[1].name).toBe('p1');
    });

    it('skips disabled providers', () => {
      const p = makeProvider('p1');
      vi.mocked(p.getConfig).mockReturnValue({ name: 'p1', enabled: false, priority: 1, timeoutMs: 1000, maxRetries: 0 });
      manager.register(p);
      expect(manager.getEnabled()).toHaveLength(0);
    });
  });

  describe('executeWithFallback', () => {
    it('returns result from first available provider', async () => {
      const p1 = makeProvider('p1');
      const p2 = makeProvider('p2');
      manager.register(p1);
      manager.register(p2);

      const { result, provider } = await manager.executeWithFallback(
        async (p) => `result-from-${p.name}`,
        ['p1', 'p2'],
        5
      );

      expect(result).toBe('result-from-p1');
      expect(provider).toBe('p1');
    });

    it('falls back to second provider when first fails', async () => {
      const p1 = makeProvider('p1');
      const p2 = makeProvider('p2');
      manager.register(p1);
      manager.register(p2);

      const { result, provider } = await manager.executeWithFallback(
        async (p) => {
          if (p.name === 'p1') throw new Error('429 rate limit');
          return `result-from-${p.name}`;
        },
        ['p1', 'p2'],
        5
      );

      expect(result).toBe('result-from-p2');
      expect(provider).toBe('p2');
    });

    it('throws when all providers fail', async () => {
      const p1 = makeProvider('p1');
      manager.register(p1);

      await expect(
        manager.executeWithFallback(
          async () => { throw new Error('429 fail'); },
          ['p1'],
          5
        )
      ).rejects.toThrow();
    });

    it('skips provider when circuit breaker is open', async () => {
      const p1 = makeProvider('p1');
      const p2 = makeProvider('p2');
      manager.register(p1);
      manager.register(p2);

      // Force open circuit breaker for p1
      manager.forceOpenCircuitBreaker('p1');

      const { provider } = await manager.executeWithFallback(
        async (p) => `from-${p.name}`,
        ['p1', 'p2'],
        5
      );

      expect(provider).toBe('p2');
    });

    it('respects maxFallbacks limit', async () => {
      for (let i = 1; i <= 5; i++) {
        manager.register(makeProvider(`p${i}`));
      }

      let callCount = 0;
      await expect(
        manager.executeWithFallback(
          async (p) => {
            callCount++;
            throw new Error('429 fail always');
          },
          ['p1', 'p2', 'p3', 'p4', 'p5'],
          3
        )
      ).rejects.toThrow();

      expect(callCount).toBeLessThanOrEqual(3);
    });

    it('skips unknown provider names gracefully', async () => {
      const p2 = makeProvider('p2');
      manager.register(p2);

      const { provider } = await manager.executeWithFallback(
        async (p) => `from-${p.name}`,
        ['unknown', 'p2'],
        5
      );

      expect(provider).toBe('p2');
    });
  });

  describe('enableProvider / disableProvider', () => {
    it('enables a provider', () => {
      const p = makeProvider('p1');
      manager.register(p);
      const result = manager.enableProvider('p1');
      expect(result).toBe(true);
      expect(vi.mocked(p.updateConfig)).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }));
    });

    it('disables a provider', () => {
      const p = makeProvider('p1');
      manager.register(p);
      const result = manager.disableProvider('p1');
      expect(result).toBe(true);
      expect(vi.mocked(p.updateConfig)).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    });

    it('returns false for unknown provider', () => {
      expect(manager.enableProvider('nonexistent')).toBe(false);
      expect(manager.disableProvider('nonexistent')).toBe(false);
    });
  });

  describe('circuit breaker integration', () => {
    it('opens circuit after repeated failures', async () => {
      const p = makeProvider('p1');
      manager.register(p);

      // Trigger 3 failures (threshold)
      for (let i = 0; i < 3; i++) {
        try {
          await manager.executeWithFallback(
            async () => { throw new Error('429 fail'); },
            ['p1'],
            5
          );
        } catch {}
      }

      expect(manager.getCircuitBreakerState('p1')).toBe('open');
    });

    it('resets circuit breaker manually', () => {
      const p = makeProvider('p1');
      manager.register(p);
      manager.forceOpenCircuitBreaker('p1');
      manager.resetCircuitBreaker('p1');
      expect(manager.getCircuitBreakerState('p1')).toBe('closed');
    });
  });
});
