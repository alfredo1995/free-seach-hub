import { createHash, randomUUID } from 'node:crypto';
import { load } from 'cheerio';
import { z } from 'zod';
import type { SearchEngine } from '@/core/search-engine';
import { errorMessage, SearchExecutionError, writeState } from '@/core/operations';
import { fetchPublicText, publicUrl } from '@/utils/public-fetch';

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const input = z.string().trim().min(1).max(500);
export const discoveryProjectSchema = z.object({
  id: slug,
  topic: input,
  queries: z.array(input).max(10).default([]),
  autoQueries: z.boolean().optional(),
  keywords: z.array(input).max(25).default([]),
  domains: z.array(z.string().toLowerCase().regex(/^[a-z0-9.-]+$/).max(253)).max(25).default([]),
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
}

type ScheduledProject = DiscoveryProject & { nextRun?: string; cycles?: number };
interface DiscoveryState {
  projects: ScheduledProject[];
  sources: DiscoveredSource[];
  runs: DiscoveryRun[];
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
const recheckDelay = (source: DiscoveredSource) => source.monitoringError ? 3600000 : day;
const availability = (source: DiscoveredSource, now: number) => source.monitoringError ? 'unavailable'
  : !source.lastChecked ? 'unchecked'
    : now - Date.parse(source.lastChecked) > 7 * day ? 'stale' : 'available';

export class DiscoveryEngine {
  private state = emptyState();
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<DiscoveryRun>;
  private stopped = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly hub: SearchEngine) {}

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
      .filter(project => project.nextRun && Date.parse(project.nextRun) <= now)
      .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!))[0];
    if (due) return this.run(due.id, 'scheduled');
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
    return this.state.projects.map(project => ({ ...project, lastRun: latest.get(project.id) }));
  }

  sources(project?: string) {
    return this.state.sources.filter(row => !project || row.project === project)
      .map(source => {
        const row = { ...source, kind: source.kind ?? sourceKind(source.url, source.type), availability: availability(source, Date.now()) };
        delete row.fingerprint;
        return row;
      });
  }
  runs(project?: string) { return this.state.runs.filter(row => !project || row.project === project).slice().reverse(); }

  async saveProject(project: DiscoveryProject) {
    return this.change(state => {
      const nextRun = project.intervalMinutes ? new Date(Date.now() + project.intervalMinutes * 60000).toISOString() : undefined;
      const index = state.projects.findIndex(entry => entry.id === project.id);
      const row = { ...project, nextRun, cycles: state.projects[index]?.cycles };
      if (index < 0) state.projects.push(row);
      else state.projects[index] = row;
      return row;
    });
  }

  run(id: string, trigger: DiscoveryRun['trigger'] = 'manual'): Promise<DiscoveryRun> {
    const project = this.state.projects.find(row => row.id === id);
    if (!project) return Promise.reject(Object.assign(new Error('Projeto inexistente'), { statusCode: 404 }));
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
    const open = [...new Set([
      project.topic,
      ...project.keywords.map(keyword => `${project.topic} ${keyword}`),
      ...project.keywords.map(keyword => `${keyword} ${project.topic}`),
    ].map(query => query.slice(0, 500)))].filter(query => !project.queries.includes(query));
    const targeted = domains.map(domain => `${project.topic.slice(0, 240)} site:${domain}`);
    const previous = runs.find(run => run.generatedQueries?.length)?.generatedQueries?.[0];
    const pool = (previous && open.includes(previous) && targeted.length) || !open.length ? targeted : open;
    const last = runs.find(run => run.generatedQueries?.some(query => pool.includes(query)))?.generatedQueries?.[0];
    return pool.length ? [pool[(pool.indexOf(last ?? '') + 1) % pool.length]!] : [];
  }

  private async check(source: DiscoveredSource) {
    const config = this.hub.getConfig().discovery;
    const lastChecked = new Date().toISOString();
    try {
      const page = await fetchPublicText(source.url, config);
      const fingerprint = createHash('sha256').update(page.text).digest('hex');
      return {
        page,
        source: { ...source, lastChecked, fingerprint,
          lastChanged: source.fingerprint && source.fingerprint !== fingerprint ? lastChecked : source.lastChanged ?? lastChecked,
          lastAvailable: lastChecked, monitoringError: undefined, consecutiveFailures: 0 },
      };
    } catch (error) {
      return { page: undefined, source: { ...source, lastChecked,
        consecutiveFailures: (source.consecutiveFailures ?? 0) + 1, monitoringError: errorMessage(error) } };
    }
  }

  private async execute(project: ScheduledProject, trigger: DiscoveryRun['trigger']) {
    const generatedQueries = this.generatedQueries(project);
    const run: DiscoveryRun = {
      id: randomUUID(), project: project.id, trigger, started: new Date().toISOString(),
      status: 'running', found: 0, added: 0, errors: [], searchIds: [],
      generatedQueries, providerSearches: {},
    };
    await this.change(state => { state.runs = [...state.runs.slice(-999), structuredClone(run)]; });
    const found = new Map<string, DiscoveredSource>();
    const known = this.state.sources.filter(source => source.project === project.id);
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
    const yieldByProvider = Object.fromEntries([...newByProvider].map(([name, count]) => [name, count / (4 + (providerSearches.get(name) ?? 0))]));
    const terms = [...new Set(project.keywords.join(' ').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
    const topicTerms = project.topic.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    let completed = 0;
    const inScope = (url: string) => !project.domains.length || project.domains.some(domain => {
      const host = new URL(url).hostname;
      return host === domain || host.endsWith('.' + domain) || hostKey(url) === domain.replace(/^www\./, '');
    });
    const add = (raw: string, title: string, type: string, snippet = '', base?: string, provider?: string, discoveredFrom?: string) => {
      try {
        const url = normalizeSourceUrl(raw, base);
        if (!inScope(url)) return;
        const text = `${title} ${url} ${snippet}`.toLowerCase();
        const words = terms.length ? terms : topicTerms;
        const score = words.length ? words.filter(word => text.includes(word)).length / words.length : 1;
        if (score < project.minRelevance) return;
        const identity = urlKey(url);
        const previous = found.get(identity);
        if (!previous || score > previous.score) found.set(identity, {
          project: project.id, url, title: title.trim().slice(0, 300) || hostKey(url), type,
          kind: discoveredFrom ? 'source' : sourceKind(url, type), score, provider, discoveredFrom,
          firstSeen: run.started, lastSeen: run.started,
        });
      } catch { /* Ignore non-public links in third-party documents. */ }
    };
    const attribution = { project: project.id, consumer: project.consumerId };
    const queries = [...new Set([...project.queries, ...generatedQueries])];
    const nth = project.cycles ?? 0;
    const scheduledQuery = generatedQueries.length && nth % 2 === 0 ? generatedQueries[0]
      : project.queries[Math.floor(nth / (generatedQueries.length ? 2 : 1)) % project.queries.length] ?? generatedQueries[0];
    const selectedQueries = trigger === 'scheduled' ? (scheduledQuery ? [scheduledQuery] : []) : queries;
    run.generatedQueries = generatedQueries.filter(query => selectedQueries.includes(query));
    for (const query of selectedQueries) {
      try {
        const response = await this.hub.search({ query, options: {
          maxResults: project.maxResults, language: project.language, provider: project.searchProvider, bypassCache: trigger === 'scheduled',
        } }, attribution, yieldByProvider);
        if (response.execution) run.searchIds.push(response.execution.id);
        if (!response.fromCache) run.providerSearches![response.provider] = (run.providerSearches![response.provider] ?? 0) + 1;
        for (const result of response.results) add(result.url, result.title, 'web', result.snippet, undefined, response.provider);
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
          for (const result of response.results) add(result.url, result.title, seed.type, result.snippet, undefined, response.provider);
        }
        completed++;
      } catch (error) {
        if (error instanceof SearchExecutionError) run.searchIds.push(error.execution.id);
        run.errors.push(`${seed.type} ${new URL(seed.url).hostname}: ${errorMessage(error)}`);
      }
    }
    const capacity = Math.min(config.maxConcurrent, config.maxPagesPerDomain, 5);
    const due = known.filter(source => !source.lastChecked || Date.now() - Date.parse(source.lastChecked) >= recheckDelay(source))
      .sort((a, b) => (a.lastChecked ?? '').localeCompare(b.lastChecked ?? '') || b.score - a.score);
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
    const available = candidates.flatMap(({ page, source }) => page && inScope(page.url)
      ? [{ ...source, url: normalizeSourceUrl(page.url) }] : []);
    run.unavailableCandidates = candidates.filter(({ page }) => !page || !inScope(page.url)).map(({ source }) => urlKey(source.url));
    if (project.autoQueries && available.length < project.maxResults) {
      const page = candidates.find(row => row.page && /<html[\s>]/i.test(row.page.text.slice(0, 1000)));
      if (page?.page) {
        const $ = load(page.page.text);
        $('link[rel="alternate"][type="application/rss+xml"], link[rel="alternate"][type="application/atom+xml"], link[rel="sitemap"]')
          .slice(0, 2).each((_, element) => {
            const link = $(element);
            const type = link.attr('type') === 'application/rss+xml' ? 'rss'
              : link.attr('type') === 'application/atom+xml' ? 'atom' : 'sitemap';
            const href = link.attr('href');
            if (href) add(href, link.attr('title') ?? page.source.title, type, page.source.title, page.page!.url, page.source.provider, page.source.url);
          });
        const feeds = [...found.values()].filter(source => source.discoveredFrom && !knownUrls.has(urlKey(source.url)));
        if (feeds[0] && available.length < project.maxResults) {
          const checked = await this.check(feeds[0]);
          run.monitored = 1;
          if (checked.page && inScope(checked.page.url) && /<(?:rss|feed|urlset|sitemapindex)\b/i.test(checked.page.text.slice(0, 2048))) {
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
    return this.change(state => {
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
          existing.set(identity, item);
          run.added++;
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
        definition.nextRun = new Date(Date.now() + definition.intervalMinutes * 60000).toISOString();
      }
      const index = state.runs.findIndex(row => row.id === run.id);
      state.runs[index] = run;
      return run;
    });
  }

  async close(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.active?.catch(() => undefined);
    await this.queue.catch(() => undefined);
  }
}
