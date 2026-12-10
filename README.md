# FREE SEARCH HUB

<img width="1430" height="766" alt="image" src="https://github.com/user-attachments/assets/73a3714b-23ad-438e-bf5c-b6963e9e8f92" />

# FREE SEARCH HUB

Guia rápido de comandos para configurar e rodar o projeto localmente no Windows via PowerShell.

## Como rodar o projeto

1. **Abrir o PowerShell e acessar a pasta do projeto:**
   ```powershell
   cd "$env:USERPROFILE\Documents\free-seach-hub"
   ```

2. **Instalar as dependências** *(apenas na primeira execução)*:
   ```powershell
   npm.cmd install
   ```

3. **Iniciar o servidor de desenvolvimento:**
   ```powershell
   npm.cmd run dev
   ```

4. **Acessar no navegador:**
   Abra o endereço [http://localhost:3000](http://localhost:3000)

Infraestrutura independente e reutilizável de busca, com múltiplos provedores, fallback automático, normalização, deduplicação e resiliência integrada.

## O que é

O **FREE SEARCH HUB** é uma biblioteca TypeScript e serviço HTTP que permite a aplicações externas pesquisar na web através de múltiplos provedores simultaneamente. É desacoplado de qualquer consumidor específico e pode ser usado como:

- **Pacote npm** importado diretamente em projetos Node.js/TypeScript
- **Serviço HTTP** com API REST (Fastify)
- **Modo standalone** via CLI

Consumidores conhecidos: `SENHA FREEROLL POKER`, `JOB AGENT AI`.

## Funcionalidades

- **8 provedores de busca** com adaptadores isolados
- **Fallback automático** entre provedores em caso de falha
- **Circuit breaker** com estados CLOSED → OPEN → HALF_OPEN
- **Controle de cotas** por provedor (mensal e diário)
- **Normalização de resultados** com scoring e ordenação
- **Deduplicação** por URL normalizada
- **Descoberta de fontes** via RSS, Atom e Sitemaps XML
- **Proteção SSRF** nos adapters de feeds e sitemaps
- **Persistência** com SQLite (produção) + JSON file storage (fallback automático)
- **API HTTP** com rate limiting, CORS, helmet e autenticação por API key
- **Logs estruturados** via Pino com redação de credenciais

## Provedores

| Provedor | API Key | Limite Gratuito | Implementação |
|----------|---------|-----------------|---------------|
| **Brave Search** | Obrigatória | 2.000 req/mês | API oficial REST |
| **Tavily** | Obrigatória | 1.000 req/mês | API oficial REST |
| **Exa** | Obrigatória | 1.000 req/mês | API oficial REST |
| **Jina AI** | Opcional | 10.000 req/mês sem key | API oficial REST |
| **DuckDuckGo** | Não requer | Ilimitado* | HTML scraping |
| **RSS** | Não requer | Ilimitado | Feed parsing |
| **Atom** | Não requer | Ilimitado | Feed parsing |
| **Sitemap XML** | Não requer | Ilimitado | XML parsing |

> **Brave, Tavily, Exa**: Exigem cadastro e obtenção de chave de API gratuita nos sites dos provedores.  
> **Jina AI**: Funciona sem API key com rate limit reduzido; API key expande o limite.  
> **DuckDuckGo**: Não é API oficial. Faz scraping do HTML. Sujeito a quebrar sem aviso em caso de mudança no layout.  
> **RSS/Atom/Sitemap**: Requerem `includeDomains` na query para especificar as fontes a consultar.

### Onde obter API keys gratuitas

- Brave Search: https://brave.com/search/api/ (2.000 req/mês grátis)
- Tavily: https://tavily.com/ (1.000 pesquisas/mês grátis)
- Exa: https://exa.ai/ (1.000 req/mês grátis)
- Jina AI: https://jina.ai/ (usar sem key reduz o limite)

## Requisitos

```
Node.js >= 20.0.0
npm >= 10.0.0
```

> **Node.js 26+**: `better-sqlite3` não possui binários pré-compilados e requer compilador C++. O FREE SEARCH HUB detecta isso automaticamente e usa JSON file storage como fallback, mantendo toda a funcionalidade.

## Instalação

```bash
git clone https://github.com/alfredo1995/free-seach-hub
cd free-seach-hub
npm install
cp .env.example .env
# Edite .env com suas API keys
```

## Configuração

Todas as variáveis de ambiente estão documentadas em `.env.example`.

### Variáveis essenciais

```env
# Servidor
HOST=0.0.0.0
PORT=3000
NODE_ENV=development
LOG_LEVEL=info

# API Keys dos provedores (obtenha nos sites acima)
BRAVE_API_KEY=
TAVILY_API_KEY=
EXA_API_KEY=
JINA_API_KEY=

# Habilitar/desabilitar provedores
BRAVE_ENABLED=true
TAVILY_ENABLED=true
EXA_ENABLED=true
JINA_ENABLED=true
DUCKDUCKGO_ENABLED=true
RSS_ENABLED=true
ATOM_ENABLED=true
SITEMAP_ENABLED=true

# Ordem de fallback (primeiro = prioridade maior)
FALLBACK_ORDER=brave,tavily,exa,jina,duckduckgo

# Circuit breaker
CIRCUIT_BREAKER_THRESHOLD=5
CIRCUIT_BREAKER_RESET_TIMEOUT=30000

# Banco de dados
DATABASE_URL=sqlite:./data/free-search-hub.db
```

## Uso como serviço HTTP

```bash
# Desenvolvimento
npm run dev

# Produção
npm run build
npm start
```

### Endpoints

| Método | Endpoint | Descrição |
|--------|----------|-----------|
| `GET` | `/api/health` | Status geral do serviço |
| `POST` | `/api/search` | Realizar busca |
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

Configure `API_KEY` no `.env` para exigir autenticação:

```bash
curl -H "Authorization: Bearer YOUR_API_KEY" ...
```

## Uso como biblioteca

```bash
# Instalar como pacote local
npm install /path/to/free-seach-hub

# Ou instalar do npm (quando publicado)
# npm install free-search-hub
```

### API básica

```typescript
import { createSearchEngine } from 'free-search-hub';

const engine = await createSearchEngine();

const response = await engine.search({
  query: 'vagas de emprego nodejs',
  options: {
    maxResults: 20,
    recencyDays: 7,
  },
});

for (const result of response.results) {
  console.log(result.title, result.url);
}

await engine.shutdown();
```

### Configuração explícita

```typescript
import { createSearchEngine } from 'free-search-hub';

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

`createSearchEngine(config)` e `new SearchEngine(config)` aceitam `Partial<AppConfig>`:

- Seções como `server`, `fallback`, `circuitBreaker`, `cache`, `discovery`, `metrics`, `databaseUrl` e `quotaResetDay` são **mescladas** sobre os defaults carregados das variáveis de ambiente.
- `providers`, quando informado, **substitui** todo o mapa de provedores. Cada entrada é validada via schema e recebe defaults (`enabled`, `priority`, `timeoutMs`, `maxRetries`).
- Configurações inválidas lançam `Error` com os detalhes da validação.

```typescript
const engine = await createSearchEngine({
  server: { logLevel: 'warn' },           // demais campos do server usam defaults
  cache: { ttlSeconds: 600 },             // enabled continua true (default)
  providers: {
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1 },
  },
});
```

### Usando componentes individualmente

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

const result = await cb.execute(async () => {
  // chamada que pode falhar
  return await fetchSomeData();
});

// Normalização e deduplicação standalone
const normalizer = new ResultNormalizer();
const deduplicator = new DeduplicationEngine();

const normalized = normalizer.normalize(rawResults, 'my-provider', {
  recencyDays: 7,
  includeDomains: ['trusted.com'],
});

const final = deduplicator.deduplicate(normalized);

// Criar um provider específico
const provider = ProviderFactory.createProvider('duckduckgo', {
  name: 'duckduckgo',
  enabled: true,
  priority: 1,
  timeoutMs: 10000,
  maxRetries: 2,
});

const searchResponse = await provider.search({ query: 'node.js tutorials' });
```

### Sub-path exports

```typescript
import type { SearchResult, SearchQuery, AppConfig } from 'free-search-hub/types';
import { SearchEngine, CircuitBreaker } from 'free-search-hub/core';
import { ProviderFactory } from 'free-search-hub/providers';
import { BraveSearchProvider } from 'free-search-hub/adapters';
import { JsonStorageManager } from 'free-search-hub/storage';
import { ConfigurationManager, resolveAppConfig } from 'free-search-hub/config';
import { createServer, startServer } from 'free-search-hub/api';
```

## Arquitetura

```
src/
├── core/
│   ├── search-engine.ts     # Orquestrador principal
│   ├── provider-manager.ts  # Registro, fallback, circuit breaker
│   ├── circuit-breaker.ts   # Implementação do circuit breaker
│   ├── quota-manager.ts     # Controle de cotas por período
│   └── result-processor.ts  # Normalização e deduplicação
├── providers/
│   ├── factory.ts           # Fábrica de provedores
│   └── types.ts             # Interfaces SearchProvider, ProviderAdapter
├── adapters/
│   ├── base-adapter.ts      # Classe base com retry, timeout, error handling
│   ├── brave-adapter.ts     # Brave Search API
│   ├── tavily-adapter.ts    # Tavily API
│   ├── exa-adapter.ts       # Exa AI API
│   ├── jina-adapter.ts      # Jina AI Search API
│   ├── duckduckgo-adapter.ts # DuckDuckGo HTML scraping
│   ├── rss-adapter.ts       # RSS feed parsing
│   ├── atom-adapter.ts      # Atom feed parsing
│   └── sitemap-adapter.ts   # Sitemap XML parsing
├── api/
│   └── server.ts            # Servidor Fastify com todos os endpoints
├── config/
│   └── index.ts             # ConfigurationManager com validação Zod
├── storage/
│   ├── index.ts             # SQLiteStorageManager + factory
│   └── json-storage.ts      # JsonStorageManager (fallback)
├── types/
│   └── index.ts             # Todos os tipos públicos
└── utils/
    ├── logger.ts            # Logger Pino com redação de credenciais
    └── ssrf-protection.ts   # Validação de URLs e proteção SSRF
```

### Fluxo de uma busca

```
engine.search(query)
  │
  ├── Seleciona provedores pelo FALLBACK_ORDER ou prioridade
  │
  └── Para cada provedor na ordem:
       ├── Verifica circuit breaker (pula se OPEN)
       ├── Verifica quota disponível (pula se esgotada)
       ├── Executa provider.search() via circuit breaker
       │   ├── Sucesso → processa resultados
       │   │   ├── ResultNormalizer.normalize()
       │   │   ├── DeduplicationEngine.deduplicate()
       │   │   └── Incrementa quota
       │   └── Falha → tenta próximo provedor (se retryable)
       └── Retorna SearchResponse com resultados consolidados
```

## Cache de resultados

O mecanismo de cache reduz chamadas externas sem comprometer a relevância dos resultados.

### Como funciona

- **Cache key**: SHA-256 dos campos semânticos da query (`query`, `language`, `region`, `safeSearch`, `timeRange`, `includeDomains`, `excludeDomains`, `recencyDays`). O `maxResults` é intencionalmente excluído — queries com mesma intenção compartilham a mesma entrada.
- **TTL**: configurável via `CACHE_TTL_SECONDS` (padrão: 300 segundos).
- **Habilitar/desabilitar**: `CACHE_ENABLED=true/false`.
- **Normalização**: query é convertida para minúsculas e trimmed antes de gerar a chave.

### API de cache

```typescript
// Invalidar uma query específica
await engine.invalidateCacheKey({ query: 'my query', options: { ... } });

// Limpar todo o cache
const count = await engine.clearCache();
console.log(`Removed ${count} cache entries`);
```

### Comportamento

| Situação | `fromCache` | Provedor chamado |
|----------|-------------|-----------------|
| Primeira busca | `false` | Sim |
| Segunda busca (mesma query) | `true` | Não |
| Após invalidação | `false` | Sim |
| Cache desabilitado | `false` | Sempre |
| Falha de escrita no cache | `false` | Sim (não-fatal) |



1. Crie `src/adapters/meu-provedor-adapter.ts` estendendo `BaseProviderAdapter`:

```typescript
import { BaseProviderAdapter } from './base-adapter';
import type { SearchQuery, SearchResponse, SearchResult, ProviderConfig, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';

export class MeuProvedorSearchProvider extends BaseProviderAdapter {
  readonly displayName = 'Meu Provedor';
  readonly requiresApiKey = true; // ou false
  readonly freeTierLimits = { monthly: 500, daily: 20 };

  constructor() {
    super('meuprovedor', 'https://api.meuprovedor.com');
  }

  override async search(query: SearchQuery): Promise<SearchResponse> {
    // implementação
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    // mapeamento dos campos da API para SearchResult
  }

  override validateResult(result: SearchResult): boolean {
    return !!result.url && !!result.title;
  }

  override async healthCheck(_config: ProviderConfig): Promise<ProviderHealthStatus> {
    // teste de conectividade
  }

  override async getQuotaStatus(_config: ProviderConfig): Promise<ProviderQuotaStatus> {
    // status de quota
  }
}
```

2. Registre no `src/providers/factory.ts`:

```typescript
import { MeuProvedorSearchProvider } from '@/adapters/meuprovedor-adapter';

static {
  // adicionar junto aos outros:
  this.adapters.set('meuprovedor', new MeuProvedorSearchProvider());
}
```

3. Adicione ao `src/adapters/index.ts` e `src/config/index.ts`.

4. Documente credenciais necessárias no `.env.example`.

## Como integrar em projetos externos

### Como pacote local

```bash
# No projeto consumidor
npm install /caminho/para/free-seach-hub
```

```typescript
// No projeto consumidor
import { createSearchEngine } from 'free-search-hub';

const engine = await createSearchEngine({
  providers: {
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1, timeoutMs: 10000, maxRetries: 2 },
  },
});

const { results } = await engine.search({ query: 'poker freeroll senha' });
```

### Via HTTP

```typescript
// Em qualquer linguagem que suporte HTTP
const response = await fetch('http://free-search-hub:3000/api/search', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer API_KEY' },
  body: JSON.stringify({ query: 'poker freeroll senha', options: { maxResults: 20 } }),
});
const { results } = await response.json();
```

### Servidor HTTP programático

O serviço Fastify também pode ser embutido em uma aplicação Node.js/TypeScript:

```typescript
import { createServer } from 'free-search-hub/api';

const server = await createServer({
  server: { port: 3100, apiKey: process.env.HUB_API_KEY },
  providers: {
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1 },
  },
});

await server.listen({ port: 3100, host: '127.0.0.1' });
// POST /api/search, GET /api/health, GET /api/providers, GET /api/metrics, ...
```

## Exemplos de integração

### SENHA FREEROLL POKER

```typescript
import { createSearchEngine } from 'free-search-hub';

// Uma instância por processo — reutilize o engine
const engine = await createSearchEngine({
  providers: {
    duckduckgo: { name: 'duckduckgo', enabled: true, priority: 1, timeoutMs: 10000, maxRetries: 2 },
    jina:      { name: 'jina',      enabled: true, priority: 2, timeoutMs: 10000, maxRetries: 1 },
  },
  cache: { enabled: true, ttlSeconds: 600 },
});

export async function buscarFreerollSenha(termo: string) {
  const { results, fromCache, tookMs } = await engine.search({
    query: termo,
    options: { maxResults: 10, recencyDays: 30, language: 'pt-BR' },
  });
  return results.map(r => ({ titulo: r.title, url: r.url, fonte: r.provider }));
}

// No shutdown da aplicação:
// await engine.shutdown();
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

// Busca com filtros de domínio para fontes de vagas
const { results, provider } = await engine.search({
  query: 'software engineer remote',
  options: {
    maxResults: 20,
    recencyDays: 7,
    includeDomains: ['linkedin.com', 'indeed.com', 'wellfound.com'],
  },
});

// Observabilidade sob demanda:
const metrics = await engine.getMetrics();
const health  = await engine.healthCheck();
```

### Aplicação Node.js/TypeScript independente

O hub não possui estado global além dos singletons `getSearchEngine`/`getStorage` (ambos resetáveis via `resetSearchEngine()`/`resetStorage()`). Cada consumidor deve criar seu próprio engine com `createSearchEngine()` e chamar `shutdown()` ao encerrar — isso persiste o storage (JSON/SQLite) e libera o backend.

```typescript
import { createSearchEngine, type SearchResult } from 'free-search-hub';

const engine = await createSearchEngine(); // 100% via variáveis de ambiente
try {
  const res = await engine.search({ query: 'minha busca' });
  const titles: string[] = res.results.map((r: SearchResult) => r.title);
} finally {
  await engine.shutdown();
}
```

### Serviço HTTP

Duas opções:

1. **Standalone**: `npm start` (produção) ou `npm run dev` — sobe o servidor com o painel admin em `/`.
2. **Embutido**: `import { createServer } from 'free-search-hub/api'` (exemplo acima).

Autenticação via `API_KEY`/`ADMIN_API_KEY` (Bearer token), rate limit de 100 req/min por IP e CORS configurável via `ALLOWED_ORIGINS`.

## Testes

```bash
# Testes unitários (todos os mocks, sem rede)
npm test

# Com coverage
npm run test:coverage

# Testes de integração (chamadas reais de rede)
npm run test:integration

# Testes de integração com credenciais
BRAVE_API_KEY=xxx TAVILY_API_KEY=yyy npm run test:integration

# Watch mode
npm run test:watch
```

**202 testes unitários** em 13 arquivos cobrindo:
- Circuit breaker (todos os estados e transições)
- Result normalizer (scoring, boosts, edge cases, URLs malformadas)
- Deduplication engine
- SSRF protection (todos os ranges de IP privado e metadata cloud)
- Provider manager (fallback, circuit breaker, quota, enable/disable)
- Storage JSON — get/set/increment/cache/metrics/health/URLs/persistência
- Storage concorrência — writes simultâneos, durabilidade, recuperação, write atômico
- Quota manager (mensal, diário, reset)
- Provider factory (8 provedores, validateConfig, freeTierLimits)
- Search engine (inicialização, busca, fallback, health, enable/disable)
- **Cache** — hit, miss, normalização, TTL, invalidação, write failure tolerance
- **E2E scenarios** — 13 cenários completos com múltiplos provedores

**6 testes de integração real** (sem credenciais, executados automaticamente):
- Jina AI (acesso público — falha esperada em alguns ambientes com 401)
- DuckDuckGo scraping
- RSS (testa path SSRF + feed parsing)
- Atom (testa path SSRF + feed parsing)
- Sitemap XML

**7 testes de integração real** (requerem API keys — pulados automaticamente sem elas):
- Brave Search (BRAVE_API_KEY)
- Tavily (TAVILY_API_KEY)
- Exa (EXA_API_KEY)
- Jina com key (JINA_API_KEY)

> Todos os testes unitários usam mocks. Nenhum faz chamadas de rede. Os testes de integração são claramente separados e marcados.

- Circuit breaker (todos os estados e transições)
- Result normalizer (scoring, boosts, edge cases)
- Deduplication engine
- SSRF protection (todos os ranges de IP privado)
- Provider manager (fallback, circuit breaker, quota)
- Storage (JSON) — get/set/increment/cache/metrics/health/discovered URLs/persistência
- Quota manager
- Provider factory (todos os 8 provedores)
- Search engine (inicialização, busca, fallback, health)
- Configuration manager

> Os testes de providers usam mocks. Nenhum teste faz chamadas reais de rede. Valide provedores com API key real manualmente.

## Segurança

- **Credenciais**: Apenas via variáveis de ambiente. Nunca no código.
- **Logs**: Pino com redação automática de `apiKey`, `authorization`, `token`, `password`, `secret`, `cookie`.
- **API**: Rate limiting (100 req/min por IP), Helmet (headers de segurança), autenticação por Bearer token.
- **SSRF**: Validação de URLs nos adapters RSS/Atom/Sitemap — bloqueia IPs privados (10.x, 172.16.x, 192.168.x, 127.x, 169.254.x), endpoints de metadata cloud (169.254.169.254, metadata.google.internal) e redirecionamentos para redes privadas.
- **Input validation**: Queries limitadas a 500 caracteres, maxResults entre 1 e 50.

## Build e distribuição

```bash
npm run build        # Compila TypeScript + resolve path aliases
npm run typecheck    # Verifica tipos sem compilar
npm run lint         # ESLint
npm run test:pack    # Verifica conteúdo do pacote npm (dry-run)
```

O pacote está configurado para publicação no npm:
```bash
npm publish  # Requer autenticação no npm (não publicado automaticamente)
```

## Limitações conhecidas

1. **DuckDuckGo**: Scraping HTML não oficial. Pode quebrar se o layout mudar. Pode ser bloqueado por rate limiting ou bot detection.
2. **RSS/Atom/Sitemap**: Requerem `options.includeDomains` para funcionar — sem esse parâmetro retornam zero resultados. O domínio é usado para construir a URL do feed (`https://{domain}/feed.xml`, `/atom.xml`, `/sitemap.xml`).
3. **better-sqlite3 no Node 26+**: Requer compilação nativa. O sistema usa JSON storage automaticamente como fallback, sem perda de funcionalidade mas com performance ligeiramente inferior.
4. **JSON storage em múltiplas instâncias**: Não é thread-safe para múltiplos processos escrevendo no mesmo arquivo. Use SQLite ou Redis em ambientes com múltiplas instâncias.
5. **Cache por instância**: Sem Redis compartilhado, múltiplas instâncias têm caches independentes.
6. **Jina AI Search**: Requer API key em alguns ambientes/regiões (pode retornar 401 sem key).
7. **Cotas de API**: Os limites documentados são os publicados pelos provedores. Consulte os sites para confirmar os limites atuais.

## Variáveis de ambiente completas

Ver `.env.example` para a referência completa com todos os valores defaults e descrições.

## Licença

MIT
