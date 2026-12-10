import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { validateUrl, getDefaultSSRFOptions } from '@/utils/ssrf-protection';

export class AtomSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Atom Feeds';
  readonly requiresApiKey = false;
  readonly freeTierLimits = { monthly: Infinity, daily: Infinity };

  constructor() {
    super('atom', '');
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
        this.logger.warn({ feedUrl, reason: validation.reason }, 'SSRF validation failed for Atom feed');
        continue;
      }

      try {
        const response = await axios.get(validation.finalUrl!, {
          timeout: 15000,
          headers: { 'User-Agent': 'FreeSearchHub/1.0' },
        });
        const results = this.parseAtomFeed(response.data, validation.finalUrl!);
        allResults.push(...results);
      } catch (error) {
        this.logger.warn({ feedUrl, error: (error as Error).message }, 'Failed to parse Atom feed');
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
      return options.includeDomains.map(d => `https://${d}/atom.xml`);
    }
    return [];
  }

  private parseAtomFeed(xml: string, feedUrl: string): SearchResult[] {
    const results: SearchResult[] = [];

    try {
      const $ = cheerio.load(xml, { xmlMode: true });

      $('entry').each((_, entry) => {
        const $entry = $(entry);
        const title = $entry.find('title').text().trim();
        const link = $entry.find('link[rel="alternate"]').attr('href') || $entry.find('link').attr('href');
        const summary = $entry.find('summary').text().trim() || $entry.find('content').text().trim();
        const published = $entry.find('published').text().trim() || $entry.find('updated').text().trim();
        const id = $entry.find('id').text().trim();

        if (title && link) {
          results.push({
            id: this.generateId(),
            title,
            url: link,
            snippet: summary,
            source: 'atom',
            provider: this.providerName,
            publishedAt: published ? new Date(published) : undefined,
            metadata: {
              feedUrl,
              atomId: id,
            },
          });
        }
      });
    } catch (error) {
      this.logger.error({ feedUrl, error: (error as Error).message }, 'Error parsing Atom feed');
    }

    return results;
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