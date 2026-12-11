import type { SearchExecution } from '@/core/operations';
import type { DiscoveryEngine } from './engine';
import { feedbackAccepted } from './quality';
import type { SearchCounts } from '@/core/search-rollups';

const dayMs = 86400000;
const zone = 'America/Sao_Paulo';
const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
const calendarDate = (timestamp: string | number) => dateFormatter.format(typeof timestamp === 'number' ? timestamp : new Date(timestamp));
const bucket = (date: string) => ({ date, searches: 0, newSources: 0 });

export function discoveryProductivity(
  discovery: DiscoveryEngine, history: SearchExecution[], consumers: { id: string; label: string; paused?: boolean; removedAt?: string }[],
  dailyTotals?: Array<SearchCounts & { date: string }>, now = Date.now(),
) {
  const today = calendarDate(now);
  const daily = Array.from({ length: 30 }, (_, index) => bucket(calendarDate(now - (29 - index) * dayMs)));
  const byDate = new Map(daily.map(row => [row.date, row]));
  const hourly = Array.from({ length: 24 }, (_, index) => bucket(String(index).padStart(2, '0') + ':00'));
  const configuredProjects = discovery.projects();
  const removed = new Set(consumers.filter(row => row.removedAt).map(row => row.id));
  const consumerLabels = new Map(consumers.map(row => [row.id, row.label]));
  const projectRows = new Map(configuredProjects.filter(project => !project.consumerId || !removed.has(project.consumerId)).map(project => [project.id, {
    id: project.id, label: consumerLabels.get(project.consumerId ?? '') ?? project.topic,
    searches: 0, newSources: 0, totalSources: 0, relevantSources: 0, received: 0, accepted: 0, rejected: 0,
    lastRun: project.lastRun, nextRun: project.nextRun,
  }]));
  const byConsumer = new Map(configuredProjects.filter(row => row.consumerId).map(row => [row.consumerId!, row.id]));
  const sourcesByProvider = new Map<string, number>();
  const usageByProvider = new Map<string, { tokens: number; credits: number }>();
  const feedbackByProvider = new Map<string, { received: number; accepted: number; rejected: number }>();

  for (const run of history) {
    const date = calendarDate(run.timestamp);
    const period = byDate.get(date);
    if (period) period.searches++;
    const projectId = run.consumer && removed.has(run.consumer) ? undefined
      : run.project ?? (run.consumer ? byConsumer.get(run.consumer) ?? run.consumer : undefined);
    if (projectId && !projectRows.has(projectId)) {
      projectRows.set(projectId, { id: projectId, label: consumerLabels.get(projectId) ?? projectId,
        searches: 0, newSources: 0, totalSources: 0, relevantSources: 0, received: 0, accepted: 0, rejected: 0,
        lastRun: undefined, nextRun: undefined });
    }
    const project = projectId ? projectRows.get(projectId) : undefined;
    if (project && (!project.lastRun || project.lastRun < run.timestamp)) project.lastRun = run.timestamp;
    if (project) project.received += run.results;
    if (run.provider && run.results) {
      const bucket = feedbackByProvider.get(run.provider) ?? { received: 0, accepted: 0, rejected: 0 };
      bucket.received += run.results;
      feedbackByProvider.set(run.provider, bucket);
    }
    if (date !== today) continue;
    hourly[Number(hourFormatter.format(new Date(run.timestamp)))]!.searches++;
    if (project) project.searches++;
    if (!run.fromCache && run.provider && run.usage) {
      const usage = usageByProvider.get(run.provider) ?? { tokens: 0, credits: 0 };
      if (typeof run.usage.tokens === 'number') usage.tokens += run.usage.tokens;
      const credits = run.usage.credits ?? run.usage.creditsUsed;
      if (typeof credits === 'number') usage.credits += credits;
      usageByProvider.set(run.provider, usage);
    }
  }

  const sources = discovery.sources();
  for (const source of sources) {
    const date = calendarDate(source.firstSeen);
    const period = byDate.get(date);
    if (period) period.newSources++;
    const project = projectRows.get(source.project);
    if (project) {
      project.totalSources++;
      if (source.quality.score >= 70 && source.availability === 'available') project.relevantSources++;
    }
    if (source.provider) sourcesByProvider.set(source.provider, (sourcesByProvider.get(source.provider) ?? 0) + 1);
    if (date !== today) continue;
    hourly[Number(hourFormatter.format(new Date(source.firstSeen)))]!.newSources++;
    if (project) project.newSources++;
  }

  const feedback = discovery.feedback().filter(row => !removed.has(row.consumer));
  for (const event of feedback) {
    const key = feedbackAccepted(event.status) ? 'accepted' : 'rejected';
    const project = projectRows.get(event.project ?? event.consumer);
    if (project) project[key]++;
    const bucket = feedbackByProvider.get(event.provider) ?? { received: 0, accepted: 0, rejected: 0 };
    bucket[key]++;
    feedbackByProvider.set(event.provider, bucket);
  }
  for (const row of dailyTotals ?? []) {
    const period = byDate.get(row.date);
    if (period) period.searches = row.searches;
  }
  const projects = [...projectRows.values()];
  return {
    timezone: zone, today: byDate.get(today)!, hourly, daily, projects, totalSources: sources.length,
    nextRun: projects.flatMap(project => project.nextRun ? [project.nextRun] : []).sort()[0],
    sourcesByProvider: Object.fromEntries(sourcesByProvider), usageByProvider: Object.fromEntries(usageByProvider),
    activeConsumers: consumers.filter(row => !row.paused && !row.removedAt).length,
    relevantSources: sources.filter(row => row.quality.score >= 70 && row.availability === 'available').length,
    unproductiveSources: sources.filter(row => row.quality.score < 30).length,
    usefulResults: feedback.filter(row => feedbackAccepted(row.status)).length,
    evaluatedResults: feedback.length,
    feedbackByProvider: Object.fromEntries(feedbackByProvider),
  };
}
