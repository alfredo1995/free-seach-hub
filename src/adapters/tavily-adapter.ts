import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import { readAccountUsage } from '@/providers/account-usage';

interface TavilySearchRequest {
  query: string;
  search_depth?: 'basic' | 'advanced';
  topic?: 'general' | 'news';
  max_results?: number;
  include_domains?: string[];
  exclude_domains?: string[];
  include_answer?: boolean;
  include_raw_content?: boolean;
  include_images?: boolean;
}

interface TavilySearchResponse {
  query: string;
  follow_up_questions?: string[];
  answer?: string;
  images?: Array<{ url: string; description: string }>;
  results: Array<{
    url: string;
    title: string;
    content: string;
    score: number;
    raw_content?: string;
  }>;
}

interface TavilyResult {
  url: string;
  title: string;
  content: string;
  score: number;
  raw_content?: string;
}

export class TavilySearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Tavily Search';
  readonly requiresApiKey = true;
  readonly freeTierLimits = { monthly: 1000, daily: 33 };

  constructor() {
    super('tavily', 'https://api.tavily.com');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    if (this.config.verifyFreeAccount) {
      if (!this.config.apiKey) throw new Error('Credencial Tavily ausente');
      const account = await readAccountUsage('tavily', this.config.apiKey, this.config.timeoutMs);
      if (!account.freePlan) throw new Error('Limite PAYGO zero da Tavily sem confirmação');
      if ((account.remaining ?? 0) < 1) throw new Error('Quota exceeded (402)');
    }
    const payload: TavilySearchRequest = {
      query: q,
      search_depth: 'basic',
      max_results: options?.maxResults || 10,
      include_answer: false,
      include_raw_content: false,
    };

    if (options?.includeDomains?.length) payload.include_domains = options.includeDomains;
    if (options?.excludeDomains?.length) payload.exclude_domains = options.excludeDomains;
    if (options?.recencyDays) {
      payload.topic = options.recencyDays <= 7 ? 'news' : 'general';
    }

    const headers = {
      'Authorization': `Bearer ${this.config.apiKey}`,
    };

    const startTime = Date.now();
    const data = await this.makeRequest<TavilySearchResponse>('post', '/search', payload, undefined, headers);
    const tookMs = Date.now() - startTime;

    const results = this.normalizeResults(data.results);
    const normalized = results.map(r => ({ ...r, provider: this.providerName }));

    return {
      results: normalized,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: data.results.length,
      page: 1,
      perPage: options?.maxResults || 10,
      fromCache: false,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as TavilyResult[]).map(item => ({
      id: this.generateId(),
      title: item.title,
      url: item.url,
      snippet: item.content,
      source: 'web',
      provider: this.providerName,
      score: item.score,
      metadata: {
        rawContent: item.raw_content,
      },
    }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title && !!result.snippet;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('post', '/search', {
        query: 'test',
        max_results: 1,
      }, undefined, {
        'Authorization': `Bearer ${config.apiKey}`,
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
