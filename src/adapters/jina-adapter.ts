import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';

interface JinaSearchRequest {
  q: string;
  num?: number;
  site?: string;
  recency_days?: number;
}

interface JinaSearchResponse {
  code: number;
  data: Array<{
    url: string;
    title: string;
    description: string;
    publishedTime?: string;
  }>;
}

interface JinaResult {
  url: string;
  title: string;
  description: string;
  publishedTime?: string;
}

export class JinaSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Jina AI Search';
  readonly requiresApiKey = true;
  readonly freeTierLimits = { monthly: 10000, daily: 333 };

  constructor() {
    super('jina', 'https://s.jina.ai');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const params: Record<string, string> = {
      q,
      num: String(options?.maxResults || 10),
    };

    if (options?.recencyDays) params['recency_days'] = String(options.recencyDays);

    const headers = this.config.apiKey ? {
      'Authorization': `Bearer ${this.config.apiKey}`,
    } : undefined;

    const startTime = Date.now();
    const data = await this.makeRequest<JinaSearchResponse>('get', '/search', undefined, params, headers);
    const tookMs = Date.now() - startTime;

    const results = this.normalizeResults(data.data);
    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: data.data.length,
      page: 1,
      perPage: options?.maxResults || 10,
      fromCache: false,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as JinaResult[]).map(item => ({
      id: this.generateId(),
      title: item.title,
      url: item.url,
      snippet: item.description,
      source: 'web',
      provider: this.providerName,
      publishedAt: item.publishedTime ? new Date(item.publishedTime) : undefined,
    }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title && !!result.snippet;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('get', '/search', undefined, { q: 'test', num: '1' }, config.apiKey ? {
        'Authorization': `Bearer ${config.apiKey}`,
      } : undefined);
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
      limit: config.monthlyQuota || this.freeTierLimits.monthly || 10000,
      remaining: config.monthlyQuota || this.freeTierLimits.monthly || 10000,
      resetAt: new Date(Date.now() + 86400000),
      isExhausted: false,
    };
  }
}