import type {
  SearchQuery,
  SearchResult,
  SearchResponse,
  ProviderConfig,
  ProviderQuotaStatus,
  ProviderHealthStatus,
} from '@/types';

export type { ProviderConfig } from '@/types';

export interface SearchProvider {
  readonly name: string;
  readonly displayName: string;
  readonly requiresApiKey: boolean;
  readonly freeTierLimits: {
    monthly?: number;
    daily?: number;
    requestsPerSecond?: number;
  };

  initialize(config: ProviderConfig): Promise<void>;
  search(query: SearchQuery): Promise<SearchResponse>;
  healthCheck(): Promise<ProviderHealthStatus>;
  getQuotaStatus(): Promise<ProviderQuotaStatus>;
  validateConfig(): boolean;
  getConfig(): ProviderConfig;
  updateConfig(config: ProviderConfig): void;
  shutdown(): Promise<void>;
}

export interface ProviderAdapter {
  readonly providerName: string;
  search(query: SearchQuery): Promise<SearchResponse>;
  healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus>;
  getQuotaStatus(config: ProviderConfig): Promise<ProviderQuotaStatus>;
  normalizeResults(rawResults: unknown[]): SearchResult[];
  validateResult(result: SearchResult): boolean;
  updateConfig(config: ProviderConfig): void;
}

export interface ProviderRegistry {
  register(provider: SearchProvider): void;
  unregister(name: string): void;
  get(name: string): SearchProvider | undefined;
  getAll(): SearchProvider[];
  getEnabled(): SearchProvider[];
  getByPriority(): SearchProvider[];
}