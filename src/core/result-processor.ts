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
    try {
      const url = new URL(result.url);
      const normalizedUrl = `${url.protocol}//${url.hostname}${url.pathname}`.replace(/\/+$/, '');
      return normalizedUrl.toLowerCase();
    } catch {
      return result.url.toLowerCase();
    }
  }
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