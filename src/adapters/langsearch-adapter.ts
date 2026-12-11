import { z } from 'zod';
import type { ProviderConfig, SearchQuery } from '@/types';
import { SearchApiAdapter } from './search-api-adapter';

const hit = z.object({ name: z.string(), url: z.string(), snippet: z.string().nullish() });
const response = z.object({
  code: z.number().optional(),
  data: z.object({ webPages: z.object({ value: z.array(z.unknown()) }).nullish() }),
  usage: z.object({ input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative() }).optional(),
});

export class LangSearchProvider extends SearchApiAdapter {
  constructor() { super('langsearch', 'https://api.langsearch.com'); }

  protected async executeSearch({ query, options }: SearchQuery, config: ProviderConfig) {
    const data = response.parse(await this.makeRequest('post', '/v1/web-search', {
      query,
      count: options?.maxResults ?? 10,
      contents: { text: false },
      freshness: options?.recencyDays
        ? new Date(Date.now() - options.recencyDays * 86400000).toISOString().slice(0, 10) + '..' + new Date().toISOString().slice(0, 10)
        : 'noLimit',
      includeDomains: options?.includeDomains,
      excludeDomains: options?.excludeDomains,
    }, undefined, { Authorization: 'Bearer ' + config.apiKey }));
    if (data.code !== undefined && data.code !== 200) throw new Error('LangSearch recusou a consulta (' + data.code + ')');
    return {
      rawResults: data.data.webPages?.value ?? [],
      usage: data.usage && { tokens: data.usage.input_tokens + data.usage.output_tokens },
    };
  }

  override normalizeResults(items: unknown[]) {
    return items.flatMap(item => {
      const parsed = hit.safeParse(item);
      if (!parsed.success) return [];
      const { name, url, snippet } = parsed.data;
      return [{ id: this.generateId(), title: name, url, snippet: snippet ?? '', source: 'web', provider: this.providerName }];
    });
  }
}
