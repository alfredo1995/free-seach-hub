import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface ParallelSearchResult {
  url?: string;
  title?: string | null;
  publish_date?: string | null;
  excerpts?: string[];
}

interface ParallelSearchResponse {
  search_id?: string;
  results?: ParallelSearchResult[];
  usage?: Array<{ name?: string; count?: number }>;
}

export class ParallelSearchProvider extends SearchApiAdapter {
  readonly displayName = 'Parallel';
  override readonly requiresApiKey = false;

  constructor() {
    super('parallel', 'https://api.parallel.ai');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    if (!config.apiKey) {
      const objective = [
        q,
        options?.includeDomains?.length ? 'Prefer ' + options.includeDomains.join(', ') : '',
        options?.excludeDomains?.length ? 'Exclude ' + options.excludeDomains.join(', ') : '',
        options?.recencyDays ? `Prefer sources published within ${options.recencyDays} days` : '',
        options?.language ? 'Prefer sources in ' + options.language : '',
      ].filter(Boolean).join('. ');
      const { content, structured } = await this.callMcpTool('https://mcp.parallel.ai/mcp', 'web_search', {
        objective, search_queries: [q],
      });
      const result = (structured ?? (content ? JSON.parse(content) : undefined)) as ParallelSearchResponse | undefined;
      if (!Array.isArray(result?.results)) throw new Error('Parallel retornou uma resposta de busca inválida');
      return { rawResults: result.results };
    }
    const payload: Record<string, unknown> = {
      objective: `Find relevant web sources for the query: ${q}`,
      search_queries: [q],
      mode: 'fast',
      max_chars_total: 12000,
      advanced_settings: {
        max_results: Math.min(options?.maxResults || 10, 20),
      },
    };

    const advanced = payload['advanced_settings'] as Record<string, unknown>;
    if (options?.region) advanced['location'] = options.region.toLowerCase();

    const sourcePolicy: Record<string, unknown> = {};
    if (options?.includeDomains?.length) sourcePolicy['include_domains'] = options.includeDomains;
    if (options?.excludeDomains?.length) sourcePolicy['exclude_domains'] = options.excludeDomains;
    if (options?.recencyDays) {
      const afterDate = new Date();
      afterDate.setDate(afterDate.getDate() - options.recencyDays);
      sourcePolicy['after_date'] = afterDate.toISOString().split('T')[0];
    }
    if (Object.keys(sourcePolicy).length) advanced['source_policy'] = sourcePolicy;

    const data = await this.makeRequest<ParallelSearchResponse>('post', '/v1/search', payload, undefined, {
      'x-api-key': config.apiKey || '',
    });

    return { rawResults: data.results || [] };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ParallelSearchResult[])
      .filter(item => item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title || item.url!,
        url: item.url!,
        snippet: item.excerpts?.join('\n') || '',
        source: 'web',
        provider: this.providerName,
        publishedAt: item.publish_date ? new Date(item.publish_date) : undefined,
        metadata: {
          excerpts: item.excerpts,
        },
      }));
  }
}
