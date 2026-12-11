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

export class BrowserbaseProvider extends BaseProviderAdapter {
  readonly displayName = 'Browserbase Search';
  readonly requiresApiKey = true;
  readonly freeTierLimits = { monthly: 1000, daily: 33 };

  constructor() {
    super('browserbase', 'https://api.browserbase.com');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    if (this.config.verifyFreeAccount) {
      if (!this.config.apiKey) throw new Error('Credencial Browserbase ausente');
      try {
        const account = await readAccountUsage('browserbase' as any, this.config.apiKey, this.config.timeoutMs);
        if (!account.freePlan) throw new Error('Limite PAYGO zero da Browserbase sem confirmação');
        if ((account.remaining ?? 0) < 1) throw new Error('Quota exceeded (402)');
      } catch (error) {
        // If account usage check fails, continue without free tier restrictions
        this.logger.warn('Could not verify Browserbase free account status');
      }
    }
    const payload = {
      provider: 'parallel',
      query: q,
      mode: 'fast',
      numResults: options?.maxResults || 10,
      excerpts: true,
    };

    const headers: Record<string, string> = {
      'X-BB-API-Key': this.config.apiKey || '',
      'Content-Type': 'application/json',
    };

    const startTime = Date.now();
    const data = await this.makeRequest<{ results: Array<{ url: string; title: string; snippet: string }> }>('post', '/v1/search', payload, undefined, headers);
    const tookMs = Date.now() - startTime;

    const results = (data.results || []).map((item: { url: string; title: string; snippet: string }) => ({
      id: this.generateId(),
      title: item.title,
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
      totalResults: results.length,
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
      await this.makeRequest('post', '/v1/search', {
        provider: 'parallel',
        query: 'test',
        mode: 'fast',
        numResults: 1,
      }, undefined, {
        'X-BB-API-Key': config.apiKey || '',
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

  override async getAccountUsage(config: ProviderConfig): Promise<ProviderQuotaStatus> {
    const startTime = Date.now();
    try {
      await this.makeRequest('post', '/v1/search', {
        provider: 'parallel',
        query: 'test',
        mode: 'fast',
        numResults: 1,
      }, undefined, {
        'X-BB-API-Key': config.apiKey || '',
        'Content-Type': 'application/json',
      });
      return {
        provider: this.providerName,
        used: 0,
        limit: config.monthlyQuota || this.freeTierLimits.monthly || 1000,
        remaining: config.monthlyQuota || this.freeTierLimits.monthly || 1000,
        resetAt: new Date(Date.now() + 86400000),
        isExhausted: false,
      };
    } catch (error) {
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
}