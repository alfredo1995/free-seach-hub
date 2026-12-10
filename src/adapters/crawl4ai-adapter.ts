import type { SearchQuery, SearchResult, ProviderConfig, ProviderHealthStatus } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface Crawl4AiResult {
  title?: string;
  url?: string;
  snippet?: string;
  line?: string;
  source?: string;
  markdown?: string;
}

interface Crawl4AiSearchResponse {
  rows?: Crawl4AiResult[];
  results?: Crawl4AiResult[];
  usage?: {
    credits?: number;
  };
}

export class Crawl4AiSearchProvider extends SearchApiAdapter {
  readonly displayName = 'Crawl4AI';

  constructor() {
    super('crawl4ai', 'https://api.crawl4ai.com');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    const payload: Record<string, unknown> = {
      q: q.slice(0, 512),
      rich: false,
      deep: false,
    };

    if (options?.includeDomains?.length) payload['site'] = options.includeDomains.slice(0, 10).join(',');
    if (options?.excludeDomains?.length) payload['exclude_site'] = options.excludeDomains.slice(0, 10).join(',');

    const data = await this.makeRequest<Crawl4AiSearchResponse>('post', '/tools/search', payload, undefined, {
      'Authorization': `Bearer ${config.apiKey || ''}`,
    });

    return {
      rawResults: data.rows || data.results || [],
      usage: data.usage?.credits !== undefined ? { credits: data.usage.credits } : undefined,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as Crawl4AiResult[])
      .filter(item => item.title && item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.url!,
        snippet: item.snippet || item.line || (item.markdown ? item.markdown.slice(0, 500) : ''),
        source: 'web',
        provider: this.providerName,
        metadata: {
          crawl4aiSource: item.source,
          line: item.line,
          hasMarkdown: Boolean(item.markdown),
        },
      }));
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('post', '/tools/search/estimate', { q: 'health check' }, undefined, {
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
