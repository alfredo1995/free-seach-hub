
import { createHash, randomUUID } from 'node:crypto';
import type { AppConfig, ProviderConfig, SearchQuery, SearchResponse } from '@/types';
import { resolveAppConfig } from '@/config';
import { openStorage, type StorageBackend } from '@/storage';
import { createLogger, getLogger } from '@/utils/logger';
import { ProviderFactory } from '@/providers/factory';
import { providerDefinition } from '@/providers/catalog';
import { readAccountUsage, supportedAccountUsage, type AccountProvider } from '@/providers/account-usage';
import { ProviderManager } from './provider-manager';
import { QuotaManager } from './quota-manager';
import { DeduplicationEngine, ResultNormalizer } from './result-processor';
import { recordSearch, reportingDay, searchRollups, type SearchRollups } from './search-rollups';
import {
  attachExecution, errorMessage, resultProof, SEARCH_HISTORY_KEY, SearchExecutionError, SETTINGS_KEY, writeState,
  type ManagedSettings, type ProviderAttempt, type ProviderObservation, type SearchExecution,
} from './operations';

const observationKey = (name: string) => `hub:observation:${name}`;
const searchJournalKey = 'hub:search-journal:v2';
const integratedProviders = new Set(ProviderFactory.getAvailableProviders());
const keylessProviders = new Set(['contextdev', 'exa', 'parallel', 'youcom']);
const verifiedProviders = ['firecrawl', 'tavily', 'langsearch', 'socialcrawl', 'duckduckgo', 'rss', 'atom', 'sitemap', 'hackernews', 'contextdev', 'parallel', 'youcom'];
const defaultDailyLimits: Readonly<Record<string, number>> = { youcom: 100, langsearch: 33, socialcrawl: 5, hackernews: 100 };
type DiscoveryYield = Readonly<Record<string, number>>;
const costReasons: Record<string, string> = {
  brave: 'Falta confirmar a política de cobrança da chave e a permissão de retenção de resultados',
  tavily: 'A conta precisa confirmar limite PAYGO zero e plano Researcher',
  jina: 'A modalidade de busca exige chave com cobrança e recarga verificadas',
  scraperapi: 'O saldo da conta está separado da confirmação de plano gratuito e de excedente',
  scrapingbee: 'Os créditos disponíveis podem pertencer ao período de teste',
  zenrows: 'Falta confirmar se a chave pertence ao plano gratuito sem compra de créditos',
  apify: 'Falta confirmar o plano da conta e a disponibilidade e o preço do Actor',
  zyte: 'A oferta gratuita é um teste de 30 dias e a franquia da chave está sem confirmação',
  linkup: 'Falta verificar a renovação dos créditos grátis e o bloqueio de cobrança',
  searchapi: 'O saldo informado não comprova franquia mensal ou teto zero',
  serper: 'Os créditos de entrada exigem verificação de saldo e de recarga',
  browserbase: 'A franquia existe, mas o plano e a cobrança de excedente desta chave precisam de confirmação',
  hasdata: 'Os créditos de teste precisam de verificação de cobrança e renovação',
  apish: 'Entrada de catálogo sem adaptador HTTP',
};

export class SearchEngine {
  private readonly logger = getLogger().child({ component: 'search-engine' });
  private readonly config: AppConfig;
  private readonly configuredPriority: Record<string, number>;
  private readonly providerManager: ProviderManager;
  private readonly resultNormalizer = new ResultNormalizer();
  private readonly deduplicationEngine = new DeduplicationEngine();
  private quotaManager!: QuotaManager;
  private storage!: StorageBackend;
  private initialization?: Promise<void>;
  private settings: ManagedSettings = {};
  private settingsQueue: Promise<unknown> = Promise.resolve();
  private history: SearchExecution[] = [];
  private rollups: SearchRollups = {};
  private observations = new Map<string, ProviderObservation>();
  private configured = new Set<string>();
  private accountUsage = new Map<string, Awaited<ReturnType<typeof readAccountUsage>>>();

  constructor(config?: Partial<AppConfig>, private readonly managed = false, private readonly storageOverride?: StorageBackend) {
    const resolved = resolveAppConfig(config);
    this.config = structuredClone(resolved);
    const order = this.config.fallback.providers;
    const ordered = new Set(order);
    this.configuredPriority = Object.fromEntries(Object.entries(this.config.providers).map(([name, provider]) => [
      name, ordered.has(name) ? order.indexOf(name) + 1 : order.length + provider.priority,
    ]));
    createLogger(this.config.server);
    this.providerManager = new ProviderManager(this.config.circuitBreaker, this.config.metrics.enabled);
  }

  initialize(): Promise<void> {
    this.initialization ??= this.load().catch(error => {
      this.initialization = undefined;
      throw error;
    });
    return this.initialization;
  }

  private async load(): Promise<void> {
    const { databaseUrl } = this.config;
    this.storage = this.storageOverride ?? await openStorage({
      path: databaseUrl.replace(/^(sqlite|json):/, ''),
      format: databaseUrl.startsWith('json:') ? 'json' : undefined,
    });
    if (this.storageOverride) await this.storage.initialize();
    this.quotaManager = new QuotaManager(this.storage, this.config.quotaResetDay);
    this.providerManager.setDependencies(this.quotaManager, this.storage);
    if (this.config.metrics.enabled) await this.storage.cleanupMetrics(this.config.metrics.retentionDays);
    if (this.managed) this.settings = await this.storage.get<ManagedSettings>(SETTINGS_KEY) ?? {};
    const journal = await this.storage.get<{ history: SearchExecution[]; rollups: SearchRollups }>(searchJournalKey);
    const savedHistory = journal?.history ?? await this.storage.get<SearchExecution[]>(SEARCH_HISTORY_KEY) ?? [];
    this.history = this.recentHistory(savedHistory);
    this.rollups = journal?.rollups ?? {};
    if (!journal) for (const run of savedHistory) recordSearch(this.rollups, run);
    for (const name of Object.keys(this.config.providers)) {
      const saved = await this.storage.get<ProviderObservation>(observationKey(name));
      if (saved) this.observations.set(name, saved);
      const account = await this.storage.get<Awaited<ReturnType<typeof readAccountUsage>>>(`hub:account:${name}`);
      if (account) this.accountUsage.set(name, account);
      await this.register(name);
    }
  }

  private providerConfig(name: string): ProviderConfig {
    const provider = this.config.providers[name]!;
    const overrides = this.settings.providers?.[name];
    const priority = this.managed ? this.configuredPriority[name]! : provider.priority;
    const configured = { ...provider, priority, ...overrides, name };
    const ceiling = this.config.server.zeroCostOnly ? defaultDailyLimits[name] : undefined;
    return {
      ...configured,
      ...(this.config.server.zeroCostOnly ? { maxRetries: 0 } : {}),
      ...(ceiling ? { dailyQuota: Math.min(configured.dailyQuota ?? ceiling, ceiling) } : {}),
    };
  }

  private async register(name: string): Promise<void> {
    this.configured.delete(name);
    this.providerManager.unregister(name);
    try {
      const stored = this.providerConfig(name);
      const source = providerDefinition(name)[0] === 'discovery' ? this.config.discovery : undefined;
      if (name === 'apish') return;
      const config = {
        ...stored, userAgent: source?.userAgent, respectRobotsTxt: source?.respectRobotsTxt,
        ...(this.config.server.zeroCostOnly && verifiedProviders.includes(name)
          ? { verifyFreeAccount: true, baseUrl: undefined, customHeaders: undefined } : {}),
        ...(this.config.server.zeroCostOnly && (keylessProviders.has(name) || name === 'hackernews')
          ? { apiKey: undefined, baseUrl: undefined, customHeaders: undefined } : {}),
      };
      const provider = ProviderFactory.createProvider(name, config);
      if (!provider.validateConfig()) return;
      await provider.initialize(config);
      if (config.enabled) await this.quotaManager.initializeProvider(config);
      this.configured.add(name);
      this.providerManager.register(provider);
    } catch (error) {
      this.logger.warn({ provider: name, error: errorMessage(error) }, 'Provider initialization failed');
    }
  }

  private safeToCall(config: ProviderConfig): boolean {
    if (!this.config.server.zeroCostOnly) return true;
    const [, authentication] = providerDefinition(config.name);
    if (authentication === 'none' || keylessProviders.has(config.name)) return true;
    if (verifiedProviders.includes(config.name)) return true;
    // Tavily's adapter checks the billing policy and balance again before each search.
    return config.name === 'tavily' && this.accountUsage.get(config.name)?.freePlan === true;
  }

  private blocked(name: string, query: SearchQuery): string | undefined {
    if (!Object.hasOwn(this.config.providers, name)) return 'Provedor inexistente';
    const config = this.providerConfig(name);
    if (!config.enabled) return 'Desabilitado';
    if (!this.configured.has(name)) return name === 'apish' ? costReasons.apish : 'Configuração obrigatória ausente';
    if (!this.safeToCall(config)) return costReasons[name] ?? 'Limite de cobrança zero da conta sem confirmação pela API';
    const category = providerDefinition(name)[0];
    const hasSource = Boolean(query.options?.sourceUrls?.length || query.options?.includeDomains?.length);
    const requestedCategory = query.options?.category ?? (query.options?.sourceUrls?.length ? 'discovery' : 'search');
    if (this.managed && !query.options?.provider && category !== requestedCategory) return 'Categoria incompatível com a consulta';
    if (category === 'discovery' && !hasSource) return 'Informe a URL ou o domínio da fonte';
    if (this.managed && name === 'apify' && !query.options?.provider) return 'Actor Apify requer seleção individual';
    if (this.managed && name === 'hackernews' && !query.options?.provider) return 'Índice Hacker News requer seleção individual';
    const previousError = this.observations.get(name)?.error ?? '';
    if (this.managed && !query.options?.provider) {
      const observation = this.observations.get(name);
      const elapsed = Date.now() - Date.parse(observation?.timestamp ?? '');
      if (elapsed < 3600000 && !keylessProviders.has(name) && /Authentication failed|\b401\b|\b403\b/i.test(previousError)) {
        return 'Falha de autenticação. Reavaliação em até uma hora.';
      }
      if (elapsed < 3600000 && /\b402\b|quota exceeded/i.test(previousError)) return 'Franquia externa temporariamente esgotada';
    }
    const until = this.observations.get(name)?.cooldownUntil ?? 0;
    if (until > Date.now()) return `Aguarde até ${new Date(until).toISOString()}`;
    return undefined;
  }

  fallbackOrder(): string[] {
    if (this.settings.fallbackOrder) {
      return [...new Set([...this.settings.fallbackOrder, ...Object.keys(this.config.providers)])];
    }
    if (!this.managed && this.config.fallback.providers.length) return this.config.fallback.providers;
    const score = (name: string) => {
      const observation = this.observations.get(name);
      return observation ? (1 - observation.successes / observation.executions) * 10000 + observation.averageLatencyMs : 0;
    };
    return Object.keys(this.config.providers).sort((a, b) =>
      this.providerConfig(a).priority - this.providerConfig(b).priority || score(a) - score(b)
    );
  }

  async fallbackPlan(query: SearchQuery, discoveryYield?: DiscoveryYield) {
    await this.initialize();
    const order = this.fallbackOrder();
    const entries = await Promise.all(order.map(async (name, index) => {
      const config = this.providerConfig(name);
      const observation = this.observations.get(name);
      const quota = await this.quotaManager.getQuotaStatus(name, config);
      const reason = this.blocked(name, query)
        ?? (!this.providerManager.isCircuitAvailable(name) ? 'Circuit breaker aberto' : undefined)
        ?? (quota.isExhausted ? 'Cota local esgotada' : undefined);
      const remaining = Math.min(...[quota.daily, quota.monthly].map(period => period?.limit ? (period.remaining ?? 0) / period.limit : 1));
      const attempts = observation?.executions ?? 0;
      const successes = observation?.successes ?? 0;
      const failures = (attempts - successes) / (attempts + 3);
      const empty = (successes - (observation?.usefulSearches ?? successes)) / (attempts + 3);
      const latency = Math.min((observation?.averageLatencyMs ?? 0) / 1000, 5) * attempts / (attempts + 3);
      const metered = ['firecrawl', 'tavily', 'socialcrawl'].includes(name);
      const useful = Math.min((observation?.usefulResults ?? 0) / (attempts + 3), 8);
      const novelty = Math.min(discoveryYield?.[name] ?? 0, 2);
      const streak = Math.min(observation?.consecutiveFailures ?? 0, 5);
      const factors = [
        { label: 'Falhas no histórico', impact: 12 * failures },
        { label: 'Buscas sem resultados úteis', impact: 8 * empty },
        { label: 'Latência medida', impact: latency },
        { label: 'Cota consumida', impact: 3 * (1 - remaining) },
        { label: 'Uso de créditos', impact: Number(metered) },
        { label: 'Falhas consecutivas', impact: 2 * streak },
        { label: 'Histórico de resultados úteis', impact: -useful / 2 },
        { label: 'Rendimento para o projeto', impact: -4 * novelty },
        { label: 'Saldo externo e reserva da operação', impact: this.usagePriority?.(name, Boolean(discoveryYield)) ?? 0 },
      ];
      return { name, reason, preference: index, factors, adjustment: factors.reduce((sum, factor) => sum + factor.impact, 0) };
    }));
    const eligible = entries.filter(entry => !entry.reason);
    const scores = new Map(eligible.map((entry, index) => [entry.name, index + entry.adjustment]));
    eligible.sort((a, b) => scores.get(a.name)! - scores.get(b.name)! || a.preference - b.preference);
    const ranked = eligible.map(entry => entry.name);
    return {
      order,
      effectiveOrder: eligible.slice(0, this.config.fallback.maxFallbacks).map(entry => entry.name),
      candidates: entries.map(entry => entry.reason ? entry.name : ranked.shift()!),
      skipped: entries.flatMap(({ name, reason }) => reason ? [{ name, reason }] : []),
      priorityReasons: Object.fromEntries(entries.map(({ name, reason, preference, factors }) => {
        const reasons = factors.filter(factor => factor.impact !== 0)
          .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact)).slice(0, 2)
          .map(({ label, impact }) => label + (impact < 0 ? ' favorece' : ' reduz'));
        return [name, reason ?? ['Posição configurada ' + (preference + 1), ...reasons].join(' · ')];
      })),
    };
  }

  private cacheKey({ query, options }: SearchQuery): string {
    const values = [
      query.trim().toLowerCase(), options?.maxResults ?? 10, options?.language, options?.region,
      options?.safeSearch ?? true, options?.timeRange, options?.recencyDays,
      [...(options?.includeDomains ?? [])].sort(), [...(options?.excludeDomains ?? [])].sort(),
    ];
    if (options?.category && options.category !== 'search') values.push(options.category);
    return 'cache:search:v2:' + createHash('sha256').update(JSON.stringify(values)).digest('hex');
  }

  async search(query: SearchQuery, attribution?: { consumer?: string; project?: string }, discoveryYield?: DiscoveryYield): Promise<SearchResponse> {
    await this.initialize();
    const start = Date.now();
    const { query: original, options } = query;
    const selected = options?.provider;
    const execution: SearchExecution = {
      id: randomUUID(), timestamp: new Date(start).toISOString(), query: original, requestedProvider: selected ?? 'auto',
      results: 0, beforeDeduplication: 0, latencyMs: 0, status: 'error', fromCache: false, fallbacks: 0, attempts: [],
      ...attribution,
    };
    const cache = this.config.cache.enabled && !selected && !options?.bypassCache && !options?.sourceUrls?.length;
    const key = this.cacheKey(query);
    let response: SearchResponse;
    try {
      const cached = cache ? await this.storage.getCache<SearchResponse>(key).catch(() => null) : null;
      if (cached) {
        response = { ...cached, query: original, fromCache: true };
        execution.beforeDeduplication = cached.execution?.beforeDeduplication ?? cached.results.length;
      } else {
        const order = selected ? [selected] : this.managed ? (await this.fallbackPlan(query, discoveryYield)).candidates : this.fallbackOrder();
        const observed = new Map<string, { raw: number; useful: number; usage?: SearchResponse['usage'] }>();
        const outcome = await this.providerManager.executeWithFallback(
          async provider => {
            const raw = await provider.search(query);
            const valid = raw.results.filter(result => {
              try {
                const url = new URL(result.url);
                return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && result.title.trim();
              } catch { return false; }
            });
            const normalized = this.resultNormalizer.normalize(valid, provider.name, options);
            const results = this.deduplicationEngine.deduplicate(normalized).slice(0, options?.maxResults ?? 10);
            observed.set(provider.name, { raw: raw.results.length, useful: results.length, usage: raw.usage });
            return results;
          },
          order,
          selected ? 1 : this.config.fallback.maxFallbacks,
          execution.attempts,
          name => this.blocked(name, query),
          Boolean(this.config.server.zeroCostOnly),
          attempt => this.observe(attempt, observed.get(attempt.provider)?.useful ?? 0),
          results => this.managed && !selected && results.length === 0
        );
        execution.beforeDeduplication = observed.get(outcome.provider)?.raw ?? 0;
        execution.usage = observed.get(outcome.provider)?.usage;
        response = {
          results: outcome.result, provider: outcome.provider, query: original, tookMs: 0,
          totalResults: outcome.result.length, page: 1, perPage: options?.maxResults ?? 10, fromCache: false, usage: execution.usage,
        };
      }
    } catch (error) {
      const skipped = execution.attempts.find(row => row.status === 'skipped');
      const reason = execution.attempts.some(row => row.status === 'error')
        ? errorMessage(error)
        : selected ? skipped?.reason ?? errorMessage(error) : 'Nenhum provedor elegível para a consulta';
      execution.error = reason;
      await this.finish(execution, start);
      throw new SearchExecutionError(reason, execution);
    }

    execution.provider = response.provider;
    execution.results = response.results.length;
    execution.status = response.results.length ? 'success' : 'empty';
    execution.fromCache = response.fromCache;
    if (execution.consumer) execution.resultProofs = response.results.map(result => resultProof(result.url));
    await this.finish(execution, start);
    response = attachExecution({ ...response, tookMs: execution.latencyMs }, execution);
    if (cache && !response.fromCache && response.results.length) {
      await this.storage.setCache(key, response, this.config.cache.ttlSeconds).catch(() => undefined);
    }
    return response;
  }

  private recentHistory(history: SearchExecution[]): SearchExecution[] {
    const cutoff = new Date(Date.now() - this.config.metrics.retentionDays * 86400000).toISOString();
    return history.filter(item => item.timestamp >= cutoff).slice(-5000);
  }

  private async finish(execution: SearchExecution, start: number): Promise<void> {
    execution.latencyMs = Date.now() - start;
    execution.fallbacks = Math.max(0, execution.attempts.filter(row => row.status !== 'skipped').length - 1);
    if (!this.managed && !this.config.metrics.enabled) return;
    this.history = this.recentHistory([...this.history, execution]);
    recordSearch(this.rollups, execution);
    const cutoff = reportingDay(Date.now() - 400 * 86400000);
    for (const day of Object.keys(this.rollups)) if (day < cutoff) delete this.rollups[day];
    await writeState(this.storage, searchJournalKey, { history: this.history, rollups: this.rollups });
  }

  private async observe(attempt: ProviderAttempt, count: number): Promise<void> {
    const previous = this.observations.get(attempt.provider);
    const timestamp = new Date().toISOString();
    const success = attempt.status === 'success' || attempt.status === 'empty';
    const latency = attempt.latencyMs ?? 0;
    const retryAfter = Number(/retry after (\d+)ms/i.exec(attempt.reason ?? '')?.[1] ?? 0);
    const failuresAreTemporary = /429|\b5\d\d\b|timeout|econn|network|timed out/i.test(attempt.reason ?? '')
      || keylessProviders.has(attempt.provider) && /\b403\b|perfil gratuito/.test(attempt.reason ?? '');
    const consecutiveFailures = success ? 0 : (previous?.consecutiveFailures ?? 0) + 1;
    const cooldown = failuresAreTemporary && this.config.server.zeroCostOnly
      ? Math.max(Math.min(3600000, this.config.fallback.cooldownMs * 2 ** Math.min(consecutiveFailures - 1, 7)),
        this.config.fallback.respectRetryAfter && Number.isFinite(retryAfter) ? retryAfter : 0)
      : 0;
    if (success) attempt.usefulResults = count;
    const executions = (previous?.executions ?? 0) + 1;
    const record: ProviderObservation = {
      timestamp, success, results: success ? count : undefined, latencyMs: latency, error: attempt.reason,
      lastSuccess: success ? timestamp : previous?.lastSuccess,
      lastError: success ? previous?.lastError : attempt.reason,
      cooldownUntil: cooldown ? Date.now() + cooldown : undefined,
      executions, successes: (previous?.successes ?? 0) + Number(success),
      usefulSearches: (previous?.usefulSearches ?? previous?.successes ?? 0) + Number(attempt.status === 'success'),
      usefulResults: (previous?.usefulResults ?? 0) + count,
      consecutiveFailures, lastUsefulAt: count ? timestamp : previous?.lastUsefulAt,
      averageLatencyMs: ((previous?.averageLatencyMs ?? 0) * (executions - 1) + latency) / executions,
    };
    this.observations.set(attempt.provider, record);
    await writeState(this.storage, observationKey(attempt.provider), record);
  }

  async getProvidersStatus() {
    await this.initialize();
    return Promise.all(Object.keys(this.config.providers).map(async name => {
      const config = this.providerConfig(name);
      const [category, authentication, documentation] = providerDefinition(name);
      const configured = this.configured.has(name);
      const integrated = configured || integratedProviders.has(name);
      const quota = await this.quotaManager.getQuotaStatus(name, config);
      const observation = this.observations.get(name);
      const circuitBreaker = this.providerManager.getCircuitBreakerState(name) ?? 'unknown';
      const cooldown = Boolean(observation?.cooldownUntil && observation.cooldownUntil > Date.now());
      const eligible = config.enabled && configured && this.safeToCall(config) && !quota.isExhausted && !cooldown
        && this.providerManager.isCircuitAvailable(name);
      let status = 'untested';
      if (!config.enabled) status = 'disabled';
      else if (!integrated) status = 'unimplemented';
      else if (!configured) status = 'unconfigured';
      else if (!this.safeToCall(config)) status = 'cost_blocked';
      else if (quota.isExhausted) status = 'quota_exhausted';
      else if (circuitBreaker === 'open' && !this.providerManager.isCircuitAvailable(name)) status = 'circuit_open';
      else if (cooldown) status = 'temporary_error';
      else if (observation?.success && (observation.lastUsefulAt || observation.results)) status = 'available';
      else if (observation?.success) status = 'empty';
      else if (/Authentication failed|\b401\b|\b403\b/i.test(observation?.error ?? '')) status = 'auth_error';
      else if (/\b402\b|quota exceeded/i.test(observation?.error ?? '')) status = 'quota_exhausted';
      else if (observation) status = /429|\b5\d\d\b|timeout|econn|network|timed out/i.test(observation.error ?? '') ? 'temporary_error' : 'operational_error';
      const quotaState = !configured ? 'unconfigured' : status === 'quota_exhausted' ? 'exhausted'
        : Number.isFinite(quota.limit) ? 'limited' : authentication === 'none' ? 'unlimited' : 'unknown';
      const reason = status === 'unimplemented' ? costReasons[name]
        : status === 'cost_blocked' ? costReasons[name] ?? 'Limite de cobrança zero da conta sem confirmação pela API'
        : status === 'unconfigured' ? 'Credencial ou configuração obrigatória ausente'
          : status === 'quota_exhausted' ? quota.isExhausted ? 'Cota local esgotada' : 'Franquia do provedor esgotada'
            : status === 'disabled' ? 'Desabilitado nas configurações'
              : cooldown ? `Aguarde até ${new Date(observation!.cooldownUntil!).toISOString()}`
                : observation?.error;
      return {
        name, category, authentication, documentation, status, integrated, configured, eligible, hasCredential: Boolean(config.apiKey),
        priority: config.priority, enabled: config.enabled, healthy: status === 'available', circuitBreaker,
        quota: { ...quota, state: quotaState, account: this.accountUsage.get(name) }, observation, reason, freeOnly: Boolean(config.freeOnly),
        canReadAccount: supportedAccountUsage.some(provider => provider === name) && Boolean(config.apiKey),
        actorId: name === 'apify' ? config.actorId : undefined,
        accessMode: this.config.server.zeroCostOnly
          ? verifiedProviders.includes(name) ? 'verified-free' : keylessProviders.has(name) ? 'keyless-free' : undefined
          : undefined,
      };
    }));
  }

  async updateSettings(update: (settings: ManagedSettings) => ManagedSettings): Promise<void> {
    await this.initialize();
    const next = this.settingsQueue.catch(() => undefined).then(async () => {
      const before = this.settings;
      const after = update(before);
      await writeState(this.storage, SETTINGS_KEY, after);
      this.settings = after;
      for (const name of Object.keys(this.config.providers)) {
        const previous = before.providers?.[name];
        const current = after.providers?.[name];
        if (previous === current) continue;
        if (previous?.apiKey !== current?.apiKey || previous?.actorId !== current?.actorId) {
          this.observations.delete(name);
          this.accountUsage.delete(name);
          await this.storage.delete(observationKey(name));
          await this.storage.delete(`hub:account:${name}`);
        }
        await this.register(name);
      }
      if (before.providers !== after.providers || before.fallbackOrder !== after.fallbackOrder) await this.clearCache();
      await this.storage.flush?.();
    });
    this.settingsQueue = next;
    await next;
  }

  managedSettings(): ManagedSettings { return this.settings; }
  private usagePriority?: (provider: string, background: boolean) => number;
  setUsagePriority(priority: (provider: string, background: boolean) => number) { this.usagePriority = priority; }
  async readProviderAccount(name: AccountProvider, timeout?: number) {
    const config = this.providerConfig(name);
    if (!config.apiKey) throw Object.assign(new Error('Credencial ausente'), { statusCode: 409 });
    return readAccountUsage(name, config.apiKey, timeout ?? config.timeoutMs);
  }
  async refreshAccountUsage(name: AccountProvider) {
    const account = await this.readProviderAccount(name);
    await writeState(this.storage, `hub:account:${name}`, account);
    this.accountUsage.set(name, account);
    return account;
  }
  storageBackend(): StorageBackend { return this.storage; }
  searchHistory(): SearchExecution[] { return this.recentHistory(this.history).slice().reverse(); }

  async enableProvider(name: string): Promise<boolean> { return this.setEnabled(name, true); }
  async disableProvider(name: string): Promise<boolean> { return this.setEnabled(name, false); }

  private async setEnabled(name: string, enabled: boolean): Promise<boolean> {
    if (!Object.hasOwn(this.config.providers, name)) return false;
    if (this.managed) {
      await this.updateSettings(settings => ({
        ...settings, providers: { ...settings.providers, [name]: { ...settings.providers?.[name], enabled } },
      }));
    } else {
      this.config.providers[name]!.enabled = enabled;
      await this.register(name);
    }
    return true;
  }

  async resetFallback(): Promise<void> {
    await this.updateSettings(settings => ({ ...settings, fallbackOrder: undefined }));
    for (const name of Object.keys(this.config.providers)) {
      this.providerManager.resetCircuitBreaker(name);
      const record = this.observations.get(name);
      if (!record?.cooldownUntil) continue;
      const updated = { ...record, cooldownUntil: undefined };
      this.observations.set(name, updated);
      await writeState(this.storage, observationKey(name), updated);
    }
  }

  async clearCache(): Promise<number> { return this.storage?.clearCache() ?? 0; }
  async invalidateCacheKey(query: SearchQuery): Promise<void> { await this.storage?.deleteCache(this.cacheKey(query)); }

  async healthCheck(inventory?: Awaited<ReturnType<SearchEngine['getProvidersStatus']>>) {
    inventory ??= await this.getProvidersStatus();
    const legacy = !this.managed && !this.config.server.zeroCostOnly ? await this.providerManager.healthCheckAll() : undefined;
    const healthyProviders = legacy?.filter(item => item.healthy).length ?? inventory.filter(item => item.healthy).length;
    const providers = inventory.length;
    const eligibleProviders = inventory.filter(item => item.eligible).length;
    const status = providers > 0 && healthyProviders === providers ? 'healthy'
      : healthyProviders || eligibleProviders ? 'degraded' : 'unhealthy';
    return { status, providers, healthyProviders, eligibleProviders, timestamp: new Date() };
  }

  async getMetrics(consumer?: string) {
    await this.initialize();
    const history = this.searchHistory().filter(run => !consumer || run.consumer === consumer);
    const providerBreakdown: Record<string, {
      searches: number; successes: number; failures: number; avgLatencyMs: number; lastExecutionAt: string;
    }> = {};
    for (const run of history) {
      for (const attempt of run.attempts) {
        if (attempt.status === 'skipped') continue;
        const row = providerBreakdown[attempt.provider] ??= {
          searches: 0, successes: 0, failures: 0, avgLatencyMs: 0, lastExecutionAt: run.timestamp,
        };
        row.avgLatencyMs = (row.avgLatencyMs * row.searches + (attempt.latencyMs ?? 0)) / ++row.searches;
        if (attempt.status !== 'error') row.successes++; else row.failures++;
      }
    }
    const totalSearches = history.length;
    const successfulSearches = history.filter(run => run.status === 'success').length;
    const searchesByConsumer: Record<string, number> = Object.create(null);
    const searchesByProject: Record<string, number> = Object.create(null);
    for (const run of history) {
      if (run.consumer) searchesByConsumer[run.consumer] = (searchesByConsumer[run.consumer] ?? 0) + 1;
      if (run.project) searchesByProject[run.project] = (searchesByProject[run.project] ?? 0) + 1;
    }
    return {
      totalSearches, successfulSearches, failedSearches: history.filter(run => run.status === 'error').length,
      emptySearches: history.filter(run => run.status === 'empty').length,
      cachedSearches: history.filter(run => run.fromCache).length,
      providerAttempts: Object.values(providerBreakdown).reduce((sum, row) => sum + row.searches, 0),
      fallbacks: history.reduce((sum, run) => sum + run.fallbacks, 0),
      averageLatencyMs: totalSearches ? history.reduce((sum, run) => sum + run.latencyMs, 0) / totalSearches : 0,
      providerBreakdown, searchesByConsumer, searchesByProject,
      aggregates: searchRollups(this.rollups, consumer),
    };
  }

  async shutdown(): Promise<void> {
    await this.settingsQueue.catch(() => undefined);
    await this.providerManager.shutdown();
    await this.storage?.close();
    this.initialization = undefined;
  }

  getConfig(): AppConfig { return this.config; }
}

let searchEngineInstance: SearchEngine | null = null;

export function getSearchEngine(config?: Partial<AppConfig>): SearchEngine {
  searchEngineInstance ??= new SearchEngine(config);
  return searchEngineInstance;
}

export function resetSearchEngine(): void { searchEngineInstance = null; }

export async function createSearchEngine(config?: Partial<AppConfig>): Promise<SearchEngine> {
  const engine = new SearchEngine(config);
  await engine.initialize();
  return engine;
}
