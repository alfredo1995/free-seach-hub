import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';
import { readAccountUsage } from '@/providers/account-usage';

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
    if (options?.region) payload['country'] = options.region.split('-')[0]!.toUpperCase();
    if (options?.safeSearch !== undefined) payload['safe'] = options.safeSearch;
    if (options?.recencyDays) {
      payload['tbs'] = options.recencyDays <= 1 ? 'qdr:d' : options.recencyDays <= 7 ? 'qdr:w' : options.recencyDays <= 30 ? 'qdr:m' : 'qdr:y';
    }

    let credential = config.apiKey;
    if (config.verifyFreeAccount && credential) {
      const usage = await readAccountUsage('firecrawl', credential, config.timeoutMs).catch(() => undefined);
      const required = 2 * Math.ceil(Number(payload['limit']) / 10);
      if (!usage?.freePlan || (usage.remaining ?? 0) < required) credential = undefined;
    }
    const data = await this.makeRequest<FirecrawlSearchResponse>('post', '/v2/search', payload, undefined, {
      ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
    });
    if (data.success === false || !Array.isArray(data.data?.web)) {
      throw new Error('Firecrawl retornou uma resposta de busca inválida');
    }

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
