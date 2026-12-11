import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import { parseStringPromise } from 'xml2js';
import { fetchPublicText } from '@/utils/public-fetch';
import { SourceDocumentError } from '@/core/operations';

interface SitemapUrl {
  loc: string;
  lastmod?: string;
  changefreq?: string;
  priority?: string;
}

export class SitemapSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'XML Sitemaps';
  readonly requiresApiKey = false;
  readonly freeTierLimits = { monthly: Infinity, daily: Infinity };

  constructor() {
    super('sitemap', '');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    const { query: q, options } = query;
    const startTime = Date.now();

    const sitemapUrls = this.getSitemapUrlsFromOptions(options);
    const allResults: SearchResult[] = [];
    let completed = 0;
    let lastError: unknown;
    for (const sitemapUrl of sitemapUrls.slice(0, 10)) {
      try {
        const urls = await this.parseSitemap(sitemapUrl, new Set(), 0);
        allResults.push(...this.normalizeSitemapResults(urls, sitemapUrl));
        completed++;
      } catch (error) {
        lastError = error;
      }
    }
    if (sitemapUrls.length && !completed) throw lastError;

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

  private getSitemapUrlsFromOptions(options?: SearchQuery['options']): string[] {
    if (options?.sourceUrls?.length) return options.sourceUrls;
    if (options?.includeDomains) {
      return options.includeDomains.map(d => `https://${d}/sitemap.xml`);
    }
    return [];
  }

  private async parseSitemap(sitemapUrl: string, visited: Set<string>, depth: number): Promise<SitemapUrl[]> {
    if (depth > 3 || visited.size >= 12 || visited.has(sitemapUrl)) return [];
    visited.add(sitemapUrl);
    const response = await fetchPublicText(sitemapUrl, this.config);
    const parsed = await parseStringPromise(response.text, { explicitArray: false });
    if (Object.hasOwn(parsed ?? {}, 'urlset')) {
      const entries = parsed.urlset?.url ?? [];
      return (Array.isArray(entries) ? entries : [entries]).filter((entry: SitemapUrl) => typeof entry.loc === 'string');
    }
    if (!Object.hasOwn(parsed ?? {}, 'sitemapindex')) throw new SourceDocumentError('Documento Sitemap inválido');
    const entries = parsed.sitemapindex?.sitemap ?? [];
    const urls: SitemapUrl[] = [];
    let firstError: unknown;
    for (const entry of Array.isArray(entries) ? entries : [entries]) {
      if (typeof entry.loc !== 'string' || visited.size >= 12) continue;
      try {
        urls.push(...await this.parseSitemap(new URL(entry.loc, response.url).href, visited, depth + 1));
      } catch (error) { firstError ??= error; }
      if (urls.length >= 5000) break;
    }
    if (!urls.length && firstError) throw firstError;
    return urls;
  }

  private normalizeSitemapResults(urls: SitemapUrl[], sitemapUrl: string): SearchResult[] {
    return urls.map(url => ({
      id: this.generateId(),
      title: this.extractTitleFromUrl(url.loc),
      url: url.loc,
      snippet: `Page from sitemap: ${url.loc}`,
      source: 'sitemap',
      provider: this.providerName,
      publishedAt: url.lastmod ? new Date(url.lastmod) : undefined,
      metadata: {
        sitemapUrl,
        changefreq: url.changefreq,
        priority: url.priority,
      },
    }));
  }

  private extractTitleFromUrl(url: string): string {
    try {
      const urlObj = new URL(url);
      const path = urlObj.pathname.split('/').filter(p => p.length > 0);
      if (path.length > 0) {
        const lastSegment = path[path.length - 1];
        if (lastSegment) {
          return lastSegment.replace(/[-_]/g, ' ').replace(/\.[^.]+$/, '');
        }
      }
      return urlObj.hostname;
    } catch {
      return url;
    }
  }

  private filterResults(results: SearchResult[], query: string): SearchResult[] {
    const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 1);
    if (terms.length === 0) return results;

    return results.filter(result => {
      const text = `${result.title} ${result.url}`.toLowerCase();
      return terms.some(term => text.includes(term));
    });
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return rawResults as SearchResult[];
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url;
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
