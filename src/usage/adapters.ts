import { z } from 'zod';
import { day } from './analysis';
import type { UsageAdapter, UsageContext, UsageReading } from './types';

export type UsageCredentials = Readonly<Record<string, string | undefined>>;
export const privateUsageAdapters = ['cloudflare', 'vercel', 'supabase', 'openrouter', 'inngest', 'groq', 'openai', 'gemini', 'huggingface', 'copilot'] as const;
export function parseUsageCredentials(packed?: string): UsageCredentials {
  try {
    const parsed: unknown = packed ? JSON.parse(packed) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === 'string'));
    }
  } catch { /* Leave optional collectors inactive for malformed credentials. */ }
  return {};
}
const nonnegative = z.number().finite().nonnegative();
const empty = (): UsageAdapter['collect'] => async () => ({ readings: [] });
const publicHeaders = { Accept: 'application/json', 'User-Agent': 'FreeSearchHub-UsageMonitor' };
const repoName = /^[A-Za-z0-9_.-]+$/;

export function reading(
  at: Date, id: string, label: string, unit: string, detail: Pick<UsageReading, 'source' | 'evidence'>,
  values: Partial<UsageReading>,
): UsageReading {
  return { id, label, unit, kind: 'counter', window: 'unknown', observedAt: at.toISOString(),
    confidence: detail.source === 'official' ? 'high' : 'medium', ...detail, ...values };
}

function utcDay(now: Date) {
  const start = new Date(Math.floor(now.getTime() / day) * day);
  return { periodStart: start.toISOString(), resetAt: new Date(+start + day).toISOString() };
}

function utcMonth(now: Date) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return { periodStart: new Date(Date.UTC(year, month, 1)).toISOString(), resetAt: new Date(Date.UTC(year, month + 1, 1)).toISOString() };
}

async function get<T>(fetcher: typeof fetch, url: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, token?: string, body?: object) {
  const response = await fetcher(url, {
    redirect: 'manual', signal: AbortSignal.timeout(5500), method: body ? 'POST' : 'GET',
    headers: { ...publicHeaders, ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('HTTP ' + response.status);
  }
  const stream = response.body?.getReader();
  if (!stream) throw new Error('Resposta vazia');
  const decoder = new TextDecoder();
  let bytes = 0;
  let contents = '';
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 512000) {
      await stream.cancel();
      throw new Error('Resposta acima do limite');
    }
    contents += decoder.decode(value, { stream: true });
  }
  contents += decoder.decode();
  return { data: schema.parse(JSON.parse(contents)), headers: response.headers };
}

const healthTargets = {
  'job-agent-ai': {
    url: 'https://job-agent-ai.alfredogomes1995.workers.dev/api/health',
    schema: z.object({ status: z.string().max(30) }).transform(data => ({ ready: data.status === 'ok', counts: [] as Array<[string, string, number]> })),
  },
  'senha-freeroll-poker': {
    url: 'https://www.senhafreeroll.com/api/status',
    schema: z.object({ ok: z.boolean(), tournaments: nonnegative, upcoming: nonnegative, activeSources: nonnegative })
      .transform(data => ({ ready: data.ok, counts: [
        ['tournaments', 'Torneios publicados', data.tournaments], ['upcoming', 'Torneios futuros', data.upcoming],
        ['active-sources', 'Fontes ativas', data.activeSources],
      ] as Array<[string, string, number]> })),
  },
};

export function createUsageAdapters(credentials: UsageCredentials = {}, fetcher: typeof fetch = (input, init) => fetch(input, init)): Record<string, UsageAdapter> {
  async function github(context: UsageContext) {
    const results = await Promise.allSettled(context.projects.slice(0, 5).flatMap(project => {
      if (!project.repository) return [];
      const url = new URL(project.repository);
      const parts = url.pathname.split('/').filter(Boolean);
      if (url.hostname !== 'github.com' || parts.length !== 2 || !parts.every(part => repoName.test(part))) return [];
      const { periodStart, resetAt } = utcMonth(context.now);
      const target = 'https://api.github.com/repos/' + parts.map(encodeURIComponent).join('/') + '/actions/runs';
      const query = new URLSearchParams({ per_page: '1', created: '>=' + periodStart });
      return [get(fetcher, target + '?' + query, z.object({
        total_count: nonnegative,
        workflow_runs: z.array(z.object({ conclusion: z.string().nullable() })),
      }), credentials.github).then(({ data, headers }) => ({
        readings: [reading(context.now, 'workflow-runs', 'Execuções de workflows no mês UTC', 'execuções',
          { source: 'official', evidence: 'GitHub REST · Actions workflow runs' },
          { project: project.id, used: data.total_count, window: 'month', periodStart, resetAt })],
        headers,
      }))];
    }));
    const readings: UsageReading[] = [];
    let rate: Headers | undefined;
    for (const result of results) {
      if (result.status === 'rejected') continue;
      readings.push(...result.value.readings);
      rate = result.value.headers;
    }
    if (!rate && results.length) {
      const first = results[0];
      throw first?.status === 'rejected' ? first.reason : new Error('GitHub indisponível');
    }
    const range = ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'].map(name => rate?.get(name));
    if (range.every(value => value != null && /^\d+$/.test(value))) {
      const [limit, balance, reset] = range.map(Number) as [number, number, number];
      if (limit > 0 && balance <= limit && reset * 1000 > +context.now && reset * 1000 < 8.64e15) {
        readings.push(reading(context.now, 'rest-rate-limit', 'Cota REST da coleta', 'requisições',
          { source: 'official', evidence: 'GitHub REST · X-RateLimit, compartilhado pela credencial ou IP' },
          { limit, remaining: balance, used: limit - balance, resetAt: new Date(reset * 1000).toISOString(), window: 'hour' }));
      }
    }
    return { readings, detail: results.some(result => result.status === 'rejected')
      ? 'Alguns repositórios não responderam. A telemetria disponível foi preservada.'
      : 'Execuções e cota REST. Minutos faturáveis, artefatos e plano dependem de acesso de billing.' };
  }

  return {
    manual: { label: 'Configuração manual', manual: true, collect: empty() },
    events: { label: 'Eventos autenticados', manual: true, collect: empty() },
    github: { label: 'GitHub REST', partial: true, collect: github },
    'production-health': {
      label: 'Saúde pública do projeto', partial: true,
      async collect({ service, projects, now }) {
        const target = service.target && Object.hasOwn(healthTargets, service.target)
          ? healthTargets[service.target as keyof typeof healthTargets] : undefined;
        const project = projects.find(row => row.id === service.target);
        if (!target || !project) return { state: 'unavailable', readings: [], detail: 'Alvo público cadastrado indisponível.' };
        const { data } = await get(fetcher, target.url, target.schema);
        return {
          state: data.ready ? 'operational' : 'unavailable',
          detail: 'Resposta do endpoint de saúde do projeto em produção.',
          readings: [
            reading(now, 'availability', 'Disponibilidade informada pelo projeto', 'estado',
              { source: 'internal', evidence: target.url }, { project: project.id, kind: 'gauge', window: 'point', used: Number(data.ready) }),
            ...data.counts.map(([id, label, used]) => reading(now, id, label, 'itens',
              { source: 'internal', evidence: target.url }, { project: project.id, kind: 'gauge', window: 'point', used })),
          ],
        };
      },
    },
    cloudflare: {
      label: 'Cloudflare GraphQL Analytics', partial: true,
      async collect({ service, projects, now }) {
        if (!credentials.cloudflare || !credentials.cloudflareAccount || !/^[a-f0-9]{32}$/i.test(credentials.cloudflareAccount)) {
          return { readings: [], detail: 'Requer token Cloudflare Analytics Read e identificador da conta.' };
        }
        const daily = utcDay(now);
        const monthly = utcMonth(now);
        const spans = [{ alias: 'daily', ...daily }, { alias: 'monthly', ...monthly }];
        const targets = [
          { project: undefined, filter: {} },
          ...projects.flatMap(project => {
            if (!project.production) return [];
            const hostname = new URL(project.production).hostname;
            const script = hostname.endsWith('.workers.dev') ? hostname.split('.')[0] : undefined;
            return script && /^[a-z0-9-]+$/.test(script) ? [{ project: project.id, filter: { scriptName: script } }] : [];
          }).slice(0, 4),
        ];
        const filters = targets.flatMap((target, index) => spans.map(span => ({
          ...target, ...span, alias: span.alias + index, input: { ...target.filter, datetime_geq: span.periodStart, datetime_leq: now.toISOString() },
        })));
        const serialized = (input: Record<string, string>) => Object.entries(input).map(([name, value]) => name + ':' + JSON.stringify(value)).join(',');
        const query = '{viewer{accounts(filter:{accountTag:' + JSON.stringify(credentials.cloudflareAccount) + '}){' +
          filters.map(item => item.alias + ':workersInvocationsAdaptive(limit:1,filter:{' + serialized(item.input) +
            '}){sum{requests errors}quantiles{cpuTimeP99}}').join(' ') + '}}}';
        const schema = z.object({
          data: z.object({ viewer: z.object({ accounts: z.array(z.record(z.array(z.object({
            sum: z.object({ requests: nonnegative, errors: nonnegative }), quantiles: z.object({ cpuTimeP99: nonnegative.nullish() }),
          })))) }) }).nullish(),
          errors: z.array(z.unknown()).nullish(),
        });
        const { data } = await get(fetcher, 'https://api.cloudflare.com/client/v4/graphql', schema, credentials.cloudflare, { query });
        const account = data.data?.viewer.accounts[0];
        if (!account || data.errors?.length) throw new Error('Analytics indisponível');
        return { readings: filters.flatMap(span => {
          const result = account[span.alias]?.[0];
          if (!result) return [];
          const window = span.alias.startsWith('daily') ? 'day' as const : 'month' as const;
          const source = { source: 'official' as const, evidence: 'Cloudflare GraphQL · workersInvocationsAdaptive' };
          const scope = { project: span.project, window, periodStart: span.periodStart, resetAt: span.resetAt };
          return [
            reading(now, 'worker-requests', 'Invocações de Worker', 'requisições', source, { ...scope, used: result.sum.requests,
              ...(window === 'day' && !span.project && service.plan === 'Workers Free verificado' ? { limit: 100000 } : {}),
            }),
            reading(now, 'worker-errors', 'Erros de Worker', 'erros', source, { ...scope, used: result.sum.errors }),
            ...(result.quantiles.cpuTimeP99 == null ? [] : [
              reading(now, 'worker-cpu-p99', 'CPU p99', 'µs', source, { ...scope, kind: 'gauge', used: result.quantiles.cpuTimeP99 }),
            ]),
          ];
        }), detail: 'Workers Analytics. KV, D1, R2, Durable Objects e billing aparecem quando há coletores próprios ou eventos.' };
      },
    },
    supabase: {
      label: 'Supabase Management API', partial: true,
      async collect({ now, service, projects }) {
        if (!credentials.supabase) return { readings: [], detail: 'Requer acesso de leitura da Management API.' };
        const { data } = await get(fetcher, 'https://api.supabase.com/v1/projects', z.array(z.object({
          id: z.string(), status: z.string(),
        })), credentials.supabase);
        const source = { source: 'official' as const, evidence: 'Supabase Management API · List projects' };
        const filtered = service.target ? data.filter(value => value.id === service.target) : data;
        if (service.target && !filtered.length) return { readings: [], detail: 'Projeto Supabase não visível à credencial.' };
        const project = service.target && projects.length === 1 ? projects[0]?.id : undefined;
        return { readings: [
          reading(now, 'active-projects', 'Projetos Supabase ativos', 'projetos', source,
            { project, kind: 'gauge', window: 'point', used: filtered.filter(row => row.status === 'ACTIVE_HEALTHY').length }),
        ], detail: 'Estado dos projetos. Franquias e uso de faturamento dependem da organização.' };
      },
    },
    vercel: {
      label: 'Vercel REST', partial: true,
      async collect({ now, service, projects }) {
        if (!credentials.vercel) return { readings: [], detail: 'Requer token Vercel autorizado para leitura.' };
        if (!service.target) return { readings: [], detail: 'Informe o identificador do projeto Vercel no adaptador.' };
        const params = new URLSearchParams({ projectId: service.target, limit: '1' });
        if (credentials.vercelTeamId) params.set('teamId', credentials.vercelTeamId);
        const { data } = await get(fetcher, 'https://api.vercel.com/v6/deployments?' + params, z.object({
          deployments: z.array(z.object({ state: z.string().optional(), readyState: z.string().optional() })),
        }), credentials.vercel);
        const latest = data.deployments[0];
        const project = projects.length === 1 ? projects[0]?.id : undefined;
        if (!latest) return { readings: [], detail: 'Nenhum deploy retornado por essa conta.' };
        const ready = (latest.readyState ?? latest.state) === 'READY';
        return { state: ready ? 'operational' : 'unavailable', readings: [
          reading(now, 'deploy-ready', 'Último deploy pronto', 'estado',
            { source: 'official', evidence: 'Vercel REST · List deployments' }, { project, kind: 'gauge', window: 'point', used: Number(ready) }),
        ], detail: 'O coletor registra o estado do último deploy. Limites e custos dependem do plano e da API de billing.' };
      },
    },
    openrouter: {
      label: 'OpenRouter API · chave de inferência', partial: true,
      async collect({ now }) {
        if (!credentials.openrouter) return { readings: [], detail: 'Requer a chave da conta monitorada.' };
        const { data: { data } } = await get(fetcher, 'https://openrouter.ai/api/v1/key', z.object({ data: z.object({
          usage: nonnegative, usage_daily: nonnegative.optional(), usage_weekly: nonnegative.optional(),
          usage_monthly: nonnegative.optional(), limit: nonnegative.nullable(), limit_remaining: nonnegative.nullable(),
        }) }), credentials.openrouter);
        const source = { source: 'official' as const, evidence: 'OpenRouter · GET /api/v1/key' };
        return { readings: [
          reading(now, 'key-usage', 'Uso atribuído à chave', 'USD', source, { used: data.usage, remaining: data.limit_remaining,
            limit: data.limit || undefined }),
          ...[['day', data.usage_daily], ['week', data.usage_weekly], ['month', data.usage_monthly]].flatMap(([window, used]) =>
            typeof used === 'number' ? [reading(now, 'key-period-usage', 'Uso atribuído à chave por período', 'USD', source,
              { window: window as UsageReading['window'], used })] : []),
        ] };
      },
    },
    inngest: {
      label: 'Inngest', partial: true,
      async collect({ now, service, projects }) {
        if (!credentials.inngest) return { readings: [], detail: 'Requer chave de leitura da API REST do Inngest.' };
        if (!service.target) return { readings: [], detail: 'Informe o App ID do Inngest no adaptador.' };
        const { data: { data } } = await get(fetcher, `https://api.inngest.com/v2/apps/${service.target}`, z.object({
          data: z.object({ functionCount: nonnegative.int() }),
        }), credentials.inngest);
        const project = projects.length === 1 ? projects[0]?.id : undefined;
        return { readings: [
          reading(now, 'functions-total', 'Funções registradas', 'funções',
            { source: 'official', evidence: 'Inngest REST v2 · Get app' }, { project, kind: 'gauge', window: 'point', used: data.functionCount }),
        ], detail: 'Inventário de funções. Consumo, franquia e renovação não constam nesta resposta.' };
      },
    },
    groq: {
      label: 'Groq', partial: true,
      async collect({ now }) {
        if (!credentials.groq) return { readings: [], detail: 'Requer chave de API Groq.' };
        const { data } = await get(fetcher, 'https://api.groq.com/openai/v1/models', z.object({
          data: z.array(z.object({ id: z.string(), owned_by: z.string() })),
        }), credentials.groq);
        const source = { source: 'official' as const, evidence: 'Groq REST · List models (proxy para validar chave)' };
        return { readings: [
          reading(now, 'models-available', 'Modelos disponíveis', 'modelos', source,
            { kind: 'gauge', window: 'point', used: data.data.length }),
        ], detail: 'Validação de chave. Consumo de tokens, RPM/TPM e limites por modelo requerem headers de resposta das chamadas reais ou dashboard.' };
      },
    },
    openai: {
      label: 'OpenAI API', partial: true,
      async collect({ now }) {
        if (!credentials.openai) return { readings: [], detail: 'Requer chave de API OpenAI.' };
        const { data } = await get(fetcher, 'https://api.openai.com/v1/models', z.object({
          data: z.array(z.object({ id: z.string(), owned_by: z.string() })),
        }), credentials.openai);
        const source = { source: 'official' as const, evidence: 'OpenAI REST · List models (proxy para validar chave)' };
        return { readings: [
          reading(now, 'models-available', 'Modelos disponíveis', 'modelos', source,
            { kind: 'gauge', window: 'point', used: data.data.length }),
        ], detail: 'Validação de chave. Usage API (tokens, requests, custos) requer permissão Organization Read + Billing Read.' };
      },
    },
    gemini: {
      label: 'Google Gemini', partial: true,
      async collect({ now }) {
        if (!credentials.gemini) return { readings: [], detail: 'Requer chave de API Gemini.' };
        const { data } = await get(fetcher, 'https://generativelanguage.googleapis.com/v1beta/models?key=' + credentials.gemini, z.object({
          models: z.array(z.object({ name: z.string(), displayName: z.string() })),
        }));
        const source = { source: 'official' as const, evidence: 'Gemini REST · List models' };
        return { readings: [
          reading(now, 'models-available', 'Modelos disponíveis', 'modelos', source,
            { kind: 'gauge', window: 'point', used: data.models.length }),
        ], detail: 'Validação de chave. Métricas de uso (tokens, requests, quotas) dependem do painel do Google AI Studio.' };
      },
    },
    huggingface: {
      label: 'Hugging Face', partial: true,
      async collect({ now, service }) {
        if (credentials.huggingfaceBilling) {
          const account = service.target ? 'organizations/' + service.target : 'settings';
          const { data } = await get(fetcher, 'https://huggingface.co/api/' + account + '/billing/credits', z.object({
            balanceUsd: z.number().finite(),
            billingMode: z.enum(['prepaid', 'postpaid']),
            balances: z.array(z.object({ expiresAt: z.string().nullish() })).default([]),
          }), credentials.huggingfaceBilling);
          const nextExpiry = data.balances.map(row => Date.parse(row.expiresAt ?? ''))
            .filter(time => Number.isFinite(time) && time > +now).sort((a, b) => a - b)[0];
          return { readings: [
            reading(now, 'credits-balance', 'Saldo de créditos Hugging Face', 'USD',
              { source: 'official', evidence: 'Hugging Face Hub · Credits balance' },
              { kind: 'balance', window: 'point', remaining: data.balanceUsd }),
          ], detail: (data.billingMode === 'prepaid' ? 'Créditos pré-pagos.' : 'Cobrança pós-paga.') +
            (nextExpiry === undefined ? '' : ' Próxima expiração de créditos: ' + new Date(nextExpiry).toISOString() + '.') };
        }
        if (!credentials.huggingface) return { readings: [], detail: 'Requer token Hugging Face.' };
        const { data } = await get(fetcher, 'https://huggingface.co/api/whoami', z.object({
          name: z.string(), type: z.string(), auth: z.object({ accessToken: z.object({ role: z.string() }).optional() }).optional(),
        }), credentials.huggingface);
        const source = { source: 'official' as const, evidence: 'Hugging Face REST · Whoami' };
        return { readings: [
          reading(now, 'account-type', 'Tipo de conta', 'estado', source,
            { kind: 'gauge', window: 'point', used: data.type === 'USER' ? 1 : 0 }),
        ], detail: 'Validação de token. Inference API endpoints, Spaces e AutoTrain têm métricas próprias no dashboard.' };
      },
    },
    codex: {
      label: 'Codex', partial: true, manual: true,
      async collect() {
        return { readings: [], detail: 'Sem API oficial de consumo. Use eventos autenticados do projeto para reportar uso.' };
      },
    },
    kilo: {
      label: 'Kilo Code', partial: true, manual: true,
      async collect() {
        return { readings: [], detail: 'Sem API oficial de consumo. Use eventos autenticados do projeto para reportar uso.' };
      },
    },
    cline: {
      label: 'Cline', partial: true, manual: true,
      async collect() {
        return { readings: [], detail: 'Sem API oficial de consumo. Use eventos autenticados do projeto para reportar uso.' };
      },
    },
    'claude-code': {
      label: 'Claude Code', partial: true, manual: true,
      async collect() {
        return { readings: [], detail: 'A API Analytics exige acesso da organização. O Hub aceita medições manuais e eventos autenticados.' };
      },
    },
    copilot: {
      label: 'GitHub Copilot', partial: true,
      async collect({ now, service }) {
        const token = credentials.copilot ?? credentials.github;
        if (!token) return { readings: [], detail: 'Requer token GitHub com permissão Plan Read.' };
        if (!service.target) return { readings: [], detail: 'Informe o usuário titular da assinatura Copilot no adaptador.' };
        const { periodStart } = utcMonth(now);
        const query = new URLSearchParams({ year: String(now.getUTCFullYear()), month: String(now.getUTCMonth() + 1) });
        const { data } = await get(fetcher, 'https://api.github.com/users/' + service.target + '/settings/billing/ai_credit/usage?' + query,
          z.object({ usageItems: z.array(z.object({ product: z.string(), unitType: z.string(), grossQuantity: nonnegative })) }), token);
        const rows = data.usageItems.filter(row => row.product === 'Copilot AI Credits' && row.unitType === 'ai-credits');
        return { readings: rows.length ? [
          reading(now, 'ai-credits', 'Créditos de IA do Copilot', 'créditos', { source: 'official', evidence: 'GitHub REST · User AI credit usage report' },
            { periodStart, window: 'month', used: rows.reduce((total, row) => total + row.grossQuantity, 0) }),
        ] : [], detail: rows.length ? 'Créditos do mês UTC vinculados à conta pessoal. A franquia não consta no relatório.'
          : 'O relatório mensal não retornou itens Copilot AI Credits para esta conta.' };
      },
    },
  };
}
