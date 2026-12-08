import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import { getLogger } from '@/utils/logger';

interface BraveSearchResponse {
  type: string;
  query: { original: string; altered?: string };
  mixed: {
    main: { results: Array<{ type: string; index: number }> };
    type: string;
  };
  web?: {
    results: Array<{
      url: string;
      title: string;
      description: string;
      age?: string;
      language?: string;
      family_friendly?: boolean;
      thumbnail?: { src: string };
    }>;
  };
  news?: {
    results: Array<{
      url: string;
      title: string;
      description: string;
      age?: string;
      source?: string;
    }>;
  };
}

interface BraveWebResult {
  url: string;
  title: string;
  description: string;
  age?: string;
  language?: string;
  family_friendly?: boolean;
  thumbnail?: { src: string };
}

export class BraveSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Brave Search';
  readonly requiresApiKey = true;
  readonly freeTierLimits = { monthly: 2000, daily: 67 };

  constructor() {
    super('brave', 'https://api.search.brave.com/res/v1');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const params: Record<string, string> = {
      q,
      count: String(options?.maxResults || 10),
      safesearch: options?.safeSearch ? 'strict' : 'moderate',
    };

    if (options?.language) params['search_lang'] = options.language;
    if (options?.region) params['country'] = options.region.toUpperCase();
    if (options?.recencyDays) {
      const freshnessMap: Record<number, string> = { 1: 'pd', 7: 'pw', 30: 'pm', 365: 'py' };
      const freshness = Object.entries(freshnessMap)
        .filter(([days]) => options.recencyDays! >= parseInt(days, 10))
        .pop()?.[1];
      if (freshness) params['freshness'] = freshness;
    }

    const headers = {
      'X-Subscription-Token': this.config.apiKey || '',
    };

    const startTime = Date.now();
    const data = await this.makeRequest<BraveSearchResponse>('get', '/web/search', undefined, params, headers);
    const tookMs = Date.now() - startTime;

    const results = this.normalizeResults(data.web?.results || []);
    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: data.web?.results.length,
      page: 1,
      perPage: options?.maxResults || 10,
      fromCache: false,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as BraveWebResult[]).map(item => ({
      id: this.generateId(),
      title: item.title,
      url: item.url,
      snippet: item.description,
      source: 'web',
      provider: this.providerName,
      metadata: {
        age: item.age,
        language: item.language,
        familyFriendly: item.family_friendly,
        thumbnail: item.thumbnail?.src,
      },
    }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title && !!result.snippet;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('get', '/web/search', undefined, { q: 'test', count: '1' }, {
        'X-Subscription-Token': config.apiKey || '',
      });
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
    return {
      provider: this.providerName,
      used: 0,
      limit: config.monthlyQuota || this.freeTierLimits.monthly || 2000,
      remaining: config.monthlyQuota || this.freeTierLimits.monthly || 2000,
      resetAt: new Date(Date.now() + 86400000),
      isExhausted: false,
    };
  }
}