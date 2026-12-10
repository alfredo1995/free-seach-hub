import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import Parser from 'rss-parser';
import { validateUrl, getDefaultSSRFOptions } from '@/utils/ssrf-protection';

interface RSSItem {
  title: string | undefined;
  link: string | undefined;
  contentSnippet?: string;
  content?: string;
  pubDate?: string;
  isoDate?: string;
  guid?: string;
}

export class RSSSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'RSS Feeds';
  readonly requiresApiKey = false;
  readonly freeTierLimits = { monthly: Infinity, daily: Infinity };

  private parser: Parser;

  constructor() {
    super('rss', '');
    this.parser = new Parser({
      timeout: 15000,
      headers: { 'User-Agent': 'FreeSearchHub/1.0' },
    });
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const startTime = Date.now();

    const feedUrls = this.getFeedUrlsFromOptions(options);
    const allResults: SearchResult[] = [];
    const ssrfOptions = getDefaultSSRFOptions();

    for (const feedUrl of feedUrls) {
      const validation = await validateUrl(feedUrl, ssrfOptions);
      if (!validation.allowed) {
        this.logger.warn({ feedUrl, reason: validation.reason }, 'SSRF validation failed for RSS feed');
        continue;
      }

      try {
        const feed = await this.parser.parseURL(validation.finalUrl!);
        const results = this.normalizeFeedResults(feed.items as RSSItem[], validation.finalUrl!, feed.title);
        allResults.push(...results);
      } catch (error) {
        this.logger.warn({ feedUrl, error: (error as Error).message }, 'Failed to parse RSS feed');
      }
    }

    const filtered = this.filterResults(allResults, q);
    const limited = filtered.slice(0, options?.maxResults || 10);
    const tookMs = Date.now() - startTime;

    return {
      results: limited.map(r => ({ ...r, provider: this.providerName })),
      provider: this.providerName,
      query: q,
      tookMs,
      totalResults: filtered.length,
      page: 1,
      perPage: options?.maxResults || 10,
      fromCache: false,
    };
  }

  private getFeedUrlsFromOptions(options?: SearchQuery['options']): string[] {
    if (options?.includeDomains) {
      return options.includeDomains.map(d => `https://${d}/feed.xml`);
    }
    return [];
  }

  private normalizeFeedResults(items: RSSItem[], feedUrl: string, feedTitle?: string): SearchResult[] {
    return items
      .filter(item => item.title && item.link)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.link!,
        snippet: item.contentSnippet || item.content || '',
        source: 'rss',
        provider: this.providerName,
        publishedAt: item.isoDate ? new Date(item.isoDate) : item.pubDate ? new Date(item.pubDate) : undefined,
        metadata: {
          feedUrl,
          feedTitle,
          guid: item.guid,
        },
      }));
  }

  private filterResults(results: SearchResult[], query: string): SearchResult[] {
    const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 1);
    if (terms.length === 0) return results;

    return results.filter(result => {
      const text = `${result.title} ${result.snippet}`.toLowerCase();
      return terms.some(term => text.includes(term));
    });
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return rawResults as SearchResult[];
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title;
  }

  override async healthCheck(_config: ProviderConfig): Promise<ProviderHealthStatus> {
    return {
      provider: this.providerName,
      healthy: true,
      lastCheck: new Date(),
      latencyMs: 0,
      consecutiveFailures: 0,
      circuitOpen: false,
    };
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