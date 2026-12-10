import { randomUUID } from 'node:crypto';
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
}).strict().refine(project => project.queries.length || project.seeds.length, 'Informe uma consulta ou fonte');

export type DiscoveryProject = z.infer<typeof discoveryProjectSchema>;
interface DiscoveredSource {
  project: string;
  url: string;
  title: string;
  type: string;
  score: number;
  firstSeen: string;
  lastSeen: string;
  lastChecked?: string;
  monitoringError?: string;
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
}

interface DiscoveryState {
  projects: Array<DiscoveryProject & { nextRun?: string }>;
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
export class DiscoveryEngine {
  private state = emptyState();
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<DiscoveryRun>;
  private stopped = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly hub: SearchEngine) {}

  async initialize(): Promise<void> {
    await this.hub.initialize();
    this.state = await this.hub.storageBackend().get<DiscoveryState>(key) ?? emptyState();
    await this.change(state => {
      for (const run of state.runs.filter(row => row.status === 'running')) {
        run.status = 'interrupted';
        run.ended = new Date().toISOString();
        run.errors.push('Servidor reiniciado durante a execução');
        const project = state.projects.find(row => row.id === run.project);
        if (project?.intervalMinutes) project.nextRun = run.ended;
      }
    });
    this.timer = setInterval(() => {
      const due = this.state.projects.find(project => project.nextRun && Date.parse(project.nextRun) <= Date.now());
      if (due && !this.active) void this.run(due.id, 'scheduled').catch(error => process.emitWarning(errorMessage(error)));
    }, 15000);
    this.timer.unref();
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

  projects() { return this.state.projects; }
  sources(project?: string) { return this.state.sources.filter(row => !project || row.project === project); }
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

  private async execute(project: DiscoveryProject, trigger: DiscoveryRun['trigger']) {
    const run: DiscoveryRun = {
      id: randomUUID(), project: project.id, trigger, started: new Date().toISOString(),
      status: 'running', found: 0, added: 0, errors: [], searchIds: [],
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
          project: project.id, url, title: title.trim().slice(0, 300) || host, type, score,
          firstSeen: run.started, lastSeen: run.started,
        });
      } catch { /* Ignore non-public links in third-party documents. */ }
    };
    for (const query of project.queries) {
      try {
        const response = await this.hub.search({ query, options: { maxResults: project.maxResults, language: project.language } });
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
          });
          if (response.execution) run.searchIds.push(response.execution.id);
          for (const result of response.results) add(result.url, result.title, seed.type, result.snippet);
        }
        completed++;
      } catch (error) { run.errors.push(`${seed.type} ${new URL(seed.url).hostname}: ${errorMessage(error)}`); }
    }

    const monitored = this.sources(project.id)
      .sort((a, b) => (a.lastChecked ?? '').localeCompare(b.lastChecked ?? ''))
      .slice(0, Math.min(config.maxConcurrent, config.maxPagesPerDomain));
    const checks = await Promise.all(monitored.map(async source => {
      let monitoringError: string | undefined;
      try { await fetchPublicText(source.url, config); }
      catch (error) { monitoringError = errorMessage(error); }
      return { url: source.url, lastChecked: new Date().toISOString(), monitoringError };
    }));

    const selected = [...found.values()].sort((a, b) => b.score - a.score).slice(0, project.maxResults);
    run.found = found.size;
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
      if (definition?.intervalMinutes) definition.nextRun = new Date(Date.now() + definition.intervalMinutes * 60000).toISOString();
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
