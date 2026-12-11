import { z } from 'zod';
import type { ProviderConfig, SearchQuery } from '@/types';
import { readAccountUsage } from '@/providers/account-usage';
import { SearchApiAdapter } from './search-api-adapter';

const page = z.object({
  page: z.object({ url: z.string(), title: z.string(), description: z.string().nullish() }),
});
const response = z.object({ data: z.object({ items: z.array(z.unknown()) }), credits_used: z.number().nonnegative().optional() });

export class SocialCrawlProvider extends SearchApiAdapter {
  constructor() { super('socialcrawl', 'https://www.socialcrawl.dev'); }

  protected async executeSearch({ query, options }: SearchQuery, config: ProviderConfig) {
    if (config.verifyFreeAccount) {
      if (!config.apiKey) throw new Error('Credencial SocialCrawl ausente');
      const account = await readAccountUsage('socialcrawl', config.apiKey, config.timeoutMs);
      if (!account.freePlan) throw new Error('Recarga automática ou cartão SocialCrawl sem bloqueio comprovado');
      if ((account.remaining ?? 0) < 2) throw new Error('Quota exceeded (402)');
    }
    const data = response.parse(await this.makeRequest('get', '/v1/web/search', undefined, {
      query, sources: 'web', limit: Math.min(options?.maxResults ?? 10, 10),
    }, { 'x-api-key': config.apiKey ?? '' }));
    return { rawResults: data.data.items, usage: data.credits_used === undefined ? undefined : { credits: data.credits_used } };
  }

  override normalizeResults(items: unknown[]) {
    return items.flatMap(item => {
      const parsed = page.safeParse(item);
      if (!parsed.success) return [];
      const { url, title, description } = parsed.data.page;
      return [{ id: this.generateId(), title, url, snippet: description ?? '', source: 'web', provider: this.providerName }];
    });
  }
}
