import type { SearchQuery, SearchResult, ProviderConfig, ProviderHealthStatus } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface ApifyActorResponse {
  data?: {
    id?: string;
    name?: string;
    title?: string;
    username?: string;
  };
}

export class ApifySearchProvider extends SearchApiAdapter {
  readonly displayName = 'Apify';

  constructor() {
    super('apify', 'https://api.apify.com');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const actorId = config.actorId;
    if (!actorId) {
      throw new Error('Apify actorId is required');
    }

    const { query: q, options } = query;
    const maxResults = options?.maxResults || 10;
    const input = {
      query: q,
      searchQuery: q,
      keyword: q,
      keywords: [q],
      queries: [q],
      searchQueries: [q],
      maxResults,
      max_results: maxResults,
      limit: maxResults,
      language: options?.language,
      country: options?.region,
      includeDomains: options?.includeDomains,
      excludeDomains: options?.excludeDomains,
      recencyDays: options?.recencyDays,
      ...config.actorInput,
    };

    const data = await this.makeRequest<unknown>(
      'post',
      `/v2/actors/${encodeURIComponent(actorId.replace('/', '~'))}/run-sync-get-dataset-items`,
      input,
      { limit: maxResults, format: 'json', clean: true },
      { 'Authorization': `Bearer ${config.apiKey || ''}` }
    );

    return {
      rawResults: this.extractItems(data),
      totalResults: this.extractItems(data).length,
    };
  }

  private extractItems(data: unknown): unknown[] {
    if (!Array.isArray(data)) return [];

    return data.flatMap(item => {
      if (!item || typeof item !== 'object') return [item];
      const record = item as Record<string, unknown>;
      for (const key of ['results', 'items', 'organic_results', 'organicResults', 'data']) {
        const value = record[key];
        if (Array.isArray(value)) return value;
      }
      return [item];
    });
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as Record<string, unknown>[])
      .map(item => {
        const url = this.firstString(item, ['url', 'link', 'href', 'sourceUrl', 'source_url', 'website']);
        const title = this.firstString(item, ['title', 'name', 'headline']);
        const snippet = this.firstString(item, ['snippet', 'description', 'summary', 'text', 'content', 'excerpt']);
        const publishedAt = this.firstString(item, ['publishedAt', 'published_at', 'date', 'publishedDate']);
        return {
          id: this.generateId(),
          title: title || url || 'Untitled',
          url: this.normalizeUrl(url),
          snippet: snippet || '',
          source: 'web',
          provider: this.providerName,
          publishedAt: publishedAt ? new Date(publishedAt) : undefined,
          metadata: item,
        };
      })
      .filter(result => result.url && result.title);
  }

  private normalizeUrl(url: string | undefined): string {
    if (!url) return '';
    if (url.startsWith('/')) return `https://www.google.com${url}`;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return `https://${url}`;
    return url;
  }

  private firstString(item: Record<string, unknown>, keys: string[]): string | undefined {
    for (const key of keys) {
      const value = item[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    if (!config.actorId) {
      return {
        provider: this.providerName,
        healthy: false,
        lastCheck: new Date(),
        error: 'Apify actorId is required',
        consecutiveFailures: 1,
        circuitOpen: false,
      };
    }

    const startTime = Date.now();
    try {
      await this.makeRequest<ApifyActorResponse>('get', `/v2/actors/${encodeURIComponent(config.actorId.replace('/', '~'))}`, undefined, undefined, {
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
}
