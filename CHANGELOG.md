# Changelog

All notable changes to FREE SEARCH HUB are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Versioning follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.0] — 2026-12-10

### First stable release

#### Core engine
- `SearchEngine` with full provider lifecycle (init, search, shutdown)
- `createSearchEngine(config?)` factory — async, initialises storage and providers
- `getSearchEngine(config?)` singleton factory
- `resetSearchEngine()` to clear the singleton (useful in tests)

#### Providers (8 total)
- **Brave Search** — official REST API, 2 000 req/month free tier, requires API key
- **Tavily** — official REST API, 1 000 req/month free tier, requires API key
- **Exa** — neural + keyword search, 1 000 req/month free tier, requires API key
- **Jina AI Search** — 10 000 req/month free tier, API key optional
- **DuckDuckGo** — HTML scraping, unlimited, no key required
- **RSS** — feed parsing via `rss-parser`, no key required
- **Atom** — feed parsing via cheerio XML mode, no key required
- **Sitemap XML** — XML parsing via xml2js, no key required

#### Fallback and resilience
- Priority-ordered provider fallback with configurable `maxFallbacks`
- Circuit breaker per provider: CLOSED → OPEN → HALF_OPEN → CLOSED
- Quota manager: monthly and daily limits tracked in persistent storage
- Exponential backoff retry in base adapter (configurable `maxRetries`)
- Non-fatal cache write failures (search continues on storage error)

#### Result processing
- `ResultNormalizer` — scoring by position, provider score, recency, include/exclude domains
- `DeduplicationEngine` — deduplication by normalised URL (strips trailing slash, lowercases)

#### Cache
- Integrated into `SearchEngine.search()`
- SHA-256 key from semantic query fields (excludes `maxResults`)
- Query normalised before hashing (lowercase, trim)
- `clearCache()` and `invalidateCacheKey(query)` public methods
- Write failures are non-fatal
- Configurable TTL (`CACHE_TTL_SECONDS`, default 300 s)

#### Storage
- `SQLiteStorageManager` — WAL mode, full schema (quota, cache, metrics, health, discovered URLs)
- `JsonStorageManager` — automatic fallback when SQLite is unavailable
  - Write lock via promise chain (no race conditions)
  - Atomic write via `.tmp` + rename
  - Flush-on-close guarantees no data loss
- Auto-detection: SQLite attempted first, JSON fallback on failure

#### Security
- SSRF protection in RSS/Atom/Sitemap adapters
  - Blocks private IP ranges (10.x, 172.16-31.x, 192.168.x, 127.x, 169.254.x)
  - Blocks cloud metadata endpoints (169.254.169.254, metadata.google.internal, etc.)
  - Redirect loop protection (configurable `maxRedirects`)
- Pino log redaction for `apiKey`, `authorization`, `token`, `password`, `secret`, `cookie`
- HTTP API: rate limiting (100 req/min), Helmet security headers, Bearer token auth

#### HTTP API (Fastify)
- `POST /api/search` — execute search
- `GET /api/health` — service health check
- `GET /api/providers` — provider status and quotas
- `GET /api/metrics` — search metrics
- `POST /api/providers/:name/enable|disable` — runtime provider management
- CORS, rate limiting, static file serving for admin panel

#### Package
- ESM-only, `"type": "module"`
- Sub-path exports: `/types`, `/core`, `/providers`, `/adapters`, `/storage`, `/config`
- Full TypeScript declarations (`.d.ts` + source maps)
- 28 public exports
- Node.js >= 20

#### Tests
- 202 unit tests across 13 files (all mocked, no network)
- 6 real integration tests (DuckDuckGo, RSS, Atom, Sitemap, Jina public)
- 7 integration tests skip automatically without API keys (Brave, Tavily, Exa, Jina+key)
- Separate `vitest.integration.config.ts` for real network tests

---

## Upgrade notes

This is the initial public release. No prior version exists.

---

## Known limitations

See `README.md → Limitações conhecidas` for the current list.
