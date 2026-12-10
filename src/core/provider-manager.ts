import type { SearchProvider, ProviderRegistry } from '@/providers/types';
import type { ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { getLogger } from '@/utils/logger';
import { CircuitBreaker, CircuitState } from './circuit-breaker';
import { QuotaManager } from './quota-manager';
import { StorageBackend } from '@/storage';

export class ProviderManager implements ProviderRegistry {
  private readonly providers = new Map<string, SearchProvider>();
  private readonly circuitBreakers = new Map<string, CircuitBreaker>();
  private readonly logger = getLogger().child({ component: 'provider-manager' });
  private quotaManager: QuotaManager | null = null;
  private storage: StorageBackend | null = null;
  private circuitBreakerConfig: { threshold: number; timeoutMs: number; resetTimeoutMs: number };
  private readonly metricsEnabled: boolean;

  constructor(
    circuitBreakerConfig: { threshold: number; timeoutMs: number; resetTimeoutMs: number },
    metricsEnabled = true
  ) {
    this.circuitBreakerConfig = circuitBreakerConfig;
    this.metricsEnabled = metricsEnabled;
  }

  setDependencies(quotaManager: QuotaManager, storage: StorageBackend): void {
    this.quotaManager = quotaManager;
    this.storage = storage;
  }

  register(provider: SearchProvider): void {
    if (this.providers.has(provider.name)) {
      this.logger.warn({ provider: provider.name }, 'Provider already registered, replacing');
    }
    this.providers.set(provider.name, provider);

    const config = provider.getConfig();
    this.circuitBreakers.set(provider.name, new CircuitBreaker(provider.name, this.circuitBreakerConfig));

    this.logger.info({ provider: provider.name, enabled: config.enabled }, 'Provider registered');
  }

  unregister(name: string): void {
    const provider = this.providers.get(name);
    if (provider) {
      provider.shutdown();
      this.providers.delete(name);
      this.circuitBreakers.delete(name);
      this.logger.info({ provider: name }, 'Provider unregistered');
    }
  }

  get(name: string): SearchProvider | undefined {
    return this.providers.get(name);
  }

  getAll(): SearchProvider[] {
    return Array.from(this.providers.values());
  }

  getEnabled(): SearchProvider[] {
    return Array.from(this.providers.values()).filter(p => p.getConfig().enabled);
  }

  getByPriority(): SearchProvider[] {
    return this.getEnabled().sort((a, b) => a.getConfig().priority - b.getConfig().priority);
  }

  async initializeAll(): Promise<void> {
    const enabledProviders = this.getEnabled();
    this.logger.info({ count: enabledProviders.length }, 'Initializing providers');

    for (const provider of enabledProviders) {
      try {
        await provider.initialize(provider.getConfig());
        if (this.quotaManager) {
          await this.quotaManager.initializeProvider(provider.getConfig());
        }
        this.logger.info({ provider: provider.name }, 'Provider initialized');
      } catch (error) {
        this.logger.error({ provider: provider.name, error }, 'Failed to initialize provider');
      }
    }
  }

  async executeWithFallback<T>(
    operation: (provider: SearchProvider) => Promise<T>,
    fallbackOrder: string[],
    maxFallbacks: number
  ): Promise<{ result: T; provider: string }> {
    let lastError: Error | undefined;
    let attempts = 0;

    for (const providerName of fallbackOrder) {
      if (attempts >= maxFallbacks) break;

      const provider = this.providers.get(providerName);
      if (!provider || !provider.getConfig().enabled) {
        this.logger.debug({ provider: providerName }, 'Provider not available, skipping');
        continue;
      }

      const circuitBreaker = this.circuitBreakers.get(providerName);
      if (circuitBreaker && !circuitBreaker.isAvailable()) {
        this.logger.debug({ provider: providerName }, 'Circuit breaker open, skipping');
        continue;
      }

      if (this.quotaManager) {
        const quotaAvailable = await this.quotaManager.isQuotaAvailable(providerName, provider.getConfig());
        if (!quotaAvailable) {
          this.logger.debug({ provider: providerName }, 'Quota exhausted, skipping');
          continue;
        }
      }

      const attemptStart = Date.now();
      try {
        this.logger.debug({ provider: providerName, attempt: attempts + 1 }, 'Executing search');

        const executeOperation = () => operation(provider);
        const result = circuitBreaker
          ? await circuitBreaker.execute(executeOperation)
          : await executeOperation();

        if (this.quotaManager) {
          await this.quotaManager.incrementUsage(providerName);
        }

        await this.recordHealth(providerName, true, undefined);
        await this.recordMetric(providerName, 'search', true, Date.now() - attemptStart);

        return { result, provider: providerName };
      } catch (error) {
        lastError = error as Error;
        attempts++;

        this.logger.warn({ provider: providerName, error: lastError.message }, 'Provider failed, trying fallback');

        await this.recordHealth(providerName, false, lastError.message);
        await this.recordMetric(providerName, 'search', false, Date.now() - attemptStart, lastError.message);

        if (this.isRetryableError(lastError)) {
          continue;
        }

        break;
      }
    }

    throw lastError || new Error('All providers failed');
  }

  private isRetryableError(error: Error): boolean {
    const message = error.message.toLowerCase();
    return (
      message.includes('429') ||
      message.includes('402') ||
      // Auth/quota failures are provider-specific: another provider may still
      // succeed, so they should not abort the whole fallback chain.
      message.includes('401') ||
      message.includes('403') ||
      message.includes('timeout') ||
      message.includes('econnreset') ||
      message.includes('etimedout') ||
      message.includes('network') ||
      message.includes('rate limit')
    );
  }

  async healthCheckAll(): Promise<ProviderHealthStatus[]> {
    const results: ProviderHealthStatus[] = [];

    for (const provider of this.getEnabled()) {
      try {
        const health = await provider.healthCheck();
        results.push(health);

        if (this.storage) {
          await this.storage.saveProviderHealth(
            health.provider,
            health.healthy,
            health.latencyMs,
            health.error,
            health.consecutiveFailures,
            health.circuitOpen,
            health.circuitOpenUntil
          );
        }
      } catch (error) {
        results.push({
          provider: provider.name,
          healthy: false,
          lastCheck: new Date(),
          error: (error as Error).message,
          consecutiveFailures: 0,
          circuitOpen: false,
        });
      }
    }

    return results;
  }

  async getQuotaStatusAll(): Promise<ProviderQuotaStatus[]> {
    if (!this.quotaManager) return [];

    const results: ProviderQuotaStatus[] = [];
    for (const provider of this.getEnabled()) {
      try {
        const status = await this.quotaManager.getQuotaStatus(provider.name, provider.getConfig());
        results.push(status);
      } catch (error) {
        this.logger.error({ provider: provider.name, error }, 'Failed to get quota status');
      }
    }
    return results;
  }

  enableProvider(name: string): boolean {
    const provider = this.providers.get(name);
    if (!provider) return false;

    const config = provider.getConfig();
    provider.updateConfig({ ...config, enabled: true });
    this.logger.info({ provider: name }, 'Provider enabled');
    return true;
  }

  disableProvider(name: string): boolean {
    const provider = this.providers.get(name);
    if (!provider) return false;

    const config = provider.getConfig();
    provider.updateConfig({ ...config, enabled: false });
    this.logger.info({ provider: name }, 'Provider disabled');
    return true;
  }

  getCircuitBreakerState(name: string): CircuitState | undefined {
    return this.circuitBreakers.get(name)?.getStats().state;
  }

  resetCircuitBreaker(name: string): void {
    this.circuitBreakers.get(name)?.reset();
  }

  forceOpenCircuitBreaker(name: string): void {
    this.circuitBreakers.get(name)?.forceOpen();
  }

  forceCloseCircuitBreaker(name: string): void {
    this.circuitBreakers.get(name)?.forceClose();
  }

  async shutdown(): Promise<void> {
    for (const provider of this.providers.values()) {
      await provider.shutdown();
    }
    this.providers.clear();
    this.circuitBreakers.clear();
    this.logger.info('All providers shut down');
  }

  private async recordMetric(
    providerName: string,
    operation: string,
    success: boolean,
    latencyMs: number,
    error?: string
  ): Promise<void> {
    if (!this.metricsEnabled || !this.storage) return;
    try {
      await this.storage.recordMetric(providerName, operation, success, latencyMs, error);
    } catch (err) {
      this.logger.warn({ provider: providerName, err }, 'Failed to record metric');
    }
  }

  private async recordHealth(
    providerName: string,
    healthy: boolean,
    error?: string
  ): Promise<void> {
    if (!this.storage) return;

    const circuitBreaker = this.circuitBreakers.get(providerName);
    const stats = circuitBreaker?.getStats();

    await this.storage.saveProviderHealth(
      providerName,
      healthy,
      undefined,
      error,
      stats?.failures || 0,
      stats?.state === CircuitState.OPEN,
      stats?.nextAttempt
    );
  }
}