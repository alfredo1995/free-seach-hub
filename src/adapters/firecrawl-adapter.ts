import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface FirecrawlWebResult {
  title?: string;
  description?: string;
  url?: string;
  markdown?: string | null;
  position?: number;
  metadata?: {
    title?: string;
    description?: string;
    sourceURL?: string;
    url?: string;
    statusCode?: number;
  };
}

interface FirecrawlSearchResponse {
  success?: boolean;
  data?: {
    web?: FirecrawlWebResult[];
  };
  creditsUsed?: number;
}

export class FirecrawlSearchProvider extends SearchApiAdapter {
  readonly displayName = 'Firecrawl';

  constructor() {
    super('firecrawl', 'https://api.firecrawl.dev');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    const payload: Record<string, unknown> = {
      query: q,
      limit: Math.min(options?.maxResults || 10, 100),
      sources: [{ type: 'web' }],
    };

    if (options?.includeDomains?.length) payload['includeDomains'] = options.includeDomains;
    if (options?.excludeDomains?.length) payload['excludeDomains'] = options.excludeDomains;
    if (options?.region) payload['country'] = options.region.toUpperCase();
    if (options?.safeSearch !== undefined) payload['safe'] = options.safeSearch;
    if (options?.recencyDays) {
      payload['tbs'] = options.recencyDays <= 1 ? 'qdr:d' : options.recencyDays <= 7 ? 'qdr:w' : options.recencyDays <= 30 ? 'qdr:m' : 'qdr:y';
    }

    const data = await this.makeRequest<FirecrawlSearchResponse>('post', '/v2/search', payload, undefined, {
      'Authorization': `Bearer ${config.apiKey || ''}`,
    });

    return {
      rawResults: data.data?.web || [],
      usage: data.creditsUsed !== undefined ? { creditsUsed: data.creditsUsed } : undefined,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as FirecrawlWebResult[])
      .filter(item => item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title || item.metadata?.title || item.url!,
        url: item.url!,
        snippet: item.description || item.metadata?.description || (item.markdown ? item.markdown.slice(0, 500) : ''),
        source: 'web',
        provider: this.providerName,
        score: item.position ? 1 / item.position : undefined,
        metadata: {
          statusCode: item.metadata?.statusCode,
          hasMarkdown: Boolean(item.markdown),
        },
      }));
  }
}
