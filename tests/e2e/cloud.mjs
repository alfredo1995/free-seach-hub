import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = process.env.FSH_BROWSER_URL ?? 'http://localhost:39877';
const secret = process.env.FSH_IMPORT_KEY;
assert.ok(secret, 'Defina FSH_IMPORT_KEY para a base isolada do Wrangler');
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Use o emulador local do Wrangler');
const snapshot = JSON.parse(await readFile(process.env.FSH_SNAPSHOT ?? 'data/free-search-hub.json', 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const state = JSON.parse(snapshot.quota_usage['hub:discovery:v1'].value);
const id = 'validacao-cron-worker';
state.projects = state.projects.map(project => ({ ...project, nextRun: undefined }));
state.projects.push({
  id, topic: 'Publicações do Node.js', queries: [], keywords: [], domains: [], maxResults: 4,
  seeds: [{ type: 'rss', url: 'https://nodejs.org/en/feed/blog.xml' }], intervalMinutes: 5,
  minRelevance: 0, nextRun: new Date(Date.now() - 60000).toISOString(),
});
snapshot.quota_usage['hub:discovery:v1'].value = JSON.stringify(state);
const importPath = '/api/admin/import-local-state';
const request = async (path, { method = 'GET', key, body } = {}) => fetch(base + path, {
  method,
  headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const get = async (path, key = admin) => {
  const result = await request(path, { key });
  const data = await result.json();
  assert.equal(result.status, 200, data.message);
  return data;
};

if (process.env.FSH_CHECK_RESTART !== '1') {
  assert.equal((await request('/api/health')).status, 503);
  assert.equal((await request(importPath, { method: 'POST', key: 'invalid', body: snapshot })).status, 401);
  const imported = await request(importPath, { method: 'POST', key: secret, body: snapshot });
  assert.equal(imported.status, 201, await imported.clone().text());
  console.log('Importação', await imported.json());
  assert.equal((await request(importPath, { method: 'POST', key: secret, body: snapshot })).status, 409);
  const response = await request('/__scheduled?cron=' + encodeURIComponent('* * * * *'), { method: 'GET' });
  assert.equal(response.status, 200, await response.text());
}

assert.equal((await request('/')).status, 200);
assert.equal((await request('/api/admin/dashboard')).status, 401);
const dashboard = await get('/api/admin/dashboard');
assert.equal(dashboard.providers.filter(provider => provider.integrated).length, 26);
assert.ok(dashboard.metrics.aggregates.daily.some(row => row.searches > 0));
const runs = await get('/api/discovery/runs?project=' + id);
const run = runs.items[0];
assert.equal(run.trigger, 'scheduled');
assert.equal(run.status, 'success', JSON.stringify(run.errors));
const sources = await get('/api/discovery/sources?project=' + id);
assert.ok(sources.total > 0);
assert.ok(sources.items.every(source => source.quality.score >= 0 && source.quality.score <= 100));
console.log(JSON.stringify({ providers: dashboard.providers.length, importedSearchesAndNewRuns: dashboard.metrics.totalSearches,
  trigger: run.trigger, run: run.id, sources: sources.total, restart: process.env.FSH_CHECK_RESTART === '1' }));
