import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface LinkupResult {
  name?: string;
  url?: string;
  content?: string;
  favicon?: string;
  type?: string;
  publishedAt?: string;
}

interface LinkupSearchResponse {
  results?: LinkupResult[];
}

export class LinkupSearchProvider extends SearchApiAdapter {
  readonly displayName = 'Linkup';

  constructor() {
    super('linkup', 'https://api.linkup.so');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    const maxResults = Math.min(options?.maxResults || 10, 20);
    const payload: Record<string, unknown> = {
      q,
      depth: 'fast',
      outputType: 'searchResults',
      maxResults,
    };

    if (options?.includeDomains?.length) payload['includeDomains'] = options.includeDomains;
    if (options?.excludeDomains?.length) payload['excludeDomains'] = options.excludeDomains;
    if (options?.recencyDays) {
      const fromDate = new Date();
      fromDate.setDate(fromDate.getDate() - options.recencyDays);
      payload['fromDate'] = fromDate.toISOString().split('T')[0];
    }

    const data = await this.makeRequest<LinkupSearchResponse>('post', '/v1/search', payload, undefined, {
      'Authorization': `Bearer ${config.apiKey || ''}`,
    });

    return { rawResults: data.results || [] };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as LinkupResult[])
      .filter(item => item.name && item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.name!,
        url: item.url!,
        snippet: item.content || '',
        source: 'web',
        provider: this.providerName,
        publishedAt: item.publishedAt ? new Date(item.publishedAt) : undefined,
        metadata: {
          favicon: item.favicon,
          type: item.type,
        },
      }));
  }
}
