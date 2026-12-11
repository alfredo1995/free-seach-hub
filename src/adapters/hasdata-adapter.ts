import { z } from 'zod';
import type { ProviderConfig, SearchQuery } from '@/types';
import { SearchApiAdapter } from './search-api-adapter';

const organic = z.object({ link: z.string(), title: z.string(), snippet: z.string().nullish() });
const response = z.object({ organicResults: z.array(z.unknown()).default([]) });

export class HasDataProvider extends SearchApiAdapter {
  constructor() { super('hasdata', 'https://api.hasdata.com'); }

  protected async executeSearch({ query, options }: SearchQuery, config: ProviderConfig) {
    if (config.verifyFreeAccount) throw new Error('Política de cobrança HasData sem confirmação');
    const data = response.parse(await this.makeRequest('get', '/scrape/google/serp', undefined, {
      q: query, gl: options?.region?.split('-').at(-1)?.toLowerCase(), hl: options?.language?.split('-')[0],
    }, { 'x-api-key': config.apiKey ?? '' }));
    return { rawResults: data.organicResults };
  }

  override normalizeResults(items: unknown[]) {
    return items.flatMap(item => {
      const parsed = organic.safeParse(item);
      if (!parsed.success) return [];
      const { link, title, snippet } = parsed.data;
      return [{ id: this.generateId(), title, url: link, snippet: snippet ?? '', source: 'web', provider: this.providerName }];
    });
  }
}
