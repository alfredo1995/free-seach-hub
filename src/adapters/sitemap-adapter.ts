import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BaseProviderAdapter } from './base-adapter';
import axios from 'axios';
import { parseStringPromise } from 'xml2js';
import { validateUrl, getDefaultSSRFOptions } from '@/utils/ssrf-protection';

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
    const ssrfOptions = getDefaultSSRFOptions();

    for (const sitemapUrl of sitemapUrls) {
      const validation = await validateUrl(sitemapUrl, ssrfOptions);
      if (!validation.allowed) {
        this.logger.warn({ sitemapUrl, reason: validation.reason }, 'SSRF validation failed for sitemap');
        continue;
      }

      try {
        const urls = await this.parseSitemap(validation.finalUrl!);
        const results = this.normalizeSitemapResults(urls, validation.finalUrl!);
        allResults.push(...results);
      } catch (error) {
        this.logger.warn({ sitemapUrl, error: (error as Error).message }, 'Failed to parse sitemap');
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

  private getSitemapUrlsFromOptions(options?: SearchQuery['options']): string[] {
    if (options?.includeDomains) {
      return options.includeDomains.map(d => `https://${d}/sitemap.xml`);
    }
    return [];
  }

  private async parseSitemap(sitemapUrl: string): Promise<SitemapUrl[]> {
    const response = await axios.get(sitemapUrl, {
      timeout: 15000,
      headers: { 'User-Agent': 'FreeSearchHub/1.0' },
    });

    const xml = response.data;
    const parsed = await parseStringPromise(xml, { explicitArray: false });

    const urls: SitemapUrl[] = [];
    const ssrfOptions = getDefaultSSRFOptions();

    if (parsed.urlset?.url) {
      const urlEntries = Array.isArray(parsed.urlset.url) ? parsed.urlset.url : [parsed.urlset.url];
      for (const entry of urlEntries) {
        urls.push({
          loc: entry.loc,
          lastmod: entry.lastmod,
          changefreq: entry.changefreq,
          priority: entry.priority,
        });
      }
    } else if (parsed.sitemapindex?.sitemap) {
      const sitemaps = Array.isArray(parsed.sitemapindex.sitemap) ? parsed.sitemapindex.sitemap : [parsed.sitemapindex.sitemap];
      for (const sitemap of sitemaps) {
        if (sitemap.loc) {
          const validation = await validateUrl(sitemap.loc, ssrfOptions);
          if (!validation.allowed) {
            this.logger.warn({ sitemap: sitemap.loc, reason: validation.reason }, 'SSRF validation failed for nested sitemap');
            continue;
          }
          try {
            const nestedUrls = await this.parseSitemap(validation.finalUrl!);
            urls.push(...nestedUrls);
          } catch (error) {
            this.logger.warn({ sitemap: sitemap.loc, error: (error as Error).message }, 'Failed to parse nested sitemap');
          }
        }
      }
    }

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