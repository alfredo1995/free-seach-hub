import type { SearchQuery, SearchResult, ProviderConfig } from '@/types';
import { SearchApiAdapter, type SearchApiPayload } from './search-api-adapter';

interface YouComWebResult {
  url?: string;
  title?: string;
  description?: string;
  snippets?: string[];
  page_age?: string;
  thumbnail_url?: string;
  favicon_url?: string;
}

interface YouComSearchResponse {
  results?: {
    web?: YouComWebResult[];
  };
}

export class YouComSearchProvider extends SearchApiAdapter {
  readonly displayName = 'You.com';
  override readonly requiresApiKey = false;

  constructor() {
    super('youcom', 'https://api.you.com');
  }

  protected override async executeSearch(query: SearchQuery, config: ProviderConfig): Promise<SearchApiPayload> {
    const { query: q, options } = query;
    if (!config.apiKey) return this.searchFreeProfile(query);
    const payload: Record<string, unknown> = {
      query: q,
      count: Math.min(options?.maxResults || 10, 100),
      safesearch: options?.safeSearch === false ? 'off' : 'moderate',
    };

    const language = this.normalizeLanguage(options?.language);
    if (language) payload['language'] = language;
    if (options?.region) payload['country'] = options.region.toUpperCase();
    if (options?.includeDomains?.length) payload['include_domains'] = options.includeDomains;
    if (options?.excludeDomains?.length) payload['exclude_domains'] = options.excludeDomains;
    if (options?.recencyDays) {
      const days = options.recencyDays;
      payload['freshness'] = days <= 1 ? 'day' : days <= 7 ? 'week' : days <= 30 ? 'month' : 'year';
    }

    const data = await this.makeRequest<YouComSearchResponse>('post', '/v1/search', payload, undefined, {
      'X-API-Key': config.apiKey || '',
    });

    return { rawResults: data.results?.web || [] };
  }

  private async searchFreeProfile({ query, options }: SearchQuery): Promise<SearchApiPayload> {
    const filters = [
      options?.language ? 'lang:' + options.language.split('-')[0] : '',
      options?.region ? 'loc:' + options.region.split('-')[0] : '',
      ...(options?.includeDomains ?? []).map(domain => 'site:' + domain),
      ...(options?.excludeDomains ?? []).map(domain => '-site:' + domain),
    ].filter(Boolean);
    const text = [...query.trim().split(/\s+/), ...filters].slice(0, 50).join(' ').slice(0, 400);
    const days = options?.recencyDays;
    const { structured, content } = await this.callMcpTool('https://api.you.com/mcp?profile=free', 'you-search', {
      query: text, count: Math.min(options?.maxResults || 10, 100),
      ...(days ? { freshness: days <= 1 ? 'day' : days <= 7 ? 'week' : days <= 30 ? 'month' : 'year' } : {}),
    });
    const result = (structured ?? (content ? JSON.parse(content) : undefined)) as YouComSearchResponse | undefined;
    if (!Array.isArray(result?.results?.web)) throw new Error('You.com retornou uma resposta de busca inválida');
    return { rawResults: result.results.web };
  }

  private normalizeLanguage(language?: string): string | undefined {
    if (!language) return undefined;
    const normalized = language.trim().toLowerCase();
    const map: Record<string, string> = {
      ar: 'AR', eu: 'EU', bn: 'BN', bg: 'BG', ca: 'CA', 'zh-cn': 'ZH-HANS', 'zh-hans': 'ZH-HANS', 'zh-tw': 'ZH-HANT', 'zh-hant': 'ZH-HANT',
      hr: 'HR', cs: 'CS', da: 'DA', nl: 'NL', en: 'EN', 'en-gb': 'EN-GB', et: 'ET', fi: 'FI', fr: 'FR', gl: 'GL', de: 'DE', el: 'EL',
      gu: 'GU', he: 'HE', hi: 'HI', hu: 'HU', is: 'IS', it: 'IT', ja: 'JA', kn: 'KN', ko: 'KO', lv: 'LV', lt: 'LT', ms: 'MS',
      ml: 'ML', mr: 'MR', nb: 'NB', no: 'NB', pl: 'PL', 'pt-br': 'PT-BR', pt: 'PT-BR', 'pt-pt': 'PT-PT', pa: 'PA', ro: 'RO',
      ru: 'RU', sr: 'SR', sk: 'SK', sl: 'SL', es: 'ES', sv: 'SV', ta: 'TA', te: 'TE', th: 'TH', tr: 'TR', uk: 'UK', vi: 'VI',
    };
    const base = normalized.split('-')[0];
    return map[normalized] || (base ? map[base] : undefined);
  }

  override normalizeResults(rawResults: unknown[]): SearchResult[] {
    return (rawResults as YouComWebResult[])
      .filter(item => item.title && item.url)
      .map(item => ({
        id: this.generateId(),
        title: item.title!,
        url: item.url!,
        snippet: item.description || item.snippets?.[0] || '',
        source: 'web',
        provider: this.providerName,
        publishedAt: item.page_age ? new Date(item.page_age) : undefined,
        metadata: {
          thumbnailUrl: item.thumbnail_url,
          faviconUrl: item.favicon_url,
          snippets: item.snippets,
        },
      }));
  }
}
