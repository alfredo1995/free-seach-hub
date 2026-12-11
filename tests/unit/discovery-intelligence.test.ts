import { describe, expect, it } from 'vitest';
import { monitoringMinutes, scoreSource } from '@/discovery/quality';
import { recordSearch, searchRollups, type SearchRollups } from '@/core/search-rollups';

describe('Evidências e agregados da descoberta', () => {
  it('ajusta a classificação e a frequência com feedback atribuído ao projeto', () => {
    const evidence = { score: 0.8, checks: 4, successfulChecks: 4, changes: 1, lastChecked: '2026-12-11T12:00:00Z' };
    const accepted = scoreSource(evidence, ['converted', 'accepted'], { acceptance: 75 });
    const rejected = scoreSource(evidence, ['duplicate', 'irrelevant'], { acceptance: 75 });
    expect(accepted.score).toBeGreaterThan(rejected.score);
    expect(accepted.reasons.some(row => row.dimension === 'acceptance' && row.value === 100)).toBe(true);
    expect(rejected.reasons.some(row => row.dimension === 'uniqueness' && row.value === 50)).toBe(true);
    expect(monitoringMinutes(evidence, accepted.score, true)).toBeLessThan(monitoringMinutes(evidence, rejected.score, true));
    expect(monitoringMinutes({ ...evidence, monitoringError: 'HTTP 503', consecutiveFailures: 4 }, accepted.score, true)).toBe(480);
  });

  it('mantém agregados de mais de 5000 eventos e separa os consumidores', () => {
    const journal: SearchRollups = {};
    for (let index = 0; index < 5100; index++) {
      const consumer = index < 5005 ? 'jobs' : 'poker';
      recordSearch(journal, {
        id: String(index), timestamp: '2026-12-11T15:00:00Z', query: 'TypeScript', requestedProvider: 'auto',
        provider: 'parallel', consumer, results: 2, beforeDeduplication: 2, latencyMs: 1, status: 'success',
        fromCache: false, fallbacks: 0, attempts: [],
      });
    }
    const jobs = searchRollups(journal, 'jobs');
    expect(jobs.daily).toEqual([{ date: '2026-12-11', searches: 5005, successful: 5005, results: 10010 }]);
    expect(jobs.weekly[0]).toMatchObject({ date: '2026-12-07', searches: 5005 });
    expect(jobs.monthly[0]).toMatchObject({ date: '2026-12', searches: 5005 });
    expect(searchRollups(journal, 'poker').daily[0]?.searches).toBe(95);
  });
});
