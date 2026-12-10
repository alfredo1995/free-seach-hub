import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import * as cheerio from 'cheerio';

export class DuckDuckGoSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'DuckDuckGo';
  readonly requiresApiKey = false;
  readonly freeTierLimits = { monthly: Infinity, daily: Infinity };

  constructor() {
    super('duckduckgo', 'https://html.duckduckgo.com');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const params: Record<string, string> = {
      q,
      kl: options?.region ? `${options.region.toLowerCase()}-${options.region.toUpperCase()}` : 'us-en',
    };

    if (options?.safeSearch === false) params['kp'] = '-1';

    const startTime = Date.now();
    const html = await this.makeRequest<string>('get', '/html/', undefined, params);
    const tookMs = Date.now() - startTime;

    const results = this.parseHtmlResults(html);
    const limitedResults = results.slice(0, options?.maxResults || 10);
    const normalized = limitedResults.map(r => ({ ...r, provider: this.providerName }));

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

  private parseHtmlResults(html: string): SearchResult[] {
    const $ = cheerio.load(html);
    const results: SearchResult[] = [];

    $('.result__snippet, .result__url, .result__title').each((_, el) => {
      const $result = $(el).closest('.result');
      const title = $result.find('.result__title a').text().trim();
      const url = $result.find('.result__title a').attr('href') || $result.find('.result__url').text().trim();
      const snippet = $result.find('.result__snippet').text().trim();

      if (title && url && snippet) {
        results.push({
          id: this.generateId(),
          title,
          url: this.cleanUrl(url),
          snippet,
          source: 'web',
          provider: this.providerName,
        });
      }
    });

    return results;
  }

  private cleanUrl(url: string): string {
    if (url.startsWith('//')) return 'https:' + url;
    if (url.startsWith('/')) return 'https://duckduckgo.com' + url;
    return url;
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return rawResults as SearchResult[];
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title && !!result.snippet;
  }

  override async healthCheck(_config: ProviderConfig): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      const html = await this.makeRequest<string>('get', '/html/', undefined, { q: 'test' });
      const $ = cheerio.load(html);
      const hasResults = $('.result').length > 0;
      return {
        provider: this.providerName,
        healthy: hasResults,
        lastCheck: new Date(),
        latencyMs: Date.now() - startTime,
        consecutiveFailures: hasResults ? 0 : 1,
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

  override async getQuotaStatus(_config: ProviderConfig): Promise<ProviderQuotaStatus> {
    return {
      provider: this.providerName,
      used: 0,
      limit: Infinity,
      remaining: Infinity,
      resetAt: new Date(Date.now() + 86400000),
      isExhausted: false,
    };
  }
}