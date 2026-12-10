import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface SerperOrganicResult {
  title?: string;
  link?: string;
  snippet?: string;
  position?: number;
  date?: string;
}

interface SerperSearchResponse {
  organic?: SerperOrganicResult[];
}

export class SerperSearchProvider extends SearchApiAdapter {
  readonly displayName = 'Serper';

  constructor() {
    super('serper', 'https://google.serper.dev');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    const payload: Record<string, unknown> = {
      q,
      num: Math.min(options?.maxResults || 10, 100),
    };

    if (options?.language) payload['hl'] = options.language;
    if (options?.region) payload['gl'] = options.region.toLowerCase();
    if (options?.safeSearch === false) payload['safe'] = 'off';
    else if (options?.safeSearch === true) payload['safe'] = 'active';
    if (options?.recencyDays) {
      payload['tbs'] = options.recencyDays <= 1 ? 'qdr:d' : options.recencyDays <= 7 ? 'qdr:w' : options.recencyDays <= 30 ? 'qdr:m' : 'qdr:y';
    }

    const data = await this.makeRequest<SerperSearchResponse>('post', '/search', payload, undefined, {
      'X-API-KEY': config.apiKey || '',
    });

    return { rawResults: data.organic || [] };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as SerperOrganicResult[])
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
          position: item.position,
        },
      }));
  }
}
