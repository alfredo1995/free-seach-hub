import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';

interface ScrapingBeeOrganicResult {
  position?: number;
  title?: string;
  url?: string;
  description?: string;
  displayed_url?: string;
  domain?: string;
  date?: string | null;
  date_utc?: string | null;
}

interface ScrapingBeeSearchResponse {
  organic_results?: ScrapingBeeOrganicResult[];
  meta_data?: {
    number_of_results?: number;
    url?: string;
  };
}

export class ScrapingBeeSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'ScrapingBee';
  readonly requiresApiKey = true;
  readonly freeTierLimits = {};

  constructor() {
    super('scrapingbee', 'https://app.scrapingbee.com/api/v1');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const maxResults = options?.maxResults || 10;
    const params: Record<string, string | number | boolean> = {
      search: q,
      search_type: 'classic',
      page: 1,
      pages: 1,
      light_request: false,
      country_code: options?.region?.toLowerCase() || 'us',
      language: options?.language || 'en',
    };

    if (options?.recencyDays) {
      const dateRange = options.recencyDays <= 1 ? 'past_day' : options.recencyDays <= 7 ? 'past_week' : options.recencyDays <= 30 ? 'past_month' : 'past_year';
      params['date_range'] = dateRange;
    }

    const headers = {
      'Authorization': `Bearer ${this.config.apiKey || ''}`,
    };

    const startTime = Date.now();
    const data = await this.makeRequest<ScrapingBeeSearchResponse>('get', '/google', undefined, params, headers);
    const tookMs = Date.now() - startTime;

    const rawResults = data.organic_results || [];
    const results = this.normalizeResults(rawResults).slice(0, maxResults);
    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: data.meta_data?.number_of_results ?? rawResults.length,
      page: 1,
      perPage: maxResults,
      fromCache: false,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ScrapingBeeOrganicResult[])
      .filter(item => item.title && item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.url!,
        snippet: item.description || '',
        source: 'web',
        provider: this.providerName,
        score: item.position ? 1 / item.position : undefined,
        publishedAt: item.date_utc || item.date ? new Date(item.date_utc || item.date!) : undefined,
        metadata: {
          displayedUrl: item.displayed_url,
          domain: item.domain,
          position: item.position,
        },
      }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('get', '/google', undefined, {
        search: 'test',
        search_type: 'classic',
        light_request: true,
      }, {
        'Authorization': `Bearer ${config.apiKey || ''}`,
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
