import { SearchEngine, getSearchEngine } from '@/core/search-engine';
import { ProviderManager } from '@/core/provider-manager';
import { ProviderFactory } from '@/providers/factory';
import { configurationManager } from '@/config';
import { getLogger } from '@/utils/logger';

const logger = getLogger().child({ component: 'main' });

export async function createSearchEngine(): Promise<SearchEngine> {
  const config = configurationManager.load();
  const engine = new SearchEngine(config);

  const providerManager = new ProviderManager(config.circuitBreaker);

  for (const providerName of ProviderFactory.getAvailableProviders()) {
    const providerConfig = config.providers[providerName];
    if (!providerConfig) continue;

    try {
      const provider = ProviderFactory.createProvider(providerName, providerConfig);
      if (provider.validateConfig() || !provider.requiresApiKey) {
        providerManager.register(provider);
        logger.info({ provider: providerName }, 'Provider registered');
      } else {
        logger.warn({ provider: providerName }, 'Provider config invalid, skipping');
      }
    } catch (error) {
      logger.error({ provider: providerName, error }, 'Failed to create provider');
    }
  }

  await engine.initialize();
  return engine;
}

export { SearchEngine, getSearchEngine, configurationManager, ProviderFactory };
export * from './types';
export * from './core/search-engine';
export * from './core/provider-manager';
export * from './core/circuit-breaker';
export * from './core/quota-manager';
export * from './core/result-processor';
export * from './providers/types';
export * from './providers/factory';
export * from './config';
export * from './storage';