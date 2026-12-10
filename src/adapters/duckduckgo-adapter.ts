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

    $('.result').each((_, el) => {
      const $result = $(el);
      const $titleAnchor = $result.find('.result__title a, a.result__a, .result__a, h2 a').first();
      const title = ($titleAnchor.text() || $result.find('.result__title').text()).trim();
      const rawUrl =
        $titleAnchor.attr('href') ||
        $result.find('.result__url').attr('href') ||
        $result.find('.result__url').text().trim();
      const snippet = $result.find('.result__snippet').text().trim();
      const url = rawUrl ? this.cleanUrl(rawUrl) : null;

      if (title && url) {
        results.push({
          id: this.generateId(),
          title,
          url,
          snippet,
          source: 'web',
          provider: this.providerName,
        });
      }
    });

    return results;
  }

  private cleanUrl(url: string): string | null {
    const trimmed = url.trim();
    if (!trimmed) return null;

    let absolute = trimmed;
    if (absolute.startsWith('//')) absolute = 'https:' + absolute;
    else if (absolute.startsWith('/')) absolute = 'https://duckduckgo.com' + absolute;
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(absolute)) absolute = 'https://' + absolute;

    let parsed: URL;
    try {
      parsed = new URL(absolute);
    } catch {
      return null;
    }

    const isDuckDuckGoHost =
      parsed.hostname === 'duckduckgo.com' || parsed.hostname.endsWith('.duckduckgo.com');
    if (isDuckDuckGoHost && (parsed.pathname === '/l' || parsed.pathname === '/l/')) {
      const target = parsed.searchParams.get('uddg');
      if (target) {
        try {
          const dest = new URL(target);
          if (dest.protocol === 'http:' || dest.protocol === 'https:') {
            return dest.href;
          }
          return null;
        } catch {
          return null;
        }
      }
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.href;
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