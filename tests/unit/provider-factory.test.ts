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
  it('lists all 8 available providers', () => {
    const available = ProviderFactory.getAvailableProviders();
    expect(available).toHaveLength(8);
    expect(available).toContain('brave');
    expect(available).toContain('tavily');
    expect(available).toContain('exa');
    expect(available).toContain('jina');
    expect(available).toContain('duckduckgo');
    expect(available).toContain('rss');
    expect(available).toContain('atom');
    expect(available).toContain('sitemap');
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

  it('creates an Exa provider that fails validateConfig without API key', () => {
    const p = ProviderFactory.createProvider('exa', makeConfig('exa'));
    expect(p.validateConfig()).toBe(false);
  });

  it('creates free providers that pass validateConfig without API key', () => {
    for (const name of ['duckduckgo', 'rss', 'atom', 'sitemap']) {
      const p = ProviderFactory.createProvider(name, makeConfig(name));
      expect(p.validateConfig()).toBe(true);
    }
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
