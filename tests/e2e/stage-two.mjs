import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const base = process.env.FSH_BROWSER_URL;
const snapshotPath = process.env.FSH_SNAPSHOT;
const reportPath = process.env.FSH_STAGE_REPORT;
assert.ok(base && snapshotPath && reportPath);
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const fixtures = {
  rss: ['https://nodejs.org/en/feed/blog.xml'],
  atom: ['https://go.dev/blog/feed.atom'],
  sitemap: ['https://nodejs.org/sitemap.xml'],
};

async function request(path, { method = 'GET', body, key = admin } = {}) {
  const response = await fetch(new URL('/api' + path, base), {
    method, headers: {
      Authorization: 'Bearer ' + key, ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90000),
  });
  return { http: response.status, data: await response.json() };
}

const before = await request('/admin/dashboard');
assert.equal(before.http, 200);
const providers = [];
const accounts = {};
if (process.env.FSH_AUDIT_SEARCH === '1') {
  for (const provider of before.data.providers) {
    const sourceUrls = fixtures[provider.name];
    const query = sourceUrls ? '' : provider.name === 'hackernews' ? 'TypeScript' : 'Node.js release documentation';
    const { http, data } = await request('/search', {
      method: 'POST',
      body: { query, options: { provider: provider.name, sourceUrls, maxResults: 3, bypassCache: true } },
    });
    const attempt = data.execution?.attempts.find(row => row.provider === provider.name);
    providers.push({
      name: provider.name, http, count: data.results?.length ?? 0, latencyMs: attempt?.latencyMs,
      status: attempt?.status ?? provider.status, reason: attempt?.reason ?? data.message,
      urls: data.results?.map(row => row.url), usage: data.execution?.usage,
    });
    if (provider.canReadAccount && ['firecrawl', 'tavily', 'scraperapi', 'scrapingbee', 'searchapi', 'socialcrawl'].includes(provider.name)) {
      const account = await request('/providers/' + provider.name + '/account', { method: 'POST' });
      accounts[provider.name] = account;
    }
  }
}

const after = await request('/admin/dashboard');
const projects = await request('/discovery/projects');
const runs = await request('/discovery/runs?limit=30');
const sources = await request('/discovery/sources?limit=1');
const report = {
  measuredAt: new Date().toISOString(), health: after.data.health,
  before: { health: before.data.health, metrics: before.data.metrics },
  providers, accounts, metrics: after.data.metrics, productivity: after.data.productivity,
  quotas: after.data.providers.map(({ name, quota, status }) => ({ name, quota, status })),
  projects: projects.data.projects, runs: runs.data.items, totalSources: sources.data.total,
};
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({
  health: report.health, totalSearches: report.metrics.totalSearches, totalSources: report.totalSources,
  projects: report.projects?.map(({ id, nextRun }) => ({ id, nextRun })),
  providers: providers.map(({ name, http, count, status, reason }) => ({ name, http, count, status, reason })),
}, null, 2));
