import { z } from 'zod';
import type { ProviderConfig, SearchQuery } from '@/types';
import { SearchApiAdapter } from './search-api-adapter';

const hit = z.object({
  url: z.string(), title: z.string(), snippet: z.string().nullish(), excerpts: z.array(z.string()).nullish(),
});
const response = z.object({ results: z.array(z.unknown()) });

export class BrowserbaseProvider extends SearchApiAdapter {
  constructor() { super('browserbase', 'https://api.browserbase.com'); }

  protected async executeSearch({ query, options }: SearchQuery, config: ProviderConfig) {
    if (config.verifyFreeAccount) throw new Error('Política de cobrança Browserbase sem confirmação');
    const data = response.parse(await this.makeRequest('post', '/v1/search', {
      provider: 'parallel', mode: 'fast', query, numResults: Math.min(options?.maxResults ?? 10, 25), excerpts: true,
    }, undefined, { 'X-BB-API-Key': config.apiKey ?? '' }));
    return { rawResults: data.results };
  }

  override normalizeResults(items: unknown[]) {
    return items.flatMap(item => {
      const parsed = hit.safeParse(item);
      if (!parsed.success) return [];
      const { url, title, snippet, excerpts } = parsed.data;
      return [{ id: this.generateId(), title, url, snippet: snippet ?? excerpts?.join(' ') ?? '', source: 'web', provider: this.providerName }];
    });
  }
}
