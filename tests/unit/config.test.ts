import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConfigurationManager } from '@/config';

describe('ConfigurationManager', () => {
  let configManager: ConfigurationManager;

  beforeEach(() => {
    configManager = new ConfigurationManager();
    vi.resetModules();
  });

  it('should load default configuration', () => {
    const config = configManager.load();

    expect(config.server.host).toBe(process.env.HOST || '127.0.0.1');
    expect(config.server.port).toBe(3000);
    // In test environment, NODE_ENV is set to 'test'
    expect(['development', 'test']).toContain(config.server.nodeEnv);
    expect(config.server.logLevel).toBe('info');
    expect(config.databaseUrl).toBe('sqlite:./data/free-search-hub.db');
    expect(config.quotaResetDay).toBe(1);
  });

  it('should parse provider configurations', () => {
    const config = configManager.load();

    expect(config.providers.brave).toBeDefined();
    expect(config.providers.tavily).toBeDefined();
    expect(config.providers.exa).toBeDefined();
    expect(config.providers.jina).toBeDefined();
    expect(config.providers.scraperapi).toBeDefined();
    expect(config.providers.scrapingbee).toBeDefined();
    expect(config.providers.zenrows).toBeDefined();
    expect(config.providers.apify).toBeDefined();
    expect(config.providers.zyte).toBeDefined();
    expect(config.providers.firecrawl).toBeDefined();
    expect(config.providers.contextdev).toBeDefined();
    expect(config.providers.linkup).toBeDefined();
    expect(config.providers.searchapi).toBeDefined();
    expect(config.providers.serper).toBeDefined();
    expect(config.providers.youcom).toBeDefined();
    expect(config.providers.parallel).toBeDefined();
    expect(config.providers.crawl4ai).toBeDefined();
    expect(config.providers.duckduckgo).toBeDefined();
    expect(config.providers.rss).toBeDefined();
    expect(config.providers.atom).toBeDefined();
    expect(config.providers.sitemap).toBeDefined();
  });

  it('should have correct default fallback order', () => {
    const config = configManager.load();

    // FALLBACK_ORDER is empty by default, but providers are ordered by priority
    expect(config.fallback.providers).toBeDefined();
    expect(config.fallback.maxFallbacks).toBe(5);
    expect(config.fallback.cooldownMs).toBe(30000);
  });

  it('should have circuit breaker defaults', () => {
    const config = configManager.load();

    expect(config.circuitBreaker.threshold).toBe(5);
    expect(config.circuitBreaker.timeoutMs).toBe(60000);
    expect(config.circuitBreaker.resetTimeoutMs).toBe(30000);
  });

  it('should have cache defaults', () => {
    const config = configManager.load();

    expect(config.cache.enabled).toBe(true);
    expect(config.cache.ttlSeconds).toBe(300);
  });

  it('should have discovery defaults', () => {
    const config = configManager.load();

    expect(config.discovery.userAgent).toContain('FreeSearchHub');
    expect(config.discovery.respectRobotsTxt).toBe(true);
    expect(config.discovery.maxConcurrent).toBe(5);
  });

  it('should get enabled providers', () => {
    const config = configManager.load();
    const enabled = configManager.getEnabledProviders();

    expect(enabled.length).toBeGreaterThan(0);
    expect(enabled.every(p => p.enabled)).toBe(true);
  });

  it('should get fallback order', () => {
    const order = configManager.getFallbackOrder();
    expect(Array.isArray(order)).toBe(true);
  });
});
