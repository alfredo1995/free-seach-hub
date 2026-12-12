import type { SearchEngine } from '@/core/search-engine';
import { providerCatalog } from '@/providers/catalog';
import { readAccountUsage, type AccountProvider } from '@/providers/account-usage';
import { createUsageAdapters, parseUsageCredentials, privateUsageAdapters, reading } from './adapters';
import { UsageMonitor } from './monitor';
import { createUsageNotifier, notificationChannels, type UsageNotifier } from './notifications';
import { projectSchema, serviceSchema, type UsageProject, type UsageReading, type UsageService } from './types';

const owner = 'https://github.com/alfredo1995/';
export const initialUsageProjects = [
  { id: 'free-search-hub', name: 'FREE SEARCH HUB', repository: owner + 'free-seach-hub', production: 'https://free-search-hub.alfredogomes1995.workers.dev' },
  { id: 'job-agent-ai', name: 'JOB AGENT AI', repository: owner + 'job-agent-ai', production: 'https://job-agent-ai.alfredogomes1995.workers.dev', consumer: 'job-agent-ai' },
  { id: 'senha-freeroll-poker', name: 'SENHA FREEROLL POKER', repository: owner + 'poker-senha-freeroll', production: 'https://www.senhafreeroll.com', consumer: 'senha-freeroll-poker' },
].map(row => projectSchema.parse(row));

const hubId = initialUsageProjects[0]!.id;
const jobs = initialUsageProjects[1]!.id;
const poker = initialUsageProjects[2]!.id;
const all = initialUsageProjects.map(row => row.id);
const roster: Array<[string, string, string, string, string[]?, string?, string?]> = [
  ['cloudflare', 'Cloudflare', 'Infraestrutura', 'https://dash.cloudflare.com/', [hubId, jobs], 'cloudflare'],
  ['cloudflare-durable-objects', 'Cloudflare Durable Objects', 'Persistência', 'https://dash.cloudflare.com/', [hubId]],
  ['cloudflare-kv', 'Cloudflare Workers KV', 'Cache', 'https://dash.cloudflare.com/', [jobs]],
  ['cloudflare-cron', 'Cloudflare Cron Triggers', 'Automação', 'https://dash.cloudflare.com/', [hubId], 'hub-runtime'],
  ['cloudflare-d1', 'Cloudflare D1', 'Banco de dados', 'https://dash.cloudflare.com/', [], 'manual', 'Integração candidata. Nenhum vínculo operacional identificado.'],
  ['cloudflare-r2', 'Cloudflare R2', 'Armazenamento', 'https://dash.cloudflare.com/', [], 'manual', 'Integração candidata. Nenhum vínculo operacional identificado.'],
  ['cloudflare-pages', 'Cloudflare Pages', 'Hospedagem', 'https://dash.cloudflare.com/', [], 'manual', 'Integração candidata. Nenhum vínculo operacional identificado.'],
  ['vercel', 'Vercel', 'Hospedagem', 'https://vercel.com/dashboard', [poker], 'vercel'],
  ['supabase', 'Supabase', 'Banco, Storage e autenticação', 'https://supabase.com/dashboard', [jobs, poker], 'supabase'],
  ['github', 'GitHub e GitHub Actions', 'Repositórios e CI/CD', 'https://github.com/settings/billing', all, 'github'],
  ['inngest', 'Inngest', 'Automação e filas', 'https://app.inngest.com/', [jobs], 'inngest'],
  ['groq', 'Groq', 'IA', 'https://console.groq.com/dashboard/usage', [jobs], 'groq', 'Tokens, modelo e rate limits dependem dos eventos das chamadas reais.'],
  ['openrouter', 'OpenRouter', 'IA', 'https://openrouter.ai/activity', [jobs], 'openrouter', 'Integração opcional identificada no código da extensão. Uso exige credencial da conta.'],
  ['openai', 'OpenAI API', 'IA', 'https://platform.openai.com/usage', [poker], 'openai', 'Cliente opcional identificado no Discovery Engine. Assinatura Codex tem escopo separado.'],
  ['gemini', 'Google Gemini', 'IA', 'https://aistudio.google.com/usage', [], 'gemini', 'Integração candidata.'],
  ['huggingface', 'Hugging Face', 'IA', 'https://huggingface.co/settings/billing', [], 'huggingface', 'Integração candidata.'],
  ['codex', 'Codex', 'Agente de desenvolvimento', 'https://chatgpt.com/codex/settings/usage', [], 'codex', 'Cotas da assinatura dependem do painel da conta.'],
  ['cline', 'Cline', 'Agente de desenvolvimento', 'https://app.cline.bot/', [], 'cline', 'Checkout do agente identificado. Um conector no código indica suporte e não mede utilização.'],
  ['kilo', 'Kilo Code', 'Agente de desenvolvimento', 'https://app.kilo.ai/', [], 'kilo', 'Fork público identificado. Uso da conta sem confirmação.'],
  ['claude-code', 'Claude Code', 'Agente de desenvolvimento', 'https://claude.ai/settings/usage', [], 'claude-code', 'Aceita medições publicadas por integração autorizada.'],
  ['copilot', 'GitHub Copilot', 'Agente de desenvolvimento', 'https://github.com/settings/billing', [], 'copilot', 'A API de billing depende da permissão Plan Read.'],
  ['resend', 'Resend', 'E-mail', 'https://resend.com/overview', [jobs], 'events', 'Conector opcional. Ativação de remetente sem confirmação.'],
  ['telegram', 'Telegram Bot API', 'Mensageria', 'https://core.telegram.org/bots/api', [poker], 'events'],
  ['redis', 'Redis e BullMQ', 'Cache e filas', 'https://redis.io/', [poker], 'events', 'Dependências autohospedáveis. Hospedagem e cotas externas sem confirmação.'],
  ['oracle-cloud', 'Oracle Cloud', 'Hospedagem', 'https://cloud.oracle.com/', [poker], 'manual', 'Script de implantação identificado. Operação ativa sem confirmação.'],
  ['job-production', 'Job Agent AI em produção', 'Operação', 'https://job-agent-ai.alfredogomes1995.workers.dev', [jobs], 'production-health'],
  ['poker-production', 'Senha Freeroll em produção', 'Operação', 'https://www.senhafreeroll.com', [poker], 'production-health'],
];

const accountUnits: Partial<Record<AccountProvider, string>> = {
  firecrawl: 'créditos', tavily: 'créditos', scraperapi: 'créditos',
  scrapingbee: 'créditos', searchapi: 'créditos', socialcrawl: 'créditos',
};
const resource = (id: string, label: string, unit: string, window: UsageReading['window'] = 'unknown') => ({ id, label, unit, window });
const eventResources: Record<string, ReturnType<typeof resource>[]> = {
  groq: [resource('requests-minute', 'Requisições por minuto', 'requisições', 'minute'),
    resource('requests-day', 'Requisições por dia', 'requisições', 'day'), resource('tokens-minute', 'Tokens por minuto', 'tokens', 'minute'),
    resource('input-tokens', 'Tokens de entrada', 'tokens', 'day'), resource('output-tokens', 'Tokens de saída', 'tokens', 'day'),
    resource('rate-limits', 'Respostas de rate limit', 'erros', 'day')],
  inngest: [resource('runs', 'Execuções', 'execuções', 'day'), resource('events', 'Eventos', 'eventos', 'day'),
    resource('steps', 'Steps', 'steps', 'day'), resource('failures', 'Falhas', 'falhas', 'day'), resource('retries', 'Retries', 'tentativas', 'day')],
  'cloudflare-durable-objects': [resource('reads', 'Linhas lidas', 'linhas', 'day'), resource('writes', 'Linhas gravadas', 'linhas', 'day')],
  'cloudflare-kv': [resource('reads', 'Leituras KV', 'requisições', 'day'), resource('writes', 'Gravações KV', 'requisições', 'day')],
  openai: [resource('requests-minute', 'Requisições por minuto', 'requisições', 'minute'),
    resource('input-tokens', 'Tokens de entrada', 'tokens', 'day'), resource('output-tokens', 'Tokens de saída', 'tokens', 'day'),
    resource('cost-usd', 'Custo em USD', 'USD', 'month')],
  gemini: [resource('requests-minute', 'Requisições por minuto', 'requisições', 'minute'),
    resource('input-tokens', 'Tokens de entrada', 'tokens', 'day'), resource('output-tokens', 'Tokens de saída', 'tokens', 'day')],
  huggingface: [resource('inference-requests', 'Requisições de inferência', 'requisições', 'day')],
};
const providerNames: Record<string, string> = {
  brave: 'Brave', tavily: 'Tavily', exa: 'Exa', jina: 'Jina', scraperapi: 'ScraperAPI', scrapingbee: 'ScrapingBee',
  zenrows: 'ZenRows', apify: 'Apify', zyte: 'Zyte', firecrawl: 'Firecrawl', contextdev: 'Context.dev',
  linkup: 'Linkup', searchapi: 'SearchAPI', serper: 'Serper', youcom: 'You.com', parallel: 'Parallel', crawl4ai: 'Crawl4AI',
  duckduckgo: 'DuckDuckGo', rss: 'RSS', atom: 'Atom', sitemap: 'Sitemap', langsearch: 'LangSearch',
  hasdata: 'HasData', browserbase: 'Browserbase', socialcrawl: 'SocialCrawl', apish: 'APISH', hackernews: 'Hacker News',
};
const plans = new Set(['cloudflare', 'cloudflare-durable-objects', 'cloudflare-kv', 'cloudflare-cron']);
const serviceTargets: Partial<Record<string, string>> = {
  'job-production': jobs, 'poker-production': poker, inngest: jobs, copilot: 'alfredo1995',
};

const services: UsageService[] = [
  serviceSchema.parse({ id: hubId, name: 'FREE SEARCH HUB', category: 'Pesquisa e descoberta',
    url: initialUsageProjects[0]!.production, projects: all, adapter: 'hub-projects', authentication: 'existing', intervalMinutes: 5,
    metrics: [resource('searches', 'Pesquisas reservadas', 'requisições', 'day')],
  }),
  ...roster.map(([id, name, category, url, projects, adapter, note]) => serviceSchema.parse({
    id, name, category, url, projects, adapter, note, target: serviceTargets[id],
    authentication: privateUsageAdapters.some(name => name === id) ? 'bearer' : 'none',
    billing: plans.has(id) ? 'infrastructure-free' : 'unknown', intervalMinutes: adapter === 'hub-runtime' ? 1 : id.endsWith('-production') ? 15 : 120,
    billingArea: category === 'Agente de desenvolvimento' ? 'development-subscription' : 'project-operation', metrics: eventResources[id] ?? [],
  })),
  ...Object.entries(providerCatalog).map(([id, [category, auth, url]]) => serviceSchema.parse({
    id, name: providerNames[id] ?? id, category: ({ search: 'Busca', discovery: 'Descoberta', crawling: 'Crawling', scraping: 'Scraping' })[category],
    url, projects: all, adapter: 'hub-provider', authentication: auth === 'none' ? 'none' : 'existing', intervalMinutes: 120,
    note: auth === 'none' ? 'Contadores do Hub para a modalidade pública.' : 'Tentativas do Hub e saldo externo quando o endpoint de conta foi validado.',
    billing: auth === 'none' ? 'api-free' : 'unknown',
  })),
];

type ProjectQuota = (project: UsageProject) => Promise<{ used: number; limit: number; remaining: number; resetAt: string } | null>;
export interface UsageTelemetryBinding {
  fetch(request: Request): Promise<Response>;
}

export async function createHubUsage(hub: SearchEngine, projectQuota: ProjectQuota, cloud: boolean, telemetry?: UsageTelemetryBinding) {
  const credentials = parseUsageCredentials(process.env.FSH_USAGE_CREDENTIALS);
  const adapters = createUsageAdapters(credentials);
  let notifier: UsageNotifier = createUsageNotifier(credentials);
  if (telemetry) {
    for (const id of privateUsageAdapters) {
      adapters[id] = { ...adapters[id]!, collect: async ({ service, projects, now }) => {
        const response = await telemetry.fetch(new Request('https://usage.internal/collect/' + id, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service, projects, now }),
        }));
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return await response.json() as Awaited<ReturnType<(typeof adapters)[string]['collect']>>;
      } };
    }
    notifier = {
      async channels() {
        const response = await telemetry.fetch(new Request('https://usage.internal/notifications'));
        if (!response.ok) throw new Error('Falha ao consultar destinos de alertas');
        return notificationChannels.parse(await response.json());
      },
      async send(alert, channels) {
        const response = await telemetry.fetch(new Request('https://usage.internal/notifications', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alert, channels }),
        }));
        if (!response.ok) throw new Error('Falha ao enviar alertas');
        return notificationChannels.parse(await response.json());
      },
    };
  }
  for (const id of ['inngest', 'groq', 'openai', 'gemini', 'huggingface']) {
    adapters[id]!.projectEvents = eventResources[id]?.filter(row => row.id !== 'cost-usd').map(row => row.id);
  }
  let cachedInventory: Awaited<ReturnType<SearchEngine['getProvidersStatus']>> = [];
  let lastInventory = 0;
  adapters['hub-provider'] = {
    label: 'Tentativas do Hub e saldo de conta', partial: true,
    async collect({ service, now }) {
      if (+now - lastInventory >= 55_000) {
        cachedInventory = await hub.getProvidersStatus();
        lastInventory = +now;
      }
      const provider = cachedInventory.find(row => row.name === service.id);
      if (!provider || !provider.integrated) return { readings: [], detail: 'Adaptador de busca indisponível.' };
      const source = { source: 'internal' as const, evidence: 'Contador persistido de tentativas do FREE SEARCH HUB' };
      const configured = provider.configured && provider.enabled;
      const counted = configured ? (['daily', 'monthly'] as const).flatMap(window => {
        const period = provider.quota[window];
        return period ? [reading(now, 'hub-attempts', 'Tentativas pelo Hub', 'tentativas', source,
          { used: period.used, limit: period.limit ?? undefined, remaining: period.remaining, resetAt: period.resetAt.toISOString(),
            window: window === 'daily' ? 'day' : 'month' })] : [];
      }) : [];
      const id = service.id as AccountProvider;
      const unit = Object.hasOwn(accountUnits, id) ? accountUnits[id] : undefined;
      let account;
      let throughBinding = false;
      const extra = id === 'scrapingbee' ? credentials.usageScrapingbee : id === 'searchapi' ? credentials.usageSearchapi : undefined;
      let detail = configured ? 'Uso medido no Hub. Saldo oficial indisponível para esta modalidade.'
        : 'Provedor de busca desabilitado ou sem configuração.';
      const useBinding = telemetry && (id === 'scrapingbee' || id === 'searchapi');
      if (unit && (provider.canReadAccount || extra || useBinding)) {
        try {
          if (useBinding && telemetry) {
            try {
              const response = await telemetry.fetch(new Request('https://usage.internal/account/' + id));
              if (response.ok) {
                account = await response.json() as Awaited<ReturnType<typeof readAccountUsage>>;
                throughBinding = true;
              } else if (!provider.canReadAccount && !extra && response.status !== 404) throw new Error('HTTP ' + response.status);
            } catch (error) {
              if (!provider.canReadAccount && !extra) throw error;
            }
          }
          if (!account && provider.canReadAccount) account = await hub.readProviderAccount(id, 5000);
          else if (!account && extra) account = await readAccountUsage(id, extra, 5000);
          if (account) detail = 'Saldo oficial confirmado em endpoint de conta.';
        } catch {
          detail = configured ? 'Tentativas do Hub disponíveis. A leitura do saldo oficial falhou.' : 'A leitura do saldo oficial falhou.';
        }
      }
      const reset = account?.resetAt && /T.+(Z|[+-]\d{2}:\d{2})$/.test(account.resetAt) ? Date.parse(account.resetAt) : NaN;
      const official = unit && account ? [reading(now, 'account-quota', 'Cota externa da conta', unit,
        { source: 'official', evidence: provider.documentation + ' · endpoint de saldo' + (throughBinding ? ' via Worker privado' : '') },
        { used: account.used, remaining: account.remaining, limit: account.limit && account.limit > 0 ? account.limit : undefined,
          resetAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
          window: id === 'firecrawl' ? 'month' : id === 'socialcrawl' ? 'nonrenewing' : 'unknown',
          kind: account.used == null ? 'balance' : 'counter',
        })] : [];
      return { readings: [...counted, ...official], detail,
        plan: account?.plan, billing: account?.freePlan && ['firecrawl', 'tavily'].includes(id) ? 'recurring-credit' : undefined };
    },
  };
  adapters['hub-projects'] = {
    label: 'Contadores persistidos por chave', partial: true,
    async collect({ projects, now }) {
      const readings = (await Promise.all(projects.map(async project => {
        const account = await projectQuota(project);
        if (!account) return [];
        return [reading(now, 'searches', 'Pesquisas reservadas pela chave', 'requisições',
          { source: 'internal', evidence: 'Contador diário de reservas do consumidor do FREE SEARCH HUB' },
          { ...account, project: project.id, window: 'day' })];
      }))).flat();
      return { readings, detail: 'Cota individual de projetos credenciados. O saldo considera também o teto compartilhado do Hub.' };
    },
  };
  adapters['hub-runtime'] = {
    label: 'Agendamento do Hub', partial: true,
    async collect({ now }) {
      return { readings: [reading(now, 'scheduler-active', 'Ciclo do agendador do Hub', 'estado',
        { source: 'internal', evidence: cloud ? 'Cron Trigger do Worker do Hub' : 'Agendador no processo Node' },
        { project: hubId, used: 1, kind: 'gauge', window: 'point' })],
      detail: 'Batimento do coletor. A contagem total de execuções da conta depende de Analytics.' };
    },
  };
  const monitor = new UsageMonitor(hub.storageBackend(), adapters, { projects: initialUsageProjects, services }, Date.now, notifier);
  await monitor.initialize();
  return monitor;
}
