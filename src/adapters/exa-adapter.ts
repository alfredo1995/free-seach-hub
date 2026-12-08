import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';

interface ExaSearchRequest {
  query: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  startPublishedDate?: string;
  endPublishedDate?: string;
  useAutoprompt?: boolean;
  type?: 'keyword' | 'neural';
  contents?: {
    text?: boolean;
    highlights?: boolean;
    summary?: boolean;
  };
}

interface ExaSearchResponse {
  results: Array<{
    url: string;
    title: string;
    text: string;
    highlights?: string[];
    score: number;
    publishedDate?: string;
    author?: string;
  }>;
}

interface ExaResult {
  url: string;
  title: string;
  text: string;
  highlights?: string[];
  score: number;
  publishedDate?: string;
  author?: string;
}

export class ExaSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Exa Search';
  readonly requiresApiKey = true;
  readonly freeTierLimits = { monthly: 1000, daily: 33 };

  constructor() {
    super('exa', 'https://api.exa.ai');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const payload: ExaSearchRequest = {
      query: q,
      numResults: options?.maxResults || 10,
      type: 'neural',
      contents: { text: true, highlights: true },
    };

    if (options?.includeDomains?.length) payload.includeDomains = options.includeDomains;
    if (options?.excludeDomains?.length) payload.excludeDomains = options.excludeDomains;
    if (options?.recencyDays) {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - options.recencyDays);
      payload.startPublishedDate = startDate.toISOString().split('T')[0];
    }

    const headers = {
      'x-api-key': this.config.apiKey || '',
    };

    const startTime = Date.now();
    const data = await this.makeRequest<ExaSearchResponse>('post', '/search', payload, undefined, headers);
    const tookMs = Date.now() - startTime;

    const results = this.normalizeResults(data.results);
    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: data.results.length,
      page: 1,
      perPage: options?.maxResults || 10,
      fromCache: false,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ExaResult[]).map(item => ({
      id: this.generateId(),
      title: item.title,
      url: item.url,
      snippet: item.text.substring(0, 500),
      source: 'web',
      provider: this.providerName,
      score: item.score,
      publishedAt: item.publishedDate ? new Date(item.publishedDate) : undefined,
      metadata: {
        highlights: item.highlights,
        author: item.author,
      },
    }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title && !!result.snippet;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('post', '/search', {
        query: 'test',
        numResults: 1,
      }, undefined, {
        'x-api-key': config.apiKey || '',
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
      limit: config.monthlyQuota || this.freeTierLimits.monthly || 1000,
      remaining: config.monthlyQuota || this.freeTierLimits.monthly || 1000,
      resetAt: new Date(Date.now() + 86400000),
      isExhausted: false,
    };
  }
}