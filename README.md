

> Motor de busca que orquestra múltiplos provedores com fallback automático, circuit breaker e controle de cotas.
<img width="1440" height="1000" alt="free-search-hub" src="https://github.com/user-attachments/assets/35433789-4516-46c1-81cf-b8ae25876c0d" />


## Instalação

**Requisitos:** Node.js ≥ 20, npm ≥ 10

### GitBash

```bash
git clone https://github.com/alfredo1995/free-seach-hub
cd free-seach-hub
npm install
cp .env.example .env   # Edite .env com suas API keys
npm run build          # Produção
npm start
```

### PowerShell

```powershell
cd "$env:USERPROFILE\Documents\free-seach-hub"
npm.cmd install
npm.cmd run dev
```

Abra http://localhost:3000 no navegador.

A implantação compartilhada está no [painel Cloudflare](https://free-search-hub.alfredogomes1995.workers.dev) e na [API de pesquisa](https://free-search-hub.alfredogomes1995.workers.dev/api/search). Consulte o [guia de operação](./OPERACAO.md) e a [validação mais recente](./PROJECT_STATUS.md).

O [Usage Monitor](./USAGE_MONITOR.md) centraliza cotas, consumo, renovações, alertas e custos registrados por serviço ou projeto. O [Consumo Global](https://free-search-hub.alfredogomes1995.workers.dev/admin#usage-overview) está no painel administrativo.


> **Node.js 26+:** `better-sqlite3` requer compilação nativa. O sistema detecta isso e usa JSON file storage automaticamente, sem perda de funcionalidade.
>
> 
### Serviço HTTP e hospedagem

`POST /api/search` aceita uma chave de consumo no cabeçalho `Authorization: Bearer …`. Sem provedor explícito, a rota usa a categoria solicitada em `options.category` (`search`, `scraping`, `crawling` ou `discovery`). Uma consulta com `options.sourceUrls` usa descoberta por padrão. A ordem efetiva considera a prioridade configurada, os resultados úteis, a latência, as falhas e a franquia restante. A execução filtra provedores pelo custo verificado, disponibilidade, cooldown e circuit breaker. O painel mostra o plano atual e registra as tentativas da busca.

O modo HTTP consulta os perfis públicos de Context.dev, Exa, Parallel e You.com, além de DuckDuckGo, RSS, Atom, Sitemap e Hacker News. LangSearch usa a chave existente no plano Free, com uma cota local de até 33 chamadas diárias. Firecrawl, Tavily e SocialCrawl verificam a franquia externa antes de uma busca autenticada. O SocialCrawl exige saldo, recarga desativada e ausência de cartão. O painel mostra as unidades informadas pelo provedor e as tentativas contadas pelo Hub. [Política dos provedores](./PROVIDERS.md)

No Cloudflare, Workers serve os arquivos estáticos e encaminha a API para um Durable Object com SQLite. O objeto coordena cotas, histórico, cache, configuração e descoberta. Um Cron Trigger verifica projetos vencidos a cada minuto. Os handlers da API são compartilhados com o servidor Fastify local. O plano Free inclui 100 mil requisições diárias de Worker, 5 milhões de leituras e 100 mil gravações diárias de linhas de Durable Object, com limites compartilhados pela conta. [Limites do Workers](https://developers.cloudflare.com/workers/platform/limits/) · [Cobrança de Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/)

```powershell
npm.cmd run cloud -- whoami
npm.cmd run cloud -- deploy --dry-run
npm.cmd run cloud -- deploy
```

Para uma primeira implantação com base local, envie as configurações necessárias como segredos do Worker e inclua uma chave aleatória descartável em `FSH_IMPORT_KEY` usando `npm run cloud -- deploy --secrets-file <arquivo-privado>`. A API aguarda a importação enquanto essa chave estiver definida e a base estiver vazia. Defina `FSH_WORKER_URL` e `FSH_IMPORT_KEY` no ambiente e execute `npm run cloud:import -- data/free-search-hub.json`. A importação é transacional e aceita a base JSON somente durante a inicialização dessa instância. Compare contagens, verifique o agendamento e remova a chave temporária pelo gerenciador de segredos. O arquivo local pode ser mantido como cópia privada.

Para executar em um host Node próprio, mantenha uma instância contínua com armazenamento persistente e proxy HTTPS. Defina `NODE_ENV=production` e use `DATABASE_URL=json:/caminho/da/base.json` ou `sqlite:/caminho/da/base.db`. O temporizador local consulta projetos vencidos a cada 15 segundos. Em produção, entre no painel com a chave administrativa.

## O que é

**Free Search Hub** é uma biblioteca TypeScript e serviço HTTP que permite a aplicações externas pesquisar na web por meio de múltiplos provedores simultaneamente. É desacoplado de qualquer consumidor específico e pode ser usado como:

| Modo | Como usar |
|------|-----------|
| **Pacote npm** | `import { createSearchEngine } from 'free-search-hub'` |
| **Serviço HTTP** | API REST via Fastify (`npm run dev` / `npm start`) |
| **CLI standalone** | `node dist/cli.js` |

O Discovery Engine de `SENHA FREEROLL POKER` também consome a biblioteca. Os consumidores HTTP usam uma chave própria e compartilham os provedores, o cache e o fallback do Hub. O estado de ativação dos dois consumidores consta no [relatório operacional](./PROJECT_STATUS.md).

---

## Provedores

O Hub tem **26 adaptadores** de pesquisa web, scraping, crawling e descoberta. O catálogo também mostra a entrada APISH, que aguarda um adaptador. O painel usa as tentativas persistidas, a disponibilidade observada, as cotas locais e os saldos externos disponíveis. [Catálogo de provedores](./PROVIDERS.md)

RSS, Atom e Sitemap são acionados por fonte. Uma pesquisa web automática usa os provedores elegíveis para o tipo de consulta.

O Discovery Engine alterna consultas definidas e geradas por projeto. A cada ciclo agendado, executa até uma consulta web e uma semente, verifica a disponibilidade das URLs candidatas e revalida fontes existentes quando vencidas. Projetos com geração automática também podem incorporar feeds e sitemaps anunciados nas páginas descobertas. `consumerId` vincula os resultados do projeto às métricas da chave desse consumidor. `searchProvider` permite selecionar um índice especializado como `hackernews`. O dashboard usa o horário de Brasília e apresenta a produtividade diária, semanal e mensal a partir do histórico persistido.

A rota administrativa `POST /api/admin/consumers/:id/validation-key` emite uma chave individual com validade de 15 minutos para testar os clientes de pesquisa e métricas. A chave de operação do consumidor continua válida durante o teste.

Em [Entrar no Hub](https://free-search-hub.alfredogomes1995.workers.dev/login), use **Criar conta** para cadastrar um projeto, configurar descoberta e emitir sua chave de API. O painel administrativo também cadastra, renomeia, pausa, reativa, define cotas e exclui consumidores. [Operação e exemplos da API](./OPERACAO.md)

O Discovery Engine classifica fontes de 0 a 100 com evidências de relevância, disponibilidade, conteúdo, estabilidade, atividade e feedback. Projetos podem ajustar os pesos, o score mínimo e o monitoramento adaptativo. O feedback exige um resultado entregue à mesma chave e influencia a descoberta daquele projeto. Os agregados de pesquisas preservam até 400 dias, mesmo quando o histórico detalhado atinge 5.000 entradas.

### Detalhes dos provedores com chave

| Provedor | Base URL | Autenticação |
|----------|----------|--------------|
| Brave Search | `https://api.search.brave.com/res/v1` | Header `X-Subscription-Token` |
| Tavily | `https://api.tavily.com` | `Authorization: Bearer` |
| Exa AI | `https://api.exa.ai` | Header `x-api-key` |
| Jina AI | `https://s.jina.ai` | `Authorization: Bearer` (opcional) |
| ScraperAPI | `https://api.scraperapi.com` | Query `api_key` (Google SERP estruturado) |
| ScrapingBee | `https://app.scrapingbee.com/api/v1` | `Authorization: Bearer` (Google SERP) |
| Zenrows | `https://api.zenrows.com/v1` | Query `apikey` (fetch + extract do Google) |
| Apify | `https://api.apify.com` | `Authorization: Bearer` + actor (ver abaixo) |
| Zyte Search | `https://api.zyte.com` | HTTP Basic (`<apiKey>:`) |
| Firecrawl | `https://api.firecrawl.dev` | `Authorization: Bearer` (opcional) |
| Context.dev | `https://api.context.dev` | `Authorization: Bearer` (opcional) |
| Linkup | `https://api.linkup.so` | `Authorization: Bearer` |
| SearchAPI.io | `https://www.searchapi.io` | Query `api_key` |
| Serper | `https://google.serper.dev` | Header `X-API-KEY` |
| You.com | `https://ydc-index.io` | Header `X-API-Key` |
| Parallel | `https://api.parallel.ai` | Header `x-api-key` |
| Crawl4AI | `https://api.crawl4ai.com` | `Authorization: Bearer` |

Sem chave: **DuckDuckGo** (`https://html.duckduckgo.com`, scraping HTML) e **RSS/Atom/Sitemap** (use `options.sourceUrls` ou `options.includeDomains`).

#### Apify (configuração específica)

O Apify não tem um endpoint de busca próprio: o adapter executa um *actor* de busca já publicado e normaliza os itens do dataset retornado. Configure o actor desejado:

```env
APIFY_API_TOKEN=<seu-token>
APIFY_ACTOR_ID=<username>/<actor-de-busca>   # ex.: o slug de um actor de Google/web search da Apify Store
# Opcional: objeto JSON mesclado ao input do actor (query, maxResults etc. são preenchidos automaticamente)
APIFY_ACTOR_INPUT={"countryCode":"us"}
```

> O `APIFY_ACTOR_ID` é o slug/ID do **actor**, não o ID da sua conta Apify. Sem actor configurado, `validateConfig()` reprova o provedor e ele é ignorado no fallback.

### Validação real dos provedores

Consulte o [resultado individual](./PROJECT_STATUS.md). A suíte de integração exige links reais e valida buscas em dois idiomas sem enviar credenciais a endpoints de pesquisa com custo não verificado.

---

## Arquitetura

### Stack

| Camada | Tecnologia |
|--------|------------|
| Runtime | Node.js ≥ 20, TypeScript 5, ES2022 |
| Servidor HTTP | Fastify 4 + `@fastify/cors`, `@fastify/helmet`, `@fastify/rate-limit` |
| Validação de config | Zod |
| HTTP client | Axios |
| Feed parsing | `rss-parser`, `xml2js`, `cheerio` |
| Throttling | Bottleneck |
| Persistência | `better-sqlite3` (padrão) + JSON file storage (fallback automático) |
| Logs | Pino com redação de credenciais |
| Testes | Vitest + MSW |

### Estrutura de pastas

```
src/
├── core/
│   ├── search-engine.ts      # Orquestrador principal — entrypoint público
│   ├── provider-manager.ts   # Registro, fallback e circuit breaker
│   ├── circuit-breaker.ts    # Máquina de estados CLOSED → OPEN → HALF_OPEN
│   ├── quota-manager.ts      # Controle de cotas mensal e diário por provedor
│   └── result-processor.ts  # Normalização com scoring e deduplicação por URL
├── providers/
│   ├── factory.ts            # Fábrica de provedores
│   └── types.ts              # Interfaces SearchProvider e ProviderAdapter
├── adapters/
│   ├── base-adapter.ts          # Classe base com retry, timeout e error handling
│   ├── search-api-adapter.ts    # Base comum para APIs REST de busca
│   ├── brave-adapter.ts
│   ├── tavily-adapter.ts
│   ├── exa-adapter.ts
│   ├── jina-adapter.ts
│   ├── scraperapi-adapter.ts
│   ├── scrapingbee-adapter.ts
│   ├── zenrows-adapter.ts
│   ├── apify-adapter.ts
│   ├── zyte-adapter.ts
│   ├── firecrawl-adapter.ts
│   ├── contextdev-adapter.ts
│   ├── linkup-adapter.ts
│   ├── searchapi-adapter.ts
│   ├── serper-adapter.ts
│   ├── youcom-adapter.ts
│   ├── parallel-adapter.ts
│   ├── crawl4ai-adapter.ts
│   ├── duckduckgo-adapter.ts
│   ├── rss-adapter.ts
│   ├── atom-adapter.ts
│   └── sitemap-adapter.ts
├── api/
│   └── server.ts             # Servidor Fastify com todos os endpoints
├── config/
│   └── index.ts              # ConfigurationManager com validação Zod
├── storage/
│   ├── index.ts              # SQLiteStorageManager + factory com fallback
│   └── json-storage.ts       # JsonStorageManager
├── types/
│   └── index.ts              # Todos os tipos públicos
└── utils/
    ├── logger.ts             # Pino com redação de credenciais
    └── ssrf-protection.ts    # Validação de URLs — bloqueia IPs privados e cloud metadata
```

### Fluxo de uma busca

```
engine.search(query)
  │
  ├── Verifica cache (SHA-256 dos campos semânticos da query)
  │   └── Hit → retorna imediatamente com fromCache: true
  │
  ├── Seleciona provedores pelo FALLBACK_ORDER ou prioridade configurada
  │
  └── Para cada provedor na ordem:
       ├── Pula se circuit breaker OPEN
       ├── Pula se cota esgotada
       ├── Executa provider.search() via circuit breaker
       │   ├── Sucesso → normalize → deduplicate → incrementa cota
       │   └── Falha → tenta próximo provedor (se retryable)
       └── Retorna SearchResponse consolidado
```

### Circuit breaker

```
CLOSED ──(N falhas)──► OPEN ──(resetTimeout)──► HALF_OPEN
  ▲                                                  │
  └────────────────(sucesso)─────────────────────────┘
```

Configurável via `CIRCUIT_BREAKER_THRESHOLD` e `CIRCUIT_BREAKER_RESET_TIMEOUT`.

---

## Configuração

Todas as variáveis estão documentadas em `.env.example`. As essenciais:

```env
# Servidor
HOST=127.0.0.1
PORT=3000
NODE_ENV=development
LOG_LEVEL=info

# API Keys dos provedores
BRAVE_API_KEY=
TAVILY_API_KEY=
EXA_API_KEY=
JINA_API_KEY=
SCRAPERAPI_API_KEY=
SCRAPINGBEE_API_KEY=
ZENROWS_API_KEY=
APIFY_ACTOR_ID=
APIFY_API_TOKEN=
# APIFY_ACTOR_INPUT={"countryCode":"us"}
ZYTE_API_KEY=
FIRECRAWL_API_KEY=
CONTEXTDEV_API_KEY=
LINKUP_API_KEY=
SEARCHAPI_API_KEY=
SERPER_API_KEY=
YOUCOM_API_KEY=
PARALLEL_API_KEY=
CRAWL4AI_API_KEY=

# Habilitar/desabilitar provedores individualmente
BRAVE_ENABLED=true
TAVILY_ENABLED=true
EXA_ENABLED=true
JINA_ENABLED=true
SCRAPERAPI_ENABLED=true
SCRAPINGBEE_ENABLED=true
ZENROWS_ENABLED=true
APIFY_ENABLED=true
ZYTE_ENABLED=true
FIRECRAWL_ENABLED=true
CONTEXTDEV_ENABLED=true
LINKUP_ENABLED=true
SEARCHAPI_ENABLED=true
SERPER_ENABLED=true
YOUCOM_ENABLED=true
PARALLEL_ENABLED=true
CRAWL4AI_ENABLED=true
DUCKDUCKGO_ENABLED=true
RSS_ENABLED=true
ATOM_ENABLED=true
SITEMAP_ENABLED=true

# Ordem de fallback (esquerda = maior prioridade)
FALLBACK_ORDER=brave,tavily,exa,jina,scraperapi,scrapingbee,zenrows,apify,zyte,firecrawl,contextdev,linkup,searchapi,serper,youcom,parallel,crawl4ai,duckduckgo,rss,atom,sitemap

# Circuit breaker
CIRCUIT_BREAKER_THRESHOLD=5
CIRCUIT_BREAKER_RESET_TIMEOUT=30000

# Cache
CACHE_ENABLED=true
CACHE_TTL_SECONDS=300

# Banco de dados
DATABASE_URL=sqlite:./data/free-search-hub.db

# Autenticação (opcional)
API_KEY=
```

---

## Uso como serviço HTTP

```bash
npm run dev      # desenvolvimento (tsx watch)
npm run build && npm start  # produção
```

### Endpoints

| Método | Rota | Descrição |
|--------|------|-----------|
| `GET` | `/api/health` | Status geral do serviço |
| `POST` | `/api/search` | Executar busca |
| `GET` | `/api/providers` | Status de todos os provedores |
| `GET` | `/api/providers/status` | Status detalhado |
| `GET` | `/api/providers/quotas` | Uso de cotas |
| `GET` | `/api/metrics` | Métricas de execução |
| `GET` | `/api/admin/consumers` | Lista administrativa de consumidores |
| `POST` | `/api/admin/consumers` | Registra consumidor e entrega sua chave uma vez |
| `GET` | `/api/admin/fallback?category=search` | Prioridade e ordem efetiva por categoria |
| `POST` | `/api/providers/:name/enable` | Habilitar provedor |
| `POST` | `/api/providers/:name/disable` | Desabilitar provedor |

### Exemplo de busca

```bash
curl -X POST http://localhost:3000/api/search \
  -H "Authorization: Bearer $HUB_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "typescript clean architecture",
    "options": {
      "maxResults": 10,
      "language": "en",
      "recencyDays": 30
    }
  }'
```

### Autenticação

Use a chave de consumo exibida em Configurações ou definida como `API_KEY`. Operações administrativas exigem `ADMIN_API_KEY`. O Hub gera as chaves que estiverem ausentes quando o servidor inicia.

Para integrar um aplicativo, envie `{"id":"meu-app","label":"Meu app"}` ao cadastro administrativo e armazene o `apiKey` retornado como segredo do aplicativo. A chave individual autoriza `POST /api/search` e `GET /api/metrics` para o próprio consumidor. O Hub persiste apenas o hash da chave individual. Use o painel para consultar o cadastro e o histórico de buscas atribuído ao consumidor.

```bash
curl -H "Authorization: Bearer YOUR_API_KEY" \
     -X POST http://localhost:3000/api/search ...
```

Rate limit padrão: 100 req/min por IP. CORS configurável via `ALLOWED_ORIGINS`.

---

## Uso como biblioteca

### Instalação

```bash
# Pacote local
npm install /caminho/para/free-seach-hub

# Quando publicado no npm
npm install free-search-hub
```

### API básica

```typescript
import { createSearchEngine } from 'free-search-hub';

const engine = await createSearchEngine();

const { results, provider, tookMs, fromCache } = await engine.search({
  query: 'vagas de emprego nodejs',
  options: { maxResults: 20, recencyDays: 7 },
});

for (const result of results) {
  console.log(result.title, result.url);
}

await engine.shutdown();
```

### Configuração explícita

```typescript
const engine = await createSearchEngine({
  providers: {
    brave: {
      name: 'brave',
      enabled: true,
      apiKey: process.env.BRAVE_API_KEY,
      priority: 1,
      timeoutMs: 10000,
      maxRetries: 2,
      monthlyQuota: Number(process.env.BRAVE_MONTHLY_QUOTA) || undefined,
    },
    duckduckgo: {
      name: 'duckduckgo',
      enabled: true,
      priority: 2,
      timeoutMs: 15000,
      maxRetries: 1,
    },
  },
  fallback: {
    providers: ['brave', 'duckduckgo'],
    maxFallbacks: 3,
    cooldownMs: 5000,
    respectRetryAfter: true,
  },
});
```

### Configuração parcial

`createSearchEngine(config)` aceita `Partial<AppConfig>`. Seções como `server`, `fallback`, `circuitBreaker`, `cache` e `metrics` são **mescladas** sobre os defaults das variáveis de ambiente. O campo `providers`, quando informado, **substitui** todo o mapa de provedores.

```typescript
const engine = await createSearchEngine({
  server: { logLevel: 'warn' },
  cache: { ttlSeconds: 600 },
  providers: {
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1 },
  },
});
```

### Componentes individuais

```typescript
import {
  CircuitBreaker,
  ResultNormalizer,
  DeduplicationEngine,
  ProviderFactory,
  JsonStorageManager,
} from 'free-search-hub';

// Circuit breaker standalone
const cb = new CircuitBreaker('my-service', {
  threshold: 5,
  timeoutMs: 60000,
  resetTimeoutMs: 30000,
});

const result = await cb.execute(() => fetchSomeData());

// Normalização e deduplicação
const normalizer = new ResultNormalizer();
const deduplicator = new DeduplicationEngine();

const normalized = normalizer.normalize(rawResults, 'my-provider', {
  recencyDays: 7,
  includeDomains: ['trusted.com'],
});
const final = deduplicator.deduplicate(normalized);

// Provider específico
const provider = ProviderFactory.createProvider('duckduckgo', {
  name: 'duckduckgo',
  enabled: true,
  priority: 1,
  timeoutMs: 10000,
  maxRetries: 2,
});

const response = await provider.search({ query: 'node.js tutorials' });
```

### Sub-path exports

```typescript
import type { SearchResult, SearchQuery, AppConfig } from 'free-search-hub/types';
import { SearchEngine, CircuitBreaker }              from 'free-search-hub/core';
import { ProviderFactory }                           from 'free-search-hub/providers';
import { BraveSearchProvider }                       from 'free-search-hub/adapters';
import { JsonStorageManager }                        from 'free-search-hub/storage';
import { ConfigurationManager, resolveAppConfig }   from 'free-search-hub/config';
import { createServer, startServer }                 from 'free-search-hub/api';
```

### Servidor HTTP embutido

```typescript
import { createServer } from 'free-search-hub/api';

const server = await createServer({
  server: { port: 3100, apiKey: process.env.HUB_API_KEY },
  providers: {
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1 },
  },
});

await server.listen({ port: 3100, host: '127.0.0.1' });
```

---

## Cache

O cache reduz chamadas externas sem comprometer a relevância dos resultados.

- **Chave** calculada a partir da consulta, filtros e quantidade de resultados. Seleção individual e `bypassCache: true` desativam o cache para a chamada.
- **TTL:** configurável via `CACHE_TTL_SECONDS` (padrão: 300 s).
- **Habilitar/desabilitar:** `CACHE_ENABLED=true/false`.

```typescript
// Invalidar uma query específica
await engine.invalidateCacheKey({ query: 'my query', options: { ... } });

// Limpar todo o cache
const count = await engine.clearCache();
```

| Situação | `fromCache` | Provedor chamado |
|----------|:-----------:|:----------------:|
| Primeira busca | `false` | Sim |
| Mesma query (dentro do TTL) | `true` | Não |
| Após invalidação | `false` | Sim |
| Cache desabilitado | `false` | Sempre |
| Falha de escrita no cache | `false` | Sim (não-fatal) |

---

## Exemplos de integração

### SENHA FREEROLL POKER

```typescript
import { createSearchEngine } from 'free-search-hub';

const engine = await createSearchEngine({
  providers: {
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1, timeoutMs: 10000, maxRetries: 2 },
    jina:       { name: 'jina',       enabled: true, priority: 2, timeoutMs: 10000, maxRetries: 1 },
  },
  cache: { enabled: true, ttlSeconds: 600 },
});

export async function buscarFreerollSenha(termo: string) {
  const { results } = await engine.search({
    query: termo,
    options: { maxResults: 10, recencyDays: 30, language: 'pt-BR' },
  });
  return results.map(r => ({ titulo: r.title, url: r.url, fonte: r.provider }));
}
```

### JOB AGENT AI

```typescript
import { createSearchEngine } from 'free-search-hub';

const engine = await createSearchEngine({
  providers: {
    tavily:     { name: 'tavily',     enabled: true, priority: 1, apiKey: process.env.TAVILY_API_KEY },
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 2 },
  },
  fallback: { providers: ['tavily', 'duckduckgo'], maxFallbacks: 2, cooldownMs: 5000, respectRetryAfter: true },
});

const { results, provider } = await engine.search({
  query: 'software engineer remote',
  options: {
    maxResults: 20,
    recencyDays: 7,
    includeDomains: ['linkedin.com', 'indeed.com', 'wellfound.com'],
  },
});
```

---

## Adicionando um provedor

1. Crie `src/adapters/meuprovedor-adapter.ts` estendendo `BaseProviderAdapter`:

```typescript
import { BaseProviderAdapter } from './base-adapter';
import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';

export class MeuProvedorAdapter extends BaseProviderAdapter {
  readonly displayName = 'Meu Provedor';
  readonly requiresApiKey = true;
  readonly freeTierLimits = { monthly: 500, daily: 20 };

  constructor() {
    super('meuprovedor', 'https://api.meuprovedor.com');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> { /* ... */ }
  override normalizeResults(rawResults: unknown[]): SearchResult[] { /* ... */ }
  override validateResult(result: SearchResult): boolean { return !!result.url && !!result.title; }
  override async healthCheck(_config: ProviderConfig): Promise<ProviderHealthStatus> { /* ... */ }
  override async getQuotaStatus(_config: ProviderConfig): Promise<ProviderQuotaStatus> { /* ... */ }
}
```

2. Registre no `src/providers/factory.ts`:

```typescript
static {
  this.adapters.set('meuprovedor', new MeuProvedorAdapter());
}
```

3. Exporte em `src/adapters/index.ts` e adicione as variáveis de ambiente no `.env.example`.

---

## Testes

```bash
npm test                   # unitários (sem rede)
npm run test:coverage      # com cobertura
npm run test:integration   # integração (chamadas reais)
npm run test:watch         # watch mode
```

Suítes unitárias cobrindo (**221 testes** em 14 arquivos):

- Circuit breaker — todos os estados e transições
- Result normalizer — scoring, boosts, edge cases, URLs malformadas
- Deduplication engine
- SSRF protection — todos os ranges de IP privado e metadata cloud
- Provider manager — fallback, circuit breaker, quota, enable/disable
- Storage JSON — get/set/cache/metrics/health/persistência/concorrência
- Quota manager — mensal, diário, reset
- Provider factory — 21 provedores, `validateConfig`, `freeTierLimits`
- Search engine — inicialização, busca, fallback, health
- Cache — hit, miss, normalização, TTL, invalidação, write failure
- E2E — cenários com múltiplos provedores
- Regressão DuckDuckGo — parser sem triplicação, deduplicação por destino real

**Testes de integração sem credenciais** (executados automaticamente): Jina AI, DuckDuckGo, RSS, Atom, Sitemap.

**Testes de integração com credenciais** (pulados automaticamente sem elas): Brave, Tavily, Exa, Jina com key. Os demais provedores foram validados por smoke real com chaves em `.env` (ver [Validação real dos provedores](#provedores) acima); chaves nunca devem ser commitadas.

```bash
# Com credenciais reais
BRAVE_API_KEY=xxx TAVILY_API_KEY=yyy npm run test:integration
```

---

## Segurança

| Área | Medida |
|------|--------|
| Credenciais | Apenas via variáveis de ambiente, nunca no código |
| Logs | Pino redige `apiKey`, `authorization`, `token`, `password`, `secret`, `cookie` |
| API | Rate limit 100 req/min por IP, Helmet (security headers), Bearer token opcional |
| SSRF | Bloqueia IPs privados (10.x, 172.16.x, 192.168.x, 127.x, 169.254.x) e endpoints de metadata cloud em adapters RSS/Atom/Sitemap |
| Input | Query limitada a 500 caracteres, `maxResults` entre 1 e 50 |

---

## Build e distribuição

```bash
npm run build        # compila TypeScript + resolve path aliases
npm run typecheck    # verifica tipos sem compilar
npm run lint         # ESLint
npm run test:pack    # verifica conteúdo do pacote (dry-run)
npm publish          # requer autenticação npm
```

---

## Limitações

1. **DuckDuckGo** — scraping HTML não oficial; pode quebrar com mudanças de layout ou ser bloqueado por bot detection.
2. **RSS, Atom e Sitemap** aceitam URLs específicas em `options.sourceUrls` e mantêm o suporte a `options.includeDomains`.
3. **better-sqlite3 no Node 26+** — requer compilação nativa. JSON storage é usado automaticamente como fallback.
4. **JSON storage em múltiplas instâncias** — não é thread-safe para múltiplos processos no mesmo arquivo. Use SQLite ou Redis em ambientes multi-instância.
5. **Cache por instância** — sem Redis compartilhado, múltiplas instâncias têm caches independentes.
6. **Jina AI** — pode retornar 401 sem API key em alguns ambientes/regiões.
7. **Cotas** combinam contadores locais de tentativas e saldos remotos quando a API da conta disponibiliza essa informação.
8. **Custo zero** é aplicado pelo servidor HTTP. Na biblioteca, habilite `server.zeroCostOnly: true` para aplicar a mesma política.
9. **SERP via scraping (ScraperAPI, ScrapingBee, Zenrows, Zyte, SearchAPI)** — alguns resultados retornam a URL de redirect do Google (`google.com/goto?url=...`) em vez do destino final, como no próprio SERP; os demais provedores retornam o destino direto.
10. **Apify** — requer um actor de busca configurado (`APIFY_ACTOR_ID`); sem actor válido o provedor é ignorado (404).

---

## Licença

MIT
