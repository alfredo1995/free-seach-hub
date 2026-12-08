export { SearchEngine, getSearchEngine, resetSearchEngine, createSearchEngine } from '@/core/search-engine';
export { ProviderManager } from '@/core/provider-manager';
export { CircuitBreaker, CircuitState, type CircuitBreakerStats } from '@/core/circuit-breaker';
export { QuotaManager } from '@/core/quota-manager';
export { ResultNormalizer, DeduplicationEngine } from '@/core/result-processor';