import type { SearchResult, NormalizedSearchResult, SearchOptions } from '@/types';
import { getLogger } from '@/utils/logger';

export class ResultNormalizer {
  private readonly logger = getLogger().child({ component: 'result-normalizer' });

  normalize(results: SearchResult[], provider: string, options?: SearchOptions): NormalizedSearchResult[] {
    return results.map((result, index) => this.normalizeSingle(result, provider, index, options));
  }

  private normalizeSingle(
    result: SearchResult,
    provider: string,
    index: number,
    options?: SearchOptions
  ): NormalizedSearchResult {
    const normalizedScore = this.calculateScore(result, index, options);

    return {
      ...result,
      provider,
      normalizedScore,
      deduplicationKey: this.generateDeduplicationKey(result),
    };
  }

  private calculateScore(result: SearchResult, index: number, options?: SearchOptions): number {
    let score = 1.0 - index * 0.1;

    if (result.score !== undefined) {
      score = Math.max(score, result.score);
    }

    if (options?.recencyDays && result.publishedAt) {
      const daysOld = (Date.now() - result.publishedAt.getTime()) / (1000 * 60 * 60 * 24);
      if (daysOld <= options.recencyDays) {
        score += 0.2;
      }
    }

    if (options?.includeDomains?.length) {
      const url = new URL(result.url);
      if (options.includeDomains.some(d => url.hostname.includes(d))) {
        score += 0.15;
      }
    }

    if (options?.excludeDomains?.length) {
      const url = new URL(result.url);
      if (options.excludeDomains.some(d => url.hostname.includes(d))) {
        score -= 0.3;
      }
    }

    return Math.max(0, Math.min(1, score));
  }

  private generateDeduplicationKey(result: SearchResult): string {
    return this.buildDeduplicationKey(result.url, 0);
  }

  private buildDeduplicationKey(rawUrl: string, depth: number): string {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      if ((rawUrl.startsWith('//') || rawUrl.startsWith('/')) && depth === 0) {
        try {
          url = new URL(rawUrl, 'https://duckduckgo.com');
        } catch {
          return rawUrl.trim().toLowerCase();
        }
      } else {
        return rawUrl.trim().toLowerCase();
      }
    }

    const hostname = url.hostname.toLowerCase();
    const isDuckDuckGoHost = hostname === 'duckduckgo.com' || hostname.endsWith('.duckduckgo.com');
    if (isDuckDuckGoHost && (url.pathname === '/l' || url.pathname === '/l/') && depth < 3) {
      const target = url.searchParams.get('uddg');
      if (target) {
        return this.buildDeduplicationKey(target, depth + 1);
      }
    }

    const pathname = url.pathname.replace(/\/+$/, '');
    const params = Array.from(url.searchParams.entries())
      .filter(([name]) => !isTrackingParameter(name))
      .sort(([aName, aValue], [bName, bValue]) =>
        aName === bName ? aValue.localeCompare(bValue) : aName.localeCompare(bName)
      );
    const query = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : '';
    const port = url.port ? `:${url.port}` : '';
    return `${url.protocol.toLowerCase()}//${hostname}${port}${pathname}${query}`;
  }
}

const TRACKING_PARAMETERS = new Set([
  'utm',
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'wbraid',
  'gbraid',
  'mc_cid',
  'mc_eid',
  'igshid',
  '_ga',
  '_gl',
  'yclid',
  'twclid',
]);

function isTrackingParameter(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAMETERS.has(lower);
}

export class DeduplicationEngine {
  private readonly logger = getLogger().child({ component: 'deduplication' });

  deduplicate(results: NormalizedSearchResult[]): NormalizedSearchResult[] {
    const seen = new Map<string, NormalizedSearchResult>();

    for (const result of results) {
      const existing = seen.get(result.deduplicationKey);
      if (!existing || result.normalizedScore > existing.normalizedScore) {
        seen.set(result.deduplicationKey, result);
      }
    }

    const deduplicated = Array.from(seen.values());
    this.logger.debug({ original: results.length, deduplicated: deduplicated.length }, 'Deduplication complete');

    return deduplicated.sort((a, b) => b.normalizedScore - a.normalizedScore);
  }
}