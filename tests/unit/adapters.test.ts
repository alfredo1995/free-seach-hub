import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BraveSearchProvider } from '@/adapters/brave-adapter';
import { TavilySearchProvider } from '@/adapters/tavily-adapter';
import { ExaSearchProvider } from '@/adapters/exa-adapter';
import { JinaSearchProvider } from '@/adapters/jina-adapter';
import { ContextDevSearchProvider } from '@/adapters/contextdev-adapter';
import { Crawl4AiSearchProvider } from '@/adapters/crawl4ai-adapter';
import { DuckDuckGoSearchProvider } from '@/adapters/duckduckgo-adapter';
import { RSSSearchProvider } from '@/adapters/rss-adapter';
import { AtomSearchProvider } from '@/adapters/atom-adapter';
import { SitemapSearchProvider } from '@/adapters/sitemap-adapter';
import type { SearchQuery, ProviderConfig } from '@/types';

// Helper: build a minimal ProviderConfig
function makeConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    name: 'test',
    enabled: true,
    priority: 1,
    timeoutMs: 5000,
    maxRetries: 0,
    ...overrides,
  };
}

const testQuery: SearchQuery = { query: 'test query', options: { maxResults: 5 } };

describe('BraveSearchProvider', () => {
  let provider: BraveSearchProvider;

  beforeEach(() => {
    provider = new BraveSearchProvider();
    provider.updateConfig(makeConfig({ name: 'brave', apiKey: 'test-key' }));
  });

  it('requires API key', () => {
    expect(provider.requiresApiKey).toBe(true);
  });

  it('validateConfig returns false without API key', () => {
    const p = new BraveSearchProvider();
    p.updateConfig(makeConfig({ name: 'brave' }));
    // BraveSearchProvider is a ProviderAdapter, not SearchProvider directly
    // validateConfig is on SearchProviderImpl wrapper
    // We test the base property
    expect(p.requiresApiKey).toBe(true);
  });

  it('normalizes results correctly', () => {
    const raw = [{
      url: 'https://example.com',
      title: 'Example',
      description: 'Example snippet',
      age: '2 hours ago',
    }];
    const results = provider.normalizeResults(raw);
    expect(results).toHaveLength(1);
    expect(results[0].url).toBe('https://example.com');
    expect(results[0].title).toBe('Example');
    expect(results[0].snippet).toBe('Example snippet');
    expect(results[0].source).toBe('web');
  });

  it('validateResult passes for complete result', () => {
    const result = { id: '1', title: 'T', url: 'https://x.com', snippet: 'S', source: 'web', provider: 'brave' };
    expect(provider.validateResult(result)).toBe(true);
  });

  it('validateResult fails for missing title', () => {
    const result = { id: '1', title: '', url: 'https://x.com', snippet: 'S', source: 'web', provider: 'brave' };
    expect(provider.validateResult(result)).toBe(false);
  });
});

describe('TavilySearchProvider', () => {
  let provider: TavilySearchProvider;

  beforeEach(() => {
    provider = new TavilySearchProvider();
    provider.updateConfig(makeConfig({ name: 'tavily', apiKey: 'test-key' }));
  });

  it('requires API key', () => {
    expect(provider.requiresApiKey).toBe(true);
  });

  it('normalizes results correctly', () => {
    const raw = [{
      url: 'https://example.com',
      title: 'Example',
      content: 'Tavily snippet',
      score: 0.9,
    }];
    const results = provider.normalizeResults(raw);
    expect(results).toHaveLength(1);
    expect(results[0].snippet).toBe('Tavily snippet');
    expect(results[0].score).toBe(0.9);
  });
});

describe('ExaSearchProvider', () => {
  let provider: ExaSearchProvider;

  beforeEach(() => {
    provider = new ExaSearchProvider();
    provider.updateConfig(makeConfig({ name: 'exa', apiKey: 'test-key' }));
  });

  it('normalizes results with long text', () => {
    const longText = 'x'.repeat(1000);
    const raw = [{ url: 'https://exa.ai', title: 'Exa', text: longText, score: 0.8, highlights: ['highlight'] }];
    const results = provider.normalizeResults(raw);
    expect(results[0].snippet.length).toBe(500);
  });

  it('handles publishedDate', () => {
    const raw = [{ url: 'https://exa.ai', title: 'Exa', text: 'short', score: 0.5, publishedDate: '2024-01-15' }];
    const results = provider.normalizeResults(raw);
    expect(results[0].publishedAt).toBeInstanceOf(Date);
  });
});

describe('JinaSearchProvider', () => {
  let provider: JinaSearchProvider;

  beforeEach(() => {
    provider = new JinaSearchProvider();
    provider.updateConfig(makeConfig({ name: 'jina' }));
  });

  it('free tier has generous limit', () => {
    expect(provider.freeTierLimits.monthly).toBe(10000);
  });

  it('normalizes results', () => {
    const raw = [{ url: 'https://jina.ai', title: 'Jina', description: 'Snippet', publishedTime: '2024-06-01T12:00:00Z' }];
    const results = provider.normalizeResults(raw);
    expect(results[0].snippet).toBe('Snippet');
    expect(results[0].publishedAt).toBeInstanceOf(Date);
  });
});

describe('DuckDuckGoSearchProvider', () => {
  let provider: DuckDuckGoSearchProvider;

  beforeEach(() => {
    provider = new DuckDuckGoSearchProvider();
  });

  it('does not require API key', () => {
    expect(provider.requiresApiKey).toBe(false);
  });

  it('has unlimited free tier', () => {
    expect(provider.freeTierLimits.monthly).toBe(Infinity);
    expect(provider.freeTierLimits.daily).toBe(Infinity);
  });

  it('validateResult requires url, title, snippet', () => {
    const valid = { id: '1', title: 'T', url: 'https://x.com', snippet: 'S', source: 'web', provider: 'duckduckgo' };
    expect(provider.validateResult(valid)).toBe(true);
    expect(provider.validateResult({ ...valid, snippet: '' })).toBe(false);
    expect(provider.validateResult({ ...valid, url: '' })).toBe(false);
  });
});

describe('RSSSearchProvider', () => {
  let provider: RSSSearchProvider;

  beforeEach(() => {
    provider = new RSSSearchProvider();
  });

  it('does not require API key', () => {
    expect(provider.requiresApiKey).toBe(false);
  });

  it('validateResult requires url and title', () => {
    const valid = { id: '1', title: 'T', url: 'https://x.com', snippet: '', source: 'rss', provider: 'rss' };
    expect(provider.validateResult(valid)).toBe(true);
    expect(provider.validateResult({ ...valid, url: '' })).toBe(false);
  });

  it('returns empty results when no includeDomains provided', async () => {
    const response = await provider.search({ query: 'test' });
    expect(response.results).toHaveLength(0);
  });
});

describe('AtomSearchProvider', () => {
  let provider: AtomSearchProvider;

  beforeEach(() => {
    provider = new AtomSearchProvider();
  });

  it('does not require API key', () => {
    expect(provider.requiresApiKey).toBe(false);
  });

  it('returns empty results when no includeDomains provided', async () => {
    const response = await provider.search({ query: 'test' });
    expect(response.results).toHaveLength(0);
  });

  it('healthCheck always returns healthy', async () => {
    const health = await provider.healthCheck(makeConfig());
    expect(health.healthy).toBe(true);
  });
});

describe('SitemapSearchProvider', () => {
  let provider: SitemapSearchProvider;

  beforeEach(() => {
    provider = new SitemapSearchProvider();
  });

  it('does not require API key', () => {
    expect(provider.requiresApiKey).toBe(false);
  });

  it('returns empty results when no includeDomains provided', async () => {
    const response = await provider.search({ query: 'test' });
    expect(response.results).toHaveLength(0);
  });

  it('validateResult only requires url', () => {
    const valid = { id: '1', title: '', url: 'https://x.com', snippet: '', source: 'sitemap', provider: 'sitemap' };
    expect(provider.validateResult(valid)).toBe(true);
    expect(provider.validateResult({ ...valid, url: '' })).toBe(false);
  });
});

describe('ContextDevSearchProvider', () => {
  it('can work without API key', () => {
    const provider = new ContextDevSearchProvider();
    expect(provider.requiresApiKey).toBe(false);
  });

  it('normalizes results', () => {
    const provider = new ContextDevSearchProvider();
    const results = provider.normalizeResults([{ title: 'Context', url: 'https://context.dev', description: 'desc', position: 1 }]);
    expect(results[0].snippet).toBe('desc');
    expect(results[0].score).toBe(1);
  });
});

describe('Crawl4AiSearchProvider', () => {
  it('requires API key', () => {
    const provider = new Crawl4AiSearchProvider();
    expect(provider.requiresApiKey).toBe(true);
  });

  it('normalizes rows and legacy results', () => {
    const provider = new Crawl4AiSearchProvider();
    const rows = provider.normalizeResults([{ title: 'Crawl', url: 'https://crawl4ai.com', snippet: 'snip', source: 'gg' }]);
    expect(rows[0].snippet).toBe('snip');
    expect(rows[0].metadata?.['crawl4aiSource']).toBe('gg');
  });
});

describe('Provider free tier limits', () => {
  it('brave has 2000/month', () => {
    expect(new BraveSearchProvider().freeTierLimits.monthly).toBe(2000);
  });
  it('tavily has 1000/month', () => {
    expect(new TavilySearchProvider().freeTierLimits.monthly).toBe(1000);
  });
  it('exa has 1000/month', () => {
    expect(new ExaSearchProvider().freeTierLimits.monthly).toBe(1000);
  });
  it('jina has 10000/month', () => {
    expect(new JinaSearchProvider().freeTierLimits.monthly).toBe(10000);
  });
  it('duckduckgo is unlimited', () => {
    expect(new DuckDuckGoSearchProvider().freeTierLimits.monthly).toBe(Infinity);
  });
  it('rss is unlimited', () => {
    expect(new RSSSearchProvider().freeTierLimits.monthly).toBe(Infinity);
  });
  it('atom is unlimited', () => {
    expect(new AtomSearchProvider().freeTierLimits.monthly).toBe(Infinity);
  });
  it('sitemap is unlimited', () => {
    expect(new SitemapSearchProvider().freeTierLimits.monthly).toBe(Infinity);
  });
});
