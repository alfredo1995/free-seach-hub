import type { SearchProvider, ProviderConfig, ProviderAdapter } from '@/providers/types';
import type { SearchQuery, SearchResponse, ProviderHealthStatus, ProviderQuotaStatus } from '@/types';
import { BraveSearchProvider } from '@/adapters/brave-adapter';
import { TavilySearchProvider } from '@/adapters/tavily-adapter';
import { ExaSearchProvider } from '@/adapters/exa-adapter';
import { JinaSearchProvider } from '@/adapters/jina-adapter';
import { DuckDuckGoSearchProvider } from '@/adapters/duckduckgo-adapter';
import { RSSSearchProvider } from '@/adapters/rss-adapter';
import { AtomSearchProvider } from '@/adapters/atom-adapter';
import { SitemapSearchProvider } from '@/adapters/sitemap-adapter';

export class ProviderFactory {
  private static adapters: Map<string, ProviderAdapter> = new Map();

  static {
    this.adapters.set('brave', new BraveSearchProvider());
    this.adapters.set('tavily', new TavilySearchProvider());
    this.adapters.set('exa', new ExaSearchProvider());
    this.adapters.set('jina', new JinaSearchProvider());
    this.adapters.set('duckduckgo', new DuckDuckGoSearchProvider());
    this.adapters.set('rss', new RSSSearchProvider());
    this.adapters.set('atom', new AtomSearchProvider());
    this.adapters.set('sitemap', new SitemapSearchProvider());
  }

  static createProvider(name: string, config: ProviderConfig): SearchProvider {
    const adapter = this.adapters.get(name);
    if (!adapter) {
      throw new Error(`Unknown provider: ${name}`);
    }

    adapter.updateConfig(config);

    return new SearchProviderImpl(name, adapter, config);
  }

  static getAvailableProviders(): string[] {
    return Array.from(this.adapters.keys());
  }

  static getAdapter(name: string): ProviderAdapter | undefined {
    return this.adapters.get(name);
  }
}

class SearchProviderImpl implements SearchProvider {
  readonly name: string;
  readonly displayName: string;
  readonly requiresApiKey: boolean;
  readonly freeTierLimits: { monthly?: number; daily?: number; requestsPerSecond?: number };

  private adapter: ProviderAdapter;
  private config: ProviderConfig;

  constructor(name: string, adapter: ProviderAdapter, config: ProviderConfig) {
    this.name = name;
    this.adapter = adapter;
    this.config = config;
    this.displayName = adapter.providerName;
    // Jina AI works without an API key (reduced rate limit), so it is not
    // treated as requiring one — see README provider table.
    this.requiresApiKey = adapter.providerName === 'brave' || adapter.providerName === 'tavily' || adapter.providerName === 'exa';
    this.freeTierLimits = this.getFreeTierLimits(name);
  }

  private getFreeTierLimits(name: string): { monthly?: number; daily?: number; requestsPerSecond?: number } {
    const limits: Record<string, { monthly?: number; daily?: number; requestsPerSecond?: number }> = {
      brave: { monthly: 2000, daily: 67 },
      tavily: { monthly: 1000, daily: 33 },
      exa: { monthly: 1000, daily: 33 },
      jina: { monthly: 10000, daily: 333 },
      duckduckgo: { monthly: Infinity, daily: Infinity },
      rss: { monthly: Infinity, daily: Infinity },
      atom: { monthly: Infinity, daily: Infinity },
      sitemap: { monthly: Infinity, daily: Infinity },
    };
    return limits[name] || {};
  }

  async initialize(config: ProviderConfig): Promise<void> {
    this.config = config;
    this.adapter.updateConfig(config);
  }

  updateConfig(config: ProviderConfig): void {
    this.config = { ...this.config, ...config };
    this.adapter.updateConfig(this.config);
  }

  async search(query: SearchQuery): Promise<SearchResponse> {
    return this.adapter.search(query);
  }

  async healthCheck(): Promise<ProviderHealthStatus> {
    return this.adapter.healthCheck(this.config);
  }

  async getQuotaStatus(): Promise<ProviderQuotaStatus> {
    return this.adapter.getQuotaStatus(this.config);
  }

  validateConfig(): boolean {
    if (this.requiresApiKey && !this.config.apiKey) {
      return false;
    }
    return true;
  }

  getConfig(): ProviderConfig {
    return this.config;
  }

  async shutdown(): Promise<void> {
    // No cleanup needed for current adapters
  }
}