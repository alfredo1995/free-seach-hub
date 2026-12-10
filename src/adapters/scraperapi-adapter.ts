import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';

interface ScraperApiOrganicResult {
  position?: number;
  title?: string;
  snippet?: string;
  link?: string;
  displayed_link?: string;
  highlighs?: string[];
  highlights?: string[];
}

interface ScraperApiSearchResponse {
  search_information?: {
    query_displayed?: string;
    total_results?: number;
  };
  organic_results?: ScraperApiOrganicResult[];
}

export class ScraperApiSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'ScraperAPI';
  readonly requiresApiKey = true;
  readonly freeTierLimits = {};

  constructor() {
    super('scraperapi', 'https://api.scraperapi.com');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const maxResults = options?.maxResults || 10;
    const params: Record<string, string | number> = {
      api_key: this.config.apiKey || '',
      query: q,
      num: maxResults,
      country_code: options?.region?.toLowerCase() || 'us',
      output_format: 'json',
    };

    if (options?.language) params['hl'] = options.language;
    if (options?.recencyDays) {
      const tbs = options.recencyDays <= 1 ? 'd' : options.recencyDays <= 7 ? 'w' : options.recencyDays <= 30 ? 'm' : 'y';
      params['tbs'] = tbs;
    }

    const startTime = Date.now();
    const data = await this.makeRequest<ScraperApiSearchResponse>('get', '/structured/google/search', undefined, params);
    const tookMs = Date.now() - startTime;

    const rawResults = data.organic_results || [];
    const results = this.normalizeResults(rawResults).slice(0, maxResults);
    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: data.search_information?.total_results ?? rawResults.length,
      page: 1,
      perPage: maxResults,
      fromCache: false,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ScraperApiOrganicResult[])
      .filter(item => item.title && item.link)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.link!,
        snippet: item.snippet || item.highlights?.[0] || item.highlighs?.[0] || '',
        source: 'web',
        provider: this.providerName,
        score: item.position ? 1 / item.position : undefined,
        metadata: {
          displayedLink: item.displayed_link,
          highlights: item.highlights || item.highlighs,
          position: item.position,
        },
      }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title && !!result.snippet;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('get', '/structured/google/search', undefined, {
        api_key: config.apiKey || '',
        query: 'test',
        num: 1,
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
}
