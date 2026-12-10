import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface ContextDevResult {
  title?: string;
  url?: string;
  description?: string;
  position?: number;
}

interface ContextDevSearchResponse {
  requestId?: string;
  results?: ContextDevResult[];
  usage?: {
    searches?: number;
    pages?: number;
  };
}

export class ContextDevSearchProvider extends SearchApiAdapter {
  readonly displayName = 'Context.dev';
  override readonly requiresApiKey = false;

  constructor() {
    super('contextdev', 'https://api.context.dev');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    const payload: Record<string, unknown> = {
      query: q,
      numResults: Math.min(options?.maxResults || 10, config.apiKey ? 100 : 5),
      ...(options?.region ? { country: options.region.split('-')[0]!.toLowerCase() } : {}),
      ...(config.apiKey ? { descriptionMaxCharacters: 600 } : {}),
    };

    if (options?.language && config.apiKey) {
      payload['languages'] = [options.language.split('-')[0]];
    }
    if (options?.includeDomains?.length) payload['includeDomains'] = options.includeDomains;
    if (options?.excludeDomains?.length) payload['excludeDomains'] = options.excludeDomains;

    if (options?.recencyDays) {
      payload['freshness'] = options.recencyDays <= 1
        ? 'last_24_hours'
        : options.recencyDays <= 7
          ? 'last_week'
          : options.recencyDays <= 30
            ? 'last_month'
            : 'last_year';
    }

    const headers: Record<string, string> = {};
    if (config.apiKey) headers['Authorization'] = `Bearer ${config.apiKey}`;

    const data = await this.makeRequest<ContextDevSearchResponse>('post', '/v1/web/search', payload, undefined, headers);
    if (!Array.isArray(data.results)) throw new Error('Context.dev retornou uma resposta de busca inválida');

    return {
      rawResults: data.results || [],
      usage: data.usage ? { ...data.usage } : undefined,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ContextDevResult[])
      .filter(item => item.title && item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.url!,
        snippet: item.description || '',
        source: 'web',
        provider: this.providerName,
        score: item.position ? 1 / item.position : undefined,
        metadata: {
          position: item.position,
        },
      }));
  }
}
