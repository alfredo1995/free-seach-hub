export interface SearchQuery {
  query: string;
  options?: SearchOptions;
}

export interface SearchOptions {
  provider?: string;
  category?: 'search' | 'scraping' | 'crawling' | 'discovery';
  bypassCache?: boolean;
  sourceUrls?: string[];
  maxResults?: number;
  language?: string;
  region?: string;
  safeSearch?: boolean;
  timeRange?: TimeRange;
  includeDomains?: string[];
  excludeDomains?: string[];
  recencyDays?: number;
}

export type TimeRange = 'day' | 'week' | 'month' | 'year' | 'all';

export interface SearchResult {
  id: string;
  title: string;
  url: string;
  snippet: string;
  source: string;
  provider: string;
  score?: number;
  publishedAt?: Date;
  metadata?: Record<string, unknown>;
}

export interface NormalizedSearchResult extends SearchResult {
  normalizedScore: number;
  deduplicationKey: string;
}

export interface ProviderConfig {
  name: string;
  enabled: boolean;
  apiKey?: string;
  actorId?: string;
  actorInput?: Record<string, unknown>;
  baseUrl?: string;
  monthlyQuota?: number;
  dailyQuota?: number;
  freeOnly?: boolean;
  verifyFreeAccount?: boolean;
  userAgent?: string;
  respectRobotsTxt?: boolean;
  priority: number;
  timeoutMs: number;
  maxRetries: number;
  customHeaders?: Record<string, string>;
}

export interface ProviderQuotaStatus {
  provider: string;
  used: number;
  limit: number;
  remaining: number;
  resetAt: Date;
  isExhausted: boolean;
  daily?: QuotaPeriod;
  monthly?: QuotaPeriod;
}

export interface QuotaPeriod {
  used: number;
  limit: number | null;
  remaining: number | null;
  resetAt: Date;
}

export interface ProviderHealthStatus {
  provider: string;
  healthy: boolean;
  lastCheck: Date;
  latencyMs?: number;
  error?: string;
  consecutiveFailures: number;
  circuitOpen: boolean;
  circuitOpenUntil?: Date;
}

export interface SearchResponse {
  results: SearchResult[];
  provider: string;
  query: string;
  tookMs: number;
  totalResults?: number;
  page: number;
  perPage: number;
  fromCache: boolean;
  usage?: Record<string, unknown>;
  execution?: import('@/core/operations').SearchExecution;
}

export interface FallbackConfig {
  providers: string[];
  maxFallbacks: number;
  cooldownMs: number;
  respectRetryAfter: boolean;
}

export interface CircuitBreakerConfig {
  threshold: number;
  timeoutMs: number;
  resetTimeoutMs: number;
}

export interface CacheConfig {
  enabled: boolean;
  ttlSeconds: number;
  redisUrl?: string;
}

export interface DiscoveryConfig {
  userAgent: string;
  respectRobotsTxt: boolean;
  maxConcurrent: number;
  timeoutMs: number;
  maxPagesPerDomain: number;
}

export interface MetricsConfig {
  enabled: boolean;
  retentionDays: number;
}

export interface ServerConfig {
  host: string;
  port: number;
  nodeEnv: string;
  logLevel: string;
  apiKey?: string;
  adminApiKey?: string;
  allowedOrigins?: string[];
  zeroCostOnly?: boolean;
}

export interface AppConfig {
  server: ServerConfig;
  providers: Record<string, ProviderConfig>;
  fallback: FallbackConfig;
  circuitBreaker: CircuitBreakerConfig;
  cache: CacheConfig;
  discovery: DiscoveryConfig;
  metrics: MetricsConfig;
  databaseUrl: string;
  quotaResetDay: number;
}
