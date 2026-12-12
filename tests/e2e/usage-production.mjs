import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

const { FSH_BROWSER_URL: base, FSH_SCREENSHOTS: folder, FSH_SNAPSHOT: snapshotPath } = process.env;
assert.ok(base && folder && snapshotPath);
await mkdir(folder, { recursive: true });
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const projects = ['free-search-hub', 'job-agent-ai', 'senha-freeroll-poker'];

async function fetchJSON(path, key = admin, method = 'GET') {
  const response = await fetch(new URL('/api/' + path, base), {
    method, headers: key ? { Authorization: 'Bearer ' + key } : {}, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, data: await response.json() };
}

async function checked(path) {
  const { status, data } = await fetchJSON(path);
  assert.equal(status, 200, path);
  return data;
}

assert.equal((await fetchJSON('usage/overview', null)).status, 401);
let overview;
let services;
const started = Date.now();
const deployedAt = process.env.FSH_DEPLOYED_AT ? Date.parse(process.env.FSH_DEPLOYED_AT) : 0;
const mandatoryCollectors = ['free-search-hub', 'github', 'job-production', 'poker-production', 'firecrawl'];
const requiredBalances = ['scrapingbee', 'searchapi'];
const privateBalancesReady = services => requiredBalances.every(id =>
  services.find(row => row.id === id)?.quotas.some(quota =>
    quota.source === 'official' && quota.available != null && quota.evidence.includes('via Worker privado')));
let consecutive = [];
while (Date.now() - started < 15 * 60000) {
  overview = await checked('usage/overview');
  services = (await checked('usage/services?limit=100')).items;
  const cycles = overview.recentCycles.filter(cycle =>
    cycle.trigger === 'cron' && Date.parse(cycle.at) > deployedAt).reverse();
  consecutive = [];
  for (const cycle of cycles) {
    const previous = consecutive.at(-1);
    const distance = previous ? Date.parse(cycle.at) - Date.parse(previous.at) : 60000;
    if (distance < 45000 || distance > 75000 || !cycle.collected.length) consecutive = [];
    if (cycle.collected.length) consecutive.push(cycle);
    if (consecutive.length === 3) break;
  }
  const verified = privateBalancesReady(services) &&
    mandatoryCollectors.every(id => services.find(row => row.id === id)?.quotas.some(quota => quota.used != null));
  console.log(JSON.stringify({ at: new Date().toISOString(), consecutive: consecutive.length, monitor: overview.operational, verified }));
  if (consecutive.length >= 3 && verified) break;
  await setTimeout(15000);
}
assert.equal(consecutive.length, 3);
for (const id of mandatoryCollectors) assert.ok(services.find(row => row.id === id)?.quotas.some(quota => quota.used != null), id);
assert.ok(privateBalancesReady(services), 'Saldos oficiais retornados pelo Worker auxiliar');
const git = services.find(row => row.id === 'github');
const comparisons = [];
for (const [project, repo] of projects.map((project, index) => [project, ['free-seach-hub', 'job-agent-ai', 'poker-senha-freeroll'][index]])) {
  const hub = git.quotas.find(row => row.project === project && row.id === 'workflow-runs');
  if (!hub) continue;
  const search = new URLSearchParams({ per_page: '1', created: '>=' + hub.periodStart });
  const api = await fetch('https://api.github.com/repos/alfredo1995/' + repo + '/actions/runs?' + search, {
    headers: { 'User-Agent': 'FreeSearchHub-validation' }, signal: AbortSignal.timeout(10000),
  });
  assert.equal(api.status, 200);
  const official = (await api.json()).total_count;
  comparisons.push({ project, hub: hub.used, official, match: official === hub.used });
}
assert.equal(comparisons.length, 3);

const isolation = [];
for (const project of projects.slice(1)) {
  const other = projects.slice(1).find(row => row !== project);
  const validation = await fetchJSON('admin/consumers/' + project + '/validation-key', admin, 'POST');
  assert.equal(validation.status, 200);
  const key = validation.data.apiKey ?? validation.data.key;
  assert.ok(key?.startsWith('fsh_'));
  const own = await fetchJSON('usage/projects/' + project, key);
  assert.equal(own.status, 200);
  const metrics = await fetchJSON('metrics', key);
  assert.equal(metrics.status, 200);
  assert.ok(Number.isInteger(metrics.data.totalSearches));
  const denied = await fetchJSON('usage/projects/' + other, key);
  assert.equal(denied.status, 404);
  assert.equal((await fetchJSON('usage/overview', key)).status, 403);
  assert.ok(own.data.services.items.every(service => service.quotas.every(quota => quota.project === project)));
  isolation.push({ project, own: own.status, other: denied.status, overview: 403, metrics: metrics.status,
    totalSearches: metrics.data.totalSearches, successfulSearches: metrics.data.successfulSearches });
}
const checks = await Promise.all(['health', 'admin/dashboard', 'providers', 'metrics', 'usage/renewals', 'usage/history',
  'usage/forecast', 'usage/alerts', 'usage/billing', 'usage/optimizer'].map(async path => {
  const { status } = await fetchJSON(path);
  assert.equal(status, 200, path);
  return { path, status };
}));
await writeFile(join(folder, 'producao.json'), JSON.stringify({
  checkedAt: new Date().toISOString(), base, overview: { ...overview, recentCycles: undefined }, consecutive, comparisons, checks, isolation,
  services: services.map(({ id, coverage, state, billing, sync, quotas }) => ({
    id, coverage, state, billing, lastSuccess: sync?.lastSuccess, quotas: quotas.map(({
      id: metric, project, source, evidence, unit, observedAt, used, limit, available, resetAt, window, status, stale,
    }) => ({ metric, project, source, evidence, unit, observedAt, used, limit, available, resetAt, window, status, stale })),
  })),
}, null, 2) + '\n');
