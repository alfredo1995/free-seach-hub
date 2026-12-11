import type {
  SearchQuery,
  SearchResponse,
  SearchResult,
  ProviderConfig,
  ProviderHealthStatus,
  ProviderQuotaStatus,
} from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import { readAccountUsage } from '@/providers/account-usage';

interface LangSearchRequest {
  query: string;
  count?: number;
  contents?: { text: boolean };
  freshness?: 'noLimit' | 'week' | 'month' | 'year';
}

interface LangSearchResponse {
  data: {
    webPages: {
      value: Array<{
        name: string;
        url: string;
        snippet: string;
      }>;
    };
    usage: {
      input_tokens: number;
      output_tokens: number;
    };
  };
}

export class LangSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'LangSearch Search';
  readonly requiresApiKey = true;
  readonly freeTierLimits = { monthly: 1000, daily: 33 };

  constructor() {
    super('langsearch', 'https://api.langsearch.com');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    if (this.config.verifyFreeAccount) {
      if (!this.config.apiKey) throw new Error('Credencial LangSearch ausente');
      try {
        const account = await readAccountUsage('langsearch' as any, this.config.apiKey, this.config.timeoutMs);
        if (!account.freePlan) throw new Error('Limite PAYGO zero da LangSearch sem confirmação');
        if ((account.remaining ?? 0) < 1) throw new Error('Quota exceeded (402)');
      } catch (error) {
        // If account usage check fails, continue without free tier restrictions
        this.logger.warn('Could not verify LangSearch free account status');
      }
    }
    const payload: LangSearchRequest = {
      query: q,
      count: options?.maxResults || 10,
      contents: { text: true },
      freshness: 'noLimit',
    };

    const headers: Record<string, string> = {
      'Authorization': `Bearer ${this.config.apiKey || ''}`,
      'Content-Type': 'application/json',
    };

    const startTime = Date.now();
    const data = await this.makeRequest<LangSearchResponse>('post', '/v1/web-search', payload, undefined, headers);
    const tookMs = Date.now() - startTime;

    const results = data.data.webPages.value.map((item: any) => ({
      id: this.generateId(),
      title: item.name,
      url: item.url,
      snippet: item.snippet,
      source: 'web',
      provider: this.providerName,
      metadata: {},
    }));

    return {
      results,
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: data.data.webPages.value.length,
      page: 1,
      perPage: options?.maxResults || 10,
      fromCache: false,
    };
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return rawResults.map(item => ({
      id: this.generateId(),
      title: (item as any).title || '',
      url: (item as any).url || '',
      snippet: (item as any).snippet || '',
      source: 'web',
      provider: this.providerName,
      metadata: {},
    }));
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title;
  }

  override async healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('post', '/v1/web-search', {
        query: 'test',
        max_results: 1,
      }, undefined, {
        'Authorization': `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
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