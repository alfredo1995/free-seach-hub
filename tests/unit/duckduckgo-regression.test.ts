import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { DuckDuckGoSearchProvider } from '@/adapters/duckduckgo-adapter';
import { ResultNormalizer, DeduplicationEngine } from '@/core/result-processor';
import { ProviderManager } from '@/core/provider-manager';
import type { SearchProvider, ProviderConfig } from '@/providers/types';
import type { SearchResult, SearchResponse } from '@/types';

function ddgHref(destination: string, rut = 'rut'): string {
  return `//duckduckgo.com/l/?uddg=${encodeURIComponent(destination)}&rut=${rut}`;
}

function resultHtml(opts: {
  title: string;
  destination: string;
  snippet?: string;
  rut?: string;
}): string {
  const href = ddgHref(opts.destination, opts.rut ?? `rut-${opts.title}`);
  const snippet = opts.snippet ?? `Snippet for ${opts.title}`;
  return `<div class="result results_links web-result"><div class="links_main result__body">` +
    `<h2 class="result__title"><a class="result__a" href="${href}">${opts.title}</a></h2>` +
    `<a class="result__snippet" href="${href}">${snippet}</a>` +
    `<div class="result__extras"><a class="result__url" href="${href}">${new URL(opts.destination).hostname}</a></div>` +
    `</div></div>`;
}

function pageHtml(results: string[]): string {
  return `<html><body><div class="results">${results.join('')}</div></body></html>`;
}

function tenResultsHtml(): string {
  return pageHtml(
    Array.from({ length: 10 }, (_, i) =>
      resultHtml({
        title: `Title ${i + 1}`,
        destination: `https://example${i + 1}.com/page${i + 1}`,
      })
    )
  );
}

type ParserInternals = {
  parseHtmlResults(html: string): SearchResult[];
  cleanUrl(url: string): string | null;
};

function parse(provider: DuckDuckGoSearchProvider, html: string): SearchResult[] {
  return (provider as unknown as ParserInternals).parseHtmlResults(html);
}

function makeSearchResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    id: `id-${Math.random()}`,
    title: 'Test Title',
    url: 'https://example.com/page',
    snippet: 'Test snippet',
    source: 'web',
    provider: 'duckduckgo',
    ...overrides,
  };
}

describe('DuckDuckGo regression v1.0.1', () => {
  let provider: DuckDuckGoSearchProvider;
  let normalizer: ResultNormalizer;
  let deduplicator: DeduplicationEngine;

  beforeEach(() => {
    provider = new DuckDuckGoSearchProvider();
    normalizer = new ResultNormalizer();
    deduplicator = new DeduplicationEngine();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. HTML com 10 resultados reais produz 10 registros, nao 30', () => {
    const results = parse(provider, tenResultsHtml());

    expect(results).toHaveLength(10);
    expect(results.map(r => r.title)).toEqual(
      Array.from({ length: 10 }, (_, i) => `Title ${i + 1}`)
    );
    expect(results[0].snippet).toBe('Snippet for Title 1');
    expect(results[0].url).toBe('https://example1.com/page1');
    expect(results[9].url).toBe('https://example10.com/page10');
    for (const r of results) {
      expect(r.url).not.toContain('duckduckgo.com/l');
      expect(r.url).not.toContain('uddg');
      expect(r.url).toMatch(/^https?:\/\//);
    }
  });

  it('2. Resultados repetidos sao deduplicados', () => {
    const html = pageHtml([
      resultHtml({ title: 'Alpha', destination: 'https://a.example.com/1', rut: 'r1' }),
      resultHtml({ title: 'Alpha again', destination: 'https://a.example.com/1', rut: 'r2' }),
      resultHtml({ title: 'Beta', destination: 'https://b.example.com/2', rut: 'r3' }),
    ]);
    const parsed = parse(provider, html);
    expect(parsed).toHaveLength(3);

    const deduped = deduplicator.deduplicate(normalizer.normalize(parsed, 'duckduckgo'));
    expect(deduped).toHaveLength(2);
    expect(deduped.map(r => r.url).sort()).toEqual([
      'https://a.example.com/1',
      'https://b.example.com/2',
    ]);
  });

  it('3. URLs DuckDuckGo com uddg diferentes preservam destinos distintos', () => {
    const results = [
      makeSearchResult({ url: ddgHref('https://one.example.com/a', 'rut-1') }),
      makeSearchResult({ url: 'https://duckduckgo.com/l/?uddg=' + encodeURIComponent('https://two.example.com/b') + '&rut=rut-2' }),
      makeSearchResult({ url: 'https://duckduckgo.com/l/?uddg=' + encodeURIComponent('https://three.example.com/c?x=1') }),
    ];
    const [n1, n2, n3] = normalizer.normalize(results, 'duckduckgo');

    expect(new Set([n1.deduplicationKey, n2.deduplicationKey, n3.deduplicationKey]).size).toBe(3);
    expect(deduplicator.deduplicate([n1, n2, n3])).toHaveLength(3);
    expect(n3.deduplicationKey).toBe('https://three.example.com/c?x=1');
  });

  it('4. URLs diferentes com mesmo destino normalizado sao deduplicadas', () => {
    const results = [
      makeSearchResult({ title: 'Direct', url: 'https://example.com/page' }),
      makeSearchResult({ title: 'Redirect', url: ddgHref('https://example.com/page', 'changed-rut') }),
      makeSearchResult({ title: 'Trailing slash', url: 'https://example.com/page/' }),
      makeSearchResult({ title: 'Tracking', url: 'https://example.com/page?utm_source=news&utm_medium=email' }),
      makeSearchResult({ title: 'Host case', url: 'https://EXAMPLE.COM/page' }),
      makeSearchResult({ title: 'Fragment', url: 'https://example.com/page#section' }),
    ];
    const normalized = normalizer.normalize(results, 'duckduckgo');

    expect(new Set(normalized.map(r => r.deduplicationKey))).toEqual(
      new Set(['https://example.com/page'])
    );
    expect(deduplicator.deduplicate(normalized)).toHaveLength(1);
  });

  it('4b. Parametros de query significativos distinguem destinos; ordem nao importa', () => {
    const [a] = normalizer.normalize([makeSearchResult({ url: 'https://shop.example.com/item?id=1' })], 'duckduckgo');
    const [b] = normalizer.normalize([makeSearchResult({ url: 'https://shop.example.com/item?id=2' })], 'duckduckgo');
    const [c] = normalizer.normalize([makeSearchResult({ url: 'https://shop.example.com/item?b=2&a=1' })], 'duckduckgo');
    const [d] = normalizer.normalize([makeSearchResult({ url: 'https://shop.example.com/item?a=1&b=2' })], 'duckduckgo');

    expect(a.deduplicationKey).not.toBe(b.deduplicationKey);
    expect(a.deduplicationKey).toBe('https://shop.example.com/item?id=1');
    expect(c.deduplicationKey).toBe(d.deduplicationKey);
  });

  it('5. URLs invalidas sao descartadas pelo parser', () => {
    const html = pageHtml([
      `<div class="result"><h2 class="result__title"><a href="javascript:alert(1)">Bad scheme</a></h2><a class="result__snippet">S</a></div>`,
      `<div class="result"><h2 class="result__title"><a href="">Empty href</a></h2><a class="result__snippet">S</a></div>`,
      `<div class="result"><h2 class="result__title"><a href="//duckduckgo.com/l/?uddg=${encodeURIComponent('::not-a-url::')}&rut=x">Bad uddg</a></h2><a class="result__snippet">S</a></div>`,
      `<div class="result"><h2 class="result__title"><a href="ftp://files.example.com/x">FTP</a></h2><a class="result__snippet">S</a></div>`,
      resultHtml({ title: 'Good', destination: 'https://good.example.com/ok' }),
    ]);

    const results = parse(provider, html);
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('Good');

    const internals = provider as unknown as ParserInternals;
    expect(internals.cleanUrl('')).toBeNull();
    expect(internals.cleanUrl('http://')).toBeNull();
    expect(internals.cleanUrl('https://duckduckgo.com/l/?uddg=' + encodeURIComponent('javascript:alert(1)'))).toBeNull();
  });

  it('6. Resultados sem titulo ou sem URL valida sao descartados; sem snippet sao preservados', () => {
    const html = pageHtml([
      `<div class="result"><h2 class="result__title"><a href="${ddgHref('https://a.example.com/1')}">   </a></h2><a class="result__snippet">No title</a></div>`,
      `<div class="result"><a class="result__snippet">No anchor at all</a></div>`,
      `<div class="result"><h2 class="result__title"><a>No href and no url element</a></h2><a class="result__snippet">No url</a></div>`,
      `<div class="result"><h2 class="result__title"><a href="${ddgHref('https://kept.example.com/page')}">Kept without snippet</a></h2></div>`,
    ]);

    const results = parse(provider, html);
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe('Kept without snippet');
    expect(results[0].url).toBe('https://kept.example.com/page');
    expect(results[0].snippet).toBe('');
  });

  it('7. Multiplas queries preservam resultados independentes', () => {
    const htmlA = pageHtml([
      resultHtml({ title: 'A1', destination: 'https://alpha.example.com/1' }),
      resultHtml({ title: 'A2', destination: 'https://alpha.example.com/2' }),
    ]);
    const htmlB = pageHtml([
      resultHtml({ title: 'B1', destination: 'https://beta.example.com/1' }),
      resultHtml({ title: 'B2', destination: 'https://beta.example.com/2' }),
      resultHtml({ title: 'B3', destination: 'https://beta.example.com/3' }),
    ]);

    const resultsA = deduplicator.deduplicate(
      normalizer.normalize(parse(provider, htmlA), 'duckduckgo')
    );
    const resultsB = deduplicator.deduplicate(
      normalizer.normalize(parse(provider, htmlB), 'duckduckgo')
    );

    expect(resultsA).toHaveLength(2);
    expect(resultsB).toHaveLength(3);
    const urlsA = new Set(resultsA.map(r => r.url));
    for (const r of resultsB) {
      expect(urlsA.has(r.url)).toBe(false);
      expect(r.url).toMatch(/^https:\/\/beta\.example\.com\//);
    }
  });

  it('8. Fallback continua funcionando quando o DuckDuckGo falha', async () => {
    const ddg = new DuckDuckGoSearchProvider();
    vi.spyOn(ddg as unknown as { makeRequest: (...args: unknown[]) => Promise<unknown> }, 'makeRequest')
      .mockRejectedValue(new Error('429 rate limit'));

    const jinaConfig: ProviderConfig = {
      name: 'jina', enabled: true, priority: 2, timeoutMs: 5000, maxRetries: 0,
    };
    const jina: SearchProvider = {
      name: 'jina',
      displayName: 'jina',
      requiresApiKey: false,
      freeTierLimits: {},
      initialize: vi.fn().mockResolvedValue(undefined),
      search: vi.fn().mockResolvedValue({
        results: [makeSearchResult({ provider: 'jina', url: 'https://jina.example.com/ok' })],
        provider: 'jina',
        query: 'q',
        tookMs: 5,
        page: 1,
        perPage: 10,
        fromCache: false,
      } as SearchResponse),
      healthCheck: vi.fn().mockResolvedValue({
        provider: 'jina', healthy: true, lastCheck: new Date(), consecutiveFailures: 0, circuitOpen: false,
      }),
      getQuotaStatus: vi.fn().mockResolvedValue({
        provider: 'jina', used: 0, limit: Infinity, remaining: Infinity,
        resetAt: new Date(), isExhausted: false,
      }),
      validateConfig: vi.fn().mockReturnValue(true),
      getConfig: vi.fn().mockReturnValue(jinaConfig),
      updateConfig: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };

    const ddgAsProvider: SearchProvider = {
      name: 'duckduckgo',
      displayName: 'duckduckgo',
      requiresApiKey: false,
      freeTierLimits: {},
      initialize: vi.fn().mockResolvedValue(undefined),
      search: (query) => ddg.search(query),
      healthCheck: vi.fn().mockResolvedValue({
        provider: 'duckduckgo', healthy: false, lastCheck: new Date(),
        consecutiveFailures: 1, circuitOpen: false,
      }),
      getQuotaStatus: vi.fn().mockResolvedValue({
        provider: 'duckduckgo', used: 0, limit: Infinity, remaining: Infinity,
        resetAt: new Date(), isExhausted: false,
      }),
      validateConfig: vi.fn().mockReturnValue(true),
      getConfig: vi.fn().mockReturnValue({
        name: 'duckduckgo', enabled: true, priority: 1, timeoutMs: 5000, maxRetries: 0,
      }),
      updateConfig: vi.fn(),
      shutdown: vi.fn().mockResolvedValue(undefined),
    };

    const manager = new ProviderManager({ threshold: 5, timeoutMs: 1000, resetTimeoutMs: 100 });
    manager.register(ddgAsProvider);
    manager.register(jina);

    const { result, provider: usedProvider } = await manager.executeWithFallback(
      async p => p.search({ query: 'typescript tutorials', options: { maxResults: 5 } }),
      ['duckduckgo', 'jina'],
      5
    );

    expect(usedProvider).toBe('jina');
    expect(result.results).toHaveLength(1);
    expect(result.results[0].url).toBe('https://jina.example.com/ok');
  });

  it('9. Parser suporta variacoes relevantes do HTML do DuckDuckGo', () => {
    const variations = pageHtml([
      // a.result__a sem wrapper h2, href relativo /l/
      `<div class="result"><a class="result__a" href="/l/?uddg=${encodeURIComponent('https://v1.example.com/a')}">V1</a><a class="result__snippet">S1</a></div>`,
      // href absoluto https://duckduckgo.com/l/?uddg=...
      `<div class="result"><h2 class="result__title"><a href="https://duckduckgo.com/l/?uddg=${encodeURIComponent('https://v2.example.com/b?x=1&y=2')}&rut=z">V2</a></h2><a class="result__snippet">S2</a></div>`,
      // destino direto, sem redirect
      `<div class="result"><h2 class="result__title"><a href="https://v3.example.com/direct">V3</a></h2><a class="result__snippet">S3</a></div>`,
      // entidade &amp; no href
      `<div class="result"><h2 class="result__title"><a href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://v4.example.com/e?a=1')}&amp;rut=q">V4</a></h2><a class="result__snippet">S4</a></div>`,
      // ancora sem href: fallback para texto de .result__url
      `<div class="result"><h2 class="result__title"><a>V5</a></h2><a class="result__snippet">S5</a><a class="result__url">v5.example.com/page</a></div>`,
      // elementos extras dentro de .result nao devem multiplicar o registro
      `<div class="result"><h2 class="result__title"><a href="${ddgHref('https://v6.example.com/f')}">V6</a></h2><a class="result__snippet">S6</a><span class="result__url">v6.example.com</span><div class="result__extras"><a href="https://ad.example.com">Ad</a></div></div>`,
    ]);

    const results = parse(provider, variations);
    expect(results.map(r => r.title)).toEqual(['V1', 'V2', 'V3', 'V4', 'V5', 'V6']);
    expect(results.map(r => r.url)).toEqual([
      'https://v1.example.com/a',
      'https://v2.example.com/b?x=1&y=2',
      'https://v3.example.com/direct',
      'https://v4.example.com/e?a=1',
      'https://v5.example.com/page',
      'https://v6.example.com/f',
    ]);
    expect(results.map(r => r.snippet)).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
  });

  it('10. Ordem preservada, limite aplicado e deduplicacao ordena por score', async () => {
    const parsed = parse(provider, tenResultsHtml());
    expect(parsed.map(r => r.title)).toEqual(
      Array.from({ length: 10 }, (_, i) => `Title ${i + 1}`)
    );

    vi.spyOn(provider as unknown as { makeRequest: (...args: unknown[]) => Promise<unknown> }, 'makeRequest')
      .mockResolvedValue(tenResultsHtml());
    const response = await provider.search({ query: 'typescript', options: { maxResults: 3 } });

    expect(response.results).toHaveLength(3);
    expect(response.results.map(r => r.title)).toEqual(['Title 1', 'Title 2', 'Title 3']);
    expect(response.totalResults).toBe(10);
    expect(response.perPage).toBe(3);

    const deduped = deduplicator.deduplicate(normalizer.normalize(response.results, 'duckduckgo'));
    expect(deduped).toHaveLength(3);
    for (let i = 1; i < deduped.length; i++) {
      expect(deduped[i - 1].normalizedScore).toBeGreaterThanOrEqual(deduped[i].normalizedScore);
    }
    expect(deduped.map(r => r.title)).toEqual(['Title 1', 'Title 2', 'Title 3']);
  });

  it('pipeline completo: 10 resultados reais sobrevivem a normalizacao e deduplicacao', () => {
    const parsed = parse(provider, tenResultsHtml());
    const deduped = deduplicator.deduplicate(normalizer.normalize(parsed, 'duckduckgo'));

    expect(deduped).toHaveLength(10);
    expect(new Set(deduped.map(r => r.deduplicationKey)).size).toBe(10);
    expect(new Set(deduped.map(r => r.url)).size).toBe(10);
  });
});
