import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface ZyteOrganicResult {
  rank?: number;
  title?: string;
  url?: string;
  snippet?: string;
  displayedUrl?: string;
}

interface ZyteSearchResponse {
  organicResults?: ZyteOrganicResult[];
}

export class ZyteSearchProvider extends SearchApiAdapter {
  readonly displayName = 'Zyte Search';

  constructor() {
    super('zyte', 'https://api.zyte.com');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    const requested = Math.min(options?.maxResults || 10, 100);
    const maxResults = Math.max(10, Math.ceil(requested / 10) * 10);
    const language = options?.language?.split('-')[0] || 'en';
    const payload: Record<string, unknown> = {
      domain: 'google.com',
      query: q,
      include: ['organic'],
      maxResults,
      queryParameters: {
        style: 'engineSpecific',
        gl: (options?.region || 'US').toLowerCase(),
        hl: language,
      },
    };

    if (options?.safeSearch !== undefined) {
      (payload['queryParameters'] as Record<string, unknown>)['safe'] = options.safeSearch ? 'active' : 'off';
    }

    const apiKey = config.apiKey || '';
    const auth = Buffer.from(`${apiKey}:`, 'utf8').toString('base64');
    const data = await this.makeRequest<ZyteSearchResponse>('post', '/v1/search', payload, undefined, {
      'Authorization': `Basic ${auth}`,
    });

    return { rawResults: data.organicResults || [] };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ZyteOrganicResult[])
      .map(item => ({ ...item, url: this.normalizeUrl(item.url) }))
      .filter(item => item.title && item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.url!,
        snippet: item.snippet || '',
        source: 'web',
        provider: this.providerName,
        score: item.rank ? 1 / item.rank : undefined,
        metadata: {
          displayedUrl: item.displayedUrl,
          position: item.rank,
        },
      }));
  }

  private normalizeUrl(url: string | undefined): string | undefined {
    if (!url) return undefined;
    if (url.startsWith('/')) return `https://www.google.com${url}`;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return `https://${url}`;
    return url;
  }
}
