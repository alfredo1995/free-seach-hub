export type ProviderCategory = 'search' | 'scraping' | 'crawling' | 'discovery';

type Definition = readonly [category: ProviderCategory, authentication: 'required' | 'optional' | 'none', documentation: string];

export const providerCatalog: Readonly<Record<string, Definition>> = {
  brave: ['search', 'required', 'https://api-dashboard.search.brave.com/app/documentation/web-search/get-started'],
  tavily: ['search', 'required', 'https://docs.tavily.com/documentation/api-reference/endpoint/search'],
  exa: ['search', 'optional', 'https://exa.ai/mcp'],
  jina: ['search', 'required', 'https://jina.ai/reader/'],
  scraperapi: ['scraping', 'required', 'https://docs.scraperapi.com/'],
  scrapingbee: ['scraping', 'required', 'https://www.scrapingbee.com/documentation/'],
  zenrows: ['scraping', 'required', 'https://docs.zenrows.com/'],
  apify: ['scraping', 'required', 'https://docs.apify.com/api/v2'],
  zyte: ['scraping', 'required', 'https://docs.zyte.com/zyte-api/'],
  firecrawl: ['search', 'optional', 'https://docs.firecrawl.dev/features/search'],
  contextdev: ['search', 'optional', 'https://docs.context.dev/'],
  linkup: ['search', 'required', 'https://docs.linkup.so/'],
  searchapi: ['search', 'required', 'https://www.searchapi.io/docs/google'],
  serper: ['search', 'required', 'https://serper.dev/'],
  youcom: ['search', 'optional', 'https://about.you.com/product/web-search-api'],
  parallel: ['search', 'optional', 'https://parallel.ai/mcp'],
  crawl4ai: ['crawling', 'required', 'https://docs.crawl4ai.com/'],
  duckduckgo: ['search', 'none', 'https://duckduckgo.com/duckduckgo-help-pages/features/non-js'],
  rss: ['discovery', 'none', 'https://www.rssboard.org/rss-specification'],
  atom: ['discovery', 'none', 'https://www.rfc-editor.org/rfc/rfc4287'],
  sitemap: ['discovery', 'none', 'https://www.sitemaps.org/protocol.html'],
  langsearch: ['search', 'required', 'https://langsearch.com/pricing'],
  hasdata: ['scraping', 'required', 'https://api.hasdata.com/scrape/google/serp'],
  browserbase: ['search', 'required', 'https://api.browserbase.com/v1/search'],
  socialcrawl: ['scraping', 'required', 'https://www.socialcrawl.dev/docs/web'],
  apish: ['search', 'required', 'https://api.apish.io/'],
  hackernews: ['search', 'none', 'https://hn.algolia.com/api'],
};

export function providerDefinition(name: string): Definition {
  return Object.hasOwn(providerCatalog, name) ? providerCatalog[name]! : ['search', 'optional', ''];
}
