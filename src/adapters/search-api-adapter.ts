import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';

export interface SearchApiPayload {
  rawResults: unknown[];
  totalResults?: number;
  usage?: Record<string, unknown>;
}

export abstract class SearchApiAdapter extends BaseProviderAdapter {
  readonly requiresApiKey: boolean = true;
  readonly freeTierLimits: { monthly?: number; daily?: number; requestsPerSecond?: number } = {};

  protected abstract executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload>;

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const maxResults = options?.maxResults || 10;
    const startTime = Date.now();

    const payload = await this.executeSearch(query, this.config);
    const tookMs = Date.now() - startTime;
    const results = this.normalizeResults(payload.rawResults)
      .slice(0, maxResults)
      .map(r => ({ ...r, provider: this.providerName }));

    return {
      results,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: payload.totalResults ?? payload.rawResults.length,
      page: 1,
      perPage: maxResults,
      fromCache: false,
      ...(payload.usage ? { usage: payload.usage } : {}),
    };
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.executeSearch({ query: 'test', options: { maxResults: 1 } }, config);
      return {
        provider: this.providerName,
        healthy: true,
        lastCheck: new Date(),
        latencyMs: Date.now() - startTime,
        consecutiveFailures: 0,
        circuitOpen: false,
      };
    } catch (error) {
      return {
        provider: this.providerName,
        healthy: false,
        lastCheck: new Date(),
        latencyMs: Date.now() - startTime,
        error: (error as Error).message,
        consecutiveFailures: 1,
        circuitOpen: false,
      };
    }
  }

  override async getQuotaStatus(config: ProviderConfig): Promise<ProviderQuotaStatus> {
    const limit = config.monthlyQuota || 0;
    return {
      provider: this.providerName,
      used: 0,
      limit,
      remaining: limit,
      resetAt: new Date(Date.now() + 86400000),
      isExhausted: false,
    };
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title;
  }
}
