import { createHash, randomUUID } from 'node:crypto';
import { load } from 'cheerio';
import { z } from 'zod';
import type { SearchEngine } from '@/core/search-engine';
import { errorMessage, writeState } from '@/core/operations';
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
}

type ScheduledProject = DiscoveryProject & { nextRun?: string };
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
        const row = { ...source, kind: source.kind ?? sourceKind(source.url, source.type) };
        delete row.fingerprint;
        return row;
      });
  }
  runs(project?: string) { return this.state.runs.filter(row => !project || row.project === project).slice().reverse(); }

  async saveProject(project: DiscoveryProject) {
    return this.change(state => {
      const nextRun = project.intervalMinutes ? new Date(Date.now() + project.intervalMinutes * 60000).toISOString() : undefined;
      const row = { ...project, nextRun };
      const index = state.projects.findIndex(entry => entry.id === project.id);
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
    const previous = this.runs(project.id).find(run => run.generatedQueries?.length);
    const observed = this.state.sources.filter(row => row.project === project.id && row.kind === 'source')
      .sort((a, b) => b.score - a.score).slice(0, 10);
    const domains = [...new Set([...project.domains, ...observed.map(row => new URL(row.url).hostname)])];
    const candidates = [
      project.topic,
      ...project.keywords.map(keyword => `${project.topic} ${keyword}`),
      ...domains.map(domain => `${project.topic} site:${domain}`),
    ].map(query => query.slice(0, 500));
    const unique = [...new Set(candidates)].filter(query => !project.queries.includes(query));
    const index = unique.indexOf(previous?.generatedQueries?.[0] ?? '');
    return unique.length ? [unique[(index + 1) % unique.length]!] : [];
  }

  private async execute(project: ScheduledProject, trigger: DiscoveryRun['trigger']) {
    const generatedQueries = this.generatedQueries(project);
    const run: DiscoveryRun = {
      id: randomUUID(), project: project.id, trigger, started: new Date().toISOString(),
      status: 'running', found: 0, added: 0, errors: [], searchIds: [],
      generatedQueries,
    };
    await this.change(state => { state.runs = [...state.runs.slice(-999), structuredClone(run)]; });
    const found = new Map<string, DiscoveredSource>();
    const terms = [...new Set(project.keywords.flatMap(item => item.toLowerCase().split(/\s+/)).filter(Boolean))];
    let completed = 0;
    const add = (raw: string, title: string, type: string, snippet = '', base?: string) => {
      try {
        const url = normalizeSourceUrl(raw, base);
        const host = new URL(url).hostname;
        if (project.domains.length && !project.domains.some(domain => host === domain || host.endsWith('.' + domain))) return;
        const text = `${title} ${url} ${snippet}`.toLowerCase();
        const score = terms.length ? terms.filter(word => text.includes(word)).length / terms.length : 1;
        if (score < project.minRelevance) return;
        const previous = found.get(url);
        if (!previous || score > previous.score) found.set(url, {
          project: project.id, url, title: title.trim().slice(0, 300) || host, type, kind: sourceKind(url, type), score,
          firstSeen: run.started, lastSeen: run.started,
        });
      } catch { /* Ignore non-public links in third-party documents. */ }
    };
    for (const query of [...project.queries, ...generatedQueries]) {
      try {
        const response = await this.hub.search({ query, options: { maxResults: project.maxResults, language: project.language } },
          { project: project.id });
        if (response.execution) run.searchIds.push(response.execution.id);
        for (const result of response.results) add(result.url, result.title, 'web', result.snippet);
        completed++;
      } catch (error) { run.errors.push(`Pesquisa «${query}»: ${errorMessage(error)}`); }
    }
    const config = this.hub.getConfig().discovery;
    for (const seed of project.seeds) {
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
          }, { project: project.id });
          if (response.execution) run.searchIds.push(response.execution.id);
          for (const result of response.results) add(result.url, result.title, seed.type, result.snippet);
        }
        completed++;
      } catch (error) { run.errors.push(`${seed.type} ${new URL(seed.url).hostname}: ${errorMessage(error)}`); }
    }

    const monitored = this.state.sources.filter(source => source.project === project.id)
      .sort((a, b) => (a.lastChecked ?? '').localeCompare(b.lastChecked ?? ''))
      .slice(0, Math.min(config.maxConcurrent, config.maxPagesPerDomain));
    const checks = await Promise.all(monitored.map(async source => {
      let monitoringError: string | undefined;
      const lastChecked = new Date().toISOString();
      let fingerprint = source.fingerprint;
      let lastChanged = source.lastChanged;
      try {
        const { text } = await fetchPublicText(source.url, config);
        const digest = createHash('sha256').update(text).digest('hex');
        if (fingerprint && digest !== fingerprint) lastChanged = lastChecked;
        fingerprint = digest;
      }
      catch (error) { monitoringError = errorMessage(error); }
      return { url: source.url, lastChecked, monitoringError, fingerprint, lastChanged };
    }));

    const selected = [...found.values()].sort((a, b) => b.score - a.score).slice(0, project.maxResults);
    run.found = found.size;
    run.monitored = checks.length;
    run.monitoringFailures = checks.filter(row => row.monitoringError).length;
    run.status = run.errors.length ? completed ? 'partial' : 'error' : 'success';
    run.ended = new Date().toISOString();
    return this.change(state => {
      const existing = new Map(state.sources.filter(row => row.project === project.id).map(row => [row.url, row]));
      for (const item of selected) {
        const previous = existing.get(item.url);
        if (previous) Object.assign(previous, { ...item, firstSeen: previous.firstSeen });
        else {
          state.sources.push(item);
          existing.set(item.url, item);
          run.added++;
        }
      }
      for (const check of checks) Object.assign(existing.get(check.url)!, check);
      const definition = state.projects.find(row => row.id === project.id);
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
