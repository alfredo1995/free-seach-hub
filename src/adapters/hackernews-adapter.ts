import { z } from 'zod';
import type { SearchQuery } from '@/types';
import { SearchApiAdapter } from './search-api-adapter';

const story = z.object({ title: z.string(), url: z.string().nullish(), objectID: z.string(), created_at: z.string() });
const response = z.object({ hits: z.array(z.unknown()), nbHits: z.number() });

export class HackerNewsSearchProvider extends SearchApiAdapter {
  override readonly requiresApiKey = false;

  constructor() { super('hackernews', 'https://hn.algolia.com'); }

  protected async executeSearch({ query, options }: SearchQuery) {
    const data = response.parse(await this.makeRequest('get', '/api/v1/search', undefined, {
      query, tags: 'story', hitsPerPage: options?.maxResults ?? 10,
      numericFilters: options?.recencyDays ? 'created_at_i>' + Math.floor(Date.now() / 1000 - options.recencyDays * 86400) : undefined,
    }));
    return { rawResults: data.hits, totalResults: data.nbHits };
  }

  override normalizeResults(items: unknown[]) {
    return items.flatMap(item => {
      const parsed = story.safeParse(item);
      if (!parsed.success) return [];
      const { title, url, objectID, created_at } = parsed.data;
      return [{
        id: this.generateId(), title, url: url || 'https://news.ycombinator.com/item?id=' + encodeURIComponent(objectID),
        snippet: '', source: 'web', provider: this.providerName, publishedAt: new Date(created_at),
      }];
    });
  }
}
