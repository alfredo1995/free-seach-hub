import type {
  SearchQuery,
  SearchOptions,
  SearchResponse,
  NormalizedSearchResult,
  AppConfig,
  ProviderConfig,
} from '@/types';
import { configurationManager } from '@/config';
import { ProviderManager } from './provider-manager';
import { QuotaManager } from './quota-manager';
import { ResultNormalizer, DeduplicationEngine } from './result-processor';
import { createStorage, StorageBackend } from '@/storage';
import { getLogger, createLogger } from '@/utils/logger';
import { ProviderFactory } from '@/providers/factory';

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
    const fullConfig = config || configurationManager.load();
    this.config = fullConfig as AppConfig;
    createLogger(this.config.server);

    this.providerManager = new ProviderManager(this.config.circuitBreaker);
    this.resultNormalizer = new ResultNormalizer();
    this.deduplicationEngine = new DeduplicationEngine();
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    const dbPath = this.config.databaseUrl.replace('sqlite:', '');
    this.storage = await createStorage({ path: dbPath });
    await this.storage.initialize();
    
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

      return {
        results: result,
        provider,
        query: queryString,
        tookMs,
        page: 1,
        perPage: options?.maxResults || 10,
        fromCache: false,
      };
    } catch (error) {
      const tookMs = Date.now() - startTime;
      this.logger.error({ query: queryString, error, tookMs }, 'Search failed');
      throw error;
    }
  }

  private async processResults(response: SearchResponse, providerName: string): Promise<NormalizedSearchResult[]> {
    const provider = this.providerManager.get(providerName);
    if (!provider) {
      throw new Error(`Provider ${providerName} not found`);
    }

    const config = provider.getConfig();
    const normalized = this.resultNormalizer.normalize(response.results, providerName, {
      maxResults: config.monthlyQuota ? Math.min(config.monthlyQuota, 100) : 100,
    });
    const deduplicated = this.deduplicationEngine.deduplicate(normalized);

    return deduplicated.slice(0, config.monthlyQuota ? Math.min(config.monthlyQuota, 100) : 100);
  }

  async getProvidersStatus(): Promise<Array<{
    name: string;
    enabled: boolean;
    healthy: boolean;
    quota: {
      used: number;
      limit: number;
      remaining: number;
    };
    circuitBreaker: string;
  }>> {
    const providers = this.providerManager.getAll();
    const quotaStatuses = await this.providerManager.getQuotaStatusAll();
    const healthStatuses = await this.providerManager.healthCheckAll();

    const quotaMap = new Map(quotaStatuses.map(q => [q.provider, q]));
    const healthMap = new Map(healthStatuses.map(h => [h.provider, h]));

    return providers.map(p => {
      const config = p.getConfig();
      const quota = quotaMap.get(p.name);
      const health = healthMap.get(p.name);
      const circuitBreaker = this.providerManager.getCircuitBreakerState(p.name);

      return {
        name: p.name,
        enabled: config.enabled,
        healthy: health?.healthy ?? false,
        quota: quota ? {
          used: quota.used,
          limit: quota.limit,
          remaining: quota.remaining,
        } : { used: 0, limit: 0, remaining: 0 },
        circuitBreaker: circuitBreaker || 'unknown',
      };
    });
  }

  async enableProvider(name: string): Promise<boolean> {
    return this.providerManager.enableProvider(name);
  }

  async disableProvider(name: string): Promise<boolean> {
    return this.providerManager.disableProvider(name);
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