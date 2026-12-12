# Free Search Hub

> Motor de busca em TypeScript que orquestra **adaptadores** com fallback automático, circuit breaker, cache e controle de cotas.


Desacoplado de consumidores específicos, pode ser usado de três formas:

| Modo | Como usar |
| :--- | :--- |
| **Pacote npm** | `import { createSearchEngine } from 'free-search-hub'` |
| **Serviço HTTP** | API REST via Fastify (`npm run dev` / `npm start`) |
| **CLI standalone** | `node dist/cli.js` |

**Links rápidos:** [Painel Cloudflare](https://free-search-hub.alfredogomes1995.workers.dev) · [API de Pesquisa](https://free-search-hub.alfredogomes1995.workers.dev/api/search) · [Criar Conta / Login](https://free-search-hub.alfredogomes1995.workers.dev/login)  
**Docs:** [Guia de Operação](./OPERACAO.md) · [Catálogo de Provedores](./PROVIDERS.md) · [Usage Monitor](./USAGE_MONITOR.md) · [Status do Projeto](./PROJECT_STATUS.md)

---

## Instalação e Execução

**Requisitos:** Node.js ≥ 20, npm ≥ 10

```bash
git clone [https://github.com/alfredo1995/free-seach-hub](https://github.com/alfredo1995/free-seach-hub)
cd free-seach-hub
npm install
cp .env.example .env   # Configure suas API keys
npm run dev            # Desenvolvimento (http://localhost:3000)
# ou
npm run build && npm start


Provedores
Sem chave: DuckDuckGo, RSS, Atom, Sitemap, Hacker News

Chave opcional: Jina AI, Firecrawl, Context.dev

Busca & IA: Brave, Tavily, Exa AI, Linkup, Serper, You.com, Parallel, SearchAPI.io, LangSearch

Scraping & Crawling: ScraperAPI, ScrapingBee, Zenrows, Zyte, Crawl4AI, SocialCrawl

Actor: Apify (APIFY_API_TOKEN + APIFY_ACTOR_ID)

Stack e Tecnologias
Core: TypeScript 5, Node.js ≥ 20, ES2022, Zod

HTTP & Rede: Fastify 4 (@fastify/cors, @fastify/helmet, @fastify/rate-limit), Axios, Bottleneck

Parsers & Storage: rss-parser, xml2js, cheerio, better-sqlite3 (com fallback automático para JSON)

Cloud / Edge: Cloudflare Workers + Durable Objects (SQLite)

Observabilidade & Testes: Pino (com redação de credenciais), Vitest, MSW

Arquitetura
Plaintext
src/
├── core/        # SearchEngine, ProviderManager, CircuitBreaker, QuotaManager, ResultProcessor
├── adapters/    # 26 adaptadores de busca, scraping, feeds e descoberta
├── providers/   # ProviderFactory e interfaces base
├── api/         # Servidor Fastify e rotas da API
├── storage/     # SQLite e fallback JSON
├── config/      # Validação de ambiente (Zod)
└── utils/       # Logger (Pino) e proteção SSRF
Fluxo de busca: Cache (SHA-256) → Filtro (Circuit Breaker / Cotas) → Execução por prioridade → Normalização e deduplicação de URLs.

Licença
MIT
