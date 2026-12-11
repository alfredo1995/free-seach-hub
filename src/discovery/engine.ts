import { createHash, randomUUID } from 'node:crypto';
import { load } from 'cheerio';
import { z } from 'zod';
import type { SearchEngine } from '@/core/search-engine';
import { errorMessage, type SearchExecution, SearchExecutionError, writeState } from '@/core/operations';
import { fetchPublicText, postPublicJson, publicUrl } from '@/utils/public-fetch';
import { feedbackAccepted, type FeedbackStatus, monitoringMinutes, qualityWeights, scoreSource } from './quality';

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const input = z.string().trim().min(1).max(500);
const domain = z.string().toLowerCase().regex(/^[a-z0-9.-]+$/).max(253);
export const discoveryProjectSchema = z.object({
  id: slug,
  topic: input,
  queries: z.array(input).max(10).default([]),
  autoQueries: z.boolean().optional(),
  keywords: z.array(input).max(25).default([]),
  domains: z.array(domain).max(25).default([]),
  preferredDomains: z.array(domain).max(25).optional(),
  excludedDomains: z.array(domain).max(25).optional(),
  negativeKeywords: z.array(input).max(25).optional(),
  categories: z.array(input).max(12).optional(),
  relatedTerms: z.array(input).max(25).optional(),
  languages: z.array(z.string().regex(/^[a-z]{2,3}(-[a-z]{2})?$/i)).max(5).optional(),
  regions: z.array(z.string().regex(/^[a-z]{2}(-[a-z]{2})?$/i)).max(5).optional(),
  sourceTypes: z.array(z.enum(['rss', 'atom', 'sitemap', 'html', 'web', 'api'])).min(1).max(6).optional(),
  monitorMinutes: z.number().int().min(15).max(43200).optional(),
  maxQueries: z.number().int().min(1).max(10).optional(),
  minQuality: z.number().int().min(0).max(100).optional(),
  qualityWeights: qualityWeights.optional(),
  adaptiveSchedule: z.boolean().optional(),
  paused: z.boolean().optional(),
  webhookUrl: z.string().url().max(2000).refine(value => {
    try { return publicUrl(value).protocol === 'https:'; } catch { return false; }
  }, 'Informe um webhook HTTPS público').optional(),
  seeds: z.array(z.object({
    type: z.enum(['rss', 'atom', 'sitemap', 'html']),
    url: z.string().url().max(2000).refine(value => {
      try { return Boolean(publicUrl(value)); } catch { return false; }
    }, 'URL pública inválida'),
  })).max(20).default([]),
  intervalMinutes: z.number().int().min(5).max(43200).nullable().default(null),
  maxResults: z.number().int().min(1).max(50).default(10),
  minRelevance: z.number().min(0).max(1).default(0),
  language: z.string().regex(/^[a-z]{2,3}(-[a-z]{2})?$/i).optional(),
  searchProvider: slug.optional(),
  consumerId: slug.optional(),
}).strict().refine(project => project.autoQueries || project.queries.length || project.seeds.length,
  'Informe uma consulta ou fonte, ou ative a geração automática');

export type DiscoveryProject = z.infer<typeof discoveryProjectSchema>;
interface DiscoveredSource {
  project: string;
  url: string;
  title: string;
  type: string;
  kind?: 'source' | 'content';
  score: number;
  firstSeen: string;
  lastSeen: string;
  lastChecked?: string;
  monitoringError?: string;
  fingerprint?: string;
  lastChanged?: string;
  provider?: string;
  discoveredFrom?: string;
  lastAvailable?: string;
  consecutiveFailures?: number;
  checks?: number;
  successfulChecks?: number;
  changes?: number;
  contentLength?: number;
  query?: string;
  feedbackRef?: { searchId: string; url: string };
}

interface DiscoveryRun {
  id: string;
  project: string;
  trigger: 'manual' | 'scheduled';
  started: string;
  ended?: string;
  status: 'running' | 'success' | 'partial' | 'error' | 'interrupted';
  found: number;
  added: number;
  errors: string[];
  searchIds: string[];
  generatedQueries?: string[];
  monitored?: number;
  monitoringFailures?: number;
  domainsAdded?: number;
  providerSearches?: Record<string, number>;
  unavailableCandidates?: string[];
  queryResults?: Array<{ query: string; received: number; added: number }>;
  webhook?: 'delivered' | 'failed';
}

export interface DiscoveryFeedback {
  searchId: string;
  consumer: string;
  project?: string;
  query: string;
  provider: string;
  url: string;
  status: FeedbackStatus;
  at: string;
}

type ScheduledProject = DiscoveryProject & { nextRun?: string; cycles?: number };
interface DiscoveryState {
  projects: ScheduledProject[];
  sources: DiscoveredSource[];
  runs: DiscoveryRun[];
  feedback?: DiscoveryFeedback[];
}

export function normalizeSourceUrl(raw: string, base?: string): string {
  const url = publicUrl(raw, base);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|msclkid$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

const key = 'hub:discovery:v1';
const emptyState = (): DiscoveryState => ({ projects: [], sources: [], runs: [] });
function sourceKind(href: string, type: string): 'source' | 'content' {
  const { pathname } = new URL(href);
  if (pathname === '/' || /\/(?:feed|rss|atom|sitemap)(?:[-.][a-z0-9-]+)*\/?$/i.test(pathname)) return 'source';
  return type === 'rss' || type === 'atom' || /\.[a-z0-9]+$/i.test(pathname) ? 'content'
    : pathname.endsWith('/') && pathname.split('/').filter(Boolean).length === 1 ? 'source' : 'content';
}

const hostKey = (url: string) => new URL(url).hostname.replace(/^www\./, '').replace(/\.$/, '');
const urlKey = (href: string) => {
  const url = new URL(href);
  return hostKey(href) + url.pathname.replace(/\/$/, '') + url.search;
};
const day = 86400000;
const availability = (source: DiscoveredSource, now: number) => source.monitoringError ? 'unavailable'
  : !source.lastChecked ? 'unchecked'
    : now - Date.parse(source.lastChecked) > 7 * day ? 'stale' : 'available';

export class DiscoveryEngine {
  private state = emptyState();
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<DiscoveryRun>;
  private stopped = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly hub: SearchEngine, private readonly controls?: {
    active: (consumer: string) => boolean;
    reserve: (consumer: string) => Promise<boolean>;
    resetAt: (consumer: string) => Promise<string>;
    useCache?: () => boolean;
    slowDiscovery?: () => boolean;
  }) {}

  async initialize(schedule = true): Promise<void> {
    await this.hub.initialize();
    this.state = await this.hub.storageBackend().get<DiscoveryState>(key) ?? emptyState();
    if (this.state.runs.some(run => run.status === 'running')) await this.change(state => {
      for (const run of state.runs.filter(row => row.status === 'running')) {
        run.status = 'interrupted';
        run.ended = new Date().toISOString();
        run.errors.push('Servidor reiniciado durante a execução');
        const project = state.projects.find(row => row.id === run.project);
        if (project?.intervalMinutes) project.nextRun = run.ended;
      }
    });
    if (schedule) {
      this.timer = setInterval(() => {
        void this.runDue().catch(error => process.emitWarning(errorMessage(error)));
      }, 15000);
      this.timer.unref();
    }
  }

  async runDue(now = Date.now()) {
    if (this.active || this.stopped) return;
    const due = this.state.projects
      .filter(project => this.isActive(project) && project.nextRun && Date.parse(project.nextRun) <= now)
      .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!))[0];
    if (due) {
      try { return await this.run(due.id, 'scheduled'); }
      catch (error) {
        if (!(error instanceof Error) || !('statusCode' in error) || error.statusCode !== 429) throw error;
      }
    }
  }

  private change<T>(mutate: (state: DiscoveryState) => T): Promise<T> {
    const next = this.queue.catch(() => undefined).then(async () => {
      const updated = structuredClone(this.state);
      const result = mutate(updated);
      await writeState(this.hub.storageBackend(), key, updated);
      this.state = updated;
      return result;
    });
    this.queue = next;
    return next;
  }

  projects() {
    const latest = new Map(this.state.runs.map(run => [run.project, run.ended ?? run.started]));
    return this.state.projects.map(project => ({
      ...project, nextRun: this.isActive(project) ? project.nextRun : undefined, lastRun: latest.get(project.id),
    }));
  }

  private isActive(project: DiscoveryProject) {
    return !project.paused && (!project.consumerId || !this.controls || this.controls.active(project.consumerId));
  }

  feedback(consumer?: string) {
    return (this.state.feedback ?? []).filter(row => !consumer || row.consumer === consumer);
  }

  async recordFeedbackBatch(input: Array<{ execution: SearchExecution; url: string; status: FeedbackStatus }>) {
    return this.change(state => {
      const identity = (row: Pick<DiscoveryFeedback, 'searchId' | 'url'>) => row.searchId + ' ' + urlKey(row.url);
      const indexed = new Map((state.feedback ?? []).map(row => [identity(row), row]));
      const response = input.map(({ execution, url, status }) => {
        const consumer = execution.consumer!;
        const project = execution.project ?? state.projects.find(row => row.consumerId === consumer)?.id;
        const row: DiscoveryFeedback = { searchId: execution.id, consumer, project, query: execution.query,
          provider: execution.provider!, url: normalizeSourceUrl(url), status, at: new Date().toISOString() };
        const key = identity(row);
        const previous = indexed.get(key);
        if (previous?.status === status) return previous;
        indexed.delete(key);
        indexed.set(key, row);
        return row;
      });
      state.feedback = [...indexed.values()].slice(-5000);
      return response;
    });
  }

  private sourceFeedback(project?: string) {
    const byUrl = new Map<string, FeedbackStatus[]>();
    for (const entry of this.state.feedback ?? []) {
      if (!entry.project || project && entry.project !== project) continue;
      const key = entry.project + ' ' + urlKey(entry.url);
      const values = byUrl.get(key) ?? [];
      values.push(entry.status);
      byUrl.set(key, values);
    }
    return byUrl;
  }

  sources(project?: string) {
    const feedback = this.sourceFeedback(project);
    const definitions = new Map(this.state.projects.map(row => [row.id, row]));
    return this.state.sources.filter(row => !project || row.project === project)
      .map(source => {
        const definition = definitions.get(source.project);
        const history = feedback.get(source.project + ' ' + urlKey(source.url)) ?? [];
        const quality = scoreSource(source, history, definition?.qualityWeights);
        const frequency = monitoringMinutes(source, quality.score, Boolean(definition?.adaptiveSchedule), definition?.monitorMinutes);
        const row = {
          ...source, kind: source.kind ?? sourceKind(source.url, source.type), availability: availability(source, Date.now()),
          quality, domain: hostKey(source.url), monitoringMinutes: frequency, usefulResults: history.filter(feedbackAccepted).length,
          nextCheck: source.lastChecked ? new Date(Date.parse(source.lastChecked) + frequency * 60000).toISOString() : undefined,
        };
        delete row.fingerprint;
        return row;
      });
  }
  runs(project?: string) { return this.state.runs.filter(row => !project || row.project === project).slice().reverse(); }

  async saveProject(project: DiscoveryProject) {
    return this.change(state => {
      const index = state.projects.findIndex(entry => entry.id === project.id);
      const previous = state.projects[index];
      const nextRun = this.isActive(project) && project.intervalMinutes
        ? previous?.nextRun && previous.intervalMinutes === project.intervalMinutes ? previous.nextRun
          : new Date(Date.now() + project.intervalMinutes * 60000).toISOString() : undefined;
      const row = { ...project, nextRun, cycles: previous?.cycles };
      if (index < 0) state.projects.push(row);
      else state.projects[index] = row;
      return row;
    });
  }

  run(id: string, trigger: DiscoveryRun['trigger'] = 'manual'): Promise<DiscoveryRun> {
    const project = this.state.projects.find(row => row.id === id);
    if (!project) return Promise.reject(Object.assign(new Error('Projeto inexistente'), { statusCode: 404 }));
    if (!this.isActive(project)) return Promise.reject(Object.assign(new Error('Projeto pausado'), { statusCode: 409 }));
    if (this.active || this.stopped) return Promise.reject(Object.assign(new Error('Discovery já está em execução'), { statusCode: 409 }));
    this.active = this.execute(project, trigger).finally(() => { this.active = undefined; });
    return this.active;
  }

  private generatedQueries(project: DiscoveryProject) {
    if (!project.autoQueries) return [];
    const runs = this.runs(project.id);
    const observed = this.state.sources.filter(row => row.project === project.id && !row.monitoringError);
    const domainScores = new Map<string, number>();
    for (const source of observed) {
      const host = hostKey(source.url);
      domainScores.set(host, (domainScores.get(host) ?? 0) + source.score);
    }
    const productive = [...domainScores].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([host]) => host);
    const domains = [...new Set([...project.domains, ...productive])];
    const keywords = [...project.keywords, ...project.relatedTerms ?? [], ...project.categories ?? []];
    const words = new Map<string, number>();
    for (const source of observed.filter(row => row.score >= 0.3).slice(-20)) {
      for (const word of new Set(source.title.toLowerCase().match(/[\p{L}]{5,}/gu) ?? [])) {
        if (!project.topic.toLowerCase().includes(word) && !['sobre', 'where', 'about', 'these', 'those', 'brasil'].includes(word)) {
          words.set(word, (words.get(word) ?? 0) + 1);
        }
      }
    }
    const related = [...words].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([word]) => word);
    const equivalents = [['remote', 'remoto'], ['jobs', 'vagas', 'vacancy'], ['developer', 'desenvolvedor'],
      ['schedule', 'calendar', 'calendário'], ['updates', 'atualizações'], ['official', 'oficial']];
    const objective: string[] = `${project.topic} ${keywords.join(' ')}`.toLowerCase().match(/[\p{L}]+/gu) ?? [];
    const synonyms = equivalents.filter(group => group.some(word => objective.includes(word)))
      .flatMap(group => group.filter(word => !objective.includes(word)));
    const open = [...new Set([
      project.topic,
      ...[...keywords, ...related, ...synonyms].map(keyword => `${project.topic} ${keyword}`),
      ...project.keywords.map(keyword => `${keyword} ${project.topic}`),
    ].map(query => query.slice(0, 500)))].filter(query => !project.queries.includes(query));
    const targeted = [...new Set([...(project.preferredDomains ?? []), ...domains])]
      .map(domain => `${project.topic.slice(0, 240)} site:${domain}`);
    const previous = runs.find(run => run.generatedQueries?.length)?.generatedQueries?.[0];
    const pool = (previous && open.includes(previous) && targeted.length) || !open.length ? targeted : open;
    const last = runs.find(run => run.generatedQueries?.some(query => pool.includes(query)))?.generatedQueries?.[0];
    return pool.length ? [pool[(pool.indexOf(last ?? '') + 1) % pool.length]!] : [];
  }

  private selectScheduledQuery(project: ScheduledProject, generated: string[], history: DiscoveryRun[]) {
    const candidates = [...new Set([...generated, ...project.queries])];
    const past = history.flatMap(run => run.queryResults ?? []);
    const reviews = this.feedback(project.consumerId).filter(row => row.project === project.id);
    const ranked = candidates.map((query, index) => {
      const results = past.filter(row => row.query === query);
      const recent = results.slice(0, 2);
      const votes = reviews.filter(row => row.query === query);
      const accepted = votes.filter(row => feedbackAccepted(row.status)).length;
      const score = (results.reduce((sum, row) => sum + row.added, 0) + 2 * accepted - (votes.length - accepted)) / (2 + results.length + votes.length);
      return { query, index, score, experiments: results.length,
        exhausted: recent.length === 2 && recent.every(row => row.added === 0) && !accepted,
        recency: past.findIndex(row => row.query === query) };
    });
    const eligible = ranked.filter(row => !row.exhausted);
    const pool = eligible.length ? eligible : ranked;
    const exploring = (project.cycles ?? 0) % 3 !== 2;
    pool.sort((a, b) => exploring
      ? a.experiments - b.experiments || b.recency - a.recency || a.index - b.index
      : b.score - a.score || b.recency - a.recency || a.index - b.index);
    return pool[0]?.query;
  }

  private async check(source: DiscoveredSource) {
    const config = this.hub.getConfig().discovery;
    const lastChecked = new Date().toISOString();
    try {
      const page = await fetchPublicText(source.url, config);
      const fingerprint = createHash('sha256').update(page.text).digest('hex');
      const changed = Boolean(source.fingerprint && source.fingerprint !== fingerprint);
      const contentLength = page.text.slice(0, 10000).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().length;
      return {
        page,
        source: { ...source, lastChecked, fingerprint, contentLength, checks: (source.checks ?? 0) + 1,
          successfulChecks: (source.successfulChecks ?? 0) + 1, changes: (source.changes ?? 0) + Number(changed),
          lastChanged: changed ? lastChecked : source.lastChanged ?? lastChecked,
          lastAvailable: lastChecked, monitoringError: undefined, consecutiveFailures: 0 },
      };
    } catch (error) {
      return { page: undefined, source: { ...source, lastChecked, checks: (source.checks ?? 0) + 1,
        consecutiveFailures: (source.consecutiveFailures ?? 0) + 1, monitoringError: errorMessage(error) } };
    }
  }

  private async execute(project: ScheduledProject, trigger: DiscoveryRun['trigger']) {
    if (project.consumerId && this.controls && !await this.controls.reserve(project.consumerId)) {
      if (trigger === 'scheduled') {
        const resetAt = await this.controls.resetAt(project.consumerId);
        await this.change(state => {
          const row = state.projects.find(entry => entry.id === project.id && entry.nextRun === project.nextRun);
          if (row?.nextRun) row.nextRun = resetAt;
        });
      }
      throw Object.assign(new Error('Projeto sem cota de descoberta disponível'), { statusCode: 429 });
    }
    const generatedQueries = this.generatedQueries(project);
    const run: DiscoveryRun = {
      id: randomUUID(), project: project.id, trigger, started: new Date().toISOString(),
      status: 'running', found: 0, added: 0, errors: [], searchIds: [],
      generatedQueries, providerSearches: {}, queryResults: [],
    };
    await this.change(state => { state.runs = [...state.runs.slice(-999), structuredClone(run)]; });
    const found = new Map<string, DiscoveredSource>();
    const known = this.state.sources.filter(source => source.project === project.id);
    const sourceFeedback = this.sourceFeedback(project.id);
    const qualityOf = (row: DiscoveredSource) =>
      scoreSource(row, sourceFeedback.get(project.id + ' ' + urlKey(row.url)) ?? [], project.qualityWeights).score;
    const knownUrls = new Map(known.map(source => [urlKey(source.url), source]));
    const knownDomains = new Set(known.map(source => hostKey(source.url)));
    const projectRuns = this.runs(project.id).slice(0, 50);
    const settledRuns = projectRuns.filter(row => row.status !== 'running');
    const providerSearches = new Map<string, number>();
    for (const oldRun of settledRuns) {
      for (const [name, count] of Object.entries(oldRun.providerSearches ?? {})) {
        providerSearches.set(name, (providerSearches.get(name) ?? 0) + count);
      }
    }
    const newByProvider = new Map<string, number>();
    const firstSample = settledRuns.at(-1)?.started ?? run.started;
    for (const source of known) {
      if (source.firstSeen >= firstSample && source.provider && !source.monitoringError) {
        newByProvider.set(source.provider, (newByProvider.get(source.provider) ?? 0) + 1);
      }
    }
    const votes = this.feedback(project.consumerId).filter(row => row.project === project.id);
    const evaluated = new Set([...newByProvider.keys(), ...votes.map(row => row.provider)]);
    const yieldByProvider = Object.fromEntries([...evaluated].map(name => {
      const feedback = votes.filter(row => row.provider === name);
      const accepted = feedback.filter(row => feedbackAccepted(row.status)).length;
      const novelty = (newByProvider.get(name) ?? 0) / (4 + (providerSearches.get(name) ?? 0));
      return [name, novelty + (2 * accepted - (feedback.length - accepted)) / (4 + feedback.length)];
    }));
    const terms = [...new Set(project.keywords.join(' ').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
    const topicTerms = project.topic.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    let completed = 0;
    const inDomain = (url: string, domain: string) => {
      const host = hostKey(url);
      const target = domain.replace(/^www\./, '');
      return host === target || host.endsWith('.' + target);
    };
    const inScope = (url: string) => !project.excludedDomains?.some(domain => inDomain(url, domain))
      && (!project.domains.length || project.domains.some(domain => inDomain(url, domain)));
    const add = (raw: string, title: string, type: string, snippet = '', base?: string, provider?: string,
      discoveredFrom?: string, query?: string, searchId?: string) => {
      try {
        const url = normalizeSourceUrl(raw, base);
        if (!inScope(url)) return;
        if (project.sourceTypes && !project.sourceTypes.some(value => value === type)) return;
        const text = `${title} ${url} ${snippet}`.toLowerCase();
        if (project.negativeKeywords?.some(word => text.includes(word.toLowerCase()))) return;
        const words = terms.length ? terms : topicTerms;
        const match = words.length ? words.filter(word => text.includes(word)).length / words.length : 1;
        const score = Math.min(1, match + (project.preferredDomains?.some(domain => inDomain(url, domain)) ? 0.12 : 0));
        if (score < project.minRelevance) return;
        const identity = urlKey(url);
        const previous = found.get(identity);
        if (!previous || score > previous.score) found.set(identity, {
          project: project.id, url, title: title.trim().slice(0, 300) || hostKey(url), type,
          kind: discoveredFrom ? 'source' : sourceKind(url, type), score, provider, discoveredFrom, query,
          feedbackRef: searchId && project.consumerId ? { searchId, url: raw } : undefined,
          firstSeen: run.started, lastSeen: run.started,
        });
      } catch { /* Ignore non-public links in third-party documents. */ }
    };
    const attribution = { project: project.id, consumer: project.consumerId };
    const queries = [...new Set([...project.queries, ...generatedQueries])];
    const nth = project.cycles ?? 0;
    const scheduledQuery = this.selectScheduledQuery(project, generatedQueries, settledRuns);
    const selectedQueries = trigger === 'scheduled' ? (scheduledQuery ? [scheduledQuery] : []) : queries.slice(0, project.maxQueries ?? queries.length);
    run.generatedQueries = generatedQueries.filter(query => selectedQueries.includes(query));
    for (const query of selectedQueries) {
      const outcome = { query, received: 0, added: 0 };
      run.queryResults!.push(outcome);
      try {
        const response = await this.hub.search({ query, options: {
          maxResults: project.maxResults, language: project.languages?.[nth % project.languages.length] ?? project.language,
          region: project.regions?.[nth % project.regions.length], provider: project.searchProvider,
          bypassCache: trigger === 'scheduled' && !this.controls?.useCache?.(),
          excludeDomains: project.excludedDomains,
        } }, attribution, yieldByProvider);
        if (response.execution) run.searchIds.push(response.execution.id);
        if (!response.fromCache) run.providerSearches![response.provider] = (run.providerSearches![response.provider] ?? 0) + 1;
        outcome.received = response.results.length;
        for (const result of response.results) {
          add(result.url, result.title, 'web', result.snippet, undefined, response.provider, undefined, query, response.execution?.id);
        }
        completed++;
      } catch (error) {
        if (error instanceof SearchExecutionError) run.searchIds.push(error.execution.id);
        run.errors.push(`Pesquisa «${query}»: ${errorMessage(error)}`);
      }
    }
    const config = this.hub.getConfig().discovery;
    const discoveredSeeds = known.filter(row => row.discoveredFrom && !row.monitoringError)
      .sort((a, b) => b.score - a.score || a.firstSeen.localeCompare(b.firstSeen));
    const seeds = [...project.seeds, ...discoveredSeeds.flatMap(row => {
      const type = row.type;
      return type === 'rss' || type === 'atom' || type === 'sitemap' ? [{ type, url: row.url }] : [];
    })].filter((seed, index, entries) => entries.findIndex(row => urlKey(row.url) === urlKey(seed.url)) === index);
    const scheduledSeed = seeds[nth % seeds.length];
    const selectedSeeds = trigger === 'scheduled' ? (scheduledSeed ? [scheduledSeed] : []) : seeds.slice(0, project.seeds.length + 1);
    for (const seed of selectedSeeds) {
      try {
        if (seed.type === 'html') {
          const response = await fetchPublicText(seed.url, config);
          const $ = load(response.text);
          $('a[href], link[rel="alternate"][href]').slice(0, config.maxPagesPerDomain).each((_, element) => {
            add($(element).attr('href')!, $(element).text(), 'html', '', response.url);
          });
        } else {
          const response = await this.hub.search({
            query: '', options: { provider: seed.type, sourceUrls: [seed.url], maxResults: project.maxResults },
          }, attribution);
          if (response.execution) run.searchIds.push(response.execution.id);
          for (const result of response.results) {
            add(result.url, result.title, seed.type, result.snippet, undefined, response.provider, undefined, undefined, response.execution?.id);
          }
        }
        completed++;
      } catch (error) {
        if (error instanceof SearchExecutionError) run.searchIds.push(error.execution.id);
        run.errors.push(`${seed.type} ${new URL(seed.url).hostname}: ${errorMessage(error)}`);
      }
    }
    const capacity = Math.min(config.maxConcurrent, config.maxPagesPerDomain, 5);
    const due = known.filter(source => !source.lastChecked || Date.now() - Date.parse(source.lastChecked) >=
      monitoringMinutes(source, qualityOf(source), Boolean(project.adaptiveSchedule), project.monitorMinutes) * 60000)
      .sort((a, b) => (a.lastChecked ?? '').localeCompare(b.lastChecked ?? '') || qualityOf(b) - qualityOf(a));
    const recentlyUnavailable = new Set(settledRuns
      .filter(row => Date.now() - Date.parse(row.started) < 3600000).flatMap(row => row.unavailableCandidates ?? []));
    const ranked = [...found.values()].filter(source => !knownUrls.has(urlKey(source.url)) && !recentlyUnavailable.has(urlKey(source.url)))
      .sort((a, b) => Number(knownDomains.has(hostKey(a.url))) - Number(knownDomains.has(hostKey(b.url))) || b.score - a.score);
    const seenDomains = new Set<string>();
    const diverse = ranked.filter(candidate => {
      const host = hostKey(candidate.url);
      if (seenDomains.has(host)) return false;
      seenDomains.add(host);
      return true;
    });
    const selected = [...new Set([...diverse, ...ranked])].slice(0, Math.min(project.maxResults, capacity - Number(due.length > 0 && capacity > 1)));
    const monitored = due.slice(0, capacity - selected.length);
    const checks = (await Promise.all(monitored.map(source => this.check(source)))).map(check => check.source);
    const candidates = await Promise.all(selected.map(source => this.check(source)));
    const available = candidates.flatMap(({ page, source }) => page && inScope(page.url) && qualityOf(source) >= (project.minQuality ?? 0)
      ? [{ ...source, url: normalizeSourceUrl(page.url) }] : []);
    run.unavailableCandidates = candidates.filter(({ page }) => !page || !inScope(page.url)).map(({ source }) => urlKey(source.url));
    if (project.autoQueries && available.length < project.maxResults) {
      const page = candidates.find(row => row.page && /<html[\s>]/i.test(row.page.text.slice(0, 1000)));
      if (page?.page) {
        const $ = load(page.page.text);
        for (const sitemap of page.page.sitemaps) {
          add(sitemap, page.source.title, 'sitemap', page.source.title, page.page.url, page.source.provider, page.source.url);
        }
        $('link[rel="alternate"][type="application/rss+xml"], link[rel="alternate"][type="application/atom+xml"], link[rel="sitemap"]')
          .slice(0, 2).each((_, element) => {
            const link = $(element);
            const type = link.attr('type') === 'application/rss+xml' ? 'rss'
              : link.attr('type') === 'application/atom+xml' ? 'atom' : 'sitemap';
            const href = link.attr('href');
            if (href) add(href, link.attr('title') ?? page.source.title, type, page.source.title, page.page!.url, page.source.provider, page.source.url);
          });
        $('main a[href], article a[href], link[rel="service-desc"][href]').slice(0, 25).each((_, element) => {
          const link = $(element);
          const href = link.attr('href');
          const title = link.text().trim() || link.attr('title');
          if (href && title) add(href, title, link.attr('rel') === 'service-desc' ? 'api' : 'html',
            '', page.page!.url, page.source.provider, page.source.url, page.source.query);
        });
        const feeds = [...found.values()].filter(source => source.discoveredFrom && !knownUrls.has(urlKey(source.url)))
          .sort((a, b) => b.score - a.score).filter(source => !recentlyUnavailable.has(urlKey(source.url)));
        if (feeds[0] && available.length < project.maxResults) {
          const checked = await this.check(feeds[0]);
          run.monitored = 1;
          const documentFeed = ['rss', 'atom', 'sitemap'].includes(checked.source.type);
          if (checked.page && inScope(checked.page.url) && qualityOf(checked.source) >= (project.minQuality ?? 0) &&
              (!documentFeed || /<(?:rss|feed|urlset|sitemapindex)\b/i.test(checked.page.text.slice(0, 2048)))) {
            available.push({ ...checked.source, url: normalizeSourceUrl(checked.page.url) });
          } else {
            run.unavailableCandidates.push(urlKey(checked.source.url));
          }
        }
      }
    }
    run.found = found.size;
    run.monitored = (run.monitored ?? 0) + checks.length + candidates.length;
    run.monitoringFailures = checks.filter(row => row.monitoringError).length + run.unavailableCandidates.length;
    run.domainsAdded = 0;
    run.status = run.errors.length ? completed ? 'partial' : 'error' : 'success';
    run.ended = new Date().toISOString();
    const newSources: DiscoveredSource[] = [];
    await this.change(state => {
      const existing = new Map(state.sources.filter(row => row.project === project.id).map(row => [urlKey(row.url), row]));
      for (const check of checks) Object.assign(existing.get(urlKey(check.url))!, check);
      for (const item of found.values()) {
        const previous = existing.get(urlKey(item.url));
        if (previous) previous.lastSeen = run.started;
      }
      for (const item of available) {
        const identity = urlKey(item.url);
        if (!existing.has(identity)) {
          state.sources.push(item);
          newSources.push(item);
          existing.set(identity, item);
          run.added++;
          const query = run.queryResults?.find(row => row.query === item.query);
          if (query) query.added++;
          const host = hostKey(item.url);
          if (!knownDomains.has(host)) {
            knownDomains.add(host);
            run.domainsAdded!++;
          }
        }
      }
      const definition = state.projects.find(row => row.id === project.id);
      if (definition && trigger === 'scheduled') definition.cycles = nth + 1;
      if (definition?.intervalMinutes && definition.nextRun === project.nextRun) {
        const runs = settledRuns.slice(0, 2);
        const adaptive = project.adaptiveSchedule || (trigger === 'scheduled' && this.controls?.slowDiscovery?.());
        const inactive = adaptive && runs.length === 2 && run.added === 0 && runs.every(row => row.added === 0)
          && !votes.some(row => feedbackAccepted(row.status) && Date.parse(row.at) > Date.now() - day);
        const interval = inactive ? Math.min(1440, Math.max(definition.intervalMinutes, 2 * definition.intervalMinutes)) : definition.intervalMinutes;
        definition.nextRun = new Date(Date.now() + interval * 60000).toISOString();
      }
      const index = state.runs.findIndex(row => row.id === run.id);
      state.runs[index] = structuredClone(run);
      return run;
    });
    if (project.webhookUrl && newSources.length) {
      try {
        await postPublicJson(project.webhookUrl, { event: 'discovery.sources', id: run.id, project: project.id,
          sources: newSources.map(({ url, title, type, provider }) => ({ url, title, type, provider })) },
        { timeoutMs: Math.min(5000, config.timeoutMs), userAgent: config.userAgent });
        run.webhook = 'delivered';
      } catch (error) {
        run.webhook = 'failed';
        run.errors.push(errorMessage(error));
      }
      await this.change(state => {
        const index = state.runs.findIndex(row => row.id === run.id);
        if (index >= 0) state.runs[index] = run;
      });
    }
    return run;
  }

  async close(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.active?.catch(() => undefined);
    await this.queue.catch(() => undefined);
  }
}
