import type { SearchExecution } from './operations';

export interface SearchCounts {
  searches: number;
  successful: number;
  results: number;
}

interface Day {
  total: SearchCounts;
  consumers: Record<string, SearchCounts>;
  providers: Record<string, SearchCounts>;
}

export type SearchRollups = Record<string, Day>;
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
export const reportingDay = (date: string | number) => formatter.format(new Date(date));
const empty = (): SearchCounts => ({ searches: 0, successful: 0, results: 0 });

function add(target: SearchCounts, counts: SearchCounts) {
  target.searches += counts.searches;
  target.successful += counts.successful;
  target.results += counts.results;
}

function at(bucket: Record<string, SearchCounts>, key: string) {
  return Object.hasOwn(bucket, key) ? bucket[key]! : bucket[key] = empty();
}

export function recordSearch(rollups: SearchRollups, run: SearchExecution) {
  const key = reportingDay(run.timestamp);
  const day = rollups[key] ??= { total: empty(), consumers: {}, providers: {} };
  const counts = { searches: 1, successful: Number(run.status === 'success'), results: run.results };
  add(day.total, counts);
  if (run.consumer) add(at(day.consumers, run.consumer), counts);
  if (run.provider && !run.fromCache) add(at(day.providers, run.provider), counts);
}

export function searchRollups(rollups: SearchRollups, consumer?: string, now = Date.now()) {
  const daily = Object.entries(rollups).sort(([a], [b]) => a.localeCompare(b)).map(([date, row]) => ({
    date, ...(consumer ? Object.hasOwn(row.consumers, consumer) ? row.consumers[consumer]! : empty() : row.total),
  })).filter(row => row.searches);
  const group = (week: boolean) => {
    const groups = new Map<string, SearchCounts>();
    for (const row of daily) {
      const date = new Date(row.date + 'T00:00:00Z');
      if (week) date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
      const key = week ? date.toISOString().slice(0, 10) : row.date.slice(0, 7);
      const counts = groups.get(key) ?? empty();
      add(counts, row);
      groups.set(key, counts);
    }
    return [...groups].map(([date, counts]) => ({ date, ...counts }));
  };
  const today = rollups[reportingDay(now)];
  return { daily, weekly: group(true), monthly: group(false), todayByProvider: consumer ? undefined : today?.providers };
}
