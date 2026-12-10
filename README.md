# Free Search Hub

> Motor de busca unificado — orquestra múltiplos provedores com fallback automático, circuit breaker e controle de cotas.

<img width="1430" height="566" alt="Free Search Hub dashboard" src="https://github.com/user-attachments/assets/73a3714b-23ad-438e-bf5c-b6963e9e8f92" />

---

## Sumário

- [O que é](#o-que-é)
- [Provedores](#provedores)
- [Arquitetura](#arquitetura)
- [Instalação](#instalação)
- [Configuração](#configuração)
- [Uso como serviço HTTP](#uso-como-serviço-http)
- [Uso como biblioteca](#uso-como-biblioteca)
- [Cache](#cache)
- [Testes](#testes)
- [Segurança](#segurança)
- [Limitações](#limitações)

---

## O que é

**Free Search Hub** é uma biblioteca TypeScript e serviço HTTP que permite a aplicações externas pesquisar na web por meio de múltiplos provedores simultaneamente. É desacoplado de qualquer consumidor específico e pode ser usado como:

| Modo | Como usar |
|------|-----------|
| **Pacote npm** | `import { createSearchEngine } from 'free-search-hub'` |
| **Serviço HTTP** | API REST via Fastify (`npm run dev` / `npm start`) |
| **CLI standalone** | `node dist/cli.js` |

Consumidores ativos: `SENHA FREEROLL POKER`, `JOB AGENT AI`.

---

## Provedores

O Hub registra **21 provedores**: 17 APIs de busca que usam chave (algumas opcionais), o DuckDuckGo (scraping, sem chave) e 3 provedores de descoberta por feed/XML (RSS, Atom, Sitemap, sem chave). Todos implementam a mesma interface `SearchProvider` e participam do fallback, circuit breaker, cotas e cache — basta habilitar os que você tem chave e ajustar `FALLBACK_ORDER`.

| Provedor | Requer chave | Limite gratuito | Implementação | Variável da chave |
|----------|:------------:|-----------------|---------------|-------------------|
| Brave Search | ✅ | 2.000 req/mês | API REST oficial | `BRAVE_API_KEY` |
| Tavily | ✅ | 1.000 req/mês | API REST oficial | `TAVILY_API_KEY` |
| Exa AI | ✅ | 1.000 req/mês | API REST oficial | `EXA_API_KEY` |
| Jina AI | Opcional | ~10.000 req/mês sem chave | API REST oficial | `JINA_API_KEY` |
| ScraperAPI | ✅ | Trial/créditos | Google SERP estruturado | `SCRAPERAPI_API_KEY` |
| ScrapingBee | ✅ | Trial/créditos | Google SERP | `SCRAPINGBEE_API_KEY` |
| Zenrows | ✅ | Trial/créditos | Fetch + extract | `ZENROWS_API_KEY` |
| Apify | ✅ + `actorId` | Créditos Apify | Actor platform | `APIFY_API_TOKEN` (+ `APIFY_ACTOR_ID`) |
| Zyte Search | ✅ | Trial/créditos | SERP estruturado | `ZYTE_API_KEY` |
| Firecrawl | ✅ | Trial/créditos | Search + scrape | `FIRECRAWL_API_KEY` |
| Context.dev | Opcional | Keyless básico | Search API | `CONTEXTDEV_API_KEY` |
| Linkup | ✅ | Trial/créditos | Search API | `LINKUP_API_KEY` |
| SearchAPI.io | ✅ | Trial/créditos | Google SERP | `SEARCHAPI_API_KEY` |
| Serper | ✅ | Trial/créditos | Google SERP | `SERPER_API_KEY` |
| You.com | ✅ | Trial/créditos | Search API | `YOUCOM_API_KEY` |
| Parallel | ✅ | Trial/créditos | Search API | `PARALLEL_API_KEY` |
| Crawl4AI | ✅ | Créditos/trial | Search toolkit | `CRAWL4AI_API_KEY` |
| DuckDuckGo | ❌ | Ilimitado* | HTML scraping | — |
| RSS | ❌ | Ilimitado | Feed parsing | — |
| Atom | ❌ | Ilimitado | Feed parsing | — |
| Sitemap XML | ❌ | Ilimitado | XML parsing | — |

> `*` DuckDuckGo não possui API oficial. O scraping pode quebrar sem aviso em mudanças de layout.
> RSS, Atom e Sitemap requerem `includeDomains` na query para especificar as fontes a consultar.
> Para provedores baseados em créditos, confirme os limites atuais nos sites oficiais.
> **Apify:** `APIFY_ACTOR_ID` deve ser o slug/ID de um *actor* de busca (ex.: `username/actor-name`), não o ID da sua conta Apify. O provedor executa esse actor via `run-sync-get-dataset-items` e normaliza os itens retornados; ajuste o input com `APIFY_ACTOR_INPUT`.

**Onde obter chaves gratuitas:** ver [`PROVIDERS.md`](./PROVIDERS.md) para links e detalhes por provedor.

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
| Firecrawl | `https://api.firecrawl.dev` | `Authorization: Bearer` |
| Context.dev | `https://api.context.dev` | `Authorization: Bearer` (opcional) |
| Linkup | `https://api.linkup.so` | `Authorization: Bearer` |
| SearchAPI.io | `https://www.searchapi.io` | Query `api_key` |
| Serper | `https://google.serper.dev` | Header `X-API-KEY` |
| You.com | `https://ydc-index.io` | Header `X-API-Key` |
| Parallel | `https://api.parallel.ai` | Header `x-api-key` |
| Crawl4AI | `https://api.crawl4ai.com` | `Authorization: Bearer` |

Sem chave: **DuckDuckGo** (`https://html.duckduckgo.com`, scraping HTML) e **RSS/Atom/Sitemap** (respeitam a proteção SSRF e só funcionam com `options.includeDomains`).

#### Apify (configuração específica)

O Apify não tem um endpoint de busca próprio: o adapter executa um *actor* de busca já publicado e normaliza os itens do dataset retornado. Configure o actor desejado:

```env
APIFY_API_TOKEN=<seu-token>
APIFY_ACTOR_ID=<username>/<actor-de-busca>   # ex.: o slug de um actor de Google/web search da Apify Store
# Opcional: objeto JSON mesclado ao input do actor (query, maxResults etc. são preenchidos automaticamente)
APIFY_ACTOR_INPUT={"countryCode":"us"}
```

> O `APIFY_ACTOR_ID` é o slug/ID do **actor**, não o ID da sua conta Apify. Sem actor configurado, `validateConfig()` reprova o provedor e ele é ignorado no fallback.

### Validação real dos provedores (smoke com chaves em `.env`)

Smoke executado contra as APIs reais (2026-12-10, query `typescript tutorials`, `maxResults=3`):

| Provedor | Resultado |
|----------|-----------|
| Tavily, Exa, Jina, Firecrawl, Context.dev, SearchAPI.io, Serper, You.com, Parallel, Crawl4AI, DuckDuckGo | ✅ resultados retornados |
| ScraperAPI, ScrapingBee, Zenrows, Zyte Search | ✅ resultados retornados (SERP do Google via proxy/scraping; alguns retornam URLs de redirect `google.com/goto?url=...` como no SERP) |
| Brave Search | ⚠️ HTTP 402 — saldo pré-pago insuficiente na conta (chave válida) |
| Linkup | ⚠️ HTTP 401 `UNAUTHORIZED` — chave não autorizada na conta atual |
| Apify | ⚠️ HTTP 404 — requer `APIFY_ACTOR_ID` de um actor de busca (o ID de usuário não é um actor) |

As chaves ficam **somente no `.env` local (gitignored)** — nunca no código-fonte. Copie `.env.example` para `.env` e preencha as suas.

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

> **Node.js 26+:** `better-sqlite3` requer compilação nativa. O sistema detecta isso e usa JSON file storage automaticamente, sem perda de funcionalidade.

---

## Configuração

Todas as variáveis estão documentadas em `.env.example`. As essenciais:

```env
# Servidor
HOST=0.0.0.0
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
| `POST` | `/api/providers/:name/enable` | Habilitar provedor |
| `POST` | `/api/providers/:name/disable` | Desabilitar provedor |

### Exemplo de busca

```bash
curl -X POST http://localhost:3000/api/search \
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

Configure `API_KEY` no `.env` para exigir um Bearer token:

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
      monthlyQuota: 2000,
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

- **Chave:** SHA-256 dos campos semânticos da query (`query`, `language`, `region`, `safeSearch`, `timeRange`, `includeDomains`, `excludeDomains`, `recencyDays`). O `maxResults` é excluído intencionalmente — queries com mesma intenção compartilham a mesma entrada.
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
2. **RSS / Atom / Sitemap** — requerem `options.includeDomains`; sem esse parâmetro retornam zero resultados.
3. **better-sqlite3 no Node 26+** — requer compilação nativa. JSON storage é usado automaticamente como fallback.
4. **JSON storage em múltiplas instâncias** — não é thread-safe para múltiplos processos no mesmo arquivo. Use SQLite ou Redis em ambientes multi-instância.
5. **Cache por instância** — sem Redis compartilhado, múltiplas instâncias têm caches independentes.
6. **Jina AI** — pode retornar 401 sem API key em alguns ambientes/regiões.
7. **Cotas** — os limites documentados são os publicados pelos provedores; confirme nos sites para valores atuais.
8. **Provedores baseados em créditos** — ScraperAPI, ScrapingBee, Zenrows, Apify, Zyte, Firecrawl, Linkup, SearchAPI, Serper, You.com, Parallel e Crawl4AI consomem créditos/trial conforme o plano; health checks e fallbacks podem gerar custo se executados em massa.
9. **SERP via scraping (ScraperAPI, ScrapingBee, Zenrows, Zyte, SearchAPI)** — alguns resultados retornam a URL de redirect do Google (`google.com/goto?url=...`) em vez do destino final, como no próprio SERP; os demais provedores retornam o destino direto.
10. **Apify** — requer um actor de busca configurado (`APIFY_ACTOR_ID`); sem actor válido o provedor é ignorado (404).

---

## Licença

MIT
