import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const base = process.env.FSH_BROWSER_URL;
const snapshot = JSON.parse(await readFile(process.env.FSH_SNAPSHOT, 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const require = createRequire(import.meta.url);
const loader = pathToFileURL(require.resolve('tsx')).href;
const data = {};

async function keyFor(consumer) {
  const response = await fetch(new URL('/api/admin/consumers/' + consumer + '/validation-key', base), {
    method: 'POST', headers: { Authorization: 'Bearer ' + admin },
  });
  assert.equal(response.status, 200, 'Chave temporária indisponível para ' + consumer);
  return (await response.json()).apiKey;
}

async function run(consumer, directory, envFile, code) {
  const key = await keyFor(consumer);
  const cwd = resolve(directory);
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, ['--env-file=' + envFile, '--import', loader, '--input-type=module', '-'], {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, SEARCH_HUB_URL: base, SEARCH_HUB_API_KEY: key, SEARCH_PROVIDER: 'hub',
        SEARCH_FALLBACK_TO_BRAVE: 'false', TSX_TSCONFIG_PATH: resolve(cwd, 'tsconfig.json') },
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.resume();
    child.once('error', reject);
    child.once('close', status => {
      const line = output.split(/\r?\n/).find(row => row.startsWith('FSH_PROOF '));
      if (status !== 0 || !line) return reject(new Error(consumer + ': ' + (line?.slice(10) ?? 'processo sem relatório')));
      try { accept(JSON.parse(line.slice('FSH_PROOF '.length))); } catch (error) { reject(error); }
    });
    child.stdin.end(code);
  });
}

const programs = [
  ['job-agent-ai', '../job-agent-ai', '.env.local', `
    import assert from 'node:assert/strict';
    import { createClient } from '@supabase/supabase-js';
    import { createHubSearchProvider, reportHubConversions } from './src/modules/job-discovery/providers/hub-search.ts';
    import { upsertJobs } from './src/modules/job-discovery/service.ts';
    try {
      const provider = createHubSearchProvider();
      const jobs = await provider.search({query:'site:weworkremotely.com/remote-jobs software engineer TypeScript remote', limit:8, page:1, sort_by:'date', sort_order:'desc'});
      let selected;
      for (const job of jobs) {
        const page = await fetch(job.source_url, { signal: AbortSignal.timeout(6000), redirect:'error' }).catch(() => null);
        if (!page?.ok) continue;
        const html = await page.text();
        if (/JobPosting/i.test(html) && !/this job (has expired|is no longer available)/i.test(html)) {
          selected = job;
          break;
        }
      }
      assert.ok(selected, 'Nenhuma página de vaga vigente com JobPosting entre ' + jobs.length + ' resultados');
      const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false}});
      const saved = await upsertJobs(client, [selected]);
      assert.equal(saved.length,1);
      await reportHubConversions([selected], saved);
      console.log('FSH_PROOF ' + JSON.stringify({id:saved[0].id,url:saved[0].source_url,title:saved[0].title,checkedJobPosting:true}));
    } catch (error) { console.log('FSH_PROOF ' + JSON.stringify({error:error.message})); process.exitCode=1; }
  `],
  ['senha-freeroll-poker', '../poker-senha-freeroll/discovery-engine', '.env', `
    import assert from 'node:assert/strict';
    import { createClient } from '@supabase/supabase-js';
    import { loadHubDiscoveredSources, reportHubSources, searchWeb } from './src/infrastructure/external/free-search-hub.provider.ts';
    import { upsertSource } from './src/db/supabase.ts';
    try {
      const discovered = await loadHubDiscoveredSources();
      const committed = await searchWeb('site:pokerstars.com/help/articles/finding-freerolls poker freeroll tournaments', 5);
      const source = [...committed, ...discovered].find(row => /freeroll/i.test(row.url + ' ' + row.title) &&
        /(^|\\.)((pokerstars\\.com)|(acrpoker\\.eu)|(pokernews\\.com))$/i.test(new URL(row.url).hostname));
      assert.ok(source, 'Nenhuma fonte oficial ou editorial de freerolls retornada pelo Hub');
      const page = await fetch(source.url, { signal: AbortSignal.timeout(8000), redirect:'follow' });
      assert.equal(page.ok, true);
      const text = await page.text();
      assert.ok(/freeroll/i.test(text));
      const domain = new URL(source.url).hostname.replace(/^www\\./,'');
      await upsertSource({url:source.url,domain,sourceType:'web',discoveryOrigin:'search:hub',relevanceScore:50,checkIntervalMinutes:60});
      await upsertSource({url:source.url,domain,sourceType:'web',discoveryOrigin:'search:hub',relevanceScore:50,checkIntervalMinutes:60});
      const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false}});
      const {data,error} = await client.from('sources').select('id,url').eq('url',source.url);
      assert.ok(!error && data?.length === 1, error?.message ?? 'Fonte ausente ou duplicada');
      if(source.hubResult) await reportHubSources([{...source.hubResult,status:'converted'}]);
      console.log('FSH_PROOF ' + JSON.stringify({id:data[0].id,url:source.url,duplicates:0,checkedFreerollContent:true}));
    } catch (error) { console.log('FSH_PROOF ' + JSON.stringify({error:error.message})); process.exitCode=1; }
  `],
];

await Promise.all(programs.map(async ([consumer, directory, envFile, code]) => {
  try { data[consumer] = await run(consumer, directory, envFile, code); }
  catch (error) { data[consumer] = { error: error.message }; }
}));
await writeFile(process.env.FSH_CONSUMER_REPORT, JSON.stringify({ measuredAt: new Date().toISOString(), data }, null, 2));
console.log(JSON.stringify(data));
if (Object.values(data).some(row => row.error)) process.exitCode = 1;
