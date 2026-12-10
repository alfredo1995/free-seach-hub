import type {
  SearchQuery,
  SearchResponse,
  NormalizedSearchResult,
  AppConfig,
} from '@/types';
import { resolveAppConfig } from '@/config';
import { ProviderManager } from './provider-manager';
import { QuotaManager } from './quota-manager';
import { ResultNormalizer, DeduplicationEngine } from './result-processor';
import { createStorage, resetStorage, StorageBackend } from '@/storage';
import { getLogger, createLogger } from '@/utils/logger';
import { ProviderFactory } from '@/providers/factory';
import { createHash } from 'crypto';

export class SearchEngine {
  private readonly logger = getLogger().child({ component: 'search-engine' });
  private readonly config: AppConfig;
  private readonly providerManager: ProviderManager;
  private quotaManager: QuotaManager | null = null;
  private storage: StorageBackend | null = null;
  private readonly resultNormalizer: ResultNormalizer;
  private readonly deduplicationEngine: DeduplicationEngine;
  private initialized = false;

  constructor(config?: Partial<AppConfig>) {
    const fullConfig = resolveAppConfig(config);
    this.config = fullConfig as AppConfig;
    createLogger(this.config.server);

    this.providerManager = new ProviderManager(this.config.circuitBreaker, this.config.metrics.enabled);
    this.resultNormalizer = new ResultNormalizer();
    this.deduplicationEngine = new DeduplicationEngine();
  }

  // ─── Cache helpers ───────────────────────────────────────────────────────────

  /**
   * Builds a stable, deterministic cache key from the query string and the
   * subset of options that affects result content.  Parameters that only affect
   * presentation (e.g. maxResults) are intentionally excluded so queries with
   * the same intent share the same cache entry.
   */
  private buildCacheKey(query: SearchQuery): string {
    const { query: q, options } = query;
    const keyObj = {
      q: q.trim().toLowerCase(),
      lang: options?.language ?? null,
      region: options?.region ?? null,
      safe: options?.safeSearch ?? true,
      range: options?.timeRange ?? null,
      inc: (options?.includeDomains ?? []).slice().sort(),
      exc: (options?.excludeDomains ?? []).slice().sort(),
      rec: options?.recencyDays ?? null,
    };
    const json = JSON.stringify(keyObj);
    return 'cache:search:' + createHash('sha256').update(json).digest('hex').slice(0, 32);
  }

  private isCacheEnabled(): boolean {
    return this.config.cache.enabled && this.storage !== null;
  }

  private cacheTtl(): number {
    return this.config.cache.ttlSeconds ?? 300;
  }

  private async getFromCache(key: string): Promise<SearchResponse | null> {
    if (!this.storage) return null;
    try {
      return await this.storage.getCache<SearchResponse>(key);
    } catch {
      return null;
    }
  }

  private async saveToCache(key: string, response: SearchResponse): Promise<void> {
    if (!this.storage) return;
    try {
      // Strip fields that should not be cached verbatim
      const toStore: SearchResponse = { ...response, fromCache: false };
      await this.storage.setCache(key, toStore, this.cacheTtl());
    } catch (err) {
      // Cache write failures are non-fatal
      this.logger.warn({ err }, 'Failed to write search result to cache');
    }
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    const dbPath = this.config.databaseUrl.replace('sqlite:', '');
    this.storage = await createStorage({ path: dbPath });
    await this.storage.initialize();

    if (this.config.metrics.enabled) {
      try {
        await this.storage.cleanupMetrics(this.config.metrics.retentionDays);
      } catch (err) {
        this.logger.warn({ err }, 'Failed to clean up old metrics');
      }
    }

    this.quotaManager = new QuotaManager(this.storage, this.config.quotaResetDay);
    this.providerManager.setDependencies(this.quotaManager, this.storage);
    
    // Register providers from configuration
    await this.registerProviders();
    
    await this.providerManager.initializeAll();
    
    this.initialized = true;
    this.logger.info('Search engine initialized');
  }

  private async registerProviders(): Promise<void> {
    const providerConfigs = this.config.providers;
    let registeredCount = 0;

    for (const [name, config] of Object.entries(providerConfigs)) {
      if (!config.enabled) {
        this.logger.debug({ provider: name }, 'Provider disabled, skipping registration');
        continue;
      }

      try {
        const provider = ProviderFactory.createProvider(name, config);
        
        // Validate config (check API keys for providers that require them)
        if (!provider.validateConfig()) {
          this.logger.warn({ provider: name }, 'Provider configuration invalid (missing API key?), disabling');
          continue;
        }

        this.providerManager.register(provider);
        registeredCount++;
        this.logger.info({ provider: name }, 'Provider registered');
      } catch (error) {
        this.logger.error({ provider: name, error }, 'Failed to register provider');
      }
    }

    this.logger.info({ count: registeredCount }, 'Providers registration complete');
  }

  async search(query: SearchQuery): Promise<SearchResponse> {
    if (!this.initialized) {
      await this.initialize();
    }

    const startTime = Date.now();
    const { query: queryString, options } = query;

    this.logger.info({ query: queryString, options }, 'Search request received');

    // ─── Cache lookup ────────────────────────────────────────────────────────
    const cacheKey = this.buildCacheKey(query);
    if (this.isCacheEnabled()) {
      const cached = await this.getFromCache(cacheKey);
      if (cached) {
        const tookMs = Date.now() - startTime;
        this.logger.info({ query: queryString, tookMs }, 'Cache hit');
        if (this.config.metrics.enabled) {
          await this.recordMetricSafe('cache', 'search-hit', true, tookMs);
        }
        return {
          ...cached,
          tookMs,
          fromCache: true,
        };
      }
    }

    const fallbackOrder = this.config.fallback.providers.length > 0
      ? this.config.fallback.providers
      : this.providerManager.getByPriority().map(p => p.name);

    const maxFallbacks = this.config.fallback.maxFallbacks;

    try {
      const { result, provider } = await this.providerManager.executeWithFallback(
        async (provider) => {
          const response = await provider.search(query);
          return this.processResults(response, provider.name);
        },
        fallbackOrder,
        maxFallbacks
      );

      const tookMs = Date.now() - startTime;
      this.logger.info({ query: queryString, provider, results: result.length, tookMs }, 'Search completed');

      const response: SearchResponse = {
        results: result,
        provider,
        query: queryString,
        tookMs,
        page: 1,
        perPage: options?.maxResults || 10,
        fromCache: false,
      };

      // ─── Cache store ──────────────────────────────────────────────────────
      if (this.isCacheEnabled()) {
        await this.saveToCache(cacheKey, response);
      }

      return response;
    } catch (error) {
      const tookMs = Date.now() - startTime;
      this.logger.error({ query: queryString, error, tookMs }, 'Search failed');
      if (this.config.metrics.enabled) {
        await this.recordMetricSafe('unknown', 'search', false, tookMs, (error as Error).message);
      }
      throw error;
    }
  }

  private async recordMetricSafe(
    provider: string,
    operation: string,
    success: boolean,
    latencyMs: number,
    error?: string
  ): Promise<void> {
    try {
      await this.storage?.recordMetric(provider, operation, success, latencyMs, error);
    } catch (err) {
      this.logger.warn({ err }, 'Failed to record metric');
    }
  }

  private async processResults(response: SearchResponse, providerName: string): Promise<NormalizedSearchResult[]> {
    const provider = this.providerManager.get(providerName);
    if (!provider) {
      throw new Error(`Provider ${providerName} not found`);
    }

    const normalized = this.resultNormalizer.normalize(response.results, providerName);
    const deduplicated = this.deduplicationEngine.deduplicate(normalized);

    return deduplicated;
  }

  async getProvidersStatus(): Promise<Array<{
    name: string;
    priority: number;
    enabled: boolean;
    healthy: boolean;
    quota: {
      used: number;
      limit: number;
      remaining: number;
    };
    circuitBreaker: string;
  }>> {
    const registered = this.providerManager.getAll();
    const registeredMap = new Map(registered.map(p => [p.name, p]));

    const quotaStatuses = await this.providerManager.getQuotaStatusAll();
    const healthStatuses = await this.providerManager.healthCheckAll();

    const quotaMap = new Map(quotaStatuses.map(q => [q.provider, q]));
    const healthMap = new Map(healthStatuses.map(h => [h.provider, h]));

    // Lista TODOS os provedores configurados para o painel administrativo mostrar
    // cada provedor, inclusive os ignorados no registro (ex: sem API key).
    const result: Array<{
      name: string;
      priority: number;
      enabled: boolean;
      healthy: boolean;
      quota: { used: number; limit: number; remaining: number };
      circuitBreaker: string;
    }> = [];

    for (const [name, config] of Object.entries(this.config.providers)) {
      const provider = registeredMap.get(name);
      const quota = quotaMap.get(name);
      const health = healthMap.get(name);
      const circuitBreaker = this.providerManager.getCircuitBreakerState(name);

      result.push({
        name,
        priority: provider ? provider.getConfig().priority : config.priority,
        enabled: provider ? provider.getConfig().enabled : config.enabled,
        healthy: provider ? (health?.healthy ?? false) : false,
        quota: quota
          ? { used: quota.used, limit: quota.limit, remaining: quota.remaining }
          : { used: 0, limit: 0, remaining: 0 },
        circuitBreaker: circuitBreaker || 'unknown',
      });
    }

    return result;
  }

  async enableProvider(name: string): Promise<boolean> {
    const provider = this.providerManager.get(name);
    if (provider) {
      return this.providerManager.enableProvider(name);
    }
    // Provedor não registrado (ex: sem API key): ainda assim permite alternar
    // a configuração para que o painel gerencie todos os provedores.
    const cfg = this.config.providers[name];
    if (!cfg) return false;
    cfg.enabled = true;
    return true;
  }

  async disableProvider(name: string): Promise<boolean> {
    const provider = this.providerManager.get(name);
    if (provider) {
      return this.providerManager.disableProvider(name);
    }
    const cfg = this.config.providers[name];
    if (!cfg) return false;
    cfg.enabled = false;
    return true;
  }

  async clearCache(): Promise<number> {
    if (!this.storage) return 0;
    return this.storage.clearCache();
  }

  async invalidateCacheKey(query: SearchQuery): Promise<void> {
    if (!this.storage) return;
    const key = this.buildCacheKey(query);
    await this.storage.deleteCache(key);
  }

  async healthCheck(): Promise<{
    status: 'healthy' | 'degraded' | 'unhealthy';
    providers: number;
    healthyProviders: number;
    timestamp: Date;
  }> {
    const healthStatuses = await this.providerManager.healthCheckAll();
    const healthyCount = healthStatuses.filter(h => h.healthy).length;
    const totalCount = healthStatuses.length;

    let status: 'healthy' | 'degraded' | 'unhealthy' = 'unhealthy';
    if (healthyCount === totalCount && totalCount > 0) {
      status = 'healthy';
    } else if (healthyCount > 0) {
      status = 'degraded';
    }

    return {
      status,
      providers: totalCount,
      healthyProviders: healthyCount,
      timestamp: new Date(),
    };
  }

  async getMetrics(): Promise<{
    totalSearches: number;
    successfulSearches: number;
    failedSearches: number;
    averageLatencyMs: number;
    providerBreakdown: Record<string, {
      searches: number;
      successes: number;
      failures: number;
      avgLatencyMs: number;
    }>;
  }> {
    if (!this.storage) throw new Error('Storage not initialized');
    
    const metrics = await this.storage.getMetrics();
    const totalSearches = metrics.length;
    const successfulSearches = metrics.filter(m => m.success).length;
    const failedSearches = totalSearches - successfulSearches;
    const averageLatencyMs = metrics.length > 0
      ? metrics.reduce((sum, m) => sum + m.latencyMs, 0) / metrics.length
      : 0;

    const providerBreakdown: Record<string, {
      searches: number;
      successes: number;
      failures: number;
      avgLatencyMs: number;
    }> = {};

    for (const m of metrics) {
      if (!providerBreakdown[m.provider]) {
        providerBreakdown[m.provider] = { searches: 0, successes: 0, failures: 0, avgLatencyMs: 0 };
      }
      const p = providerBreakdown[m.provider]!;
      p.searches++;
      if (m.success) p.successes++;
      else p.failures++;
      p.avgLatencyMs = (p.avgLatencyMs * (p.searches - 1) + m.latencyMs) / p.searches;
    }

    return {
      totalSearches,
      successfulSearches,
      failedSearches,
      averageLatencyMs,
      providerBreakdown,
    };
  }

  async shutdown(): Promise<void> {
    await this.providerManager.shutdown();
    await this.storage?.close();
    // Release the module-level storage singleton so a subsequent engine
    // does not reuse a closed backend.
    await resetStorage();
    this.storage = null;
    this.initialized = false;
    this.logger.info('Search engine shut down');
  }

  getConfig(): AppConfig {
    return this.config;
  }
}

let searchEngineInstance: SearchEngine | null = null;

export function getSearchEngine(config?: Partial<AppConfig>): SearchEngine {
  if (!searchEngineInstance) {
    searchEngineInstance = new SearchEngine(config);
  }
  return searchEngineInstance;
}

export function resetSearchEngine(): void {
  searchEngineInstance = null;
}

export async function createSearchEngine(config?: Partial<AppConfig>): Promise<SearchEngine> {
  const engine = new SearchEngine(config);
  await engine.initialize();
  return engine;
}