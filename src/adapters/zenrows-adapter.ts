import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';

interface ZenrowsOrganicResult {
  position?: number;
  title?: string;
  url?: string;
  snippet?: string;
  description?: string;
  source_name?: string;
  displayed_url?: string;
  date?: string | null;
}

interface ZenrowsParsedResults {
  organic_results?: ZenrowsOrganicResult[];
  [key: string]: unknown;
}

interface ZenrowsSearchResponse {
  parsed?: ZenrowsParsedResults;
}

export class ZenrowsSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Zenrows';
  readonly requiresApiKey = true;
  readonly freeTierLimits = {};

  constructor() {
    super('zenrows', 'https://api.zenrows.com/v1');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const maxResults = options?.maxResults || 10;
    const country = options?.region?.toLowerCase() || 'us';
    const googleUrl = this.buildGoogleUrl(q, options, maxResults);

    const params: Record<string, string | number> = {
      apikey: this.config.apiKey || '',
      url: googleUrl,
      mode: 'auto',
      extract: 'auto',
      proxy_country: country,
    };

    const startTime = Date.now();
    const data = await this.makeRequest<ZenrowsSearchResponse>('get', '/', undefined, params);
    const tookMs = Date.now() - startTime;

    const parsed = data.parsed || {};
    const rawResults = this.extractOrganicResults(parsed);
    const results = this.normalizeResults(rawResults).slice(0, maxResults);
    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: rawResults.length,
      page: 1,
      perPage: maxResults,
      fromCache: false,
    };
  }

  private buildGoogleUrl(query: string, options: SearchQuery['options'], maxResults: number): string {
    const params = new URLSearchParams({
      q: query,
      hl: options?.language || 'en',
      gl: options?.region?.toUpperCase() || 'US',
      num: String(maxResults),
    });
    return `https://www.google.com/search?${params.toString()}`;
  }

  private extractOrganicResults(parsed: ZenrowsParsedResults): ZenrowsOrganicResult[] {
    if (Array.isArray(parsed.organic_results)) {
      return parsed.organic_results;
    }

    for (const [key, value] of Object.entries(parsed)) {
      if (key.endsWith('_results') && Array.isArray(value)) {
        return value as ZenrowsOrganicResult[];
      }
    }

    return [];
  }

  private normalizeUrl(url: string | undefined): string | undefined {
    if (!url) return undefined;
    if (url.startsWith('/')) return `https://www.google.com${url}`;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return `https://${url}`;
    return url;
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ZenrowsOrganicResult[])
      .map(item => ({ ...item, url: this.normalizeUrl(item.url) }))
      .filter(item => item.title && item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.url!,
        snippet: item.snippet || item.description || '',
        source: 'web',
        provider: this.providerName,
        score: item.position ? 1 / item.position : undefined,
        publishedAt: item.date ? new Date(item.date) : undefined,
        metadata: {
          sourceName: item.source_name,
          displayedUrl: item.displayed_url,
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
      const googleUrl = this.buildGoogleUrl('test', undefined, 1);
      await this.makeRequest('get', '/', undefined, {
        apikey: config.apiKey || '',
        url: googleUrl,
        mode: 'auto',
        extract: 'auto',
        proxy_country: 'us',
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
