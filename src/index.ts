// Main entry point for free-search-hub package
// Public API exports for consumers

// Core engine
export {
  SearchEngine,
  getSearchEngine,
  resetSearchEngine,
  createSearchEngine,
  ProviderManager,
  CircuitBreaker,
  CircuitState,
  type CircuitBreakerStats,
  QuotaManager,
  ResultNormalizer,
  DeduplicationEngine,
} from '@/core';

// Providers
export {
  ProviderFactory,
  type SearchProvider,
  type ProviderAdapter,
  type ProviderRegistry,
} from '@/providers';

// Types
export * from '@/types';

// Adapters
export {
  BaseProviderAdapter,
  BraveSearchProvider,
  TavilySearchProvider,
  ExaSearchProvider,
  JinaSearchProvider,
  DuckDuckGoSearchProvider,
  RSSSearchProvider,
  AtomSearchProvider,
  SitemapSearchProvider,
} from '@/adapters';

// Configuration
export {
  ConfigurationManager,
  configurationManager,
} from '@/config';

// Storage
export {
  createStorage,
  getStorage,
  getStorageType,
  resetStorage,
  type StorageOptions,
  type StorageBackend,
  JsonStorageManager,
  SQLiteStorageManager,
} from '@/storage';