import axios from 'axios';
import { writeFile } from 'node:fs/promises';

const base = process.env.FSH_BROWSER_URL ?? 'http://localhost:3000';
const url = path => base + '/api' + path;
const session = process.env.FSH_ADMIN_KEY || await fetch(url('/admin/session'), { method: 'POST', headers: { 'x-hub-local': '1' } })
  .then(async response => {
    if (!response.ok) throw new Error('Não foi possível entrar no Hub local');
    return (await response.json()).adminApiKey;
  });
const headers = { Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' };
const results = {};
for (const [name, query, options] of [
  ['firecrawl', 'documentação Node.js', { language: 'pt', region: 'BR' }],
  ['firecrawl', 'Node.js documentation', { language: 'en', region: 'US' }],
  ['duckduckgo', 'Node.js documentation', { language: 'en', region: 'US' }],
  ['duckduckgo', 'documentação Node.js', { language: 'pt', region: 'BR' }],
  ['contextdev', 'Node.js documentation', {}],
  ['exa', 'Node.js documentation', {}],
  ['youcom', 'Node.js documentation', {}],
  ['parallel', 'Node.js documentation', {}],
  ['rss', '', { sourceUrls: ['https://nodejs.org/en/feed/blog.xml'] }],
  ['atom', '', { sourceUrls: ['https://go.dev/blog/feed.atom'] }],
  ['sitemap', '', { sourceUrls: ['https://nodejs.org/sitemap.xml'] }],
]) {
  const response = await fetch(url('/search'), { method: 'POST', headers, body: JSON.stringify({
    query, options: { ...options, provider: name, maxResults: 5 },
  }) });
  const data = await response.json();
  (results[name] ??= []).push({
    query, http: response.status, count: data.results?.length ?? 0, ms: data.tookMs ?? data.execution?.latencyMs,
    ...(data.message ? { error: data.message } : {}),
  });
}

const accounts = {};
for (const name of ['firecrawl', 'tavily', 'brave', 'jina', 'zenrows', 'apify', 'zyte', 'linkup', 'serper']) {
  const response = await fetch(url('/providers/' + name + '/account'), { headers: { Authorization: headers.Authorization }, method: 'POST' });
  const data = await response.json();
  accounts[name] = { http: response.status, ...data };
}

const statusProbes = [
  ['scraperapi', 'https://api.scraperapi.com/account', 'SCRAPERAPI_API_KEY', 'query'],
  ['scrapingbee', 'https://app.scrapingbee.com/api/v1/usage', 'SCRAPINGBEE_API_KEY', 'bearer'],
  ['searchapi', 'https://www.searchapi.io/api/v1/me', 'SEARCHAPI_API_KEY', 'bearer'],
  ['apify', 'https://api.apify.com/v2/actors/' + encodeURIComponent((process.env.APIFY_ACTOR_ID ?? '').replace('/', '~')), 'APIFY_API_TOKEN', 'bearer'],
  ['jina-anonimo', 'https://s.jina.ai/?q=Node.js+documentation', null, 'public'],
];
for (const [name, endpoint, variable, mode] of statusProbes) {
  const key = variable ? process.env[variable] : undefined;
  if (variable && !key) continue;
  const started = Date.now();
  try {
    const response = await axios.get(endpoint, { timeout: 12000, maxRedirects: 0, validateStatus: () => true,
      headers: { Accept: 'application/json', ...(mode === 'bearer' ? { Authorization: 'Bearer ' + key } : {}) },
      ...(mode === 'query' ? { params: { api_key: key } } : {}),
    });
    const pickNumbers = (source, fields) => Object.fromEntries(fields.flatMap(field =>
      typeof source?.[field] === 'number' ? [[field, source[field]]] : []));
    const quotas = name === 'scraperapi' ? pickNumbers(response.data, ['requestCount', 'requestLimit'])
      : name === 'scrapingbee' ? pickNumbers(response.data, ['used_api_credit', 'max_api_credit'])
      : name === 'searchapi' ? pickNumbers(response.data?.account, ['current_month_usage', 'monthly_allowance', 'remaining_credits']) : {};
    accounts[name] = { http: response.status, ms: Date.now() - started, ...quotas };
  } catch (error) { accounts[name] = { ms: Date.now() - started, error: error.code ?? 'network' }; }
}
const { providers } = await fetch(url('/providers'), { headers }).then(response => response.json());
const metrics = await fetch(url('/metrics'), { headers }).then(response => response.json());
const report = { providers: providers.map(({ name, status, enabled, hasCredential, category }) => ({
  name, status, enabled, hasCredential, category, searches: results[name] ?? [], account: accounts[name],
})), publicJina: accounts['jina-anonimo'], metrics };
await writeFile(process.env.FSH_PROVIDER_REPORT ?? 'audit/evidence/provedores.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ searches: results, accounts, totals: metrics.totalSearches }, null, 2));
process.exitCode = Object.values(results).some(rows => rows.some(row => row.http !== 200 || !row.count)) ? 1 : 0;
