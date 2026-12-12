import { z } from 'zod';

export const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).refine(id => id !== 'constructor');
const title = z.string().trim().min(1).max(100);
const amount = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const instant = z.string().datetime({ offset: true }).transform(date => new Date(date).toISOString());
const https = z.string().max(240).url().refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
}, 'Use uma URL HTTPS sem credenciais nem parâmetros');
export const windowType = z.enum(['point', 'minute', 'hour', 'day', 'week', 'month', 'rolling', 'nonrenewing', 'promotional', 'unknown']);
export const billingClass = z.enum(['infrastructure-free', 'api-free', 'recurring-credit', 'promotional', 'subscription', 'usage', 'additional', 'unknown']);
export const billingArea = z.enum(['project-operation', 'development-subscription']);
export const metricSchema = z.object({
  id: identifier, label: title, unit: z.string().trim().min(1).max(30),
  kind: z.enum(['counter', 'gauge', 'balance', 'cost']).default('counter'),
  window: windowType.default('unknown'), limit: amount.positive().optional(), operatingLimit: amount.positive().optional(),
  resetAt: instant.optional(),
}).strict().refine(metric => metric.limit === undefined || metric.operatingLimit === undefined || metric.operatingLimit <= metric.limit,
  'O limite operacional deve ser menor ou igual à cota cadastrada');
export const projectSchema = z.object({
  id: identifier, name: title, repository: https.optional(), production: https.optional(), consumer: identifier.optional(),
}).strict();
export const serviceSchema = z.object({
  id: identifier, name: title, category: title, url: https, adapter: identifier.default('manual'),
  authentication: z.enum(['none', 'bearer', 'existing', 'project-key']).default('none'),
  projects: z.array(identifier).max(24).default([]), metrics: z.array(metricSchema).max(16).default([]),
  intervalMinutes: z.number().int().min(1).max(1440).default(60), enabled: z.boolean().default(true),
  account: title.optional(), plan: title.optional(), billing: billingClass.default('unknown'),
  billingArea: billingArea.default('project-operation'), note: z.string().trim().max(400).optional(),
  target: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/).optional(),
  thresholds: z.array(z.number().int().min(1).max(99)).max(10).optional(),
}).strict().refine(service => new Set(service.metrics.map(metric => metric.id)).size === service.metrics.length, 'Recursos duplicados');
export const settingsSchema = z.object({
  mode: z.enum(['monitoring', 'recommendation', 'automatic']).default('monitoring'),
  colors: z.tuple([z.number().int().min(1).max(97), z.number().int().min(2).max(98), z.number().int().min(3).max(99)])
    .refine(([a, b, c]) => a < b && b < c, 'Use limiares em ordem crescente').default([50, 75, 90]),
  thresholds: z.array(z.number().int().min(1).max(99)).max(10).default([50, 75, 90, 95]),
  prioritizeProviders: z.boolean().default(false),
  reservePercent: z.number().int().min(0).max(50).default(0),
  reuseDiscoveryCache: z.boolean().default(false),
  slowDiscovery: z.boolean().default(false),
  reduceCollection: z.boolean().default(false),
}).strict();
export const eventSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/), service: identifier,
  project: identifier.optional(), metric: identifier, observedAt: instant.optional(),
  used: amount.optional(), limit: amount.positive().optional(), remaining: amount.optional(),
  resetAt: instant.optional(), periodStart: instant.optional(),
  estimate: z.boolean().default(false),
}).strict().refine(event => event.used !== undefined || event.remaining !== undefined || event.limit !== undefined,
  'Informe consumo, saldo ou limite');

export type UsageProject = z.infer<typeof projectSchema>;
export type UsageService = z.infer<typeof serviceSchema>;
export type UsageSettings = z.infer<typeof settingsSchema>;
export type UsageMetric = z.infer<typeof metricSchema>;
export type UsageEvent = z.input<typeof eventSchema>;
export type UsageSource = 'official' | 'internal' | 'estimate' | 'manual' | 'unavailable';

export interface UsageReading extends Omit<UsageMetric, 'resetAt'> {
  project?: string;
  observedAt: string;
  source: UsageSource;
  evidence: string;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  used?: number | null;
  remaining?: number | null;
  resetAt?: string | null;
  periodStart?: string;
}

export interface UsageCollection {
  readings: UsageReading[];
  state?: 'operational' | 'unavailable';
  detail?: string;
  plan?: string;
  billing?: UsageService['billing'];
}

export interface UsageContext {
  service: UsageService;
  projects: UsageProject[];
  now: Date;
}

export interface UsageAdapter {
  label: string;
  partial?: boolean;
  manual?: boolean;
  projectEvents?: readonly string[];
  collect(context: UsageContext): Promise<UsageCollection>;
}

export interface UsageStore {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  flush?(): Promise<void>;
}
