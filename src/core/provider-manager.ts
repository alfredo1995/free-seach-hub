import { errorMessage, SourceDocumentError, type ProviderAttempt } from './operations';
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
    maxFallbacks: number,
    trace: ProviderAttempt[] = [],
    skipReason: (name: string) => string | undefined = () => undefined,
    durable = false,
    observe?: (attempt: ProviderAttempt) => Promise<void>,
    isEmpty: (result: T) => boolean = () => false
  ): Promise<{ result: T; provider: string }> {
    let lastError: Error | undefined;
    let attempts = 0;
    let firstEmpty: { result: T; provider: string } | undefined;

    for (const providerName of new Set(fallbackOrder)) {
      const provider = this.providers.get(providerName);
      const breaker = this.circuitBreakers.get(providerName);
      const reason = skipReason(providerName)
        ?? (!provider || !provider.getConfig().enabled ? 'Provedor indisponível' : undefined)
        ?? (breaker && !breaker.isAvailable() ? 'Circuit breaker aberto' : undefined)
        ?? (attempts >= maxFallbacks ? 'Limite de tentativas atingido' : undefined);
      if (reason || !provider) {
        trace.push({ provider: providerName, status: 'skipped', reason });
        continue;
      }

      const attemptStart = Date.now();
      let attempted = false;
      let result: T;
      try {
        const execute = async () => {
          if (this.quotaManager && !(await this.quotaManager.reserve(provider.getConfig(), durable))) {
            return { reserved: false as const };
          }
          attempted = true;
          attempts++;
          return { reserved: true as const, result: await operation(provider) };
        };
        if (this.quotaManager && !(await this.quotaManager.isQuotaAvailable(providerName, provider.getConfig()))) {
          trace.push({ provider: providerName, status: 'skipped', reason: 'Cota local esgotada' });
          continue;
        }
        const outcome = breaker ? await breaker.execute(execute, value => value.reserved,
          error => !(error instanceof SourceDocumentError)) : await execute();
        if (!outcome.reserved) {
          trace.push({ provider: providerName, status: 'skipped', reason: 'Cota local esgotada' });
          continue;
        }
        result = outcome.result;
      } catch (error) {
        const reason = errorMessage(error);
        if (!attempted) {
          trace.push({ provider: providerName, status: 'skipped', reason });
          continue;
        }
        lastError = new Error(reason);
        const sourceError = error instanceof SourceDocumentError;
        const row: ProviderAttempt = {
          provider: providerName, status: 'error', reason, latencyMs: Date.now() - attemptStart,
          ...(sourceError ? { sourceError } : {}),
        };
        trace.push(row);
        if (!sourceError) {
          await observe?.(row);
          await this.recordHealth(providerName, false, reason);
        }
        await this.recordMetric(providerName, 'search', false, row.latencyMs!, reason);
        continue;
      }

      const empty = isEmpty(result);
      const row: ProviderAttempt = { provider: providerName, status: empty ? 'empty' : 'success', latencyMs: Date.now() - attemptStart };
      trace.push(row);
      await observe?.(row);
      await this.recordHealth(providerName, true);
      await this.recordMetric(providerName, 'search', true, row.latencyMs!);
      if (!empty) return { result, provider: providerName };
      firstEmpty ??= { result, provider: providerName };
    }

    if (firstEmpty) return firstEmpty;
    throw lastError || new Error('All providers failed');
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

  isCircuitAvailable(name: string): boolean {
    return this.circuitBreakers.get(name)?.isAvailable() ?? false;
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
