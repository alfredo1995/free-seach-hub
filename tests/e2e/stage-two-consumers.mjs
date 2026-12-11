import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const base = process.env.FSH_BROWSER_URL;
const snapshotPath = process.env.FSH_SNAPSHOT;
const reportPath = process.env.FSH_CONSUMER_REPORT;
assert.ok(base && snapshotPath && reportPath);
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const require = createRequire(import.meta.url);
const loader = pathToFileURL(require.resolve('tsx')).href;

async function get(path, key, method = 'GET') {
  const response = await fetch(new URL('/api' + path, base), {
    method, headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, 200, path);
  return response.json();
}

function runClient(directory, apiKey, code) {
  return new Promise((accept, reject) => {
    const cwd = resolve(directory);
    const child = spawn(process.execPath, ['--import', loader, '--input-type=module', '-'], {
      cwd, windowsHide: true,
      env: { ...process.env, SEARCH_HUB_URL: base, SEARCH_HUB_API_KEY: apiKey,
        TSX_TSCONFIG_PATH: resolve(cwd, 'tsconfig.json'), SEARCH_PROVIDER: 'hub', SEARCH_FALLBACK_TO_BRAVE: 'false' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let errors = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { errors += chunk; });
    child.once('error', reject);
    child.once('close', status => {
      if (status !== 0) reject(new Error(errors.replaceAll(apiKey, '[redacted]')));
      else {
        try {
          const line = output.split(/\r?\n/).find(line => line.startsWith('FSH_RESULT '));
          assert.ok(line, 'O cliente não emitiu resultados');
          accept(JSON.parse(line.slice('FSH_RESULT '.length)));
        } catch (error) { reject(error); }
      }
    });
    child.stdin.end(code);
  });
}

const clients = [
  {
    id: 'job-agent-ai', directory: '../job-agent-ai', code: `
      import { createHubSearchProvider } from './src/modules/job-discovery/providers/hub-search.ts';
      const provider = createHubSearchProvider();
      const results = await provider.search({query:'remote TypeScript software engineer', limit:5, page:1, sort_by:'date', sort_order:'desc'});
      console.log('FSH_RESULT ' + JSON.stringify(results.map(row=>({title:row.title,url:row.source_url,provider:row.structured_data?.hub_provider}))));
    `,
  },
  {
    id: 'senha-freeroll-poker', directory: '../poker-senha-freeroll/discovery-engine', code: `
      process.env.SUPABASE_URL ??= 'https://example.com';
      process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'smoke-test-key';
      process.env.LLM_API_KEY ??= 'smoke-test-key';
      process.env.LLM_BASE_URL ??= 'https://api.openai.com/v1';
      process.env.PUBLISHER_API_URL ??= 'https://example.com';
      process.env.PUBLISHER_API_KEY ??= 'smoke-test-key';
      process.env.LOG_LEVEL = 'warn';
      const { searchWeb, shutdownSearch } = await import('./src/infrastructure/external/free-search-hub.provider.ts');
      try {
        const results = await searchWeb('official poker freeroll tournaments schedule PokerStars and ACR Poker', 5);
        console.log('FSH_RESULT ' + JSON.stringify(results.map(row=>({title:row.title,url:row.url}))));
      } finally { await shutdownSearch(); }
    `,
  },
];

const results = await Promise.all(clients.map(async ({ id, directory, code }) => {
  const { apiKey, expiresAt } = await get('/admin/consumers/' + id + '/validation-key', admin, 'POST');
  const before = await get('/metrics', apiKey);
  const links = await runClient(directory, apiKey, code);
  const after = await get('/metrics', apiKey);
  assert.ok(links.length > 0 && links.every(row => /^https?:\/\//.test(row.url)), id);
  assert.ok(after.totalSearches > before.totalSearches, id);
  assert.deepEqual(Object.keys(after.searchesByConsumer), [id]);
  return { id, expiresAt, links, before: before.totalSearches, after: after.totalSearches, metrics: after.searchesByConsumer };
}));
await writeFile(reportPath, JSON.stringify({ measuredAt: new Date().toISOString(), clients: results }, null, 2) + '\n');
console.log(JSON.stringify(results.map(({ id, links, before, after }) => ({ id, links: links.length, before, after }))));
