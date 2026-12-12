import type { UsageReading, UsageSettings } from './types';

export const minute = 60000;
export const hour = 60 * minute;
export const day = 24 * hour;
const saoPaulo = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const reportingDate = (now: number) => saoPaulo.format(now);
export const seriesId = (row: UsageReading) => [row.project ?? '', row.id, row.unit, row.window, row.kind, row.source].join('|');

export function samePeriod(first: UsageReading, last: UsageReading) {
  if (first.resetAt || last.resetAt) return first.resetAt === last.resetAt && Date.parse(last.resetAt!) > Date.parse(last.observedAt);
  if (first.periodStart || last.periodStart) return first.periodStart === last.periodStart;
  return last.window === 'nonrenewing' || last.window === 'promotional';
}

export function quota(row: UsageReading, now: number, colors: UsageSettings['colors']) {
  const expired = Boolean(row.resetAt && Date.parse(row.resetAt) <= now);
  const available = row.remaining ?? (row.used != null && row.limit !== undefined ? Math.max(0, row.limit - row.used) : null);
  const used = row.used ?? (row.limit !== undefined && row.remaining != null ? Math.max(0, row.limit - row.remaining) : null);
  const percent = !expired && used !== null && row.limit !== undefined ? used / row.limit * 100 : null;
  const color = percent === null ? 'gray' : percent <= colors[0] ? 'green' : percent <= colors[1] ? 'yellow'
    : percent <= colors[2] ? 'orange' : 'red';
  const status = expired ? 'awaiting-renewal' : available === 0 || (percent ?? 0) >= 100 ? 'exhausted'
    : color === 'orange' || color === 'red' || (row.operatingLimit !== undefined && used !== null && used >= row.operatingLimit) ? 'near'
      : used !== null || available !== null ? 'operational' : 'unavailable';
  return { ...row, available: expired ? null : available, percent, color, status };
}

function change(first: UsageReading, last: UsageReading) {
  if (!samePeriod(first, last)) return null;
  if (first.used != null && last.used != null) return last.used - first.used;
  if (first.remaining != null && last.remaining != null) return first.remaining - last.remaining;
  return null;
}

export function forecast(row: UsageReading, history: UsageReading[], now: number) {
  if (!['counter', 'balance'].includes(row.kind) || !['official', 'internal'].includes(row.source)) return null;
  const current = quota(row, now, [50, 75, 90]);
  if (['awaiting-renewal', 'unavailable'].includes(current.status)) return null;
  if (now - Date.parse(row.observedAt) > day) return null;
  const rows = history.filter(value => samePeriod(value, row)).sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  const rates: Array<{ consumed: number; elapsed: number; hourly: number }> = [];
  for (let index = 1; index < rows.length; index++) {
    const before = rows[index - 1]!;
    const after = rows[index]!;
    const elapsed = Date.parse(after.observedAt) - Date.parse(before.observedAt);
    const consumed = change(before, after);
    if (elapsed <= 0 || consumed === null || consumed < 0) continue;
    rates.push({ consumed, elapsed, hourly: consumed * hour / elapsed });
  }
  const elapsed = rates.reduce((sum, value) => sum + value.elapsed, 0);
  const minimum = row.window === 'minute' ? 15000 : row.window === 'hour' ? 2 * minute : 10 * minute;
  if (rates.length < 2 || elapsed < minimum) return null;
  const perHour = rates.reduce((sum, value) => sum + value.consumed, 0) * hour / elapsed;
  const remaining = current.available;
  const hoursLeft = remaining !== null && perHour > 0 ? remaining / perHour : null;
  const observed = Date.parse(row.observedAt);
  const reset = row.resetAt ? Date.parse(row.resetAt) : null;
  const horizon = reset === null ? null : (reset - observed) / hour;
  const estimatedEnd = hoursLeft === null ? null : observed + hoursLeft * hour;
  const threshold = remaining !== null && horizon && rates.length >= 6 ? remaining / horizon : null;
  const split = Math.floor(rates.length / 2);
  const mean = (values: typeof rates) => values.reduce((sum, value) => sum + value.hourly, 0) / values.length;
  const oldRate = mean(rates.slice(0, split));
  const observedUsage = row.used ?? (row.limit !== undefined && remaining !== null ? row.limit - remaining : null);
  return {
    perHour, perDay: perHour * 24, perWeek: perHour * 168, sampleIntervals: rates.length,
    trendPercent: oldRate > 0 ? (mean(rates.slice(split)) / oldRate - 1) * 100 : null,
    untilReset: horizon === null || observedUsage === null ? null : observedUsage + horizon * perHour,
    exhaustedAt: estimatedEnd !== null && estimatedEnd < 8.64e15 && (reset === null || estimatedEnd <= reset)
      ? new Date(estimatedEnd).toISOString() : null,
    remainingHours: hoursLeft === null ? null : Math.max(0, (observed + hoursLeft * hour - now) / hour),
    probability: threshold === null ? null : rates.filter(rate => rate.hourly >= threshold).length / rates.length,
  };
}

export function historyBuckets(rows: UsageReading[], period: 'day' | 'week' | 'month') {
  const grouped = new Map<string, { last: UsageReading; observedChange: number | null }>();
  for (const row of rows) {
    const daily = reportingDate(Date.parse(row.observedAt));
    const date = new Date(daily + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    const key = period === 'week' ? date.toISOString().slice(0, 10) : period === 'month' ? daily.slice(0, 7) : daily;
    const bucket = grouped.get(key);
    const delta = bucket ? change(bucket.last, row) : null;
    const observedChange = delta !== null && delta >= 0 ? (bucket?.observedChange ?? 0) + delta : bucket?.observedChange ?? null;
    grouped.set(key, { last: row, observedChange });
  }
  return [...grouped].map(([date, { last, observedChange }]) => ({ date, reading: last, observedChange }));
}
