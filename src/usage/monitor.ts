import { createHash } from 'node:crypto';
import { day, forecast, historyBuckets, hour, minute, quota, reportingDate, samePeriod, seriesId } from './analysis';
import type { AlertNotification, NotificationChannel, UsageNotifier } from './notifications';
import {
  eventSchema, projectSchema, serviceSchema, settingsSchema, type UsageAdapter, type UsageCollection, type UsageEvent,
  type UsageProject, type UsageReading, type UsageService, type UsageSettings, type UsageStore,
} from './types';

const key = 'hub:usage:v1:';
const ttl = 10 * 365 * 24 * 3600;
const maxSeries = 60;
export const usageError = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
type Window = 'day' | 'week' | 'month';
type SyncState = 'operational' | 'unavailable' | 'error';
interface Series {
  latest: UsageReading;
  recent: UsageReading[];
  daily: UsageReading[];
}
interface PendingAlert { alert: AlertNotification; channels: NotificationChannel[]; attempts: number; nextAt: number }
interface Cycle { at: string; trigger: 'cron' | 'local' | 'manual'; collected: string[]; failed: string[]; unavailable?: string[] }
interface Configuration { services: UsageService[]; projects: UsageProject[]; settings: UsageSettings }
interface Runtime {
  sync?: { at: string; state: SyncState; detail?: string; lastSuccess?: string; nextAt: number; revision?: number; failures?: number };
  plan?: string;
  billing?: UsageService['billing'];
  series: Series[];
  alerts: AlertNotification[];
  notifications?: PendingAlert[];
  receipts: Record<string, number>;
}
interface Scope { consumer?: string; project?: string; service?: string }
const blank = (): Runtime => ({ series: [], alerts: [], receipts: {} });
const stamp = (now: number) => new Date(now).toISOString();
const freshness = (service: UsageService) => Math.max(hour, service.intervalMinutes * minute * 3);
const collectorRevision = 2;

export class UsageMonitor {
  private config!: Configuration;
  private readonly due = new Map<string, number>();
  private queue = Promise.resolve<unknown>(undefined);
  private running?: Promise<Cycle>;
  private cycles: Cycle[] = [];
  private balances = new Map<string, { ratio: number; expires: number }>();
  private pendingNotifications = new Map<string, PendingAlert[]>();
  private channels: NotificationChannel[] = [];
  private notificationCheckAt = 0;

  constructor(private readonly store: UsageStore, private readonly adapters: Readonly<Record<string, UsageAdapter>>,
    private readonly seed: { services: UsageService[]; projects: UsageProject[] },
    private readonly clock = Date.now, private readonly notifier?: UsageNotifier) {}

  async initialize() {
    const saved = await this.store.get<Configuration>(key + 'config');
    const merge = <T extends { id: string }>(defaults: T[], custom: T[] = []) =>
      [...new Map([...defaults, ...custom].map(row => [row.id, row])).values()];
    this.config = {
      services: merge(this.seed.services, saved?.services),
      projects: merge(this.seed.projects, saved?.projects),
      settings: settingsSchema.parse(saved?.settings ?? {}),
    };
    this.cycles = await this.store.get<Cycle[]>(key + 'cycles') ?? [];
    await Promise.all(this.config.services.map(async service => {
      const record = await this.read(service.id);
      const retry = record.sync?.revision !== collectorRevision && (record.sync?.state === 'error' ||
        ['scrapingbee', 'searchapi'].includes(service.id));
      this.due.set(service.id, retry ? 0 : record.sync?.nextAt ?? 0);
      this.updateBalance(service, record);
      this.trackNotifications(service.id, record);
    }));
  }

  settings() { return this.config.settings; }
  adapterCatalog() { return Object.entries(this.adapters).map(([id, { label }]) => ({ id, label })); }
  providerBalance(id: string) {
    const balance = this.balances.get(id);
    return balance && balance.expires > this.clock() ? balance.ratio : undefined;
  }

  private write<T>(operation: () => Promise<T>) {
    const next = this.queue.catch(() => undefined).then(operation);
    this.queue = next;
    return next;
  }

  private async saveConfig(config: Configuration) {
    await this.persist(key + 'config', config);
    this.config = config;
  }

  setSettings(value: unknown) {
    const settings = settingsSchema.parse(value);
    return this.write(async () => { await this.saveConfig({ ...this.config, settings }); return settings; });
  }

  saveProject(value: unknown, consumers: string[]) {
    const project = projectSchema.parse(value);
    return this.write(async () => {
      const { projects } = this.config;
      if (project.consumer && !consumers.includes(project.consumer)) throw usageError('Consumidor inexistente', 422);
      const previous = projects.find(row => row.id === project.id);
      if (previous && previous.consumer && previous.consumer !== project.consumer) {
        throw usageError('Use outro identificador para vincular um novo consumidor', 409);
      }
      if (!previous && projects.length >= 80) throw usageError('Limite de projetos atingido', 409);
      await this.saveConfig({ ...this.config, projects: [...projects.filter(row => row.id !== project.id), project] });
      return project;
    });
  }

  saveService(value: unknown) {
    const service = serviceSchema.parse(value);
    return this.write(async () => {
      const { services, projects } = this.config;
      if (!Object.hasOwn(this.adapters, service.adapter)) throw usageError('Adaptador inexistente', 422);
      if (service.adapter !== 'hub-runtime' && service.intervalMinutes < 5) {
        throw usageError('O intervalo deste adaptador deve ser de pelo menos cinco minutos', 422);
      }
      if (service.projects.some(id => !projects.some(row => row.id === id))) throw usageError('Projeto inexistente', 422);
      const previous = services.find(row => row.id === service.id);
      if (previous && !this.adapters[previous.adapter]?.manual &&
        (previous.adapter !== service.adapter || previous.target !== service.target)) {
        throw usageError('Use um novo identificador para mudar o adaptador ou conta', 409);
      }
      if (!previous && services.length >= 120) throw usageError('Limite de serviços atingido', 409);
      await this.saveConfig({ ...this.config, services: [...services.filter(row => row.id !== service.id), service] });
      this.due.set(service.id, 0);
      return service;
    });
  }

  listProjects(consumer?: string) {
    return this.config.projects.filter(project => !consumer || project.consumer === consumer);
  }

  private scope(scope: Scope) {
    const projects = this.listProjects(scope.consumer).filter(row => !scope.project || row.id === scope.project);
    if (scope.project && !projects.length) throw usageError('Projeto inexistente', 404);
    const ids = new Set(projects.map(row => row.id));
    const services = this.config.services.filter(row => (!scope.service || row.id === scope.service) &&
      (!(scope.consumer || scope.project) || row.projects.some(id => ids.has(id))));
    if (scope.service && !services.length) throw usageError('Serviço inexistente', 404);
    return { projects, services, ids };
  }

  private async read(id: string) { return await this.store.get<Runtime>(key + 'service:' + id) ?? blank(); }

  private async persist(name: string, value: unknown) {
    await this.store.set(name, value, ttl);
    await this.store.flush?.();
  }

  private updateBalance(service: UsageService, data: Runtime) {
    if (service.adapter !== 'hub-provider') return;
    const current = data.series.map(value => value.latest).find(row => row.source === 'official' && row.limit && row.remaining != null);
    if (!current || !service.enabled || data.sync?.state === 'error' || !current.resetAt) {
      this.balances.delete(service.id);
      return;
    }
    this.balances.set(service.id, { ratio: Math.min(1, current.remaining! / current.limit!),
      expires: Math.min(Date.parse(current.observedAt) + freshness(service), Date.parse(current.resetAt)) });
  }

  private async saveRuntime(service: UsageService, data: Runtime) {
    await this.persist(key + 'service:' + service.id, data);
    this.updateBalance(service, data);
    this.trackNotifications(service.id, data);
  }

  private trackNotifications(service: string, data: Runtime) {
    if (data.notifications?.length) this.pendingNotifications.set(service, data.notifications);
    else this.pendingNotifications.delete(service);
  }

  async views(scope: Scope) {
    const { ids, services } = this.scope(scope);
    const now = this.clock();
    return Promise.all(services.map(async service => {
      const data = await this.read(service.id);
      const readings = data.series.filter(({ latest: row }) => row.project
        ? service.projects.includes(row.project) && ids.has(row.project) : !scope.consumer);
      const adapter = this.adapters[service.adapter];
      const availability = this.coverage(service, readings, data, now, Boolean(scope.consumer));
      const missing: UsageReading[] = scope.consumer ? [] : service.metrics.filter(metric =>
        !readings.some(({ latest }) => latest.id === metric.id)).map(metric => ({
        ...metric, observedAt: '', source: 'unavailable', evidence: 'Recurso cadastrado, aguardando coleta', confidence: 'unknown',
      }));
      const view = scope.consumer
        ? { id: service.id, name: service.name, category: service.category, url: service.url, projects: service.projects.filter(id => ids.has(id)) }
        : { ...service, plan: data.plan ?? service.plan, billing: data.billing ?? service.billing, sync: data.sync, adapterLabel: adapter?.label };
      return {
        ...view, ...availability, quotas: [...readings.map(({ latest }) => latest), ...missing].map(row => ({
          ...quota(this.withLimit(service, row), now, this.settings().colors),
          stale: this.stale(service, row, now),
          attribution: row.project ? 'project' as const : 'shared' as const,
        })),
      };
    }));
  }

  private stale(service: UsageService, row: UsageReading, now: number) {
    return now - Date.parse(row.observedAt) > freshness(service) && row.source !== 'manual';
  }

  private withLimit(service: UsageService, row: UsageReading): UsageReading {
    const definition = service.metrics.find(value => value.id === row.id);
    return definition ? { ...row, operatingLimit: definition.operatingLimit } : row;
  }

  private coverage(service: UsageService, rows: Series[], data: Runtime, now: number, scoped: boolean) {
    const usable = rows.some(({ latest }) => !this.stale(service, latest, now) && (latest.used != null || latest.remaining != null));
    const adapter = this.adapters[service.adapter];
    const coverage = !usable ? 'unavailable' : !adapter?.partial && !adapter?.manual && rows.every(({ latest }) => latest.source === 'official')
      ? 'monitored' : 'partial';
    return { coverage, state: !service.enabled ? 'disabled' : scoped ? usable ? 'operational' : 'unavailable'
      : data.sync?.state ?? (usable ? 'operational' : 'unavailable') };
  }

  async overview() {
    const services = await this.views({});
    const quotas = services.flatMap(service => service.quotas.map(row => ({ ...row, service: service.id })));
    const affected = (status: string) => new Set(quotas.filter(row => row.status === status && !row.stale).map(row => row.service)).size;
    return {
      services: services.length, projects: this.config.projects.length,
      monitored: services.filter(row => row.coverage === 'monitored').length,
      partial: services.filter(row => row.coverage === 'partial').length,
      noTelemetry: services.filter(row => row.coverage === 'unavailable').length,
      operational: services.filter(row => row.state === 'operational').length,
      near: affected('near'), exhausted: affected('exhausted'),
      free: services.filter(row => 'billing' in row && ['infrastructure-free', 'api-free', 'recurring-credit'].includes(row.billing ?? '')).length,
      paid: services.filter(row => 'billing' in row && ['subscription', 'usage', 'additional'].includes(row.billing ?? '')).length,
      lastSync: this.cycles[0]?.at ?? null, recentCycles: this.cycles.slice(0, 30),
      billing: this.totals(quotas),
    };
  }

  private totals(rows: Array<UsageReading & { service: string }>) {
    const costs = rows.filter(row => row.kind === 'cost' && row.window === 'month' && row.used != null &&
      /^[A-Z]{3}$/.test(row.unit) && row.periodStart && row.resetAt && Date.parse(row.periodStart) <= this.clock()
      && Date.parse(row.resetAt) > this.clock() && !['estimate', 'unavailable'].includes(row.source));
    const best = new Map<string, (typeof costs)[number]>();
    for (const row of costs) {
      const identity = [row.service, row.id, row.unit, row.project ?? ''].join('|');
      const previous = best.get(identity);
      if (!previous || previous.source !== 'official' || row.source === 'official') best.set(identity, row);
    }
    const result: Record<string, number> = {};
    for (const row of best.values()) {
      if (row.project && best.has([row.service, row.id, row.unit, ''].join('|'))) continue;
      result[row.unit] = (result[row.unit] ?? 0) + row.used!;
    }
    return Object.keys(result).length ? result : null;
  }

  async billing(scope: Scope) {
    const services = await this.views(scope);
    const costs = services.flatMap(row => row.quotas.filter(value => value.kind === 'cost' &&
      (!scope.project || value.project === scope.project)).map(value => ({ ...value, service: row.id })));
    return { totals: this.totals(costs), costs, plans: services.map(row => ({ service: row.id, name: row.name,
      ...('billing' in row ? { plan: row.plan, classification: row.billing, area: row.billingArea } : {}),
    })) };
  }

  private async matchingSeries(scope: Scope) {
    const { ids, services } = this.scope(scope);
    return (await Promise.all(services.map(async service => ({
      service, data: await this.read(service.id),
    })))).flatMap(({ service, data }) => data.series.filter(({ latest }) => latest.project
      ? service.projects.includes(latest.project) && ids.has(latest.project) : !scope.consumer)
      .map(series => ({ service, series })));
  }

  async history(scope: Scope, period: Window, metric?: string) {
    return (await this.matchingSeries(scope)).filter(({ series }) => !metric || metric === series.latest.id)
      .flatMap(({ service, series }) => {
        const samples = [...new Map([...series.daily, ...series.recent].map(row => [row.observedAt, row])).values()];
        samples.sort((a, b) => a.observedAt.localeCompare(b.observedAt));
        return historyBuckets(samples, period).map(row => ({ ...row, service: service.id }));
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async forecasts(scope: Scope, metric?: string) {
    const now = this.clock();
    return (await this.matchingSeries(scope)).filter(({ series }) => series.latest.kind !== 'cost' && (!metric || series.latest.id === metric))
      .map(({ service, series }) => ({ service: service.id, reading: series.latest,
        projection: this.stale(service, series.latest, now) ? null : forecast(series.latest, series.recent, now) }));
  }

  async alerts(scope: Scope) {
    const { ids, services } = this.scope(scope);
    return (await Promise.all(services.map(async service => (await this.read(service.id)).alerts.filter(row => row.project
      ? service.projects.includes(row.project) && ids.has(row.project) : !scope.consumer))))
      .flat().sort((a, b) => b.at.localeCompare(a.at));
  }

  async notificationStatus(): Promise<{ state: 'available' | 'unavailable'; channels: NotificationChannel[] }> {
    if (!this.notifier) return { state: 'available', channels: [] };
    try {
      return { state: 'available', channels: await this.notifier.channels() };
    } catch {
      return { state: 'unavailable', channels: [] };
    }
  }

  private async refreshNotificationChannels(now: number) {
    if (!this.notifier || now < this.notificationCheckAt) return;
    this.notificationCheckAt = now + minute;
    const status = await this.notificationStatus();
    if (status.state === 'available') {
      this.channels = status.channels;
      this.notificationCheckAt = now + 5 * minute;
    }
  }

  async recommendations() {
    const views = await this.views({});
    const recommendations = views.flatMap(service => service.quotas.flatMap(row => {
      if (row.stale || row.status === 'awaiting-renewal') return [];
      const base = { service: service.id, resource: row.id, label: row.label, project: row.project };
      if (row.status === 'near' || row.status === 'exhausted') {
        return [{ ...base, action: 'Aproveitar cache, reduzir chamadas de rotina e comparar alternativas da mesma categoria.' }];
      }
      if (row.percent !== null && row.percent < 25 && row.source === 'official') {
        return [{ ...base, action: 'Há margem nesta cota observada. Confira a política de cobrança antes de redistribuir chamadas.' }];
      }
      return [];
    }));
    return { settings: this.settings(), recommendations };
  }

  async ingest(value: UsageEvent, consumer?: string) {
    const event = eventSchema.parse(value);
    await this.refreshNotificationChannels(this.clock());
    return this.write(async () => {
      const service = this.config.services.find(row => row.id === event.service);
      const metric = service?.metrics.find(row => row.id === event.metric);
      const authorized = this.listProjects(consumer).filter(project => service?.projects.includes(project.id));
      const project = event.project ?? (consumer && authorized.length === 1 ? authorized[0]?.id : undefined);
      if (!service || (project && !authorized.some(row => row.id === project)) || (consumer && !project)) {
        throw usageError('Serviço ou projeto inexistente', 404);
      }
      const acceptsEvent = service.adapter === 'events' || this.adapters[service.adapter]?.projectEvents?.includes(event.metric);
      if (!service.enabled || !metric || (consumer && (!acceptsEvent || metric.kind === 'cost'))) {
        throw usageError('Recurso indisponível para envio', 422);
      }
      const now = this.clock();
      const resetAt = event.resetAt ?? metric.resetAt;
      const observedAt = event.observedAt ?? stamp(now);
      const observed = Date.parse(observedAt);
      if (observed > now + minute || observed < now - 7 * day || (resetAt && Date.parse(resetAt) <= observed) ||
        (event.periodStart && Date.parse(event.periodStart) > observed)) throw usageError('Datas do evento inválidas', 422);
      const record = await this.read(service.id);
      const receipt = createHash('sha256').update(JSON.stringify([project, consumer, event.id])).digest('hex');
      if (Object.hasOwn(record.receipts, receipt)) return { accepted: true, duplicate: true };
      record.receipts = Object.fromEntries(Object.entries(record.receipts).filter(([, time]) => time > now - day));
      if (Object.keys(record.receipts).length >= 500) throw usageError('Limite diário de eventos deste serviço atingido', 429);
      const source = event.estimate ? 'estimate' : consumer || service.adapter === 'events' ? 'internal' : 'manual';
      this.record(service, record, {
        ...metric, project, source, observedAt, confidence: source === 'internal' ? 'medium' : 'low',
        evidence: source === 'internal' ? 'Evento autenticado do projeto' : 'Registro administrativo',
        used: event.used, limit: event.limit ?? metric.limit, remaining: event.remaining, resetAt, periodStart: event.periodStart,
      }, now);
      record.receipts[receipt] = now;
      await this.saveRuntime(service, record);
      return { accepted: true, duplicate: false };
    });
  }

  sync(trigger: Cycle['trigger'], selected?: string) {
    if (this.running) {
      if (trigger === 'manual') throw usageError('Já existe uma sincronização em andamento', 409);
      return this.running;
    }
    const run = this.collect(trigger, selected).finally(() => { this.running = undefined; });
    this.running = run;
    return run;
  }

  private async collect(trigger: Cycle['trigger'], selected?: string) {
    const now = this.clock();
    await this.refreshNotificationChannels(now);
    const unavailable: string[] = [];
    const cycle: Cycle = { at: stamp(now), trigger, collected: [], failed: [], unavailable };
    const services = this.scope({ service: selected }).services.filter(service => {
      const adapter = this.adapters[service.adapter];
      if (service.adapter === 'hub-runtime' && trigger === 'manual') return false;
      const tolerance = service.adapter === 'hub-runtime' ? 15 * 1000 : 0;
      return service.enabled && adapter && !adapter.manual && (this.due.get(service.id) ?? 0) <= now + tolerance;
    }).sort((a, b) => Number(b.adapter === 'hub-runtime') - Number(a.adapter === 'hub-runtime') ||
      (this.due.get(a.id) ?? 0) - (this.due.get(b.id) ?? 0));
    for (const service of services.slice(0, selected ? 1 : 4)) {
      let result: UsageCollection;
      let state: SyncState;
      try {
        result = await this.adapters[service.adapter]!.collect({
          now: new Date(now), service, projects: this.config.projects.filter(project => service.projects.includes(project.id)),
        });
        state = result.state ?? (result.readings.length ? 'operational' : 'unavailable');
      } catch (error) {
        const status = error instanceof Error ? /^HTTP (\d{3})$/.exec(error.message)?.[1] : undefined;
        const detail = status ? 'A fonte retornou HTTP ' + status + '.'
          : 'A fonte recusou a consulta, excedeu o tempo ou retornou dados incompatíveis.';
        result = { readings: [], detail };
        state = 'error';
      }
      await this.write(async () => {
        if (!this.config.services.includes(service)) return;
        const data = await this.read(service.id);
        const before = data.sync;
        if (state !== 'operational' && before?.state !== state) {
          this.alert(service, data, state === 'error' ? 'sync-failure' : 'unavailable', result.detail ?? 'Telemetria indisponível', now);
        }
        if (data.plan && result.plan && data.plan !== result.plan) this.alert(service, data, 'plan-change', result.plan, now);
        data.plan = result.plan ?? data.plan;
        data.billing = result.billing ?? data.billing;
        for (const row of result.readings) this.record(service, data, row, now);
        const near = data.series.some(({ latest }) => !this.stale(service, latest, now)
          && ['near', 'exhausted'].includes(quota(latest, now, this.settings().colors).status));
        const settings = this.settings();
        const auto = settings.mode === 'automatic' && settings.reduceCollection;
        const failures = state === 'error' ? (before?.failures ?? 0) + 1 : 0;
        const interval = failures ? Math.min(service.intervalMinutes * 2, 5 * 2 ** Math.min(8, failures - 1))
          : service.intervalMinutes * (auto && !near && service.adapter !== 'hub-runtime' ? 2 : 1);
        const nextAt = now + Math.min(1440, interval) * minute;
        data.sync = {
          at: cycle.at, state, detail: result.detail, lastSuccess: state === 'operational' ? cycle.at : before?.lastSuccess, nextAt,
          revision: collectorRevision, failures,
        };
        await this.saveRuntime(service, data);
        this.due.set(service.id, nextAt);
        (state === 'error' ? cycle.failed : state === 'unavailable' ? unavailable : cycle.collected).push(service.id);
      });
    }
    // Keep cron heartbeats even during intervals between external reads.
    await this.write(async () => {
      const cycles = [cycle, ...this.cycles].slice(0, 300);
      await this.persist(key + 'cycles', cycles);
      this.cycles = cycles;
    });
    await this.deliverNotifications(now);
    return cycle;
  }

  private async deliverNotifications(now: number) {
    const notifier = this.notifier;
    if (!notifier) return;
    const due = [...this.pendingNotifications.values()].flat()
      .filter(row => row.nextAt <= now).sort((a, b) => a.nextAt - b.nextAt).slice(0, 4);
    for (const entry of due) {
      const { alert, channels } = entry;
      let retry = channels;
      try { retry = await notifier.send(alert, channels); } catch { /* Retry a failed transport. */ }
      await this.write(async () => {
        const data = await this.read(alert.service);
        const pending = data.notifications?.filter(row => row.alert.id !== alert.id) ?? [];
        if (retry.length && entry.attempts < 4) {
          pending.push({ alert, channels: retry, attempts: entry.attempts + 1, nextAt: now + 2 ** entry.attempts * minute });
        }
        data.notifications = pending;
        await this.persist(key + 'service:' + alert.service, data);
        this.trackNotifications(alert.service, data);
      });
    }
  }

  private alert(service: UsageService, record: Runtime, kind: string, detail: string, now: number, row?: UsageReading, window?: string) {
    const id = createHash('sha256').update(JSON.stringify([service.id, row && seriesId(row), kind, detail, window ?? stamp(now)])).digest('hex');
    if (record.alerts.some(alert => alert.id === id)) return;
    const alert = { id, service: service.id, kind, detail, project: row?.project, metric: row?.id, at: stamp(now) };
    record.alerts.unshift(alert);
    record.alerts = record.alerts.slice(0, 160);
    if (this.channels.length && ['threshold', 'exhaustion', 'charge', 'sync-failure', 'anomaly'].includes(kind)) {
      record.notifications = [...(record.notifications ?? []).slice(-39), { alert, channels: this.channels, attempts: 0, nextAt: now }];
    }
  }

  private record(service: UsageService, data: Runtime, reading: UsageReading, now: number) {
    const row = this.withLimit(service, reading);
    const identity = seriesId(row);
    let series = data.series.find(entry => seriesId(entry.latest) === identity);
    if (!series) {
      if (data.series.length >= maxSeries) throw usageError('Limite de séries deste serviço atingido', 422);
      series = { latest: row, recent: [], daily: [] };
      data.series.push(series);
    }
    const before = series.recent.length ? series.latest : undefined;
    if (!before || before.observedAt <= row.observedAt) {
      this.evaluateAlerts(service, data, row, before, series.recent, now);
      series.latest = row;
    }
    const slotSize = row.window === 'minute' ? 15000 : row.window === 'hour' ? minute : 15 * minute;
    const upsert = (rows: UsageReading[], bucket: (date: number) => string | number, limit: number) => {
      const groups = new Map(rows.map(value => [bucket(Date.parse(value.observedAt)), value]));
      const slot = bucket(Date.parse(row.observedAt));
      const old = groups.get(slot);
      if (!old || old.observedAt <= row.observedAt) groups.set(slot, row);
      return [...groups.values()].sort((a, b) => a.observedAt.localeCompare(b.observedAt)).slice(-limit);
    };
    series.recent = upsert(series.recent, date => Math.floor(date / slotSize), 48);
    series.daily = upsert(series.daily.filter(value => Date.parse(value.observedAt) > now - 125 * day), reportingDate, 120);
  }

  private evaluateAlerts(service: UsageService, data: Runtime, row: UsageReading, before: UsageReading | undefined, history: UsageReading[], now: number) {
    const current = quota(row, now, this.settings().colors);
    const same = before && samePeriod(before, row);
    const previous = same && before ? quota(before, now, this.settings().colors) : undefined;
    const window = row.resetAt ?? row.periodStart ?? row.window;
    for (const threshold of service.thresholds ?? this.settings().thresholds) {
      if ((current.percent ?? 0) >= threshold && (previous?.percent ?? 0) < threshold) {
        this.alert(service, data, 'threshold', String(threshold) + '%', now, row, window);
      }
    }
    if (current.status === 'exhausted' && previous?.status !== 'exhausted') {
      this.alert(service, data, 'exhaustion', 'Cota esgotada', now, row, window);
    }
    if (before?.resetAt && row.resetAt && !same && Date.parse(before.resetAt) <= Date.parse(row.observedAt)) {
      this.alert(service, data, 'renewal', 'Novo ciclo observado', now, row, window);
    }
    if (before && before.limit !== row.limit) this.alert(service, data, 'limit-change', String(row.limit ?? 'indisponível'), now, row);
    if (row.kind === 'cost' && row.used && (row.source === 'official' || row.source === 'manual') && row.used > (previous?.used ?? 0)) {
      this.alert(service, data, 'charge', String(row.used) + ' ' + row.unit, now, row, window);
    }
    const prediction = forecast(row, [...history, row], now);
    if (prediction?.trendPercent != null && prediction.sampleIntervals >= 6 && prediction.trendPercent >= 100) {
      this.alert(service, data, 'anomaly', 'Ritmo de consumo pelo menos dobrou na amostra recente', now, row, window);
    }
  }
}
