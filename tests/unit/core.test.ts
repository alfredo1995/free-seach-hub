import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CircuitBreaker, CircuitState } from '@/core/circuit-breaker';
import { ResultNormalizer, DeduplicationEngine } from '@/core/result-processor';
import type { SearchResult, SearchOptions, NormalizedSearchResult } from '@/types';

describe('CircuitBreaker', () => {
  let breaker: CircuitBreaker;

  beforeEach(() => {
    breaker = new CircuitBreaker('test', { threshold: 3, timeoutMs: 1000, resetTimeoutMs: 100 });
  });

  it('should start in CLOSED state', () => {
    expect(breaker.getStats().state).toBe(CircuitState.CLOSED);
    expect(breaker.isAvailable()).toBe(true);
  });

  it('should execute successful operation', async () => {
    const result = await breaker.execute(async () => 'success');
    expect(result).toBe('success');
    expect(breaker.getStats().successes).toBe(1);
  });

  it('should open circuit after threshold failures', async () => {
    for (let i = 0; i < 3; i++) {
      try {
        await breaker.execute(async () => { throw new Error('fail'); });
      } catch {}
    }

    expect(breaker.getStats().state).toBe(CircuitState.OPEN);
    expect(breaker.isAvailable()).toBe(false);
  });

  it('should reject requests when circuit is open', async () => {
    for (let i = 0; i < 3; i++) {
      try {
        await breaker.execute(async () => { throw new Error('fail'); });
      } catch {}
    }

    await expect(breaker.execute(async () => 'success')).rejects.toThrow('Circuit breaker OPEN');
  });

  it('should allow half-open after timeout', async () => {
    for (let i = 0; i < 3; i++) {
      try {
        await breaker.execute(async () => { throw new Error('fail'); });
      } catch {}
    }

    await new Promise(r => setTimeout(r, 150));

    const result = await breaker.execute(async () => 'success');
    expect(result).toBe('success');
    expect(breaker.getStats().state).toBe(CircuitState.CLOSED);
  });

  it('should reset manually', async () => {
    for (let i = 0; i < 3; i++) {
      try {
        await breaker.execute(async () => { throw new Error('fail'); });
      } catch {}
    }

    breaker.reset();
    expect(breaker.getStats().state).toBe(CircuitState.CLOSED);
    expect(breaker.isAvailable()).toBe(true);
  });
});

describe('ResultNormalizer', () => {
  let normalizer: ResultNormalizer;

  beforeEach(() => {
    normalizer = new ResultNormalizer();
  });

  it('should normalize results with scores', () => {
    const results: SearchResult[] = [
      { id: '1', title: 'Test 1', url: 'https://example.com/1', snippet: 'Snippet 1', source: 'web', provider: 'test' },
      { id: '2', title: 'Test 2', url: 'https://example.com/2', snippet: 'Snippet 2', source: 'web', provider: 'test', score: 0.9 },
    ];

    const normalized = normalizer.normalize(results, 'test');

    expect(normalized).toHaveLength(2);
    // First item gets base score 1.0, second gets max(0.9, 0.9) = 0.9
    expect(normalized[0].normalizedScore).toBeGreaterThan(normalized[1].normalizedScore);
    expect(normalized[0].deduplicationKey).toBe('https://example.com/1');
    expect(normalized[1].deduplicationKey).toBe('https://example.com/2');
  });

  it('should apply recency boost', () => {
    const recentDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const results: SearchResult[] = [
      { id: '1', title: 'Recent', url: 'https://example.com/1', snippet: 'Snippet', source: 'web', provider: 'test', publishedAt: recentDate },
      { id: '2', title: 'Old', url: 'https://example.com/2', snippet: 'Snippet', source: 'web', provider: 'test', publishedAt: new Date('2020-01-01') },
    ];

    const options: SearchOptions = { recencyDays: 7 };
    const normalized = normalizer.normalize(results, 'test', options);

    expect(normalized[0].normalizedScore).toBeGreaterThan(normalized[1].normalizedScore);
  });

  it('should apply domain include boost', () => {
    const results: SearchResult[] = [
      { id: '1', title: 'Included', url: 'https://included.com/1', snippet: 'Snippet', source: 'web', provider: 'test' },
      { id: '2', title: 'Excluded', url: 'https://excluded.com/2', snippet: 'Snippet', source: 'web', provider: 'test' },
    ];

    const options: SearchOptions = { includeDomains: ['included.com'] };
    const normalized = normalizer.normalize(results, 'test', options);

    expect(normalized[0].normalizedScore).toBeGreaterThan(normalized[1].normalizedScore);
  });
});

describe('DeduplicationEngine', () => {
  let deduplicator: DeduplicationEngine;

  beforeEach(() => {
    deduplicator = new DeduplicationEngine();
  });

  it('should remove duplicates by URL', () => {
    const results: NormalizedSearchResult[] = [
      { id: '1', title: 'Test 1', url: 'https://example.com/1', snippet: 'Snippet', source: 'web', provider: 'test', normalizedScore: 0.8, deduplicationKey: 'https://example.com/1' },
      { id: '2', title: 'Test 2', url: 'https://example.com/1', snippet: 'Snippet 2', source: 'web', provider: 'test', normalizedScore: 0.6, deduplicationKey: 'https://example.com/1' },
      { id: '3', title: 'Test 3', url: 'https://example.com/2', snippet: 'Snippet 3', source: 'web', provider: 'test', normalizedScore: 0.7, deduplicationKey: 'https://example.com/2' },
    ];

    const deduplicated = deduplicator.deduplicate(results);

    expect(deduplicated).toHaveLength(2);
    expect(deduplicated[0].url).toBe('https://example.com/1');
    expect(deduplicated[0].normalizedScore).toBe(0.8);
    expect(deduplicated[1].url).toBe('https://example.com/2');
  });

  it('should keep higher scored duplicate', () => {
    const results: NormalizedSearchResult[] = [
      { id: '1', title: 'Test', url: 'https://example.com/1', snippet: 'Snippet', source: 'web', provider: 'test', normalizedScore: 0.5, deduplicationKey: 'https://example.com/1' },
      { id: '2', title: 'Test Better', url: 'https://example.com/1', snippet: 'Better', source: 'web', provider: 'test', normalizedScore: 0.9, deduplicationKey: 'https://example.com/1' },
    ];

    const deduplicated = deduplicator.deduplicate(results);

    expect(deduplicated).toHaveLength(1);
    expect(deduplicated[0].title).toBe('Test Better');
    expect(deduplicated[0].normalizedScore).toBe(0.9);
  });

  it('should sort by score descending', () => {
    const results: NormalizedSearchResult[] = [
      { id: '1', title: 'Low', url: 'https://example.com/1', snippet: 'Snippet', source: 'web', provider: 'test', normalizedScore: 0.3, deduplicationKey: 'https://example.com/1' },
      { id: '2', title: 'High', url: 'https://example.com/2', snippet: 'Snippet', source: 'web', provider: 'test', normalizedScore: 0.9, deduplicationKey: 'https://example.com/2' },
      { id: '3', title: 'Medium', url: 'https://example.com/3', snippet: 'Snippet', source: 'web', provider: 'test', normalizedScore: 0.6, deduplicationKey: 'https://example.com/3' },
    ];

    const deduplicated = deduplicator.deduplicate(results);

    expect(deduplicated[0].normalizedScore).toBe(0.9);
    expect(deduplicated[1].normalizedScore).toBe(0.6);
    expect(deduplicated[2].normalizedScore).toBe(0.3);
  });
});