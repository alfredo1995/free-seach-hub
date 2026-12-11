import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.FSH_BROWSER_URL ?? 'http://localhost:3000';
async function request(path, { method = 'GET', token, headers = {}, body } = {}) {
  const response = await fetch(base + '/api' + path, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

const session = await request('/admin/session', { method: 'POST', headers: { 'x-hub-local': '1' } });
assert.equal(session.status, 200);
const admin = session.data.adminApiKey;
const settings = await request('/admin/settings', { token: admin });
const token = settings.data.apiKey;
assert.equal((await request('/admin/settings', { token })).status, 403);
assert.equal((await request('/search', { method: 'POST', body: { query: 'test' } })).status, 401);
const search = async (query, options = {}) => request('/search', { token, method: 'POST', body: { query, options } });
const query = 'remote developer jobs Brazil';
const first = await search(query, { maxResults: 3, language: 'en' });
assert.equal(first.status, 200, first.data.message);
assert.ok(first.data.results.length > 0);
const cached = await search(query, { maxResults: 3, language: 'en' });
assert.equal(cached.data.fromCache, true);
assert.equal(cached.data.execution.attempts.length, 0);

const id = 'job-agent-ai-fontes';
const before = await request('/discovery/projects', { token });
const existing = before.data.projects.some(project => project.id === id);
if (!existing) {
  const project = await request('/discovery/projects', { token, method: 'PUT', body: {
    id, topic: 'Vagas remotas de tecnologia', language: 'en', intervalMinutes: 5, maxResults: 10,
    queries: [query], keywords: ['remote', 'developer'],
    seeds: [{ type: 'rss', url: 'https://weworkremotely.com/remote-jobs.rss' }],
  } });
  assert.equal(project.status, 200);
}
const run = await request('/discovery/projects/' + id + '/run', { token, method: 'POST' });
assert.equal(run.status, 200);
const sources = await request('/discovery/sources?project=' + id, { token });
assert.ok(sources.data.total > 0, JSON.stringify(run.data.errors));
console.log(JSON.stringify({ http: first.status, provider: first.data.provider, webResults: first.data.results.length, cache: cached.data.fromCache,
  discovery: run.data.status, sources: sources.data.total, found: run.data.found, errors: run.data.errors }));

if (process.env.FSH_NPM_SMOKE === '1') {
  const hub = await import('free-search-hub');
  assert.equal(hub.ProviderFactory.getAvailableProviders().length, 26);
  const database = join(await mkdtemp(join(tmpdir(), 'fsh-external-npm-')), 'external.db');
  const engine = await hub.createSearchEngine({
    server: { zeroCostOnly: true, logLevel: 'silent' }, databaseUrl: 'sqlite:' + database,
    providers: {
      firecrawl: { name: 'firecrawl', apiKey: process.env.FIRECRAWL_API_KEY, enabled: true, priority: 1, maxRetries: 0, timeoutMs: 12000 },
      duckduckgo: { name: 'duckduckgo', enabled: true, priority: 2, maxRetries: 0, timeoutMs: 12000 },
    },
    fallback: { providers: ['firecrawl', 'duckduckgo'], maxFallbacks: 2, cooldownMs: 30000, respectRetryAfter: true },
  });
  try {
    const response = await engine.search({ query: 'poker tournament rules freeroll', options: { maxResults: 3 } });
    assert.ok(response.results.length > 0);
    assert.ok(response.results.every(result => result.url.startsWith('http') && result.deduplicationKey));
    console.log(JSON.stringify({ packaged: true, provider: response.provider, results: response.results.length }));
  } finally { await engine.shutdown(); }
}
