import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface SearchApiOrganicResult {
  position?: number;
  title?: string;
  link?: string;
  snippet?: string;
  domain?: string;
  date?: string;
}

interface SearchApiResponse {
  organic_results?: SearchApiOrganicResult[];
  search_information?: {
    total_results?: number;
  };
}

export class SearchApiSearchProvider extends SearchApiAdapter {
  readonly displayName = 'SearchAPI';

  constructor() {
    super('searchapi', 'https://www.searchapi.io');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    const params: Record<string, string | number> = {
      engine: 'google',
      q,
      api_key: config.apiKey || '',
      num: options?.maxResults || 10,
      safe: options?.safeSearch === false ? 'off' : 'active',
    };

    if (options?.language) params['hl'] = options.language;
    if (options?.region) params['gl'] = options.region.toLowerCase();
    if (options?.recencyDays) {
      params['tbs'] = options.recencyDays <= 1 ? 'qdr:d' : options.recencyDays <= 7 ? 'qdr:w' : options.recencyDays <= 30 ? 'qdr:m' : 'qdr:y';
    }

    const data = await this.makeRequest<SearchApiResponse>('get', '/api/v1/search', undefined, params);
    return {
      rawResults: data.organic_results || [],
      totalResults: data.search_information?.total_results,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as SearchApiOrganicResult[])
      .filter(item => item.title && item.link)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.link!,
        snippet: item.snippet || '',
        source: 'web',
        provider: this.providerName,
        score: item.position ? 1 / item.position : undefined,
        publishedAt: item.date ? new Date(item.date) : undefined,
        metadata: {
          domain: item.domain,
          position: item.position,
        },
      }));
  }
}
