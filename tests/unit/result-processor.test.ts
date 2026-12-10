import { describe, it, expect, beforeEach } from 'vitest';
import { ResultNormalizer, DeduplicationEngine } from '@/core/result-processor';
import type { SearchResult, NormalizedSearchResult } from '@/types';

function makeResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: `id-${Math.random()}`,
    title: 'Test Title',
    url: 'https://example.com/page',
    snippet: 'Test snippet',
    source: 'web',
    provider: 'test',
    ...overrides,
  };
}

describe('ResultNormalizer', () => {
  let normalizer: ResultNormalizer;

  beforeEach(() => {
    normalizer = new ResultNormalizer();
  });

  it('normalizes an empty list', () => {
    expect(normalizer.normalize([], 'test')).toEqual([]);
  });

  it('assigns deduplication key from normalized URL', () => {
    const result = makeResult({ url: 'https://Example.COM/Page/' });
    const [normalized] = normalizer.normalize([result], 'test');
    expect(normalized.deduplicationKey).toBe('https://example.com/Page');
  });

  it('removes trailing slash from deduplication key', () => {
    const r1 = makeResult({ url: 'https://example.com/page/' });
    const r2 = makeResult({ url: 'https://example.com/page' });
    const [n1] = normalizer.normalize([r1], 'test');
    const [n2] = normalizer.normalize([r2], 'test');
    expect(n1.deduplicationKey).toBe(n2.deduplicationKey);
  });

  it('strips tracking query parameters from deduplication key', () => {
    const r = makeResult({ url: 'https://example.com/page?utm=source' });
    const [n] = normalizer.normalize([r], 'test');
    expect(n.deduplicationKey).toBe('https://example.com/page');
  });

  it('preserves meaningful query parameters in deduplication key', () => {
    const r1 = makeResult({ url: 'https://example.com/page?id=1' });
    const r2 = makeResult({ url: 'https://example.com/page?id=2' });
    const [n1] = normalizer.normalize([r1], 'test');
    const [n2] = normalizer.normalize([r2], 'test');
    expect(n1.deduplicationKey).toBe('https://example.com/page?id=1');
    expect(n2.deduplicationKey).toBe('https://example.com/page?id=2');
    expect(n1.deduplicationKey).not.toBe(n2.deduplicationKey);
  });

  it('score decreases with index position', () => {
    const results = [makeResult(), makeResult(), makeResult()];
    const normalized = normalizer.normalize(results, 'test');
    expect(normalized[0].normalizedScore).toBeGreaterThan(normalized[1].normalizedScore);
    expect(normalized[1].normalizedScore).toBeGreaterThan(normalized[2].normalizedScore);
  });

  it('uses provider score when higher than position score', () => {
    const result = makeResult({ score: 0.95 });
    const [normalized] = normalizer.normalize([result], 'test');
    expect(normalized.normalizedScore).toBeGreaterThanOrEqual(0.95);
  });

  it('applies recency boost for recent results', () => {
    const recent = makeResult({ publishedAt: new Date(Date.now() - 86400 * 1000) }); // 1 day ago
    const old = makeResult({ url: 'https://example.com/old', publishedAt: new Date('2020-01-01') });
    const normalized = normalizer.normalize([recent, old], 'test', { recencyDays: 7 });
    expect(normalized[0].normalizedScore).toBeGreaterThan(normalized[1].normalizedScore);
  });

  it('applies exclude domain penalty', () => {
    const excluded = makeResult({ url: 'https://spam.com/page' });
    const normal = makeResult({ url: 'https://good.com/page' });
    const [excNorm] = normalizer.normalize([excluded], 'test', { excludeDomains: ['spam.com'] });
    const [goodNorm] = normalizer.normalize([normal], 'test', { excludeDomains: ['spam.com'] });
    expect(goodNorm.normalizedScore).toBeGreaterThan(excNorm.normalizedScore);
  });

  it('applies include domain boost', () => {
    const boosted = makeResult({ url: 'https://preferred.com/page' });
    const normal = makeResult({ url: 'https://other.com/page' });
    const [bNorm, oNorm] = normalizer.normalize([boosted, normal], 'test', { includeDomains: ['preferred.com'] });
    expect(bNorm.normalizedScore).toBeGreaterThan(oNorm.normalizedScore);
  });

  it('score is clamped between 0 and 1', () => {
    const results = Array.from({ length: 20 }, (_, i) =>
      makeResult({ url: `https://example.com/${i}`, score: 0 })
    );
    const normalized = normalizer.normalize(results, 'test');
    for (const r of normalized) {
      expect(r.normalizedScore).toBeGreaterThanOrEqual(0);
      expect(r.normalizedScore).toBeLessThanOrEqual(1);
    }
  });

  it('handles malformed URLs gracefully', () => {
    const result = makeResult({ url: 'not-a-valid-url' });
    const [normalized] = normalizer.normalize([result], 'test');
    expect(normalized.deduplicationKey).toBe('not-a-valid-url');
  });
});

describe('DeduplicationEngine', () => {
  let engine: DeduplicationEngine;

  beforeEach(() => {
    engine = new DeduplicationEngine();
  });

  function makeNormalized(url: string, score: number): NormalizedSearchResult {
    return {
      id: `id-${Math.random()}`,
      title: 'Test',
      url,
      snippet: 'Snippet',
      source: 'web',
      provider: 'test',
      normalizedScore: score,
      deduplicationKey: url,
    };
  }

  it('removes exact URL duplicates', () => {
    const results = [
      makeNormalized('https://example.com/a', 0.8),
      makeNormalized('https://example.com/a', 0.6),
      makeNormalized('https://example.com/b', 0.7),
    ];
    const deduped = engine.deduplicate(results);
    expect(deduped).toHaveLength(2);
  });

  it('keeps the highest scored duplicate', () => {
    const results = [
      makeNormalized('https://example.com/a', 0.5),
      makeNormalized('https://example.com/a', 0.9),
    ];
    const deduped = engine.deduplicate(results);
    expect(deduped[0].normalizedScore).toBe(0.9);
  });

  it('sorts results by descending score', () => {
    const results = [
      makeNormalized('https://a.com', 0.3),
      makeNormalized('https://b.com', 0.9),
      makeNormalized('https://c.com', 0.6),
    ];
    const deduped = engine.deduplicate(results);
    expect(deduped[0].normalizedScore).toBe(0.9);
    expect(deduped[1].normalizedScore).toBe(0.6);
    expect(deduped[2].normalizedScore).toBe(0.3);
  });

  it('handles empty input', () => {
    expect(engine.deduplicate([])).toEqual([]);
  });

  it('handles all unique results', () => {
    const results = [
      makeNormalized('https://a.com', 0.8),
      makeNormalized('https://b.com', 0.7),
      makeNormalized('https://c.com', 0.6),
    ];
    const deduped = engine.deduplicate(results);
    expect(deduped).toHaveLength(3);
  });

  it('handles single result', () => {
    const results = [makeNormalized('https://a.com', 0.5)];
    const deduped = engine.deduplicate(results);
    expect(deduped).toHaveLength(1);
  });
});
