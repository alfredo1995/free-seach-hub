# Provedores do FREE SEARCH HUB

## Visão Geral

O FREE SEARCH HUB suporta 21 provedores de busca, divididos em três categorias:

### APIs oficiais com chave
Requerem registro e API key. A maioria oferece trial, créditos gratuitos ou free tier limitado.

### APIs opcionais ou baseadas em scraping
Algumas funcionam sem chave em modo reduzido; outras usam scraping/serp APIs com chave.

### Descoberta própria
Não requerem credenciais; usam parsing de feeds públicos e XML.

---

## Tabela de provedores

| Provedor | Tipo | Chave | Limite gratuito | Endpoint principal |
|----------|------|:-----:|-----------------|--------------------|
| Brave Search | API oficial | Obrigatória | 2.000 req/mês | `https://api.search.brave.com/res/v1/web/search` |
| Tavily | API oficial | Obrigatória | 1.000 req/mês | `https://api.tavily.com/search` |
| Exa | API oficial | Obrigatória | 1.000 req/mês | `https://api.exa.ai/search` |
| Jina AI | API oficial | Opcional | ~10.000 req/mês sem chave | `https://s.jina.ai/` |
| ScraperAPI | SERP API | Obrigatória | Trial/créditos | `https://api.scraperapi.com/structured/google/search` |
| ScrapingBee | SERP API | Obrigatória | Trial/créditos | `https://app.scrapingbee.com/api/v1/google` |
| Zenrows | SERP/fetch API | Obrigatória | Trial/créditos | `https://api.zenrows.com/v1/` |
| Apify | Actor platform | Obrigatória + `actorId` | Créditos Apify | `https://api.apify.com/v2/actors/{actorId}/run-sync-get-dataset-items` |
| Zyte Search | SERP API | Obrigatória | Trial/créditos | `https://api.zyte.com/v1/search` |
| Firecrawl | Search + scrape | Obrigatória | Trial/créditos | `https://api.firecrawl.dev/v2/search` |
| Context.dev | Search API | Opcional | Keyless básico / créditos | `https://api.context.dev/v1/web/search` |
| Linkup | Search API | Obrigatória | Trial/créditos | `https://api.linkup.so/v1/search` |
| SearchAPI.io | SERP API | Obrigatória | Trial/créditos | `https://www.searchapi.io/api/v1/search` |
| Serper | SERP API | Obrigatória | Trial/créditos | `https://google.serper.dev/search` |
| You.com | Search API | Obrigatória | Trial/créditos | `https://ydc-index.io/v1/search` |
| Parallel | Search API | Obrigatória | Trial/créditos | `https://api.parallel.ai/v1/search` |
| Crawl4AI | Search API | Obrigatória | Créditos mensais/trial | `https://api.crawl4ai.com/tools/search` |
| DuckDuckGo | HTML scraping | Não | Ilimitado* | `https://html.duckduckgo.com` |
| RSS | Feed parsing | Não | Ilimitado | feeds RSS do usuário |
| Atom | Feed parsing | Não | Ilimitado | feeds Atom do usuário |
| Sitemap XML | XML parsing | Não | Ilimitado | `sitemap.xml` dos domínios |

> `*` DuckDuckGo não possui API oficial; o scraping pode quebrar sem aviso.
> Para provedores novos, confirme os limites atuais nos sites oficiais — eles mudam com frequência.

---

## Configuração por variável de ambiente

Copie `.env.example` para `.env` e preencha as chaves. Variáveis principais:

```env
BRAVE_API_KEY=
TAVILY_API_KEY=
EXA_API_KEY=
JINA_API_KEY=
SCRAPERAPI_API_KEY=
SCRAPINGBEE_API_KEY=
ZENROWS_API_KEY=
APIFY_ACTOR_ID=
APIFY_API_TOKEN=
ZYTE_API_KEY=
FIRECRAWL_API_KEY=
CONTEXTDEV_API_KEY=
LINKUP_API_KEY=
SEARCHAPI_API_KEY=
SERPER_API_KEY=
YOUCOM_API_KEY=
PARALLEL_API_KEY=
CRAWL4AI_API_KEY=
```

Habilite/desabilite cada provedor com `<NOME>_ENABLED=true|false`. A ordem de fallback é controlada por `FALLBACK_ORDER`.

---

## 1. Brave Search

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Obrigatória |
| **Limite Gratuito** | 2.000 requisições/mês |
| **Endpoint** | `https://api.search.brave.com/res/v1/web/search` |
| **Documentação** | https://api.search.brave.com/app/documentation |

```env
BRAVE_API_KEY=your-api-key
BRAVE_ENABLED=true
BRAVE_MONTHLY_QUOTA=2000
```

### Características
- Resultados de alta qualidade
- Safe search, filtros por país/idioma
- Metadados ricos (idade, descrição, thumbnail)

---

## 2. Tavily

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Obrigatória |
| **Limite Gratuito** | 1.000 requisições/mês |
| **Endpoint** | `https://api.tavily.com/search` |
| **Documentação** | https://tavily.com/docs |

```env
TAVILY_API_KEY=<sua-chave>
TAVILY_ENABLED=true
TAVILY_MONTHLY_QUOTA=1000
```

### Características
- Otimizado para LLMs/agentes
- Busca profunda com contexto opcional
- Filtros de domínio include/exclude

---

## 3. Exa

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Obrigatória |
| **Limite Gratuito** | 1.000 requisições/mês |
| **Endpoint** | `https://api.exa.ai/search` |
| **Documentação** | https://docs.exa.ai |

```env
EXA_API_KEY=...
EXA_ENABLED=true
EXA_MONTHLY_QUOTA=1000
```

### Características
- Busca neural/semântica
- Categorias (news, academic, etc.)
- Highlights de relevância

---

## 4. Jina AI

| Característica | Valor |
|----------------|-------|
| **Tipo** | API Oficial |
| **API Key** | Opcional |
| **Limite Gratuito** | ~10.000 req/mês sem chave |
| **Endpoint** | `https://s.jina.ai/` |
| **Documentação** | https://jina.ai/search |

```env
JINA_API_KEY=<sua-chave>
JINA_ENABLED=true
JINA_MONTHLY_QUOTA=10000
```

### Características
- Funciona sem chave em modo reduzido
- Extração de conteúdo completo
- Reader API integrada

---

## 5. ScraperAPI

| Característica | Valor |
|----------------|-------|
| **Tipo** | SERP API |
| **API Key** | Obrigatória |
| **Endpoint** | `https://api.scraperapi.com/structured/google/search` |
| **Documentação** | https://docs.scraperapi.com |

```env
SCRAPERAPI_API_KEY=...
SCRAPERAPI_ENABLED=true
```

### Características
- Google SERP estruturado em JSON
- Geo targeting por `country_code`/`tld`
- Parâmetros Google (`hl`, `tbs`, `num`)

---

## 6. ScrapingBee

| Característica | Valor |
|----------------|-------|
| **Tipo** | SERP API |
| **API Key** | Obrigatória |
| **Endpoint** | `https://app.scrapingbee.com/api/v1/google` |
| **Documentação** | https://www.scrapingbee.com/documentation/ |

```env
SCRAPINGBEE_API_KEY=...
SCRAPINGBEE_ENABLED=true
```

### Características
- Google SERP com resultados orgânicos
- Country/language e `date_range`
- `extra_params` para `num` e outros parâmetros Google

---

## 7. Zenrows

| Característica | Valor |
|----------------|-------|
| **Tipo** | Fetch + Extract API |
| **API Key** | Obrigatória |
| **Endpoint** | `https://api.zenrows.com/v1/` |
| **Documentação** | https://docs.zenrows.com |

```env
ZENROWS_API_KEY=...
ZENROWS_ENABLED=true
```

### Características
- Busca Google via URL + `extract=auto`
- `mode=auto` gerencia JS rendering/proxies
- `proxy_country` para geo targeting

---

## 8. Apify

| Característica | Valor |
|----------------|-------|
| **Tipo** | Actor platform |
| **API Key** | Obrigatória + `APIFY_ACTOR_ID` |
| **Endpoint** | `https://api.apify.com/v2/actors/{actorId}/run-sync-get-dataset-items` |
| **Documentação** | https://docs.apify.com |

```env
APIFY_ACTOR_ID=...
APIFY_API_TOKEN=<seu-token>
APIFY_ENABLED=true
# APIFY_ACTOR_INPUT={"countryCode":"us"}
```

### Características
- Executa um actor Apify configurável
- Aceita `actorInput` JSON para parâmetros específicos do actor
- Normaliza formatos comuns (`results`, `items`, `organic_results`, etc.)

---

## 9. Zyte Search

| Característica | Valor |
|----------------|-------|
| **Tipo** | SERP API |
| **API Key** | Obrigatória |
| **Endpoint** | `https://api.zyte.com/v1/search` |
| **Documentação** | https://docs.zyte.com/zyte-api/usage/search |

```env
ZYTE_API_KEY=...
ZYTE_ENABLED=true
```

### Características
- Retorna `organicResults` estruturados
- Auth Basic (`apiKey:`)
- Geo/language via `queryParameters`

---

## 10. Firecrawl

| Característica | Valor |
|----------------|-------|
| **Tipo** | Search + scrape |
| **API Key** | Obrigatória |
| **Endpoint** | `https://api.firecrawl.dev/v2/search` |
| **Documentação** | https://docs.firecrawl.dev/features/search |

```env
FIRECRAWL_API_KEY=<sua-chave>
FIRECRAWL_ENABLED=true
```

### Características
- Busca web com fontes `web`
- `includeDomains`/`excludeDomains`, `country`, `safe`, `tbs`
- Pode retornar markdown/scrape opcional por resultado

---

## 11. Context.dev

| Característica | Valor |
|----------------|-------|
| **Tipo** | Search API |
| **API Key** | Opcional (keyless básico) |
| **Endpoint** | `https://api.context.dev/v1/web/search` |
| **Documentação** | https://docs.context.dev/search/overview |

```env
CONTEXTDEV_API_KEY=<sua-chave>
CONTEXTDEV_ENABLED=true
```

### Características
- Busca com `numResults`, `country`, `languages`, `freshness`
- `includeDomains`/`excludeDomains`
- Funciona sem chave em modo básico/rate limited

---

## 12. Linkup

| Característica | Valor |
|----------------|-------|
| **Tipo** | Search API |
| **API Key** | Obrigatória |
| **Endpoint** | `https://api.linkup.so/v1/search` |
| **Documentação** | https://docs.linkup.so |

```env
LINKUP_API_KEY=...
LINKUP_ENABLED=true
```

### Características
- `depth=fast` para baixa latência
- `outputType=searchResults`
- `includeDomains`/`excludeDomains`, `fromDate`, `maxResults`

---

## 13. SearchAPI.io

| Característica | Valor |
|----------------|-------|
| **Tipo** | SERP API |
| **API Key** | Obrigatória |
| **Endpoint** | `https://www.searchapi.io/api/v1/search` |
| **Documentação** | https://www.searchapi.io/docs |

```env
SEARCHAPI_API_KEY=...
SEARCHAPI_ENABLED=true
```

### Características
- Google engine com `organic_results`
- `num`, `gl`, `hl`, `safe`, `tbs`
- `search_information.total_results`

---

## 14. Serper

| Característica | Valor |
|----------------|-------|
| **Tipo** | SERP API |
| **API Key** | Obrigatória (`X-API-KEY`) |
| **Endpoint** | `https://google.serper.dev/search` |
| **Documentação** | https://serper.dev |

```env
SERPER_API_KEY=...
SERPER_ENABLED=true
```

### Características
- Google SERP em JSON (`organic`)
- `num`, `gl`, `hl`, `safe`, `tbs`
- Latência baixa

---

## 15. You.com

| Característica | Valor |
|----------------|-------|
| **Tipo** | Search API |
| **API Key** | Obrigatória (`X-API-Key`) |
| **Endpoint** | `https://ydc-index.io/v1/search` |
| **Documentação** | https://you.com/docs |

```env
YOUCOM_API_KEY=<sua-chave>
YOUCOM_ENABLED=true
```

### Características
- `results.web` com `snippets`/`description`
- `count`, `country`, `language`, `safesearch`, `freshness`
- `include_domains`/`exclude_domains`

---

## 16. Parallel

| Característica | Valor |
|----------------|-------|
| **Tipo** | Search API |
| **API Key** | Obrigatória (`x-api-key`) |
| **Endpoint** | `https://api.parallel.ai/v1/search` |
| **Documentação** | https://docs.parallel.ai |

```env
PARALLEL_API_KEY=...
PARALLEL_ENABLED=true
```

### Características
- `objective` + `search_queries`
- `mode=fast`, `max_chars_total`
- `advanced_settings.source_policy` para domínios/datas

---

## 17. Crawl4AI

| Característica | Valor |
|----------------|-------|
| **Tipo** | Search API |
| **API Key** | Obrigatória (`Authorization: Bearer`) |
| **Endpoint** | `https://api.crawl4ai.com/tools/search` |
| **Documentação** | https://crawl4ai.com/docs |

```env
CRAWL4AI_API_KEY=<sua-chave>
CRAWL4AI_ENABLED=true
```

### Características
- Busca web ranqueada (`rows`/`results`)
- `site`/`exclude_site` para até 10 domínios
- Health check usa `/tools/search/estimate` para não consumir créditos

---

## 18. DuckDuckGo (HTML Scraping)

| Característica | Valor |
|----------------|-------|
| **Tipo** | HTML Scraping |
| **API Key** | Não necessária |
| **Limite** | Ilimitado (sujeito a rate limiting) |

```env
DUCKDUCKGO_ENABLED=true
```

### Limitações
- Não usar em alta frequência
- HTML pode mudar sem aviso
- Menos metadados estruturados

---

## 19. RSS Feeds

| Característica | Valor |
|----------------|-------|
| **Tipo** | Feed Parsing |
| **API Key** | Não necessária |
| **Biblioteca** | `rss-parser` |

```env
RSS_ENABLED=true
```

O RSS não é uma busca tradicional: o Discovery Engine descobre feeds, faz parsing e indexa itens. Requer `options.includeDomains`.

---

## 20. Atom Feeds

| Característica | Valor |
|----------------|-------|
| **Tipo** | Feed Parsing |
| **API Key** | Não necessária |
| **Biblioteca** | `cheerio` + XML |

```env
ATOM_ENABLED=true
```

### Diferenças do RSS
- XML mais estruturado
- Namespaces e metadados mais ricos

---

## 21. Sitemap XML

| Característica | Valor |
|----------------|-------|
| **Tipo** | XML Parsing |
| **API Key** | Não necessária |
| **Biblioteca** | `xml2js` |

```env
SITEMAP_ENABLED=true
```

### Funcionamento
1. Descobre `sitemap.xml` no domínio
2. Parseia sitemap index e sitemaps filhos
3. Extrai URL, `lastmod`, `changefreq`, `priority`

---

## Comparação de limites

| Provedor | Custo | Confiabilidade | Observação |
|----------|-------|----------------|------------|
| Brave | Gratuito | Alta | 2.000/mês |
| Tavily | Gratuito | Alta | 1.000/mês |
| Exa | Gratuito | Alta | 1.000/mês |
| Jina | Gratuito | Alta | ~10.000/mês sem chave |
| ScraperAPI | Trial/créditos | Alta | Google SERP |
| ScrapingBee | Trial/créditos | Alta | Google SERP |
| Zenrows | Trial/créditos | Alta | Fetch + extract |
| Apify | Créditos | Média/Alta | Depende do actor |
| Zyte | Trial/créditos | Alta | SERP estruturado |
| Firecrawl | Trial/créditos | Alta | Search + scrape |
| Context.dev | Keyless/créditos | Alta | Opcional keyless |
| Linkup | Trial/créditos | Alta | Agentic search |
| SearchAPI | Trial/créditos | Alta | Google SERP |
| Serper | Trial/créditos | Alta | Baixa latência |
| You.com | Trial/créditos | Alta | Web + news |
| Parallel | Trial/créditos | Alta | Objetivo + queries |
| Crawl4AI | Créditos | Alta | Search toolkit |
| DuckDuckGo | Gratuito | Média | Scraping |
| RSS/Atom/Sitemap | Gratuito | Alta | Requer `includeDomains` |

---

## Ordem de fallback recomendada

```env
FALLBACK_ORDER=brave,tavily,exa,jina,scraperapi,scrapingbee,zenrows,apify,zyte,firecrawl,contextdev,linkup,searchapi,serper,youcom,parallel,crawl4ai,duckduckgo,rss,atom,sitemap
```

**Racional:**
1. APIs oficiais gratuitas primeiro (Brave/Tavily/Exa/Jina)
2. SERP/scraping APIs com chave depois
3. Context.dev/DuckDuckGo como fallback sem chave
4. RSS/Atom/Sitemap como descoberta própria por último

---

## Health checks

Cada provedor implementa `healthCheck()`:

```typescript
interface ProviderHealthStatus {
  healthy: boolean;
  latencyMs?: number;
  lastCheck: Date;
  error?: string;
  consecutiveFailures: number;
  circuitOpen: boolean;
  circuitOpenUntil?: Date;
}
```

- Executado periodicamente conforme configuração
- Atualiza status no ProviderManager
- Circuit breaker usa para decisões

---

## Adicionando novo provedor

1. Criar `src/adapters/novo-adapter.ts` estendendo `BaseProviderAdapter` ou `SearchApiAdapter`.
2. Registrar em `src/providers/factory.ts` (`this.adapters.set(...)`).
3. Adicionar o nome em `providerNames` em `src/config/index.ts`.
4. Exportar em `src/adapters/index.ts`.
5. Adicionar `<NOME>_API_KEY` e `<NOME>_ENABLED` em `.env.example`.
6. Documentar em `PROVIDERS.md` e `README.md`.
