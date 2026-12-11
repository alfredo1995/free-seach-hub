import { describe, it, expect } from 'vitest';
import { ProviderFactory } from '@/providers/factory';
import type { ProviderConfig } from '@/types';

function makeConfig(name: string, overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    name,
    enabled: true,
    priority: 1,
    timeoutMs: 5000,
    maxRetries: 0,
    ...overrides,
  };
}

describe('ProviderFactory', () => {
  it('lists the 26 implemented providers', () => {
    const available = ProviderFactory.getAvailableProviders();
    expect(available).toHaveLength(26);
    expect(available).toEqual(expect.arrayContaining(['langsearch', 'hasdata', 'browserbase', 'socialcrawl', 'hackernews']));
    expect(available).not.toContain('apish');
    expect(available).toEqual(expect.arrayContaining([
      'brave',
      'tavily',
      'exa',
      'jina',
      'scraperapi',
      'scrapingbee',
      'zenrows',
      'apify',
      'zyte',
      'firecrawl',
      'contextdev',
      'linkup',
      'searchapi',
      'serper',
      'youcom',
      'parallel',
      'crawl4ai',
      'duckduckgo',
      'rss',
      'atom',
      'sitemap',
    ]));
  });

  it('creates a DuckDuckGo provider that does not require API key', () => {
    const p = ProviderFactory.createProvider('duckduckgo', makeConfig('duckduckgo'));
    expect(p.requiresApiKey).toBe(false);
    expect(p.validateConfig()).toBe(true);
  });

  it('creates a Brave provider that fails validateConfig without API key', () => {
    const p = ProviderFactory.createProvider('brave', makeConfig('brave')); // no apiKey
    expect(p.requiresApiKey).toBe(true);
    expect(p.validateConfig()).toBe(false);
  });

  it('creates a Brave provider that passes validateConfig with API key', () => {
    const p = ProviderFactory.createProvider('brave', makeConfig('brave', { apiKey: 'key123' }));
    expect(p.validateConfig()).toBe(true);
  });

  it('creates a Tavily provider that fails validateConfig without API key', () => {
    const p = ProviderFactory.createProvider('tavily', makeConfig('tavily'));
    expect(p.validateConfig()).toBe(false);
  });

  it('creates an Exa provider that can use the free profile without API key', () => {
    const p = ProviderFactory.createProvider('exa', makeConfig('exa'));
    expect(p.validateConfig()).toBe(true);
  });

  it('creates providers that do not require API keys', () => {
    for (const name of ['contextdev', 'duckduckgo', 'rss', 'atom', 'sitemap', 'youcom', 'parallel']) {
      const p = ProviderFactory.createProvider(name, makeConfig(name));
      expect(p.requiresApiKey).toBe(false);
      expect(p.validateConfig()).toBe(true);
    }
  });

  it('creates API providers that fail validateConfig without API key', () => {
    for (const name of ['jina', 'scraperapi', 'scrapingbee', 'zenrows', 'zyte', 'linkup', 'searchapi', 'serper', 'crawl4ai']) {
      const p = ProviderFactory.createProvider(name, makeConfig(name));
      expect(p.requiresApiKey).toBe(true);
      expect(p.validateConfig()).toBe(false);
    }
  });

  it('registra Firecrawl como disponível para acesso público sem chave', () => {
    const provider = ProviderFactory.createProvider('firecrawl', makeConfig('firecrawl'));
    expect(provider.requiresApiKey).toBe(false);
    expect(provider.validateConfig()).toBe(true);
  });

  it('requires actorId for Apify even with API key', () => {
    const withoutActor = ProviderFactory.createProvider('apify', makeConfig('apify', { apiKey: 'token' }));
    expect(withoutActor.validateConfig()).toBe(false);

    const withActor = ProviderFactory.createProvider('apify', makeConfig('apify', { apiKey: 'token', actorId: 'actor' }));
    expect(withActor.validateConfig()).toBe(true);
  });

  it('throws for unknown provider', () => {
    expect(() => ProviderFactory.createProvider('unknown', makeConfig('unknown'))).toThrow('Unknown provider');
  });

  it('provides correct free tier limits', () => {
    const brave = ProviderFactory.createProvider('brave', makeConfig('brave'));
    expect(brave.freeTierLimits.monthly).toBe(2000);

    const jina = ProviderFactory.createProvider('jina', makeConfig('jina'));
    expect(jina.freeTierLimits.monthly).toBe(10000);

    const ddg = ProviderFactory.createProvider('duckduckgo', makeConfig('duckduckgo'));
    expect(ddg.freeTierLimits.monthly).toBe(Infinity);
  });

  it('updateConfig is reflected in getConfig', () => {
    const p = ProviderFactory.createProvider('duckduckgo', makeConfig('duckduckgo'));
    p.updateConfig({ ...p.getConfig(), timeoutMs: 15000 });
    expect(p.getConfig().timeoutMs).toBe(15000);
  });

  it('initialize updates config', async () => {
    const p = ProviderFactory.createProvider('duckduckgo', makeConfig('duckduckgo'));
    const newConfig = makeConfig('duckduckgo', { timeoutMs: 20000 });
    await p.initialize(newConfig);
    expect(p.getConfig().timeoutMs).toBe(20000);
  });

  it('shutdown resolves without error', async () => {
    const p = ProviderFactory.createProvider('rss', makeConfig('rss'));
    await expect(p.shutdown()).resolves.toBeUndefined();
  });
});
