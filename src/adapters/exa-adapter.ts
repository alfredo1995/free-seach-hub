import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import { errorMessage } from '@/core/operations';

interface ExaSearchRequest {
  query: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  startPublishedDate?: string;
  endPublishedDate?: string;
  useAutoprompt?: boolean;
  type?: 'keyword' | 'neural';
  contents?: {
    text?: boolean;
    highlights?: boolean;
    summary?: boolean;
  };
}

interface ExaSearchResponse {
  results: Array<{
    url: string;
    title: string;
    text: string;
    highlights?: string[];
    score: number;
    publishedDate?: string;
    author?: string;
  }>;
}

interface ExaResult {
  url: string;
  title: string;
  text: string;
  highlights?: string[];
  score: number;
  publishedDate?: string;
  author?: string;
}

export class ExaSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Exa Search';
  readonly requiresApiKey = false;
  readonly freeTierLimits = { monthly: 1000, daily: 33 };

  constructor() {
    super('exa', 'https://api.exa.ai');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const payload: ExaSearchRequest = {
      query: q,
      numResults: options?.maxResults || 10,
      type: 'neural',
      contents: { text: true, highlights: true },
    };

    if (options?.includeDomains?.length) payload.includeDomains = options.includeDomains;
    if (options?.excludeDomains?.length) payload.excludeDomains = options.excludeDomains;
    if (options?.recencyDays) {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - options.recencyDays);
      payload.startPublishedDate = startDate.toISOString().split('T')[0];
    }

    const headers = {
      'x-api-key': this.config.apiKey || '',
    };

    const startTime = Date.now();
    let results: SearchResult[];
    
    if (this.config.apiKey) {
      try {
        const data = await this.makeRequest<ExaSearchResponse>('post', '/search', payload, undefined, headers);
        results = this.normalizeResults(data.results);
      } catch (error) {
        this.logger.warn({ error: errorMessage(error) }, 'Exa API key search failed, trying free MCP');
        const freeResults = await this.searchFree(query);
        results = this.normalizeResults(freeResults);
      }
    } else {
      const freeResults = await this.searchFree(query);
      results = this.normalizeResults(freeResults);
    }
    const tookMs = Date.now() - startTime;

    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: results.length,
      page: 1,
      perPage: options?.maxResults || 10,
      fromCache: false,
    };
  }

  private async searchFree({ query, options }: SearchQuery): Promise<ExaResult[]> {
    const domains = options?.includeDomains?.join(', ');
    const exclusions = options?.excludeDomains?.join(', ');
    const objective = [
      query, domains ? `Prefer sources on ${domains}.` : '', exclusions ? `Exclude sources on ${exclusions}.` : '',
      options?.recencyDays ? `Prefer sources published within ${options.recencyDays} days.` : '',
      options?.language ? `Prefer sources in ${options.language}.` : '',
    ].filter(Boolean).join(' ');
    const { content } = await this.callMcpTool('https://mcp.exa.ai/mcp', 'web_search_exa', {
      query, objective, numResults: Math.min(options?.maxResults || 10, 10),
    });
    return content.split(/\r?\n---\r?\n+(?=Title:)/).flatMap(section => {
      const title = /^Title:\s*(.+)$/m.exec(section)?.[1]?.trim();
      const url = /^URL:\s*(https?:\/\/\S+)\s*$/m.exec(section)?.[1];
      const published = /^Published:\s*(\d{4}-\d{2}-\d{2}[^\r\n]*)$/m.exec(section)?.[1];
      const text = section.split(/^Highlights:\s*$/m)[1]?.trim().slice(0, 500) ?? '';
      return title && url ? [{ title, url, text, publishedDate: published, score: 0 }] : [];
    });
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as ExaResult[]).map(item => ({
      id: this.generateId(),
      title: item.title,
      url: item.url,
      snippet: item.text.substring(0, 500),
      source: 'web',
      provider: this.providerName,
      score: item.score,
      publishedAt: item.publishedDate ? new Date(item.publishedDate) : undefined,
      metadata: {
        highlights: item.highlights,
        author: item.author,
      },
    }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title && !!result.snippet;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      if (!config.apiKey) await this.searchFree({ query: 'Node.js documentation', options: { maxResults: 1 } });
      else await this.makeRequest('post', '/search', {
        query: 'test',
        numResults: 1,
      }, undefined, {
        'x-api-key': config.apiKey || '',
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

  override async getQuotaStatus(config: ProviderConfig): Promise<ProviderQuotaStatus> {
    return {
      provider: this.providerName,
      used: 0,
      limit: config.monthlyQuota || this.freeTierLimits.monthly || 1000,
      remaining: config.monthlyQuota || this.freeTierLimits.monthly || 1000,
      resetAt: new Date(Date.now() + 86400000),
      isExhausted: false,
    };
  }
}
