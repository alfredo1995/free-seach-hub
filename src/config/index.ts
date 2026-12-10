import { z } from 'zod';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import type { AppConfig, ProviderConfig } from '@/types';

const dotenvPath = resolve(process.cwd(), '.env');
if (existsSync(dotenvPath)) {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(dotenvPath);
  } else {
    for (const line of readFileSync(dotenvPath, 'utf8').split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const [, key, raw = ''] = match;
      const quoted = /^(['"])(.*?)\1\s*(?:#.*)?$/.exec(raw);
      process.env[key!] ??= quoted ? quoted[2]! : raw.split('#', 1)[0]!.trim();
    }
  }
}
import { providerCatalog } from '@/providers/catalog';

const providerConfigSchema = z.object({
  name: z.string(),
  enabled: z.boolean().default(true),
  apiKey: z.string().optional(),
  actorId: z.string().optional(),
  actorInput: z.record(z.unknown()).optional(),
  baseUrl: z.string().url().optional(),
  monthlyQuota: z.number().int().positive().optional(),
  dailyQuota: z.number().int().positive().optional(),
  freeOnly: z.boolean().optional(),
  priority: z.number().int().default(100),
  timeoutMs: z.number().int().positive().default(10000),
  maxRetries: z.number().int().nonnegative().default(2),
  customHeaders: z.record(z.string()).optional(),
});

const serverConfigSchema = z.object({
  host: z.string().default('127.0.0.1'),
  port: z.number().int().positive().default(3000),
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  apiKey: z.string().optional(),
  adminApiKey: z.string().optional(),
  allowedOrigins: z.array(z.string().url()).optional(),
  zeroCostOnly: z.boolean().optional(),
});

const fallbackConfigSchema = z.object({
  providers: z.array(z.string()).default([]),
  maxFallbacks: z.number().int().positive().default(5),
  cooldownMs: z.number().int().positive().default(30000),
  respectRetryAfter: z.boolean().default(true),
});

const circuitBreakerConfigSchema = z.object({
  threshold: z.number().int().positive().default(5),
  timeoutMs: z.number().int().positive().default(60000),
  resetTimeoutMs: z.number().int().positive().default(30000),
});

const cacheConfigSchema = z.object({
  enabled: z.boolean().default(true),
  ttlSeconds: z.number().int().positive().default(300),
  redisUrl: z.string().url().optional(),
});

const discoveryConfigSchema = z.object({
  userAgent: z.string().default('FreeSearchHub/1.0'),
  respectRobotsTxt: z.boolean().default(true),
  maxConcurrent: z.number().int().positive().default(5),
  timeoutMs: z.number().int().positive().default(15000),
  maxPagesPerDomain: z.number().int().positive().default(50),
});

const metricsConfigSchema = z.object({
  enabled: z.boolean().default(true),
  retentionDays: z.number().int().positive().default(30),
});

const appConfigSchema = z.object({
  server: serverConfigSchema,
  providers: z.record(providerConfigSchema),
  fallback: fallbackConfigSchema,
  circuitBreaker: circuitBreakerConfigSchema,
  cache: cacheConfigSchema,
  discovery: discoveryConfigSchema,
  metrics: metricsConfigSchema,
  databaseUrl: z.string().default('sqlite:./data/free-search-hub.db'),
  quotaResetDay: z.number().int().min(1).max(28).default(1),
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override === undefined ? base : (override as T);
  }
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    out[key] = isPlainObject(out[key]) && isPlainObject(value)
      ? deepMerge(out[key], value)
      : value;
  }
  return out as T;
}

/**
 * Resolves a full AppConfig from an optional partial override.
 *
 * - Sections other than `providers` are deep-merged over the defaults loaded
 *   from environment variables (`FREE_SEARCH_HUB_*` / standard env names).
 * - `providers`, when provided, REPLACES the whole provider map. Each entry is
 *   validated and completed with schema defaults (enabled, priority,
 *   timeoutMs, maxRetries).
 */
export function resolveAppConfig(partial?: Partial<AppConfig>): AppConfig {
  const base = configurationManager.load();
  if (!partial) return base;

  const { providers, ...rest } = partial;
  const merged = deepMerge(base, rest) as AppConfig;

  if (providers) {
    merged.providers = Object.fromEntries(
      Object.entries(providers).map(([key, cfg]) => {
        const parsed = providerConfigSchema.safeParse({ ...cfg, name: cfg.name ?? key });
        if (!parsed.success) {
          const issues = parsed.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join(', ');
          throw new Error(`Invalid provider config "${key}": ${issues}`);
        }
        return [key, parsed.data];
      })
    );
  }

  const result = appConfigSchema.safeParse(merged);
  if (!result.success) {
    const errors = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('\n');
    throw new Error(`Configuration validation failed:\n${errors}`);
  }

  return result.data;
}

export class ConfigurationManager {
  private config: AppConfig | null = null;
  private readonly envPrefix = 'FREE_SEARCH_HUB_';

  load(): AppConfig {
    if (this.config) {
      return this.config;
    }

    const rawConfig = this.parseEnvironment();
    const result = appConfigSchema.safeParse(rawConfig);

    if (!result.success) {
      const errors = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('\n');
      throw new Error(`Configuration validation failed:\n${errors}`);
    }

    this.config = result.data;
    return this.config;
  }

  getConfig(): AppConfig {
    if (!this.config) {
      return this.load();
    }
    return this.config;
  }

  getProviderConfig(name: string): ProviderConfig | undefined {
    return this.getConfig().providers[name];
  }

  getEnabledProviders(): ProviderConfig[] {
    return Object.values(this.getConfig().providers).filter(p => p.enabled);
  }

  getFallbackOrder(): string[] {
    return this.getConfig().fallback.providers;
  }

  private parseEnvironment(): Record<string, unknown> {
    const env = process.env;
    const config: Record<string, unknown> = {};

    // Server config
    config['server'] = {
      host: env.HOST || '127.0.0.1',
      port: parseInt(env.PORT || '3000', 10),
      nodeEnv: (env.NODE_ENV as 'development' | 'production' | 'test') || 'development',
      logLevel: (env.LOG_LEVEL as 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace') || 'info',
      apiKey: env.FREE_SEARCH_HUB_API_KEY || env.API_KEY || undefined,
      adminApiKey: env.FREE_SEARCH_HUB_ADMIN_API_KEY || env.ADMIN_API_KEY || undefined,
      zeroCostOnly: this.parseBoolean(env.FREE_SEARCH_HUB_ZERO_COST_ONLY, false),
      allowedOrigins: env.ALLOWED_ORIGINS?.split(',').map(s => s.trim()).filter(Boolean),
    };

    // Provider configs
    const providerNames = Object.keys(providerCatalog);

    const providers: Record<string, unknown> = {};
    for (const name of providerNames) {
      const upperName = name.toUpperCase();
      providers[name] = {
        name,
        enabled: this.parseBoolean(env[`${upperName}_ENABLED`], true),
        apiKey: env[`${upperName}_API_KEY`]
          || (name === 'apify' ? env.APIFY_API_TOKEN : undefined)
          || (name === 'contextdev' ? env.CONTEXT_DEV_API_KEY : undefined),
        actorId: name === 'apify' ? env.APIFY_ACTOR_ID : undefined,
        actorInput: name === 'apify' ? this.parseActorInput(env.APIFY_ACTOR_INPUT) : undefined,
        baseUrl: env[`${upperName}_BASE_URL`] || undefined,
        freeOnly: this.parseBoolean(env[`${upperName}_FREE_ONLY`], false),
        monthlyQuota: this.parseNumber(env[`${upperName}_MONTHLY_QUOTA`]),
        dailyQuota: this.parseNumber(env[`${upperName}_DAILY_QUOTA`]),
        priority: this.parseNumber(env[`${upperName}_PRIORITY`], providerNames.indexOf(name) + 1),
        timeoutMs: this.parseNumber(env.REQUEST_TIMEOUT_MS, 10000),
        maxRetries: this.parseNumber(env.MAX_RETRIES, 2),
      };
    }
    config['providers'] = providers;

    // Fallback config
    const fallbackOrder = env.FALLBACK_ORDER?.split(',').map(s => s.trim()) || [];
    config['fallback'] = {
      providers: fallbackOrder,
      maxFallbacks: this.parseNumber(env.MAX_FALLBACKS, 5),
      cooldownMs: this.parseNumber(env.PROVIDER_COOLDOWN_MS, 30000),
      respectRetryAfter: this.parseBoolean(env.RESPECT_RETRY_AFTER, true),
    };

    // Circuit breaker config
    config['circuitBreaker'] = {
      threshold: this.parseNumber(env.CIRCUIT_BREAKER_THRESHOLD, 5),
      timeoutMs: this.parseNumber(env.CIRCUIT_BREAKER_TIMEOUT, 60000),
      resetTimeoutMs: this.parseNumber(env.CIRCUIT_BREAKER_RESET_TIMEOUT, 30000),
    };

    // Cache config
    config['cache'] = {
      enabled: this.parseBoolean(env.CACHE_ENABLED, true),
      ttlSeconds: this.parseNumber(env.CACHE_TTL_SECONDS, 300),
      redisUrl: env.REDIS_URL,
    };

    // Discovery config
    config['discovery'] = {
      userAgent: env.USER_AGENT || 'FreeSearchHub/1.0',
      respectRobotsTxt: this.parseBoolean(env.RESPECT_ROBOTS_TXT, true),
      maxConcurrent: this.parseNumber(env.DISCOVERY_MAX_CONCURRENT, 5),
      timeoutMs: this.parseNumber(env.DISCOVERY_TIMEOUT_MS, 15000),
      maxPagesPerDomain: this.parseNumber(env.MAX_PAGES_PER_DOMAIN, 50),
    };

    // Metrics config
    config['metrics'] = {
      enabled: this.parseBoolean(env.METRICS_ENABLED, true),
      retentionDays: this.parseNumber(env.METRICS_RETENTION_DAYS, 30),
    };

    // Database
    config['databaseUrl'] = env.DATABASE_URL || 'sqlite:./data/free-search-hub.db';
    config['quotaResetDay'] = this.parseNumber(env.QUOTA_RESET_DAY, 1);

    return config;
  }

  private parseActorInput(value: string | undefined): Record<string, unknown> | undefined {
    if (!value) return undefined;
    try {
      const parsed = JSON.parse(value);
      if (!isPlainObject(parsed)) {
        throw new Error('APIFY_ACTOR_INPUT must be a JSON object');
      }
      return parsed;
    } catch (error) {
      throw new Error(`Invalid APIFY_ACTOR_INPUT: ${(error as Error).message}`);
    }
  }

  private parseBoolean(value: string | undefined, defaultValue: boolean): boolean {
    if (value === undefined) return defaultValue;
    return value.toLowerCase() === 'true' || value === '1';
  }

  private parseNumber(value: string | undefined, defaultValue?: number): number | undefined {
    if (value === undefined || value === '') return defaultValue;
    const parsed = parseInt(value, 10);
    return isNaN(parsed) ? defaultValue : parsed;
  }

  reset(): void {
    this.config = null;
  }
}

export const configurationManager = new ConfigurationManager();
