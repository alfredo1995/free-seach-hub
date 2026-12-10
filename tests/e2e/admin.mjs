import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(join(process.env.FSH_PLAYWRIGHT_ROOT ?? join(tmpdir(), 'fsh-browser-tools'), 'node_modules', 'playwright-core'));
const base = process.env.FSH_BROWSER_URL ?? 'http://localhost:3000';
const output = process.env.FSH_SCREENSHOTS ?? join('audit', 'evidence');
const browser = await chromium.launch({ ...(process.env.FSH_BROWSER_PATH
  ? { executablePath: process.env.FSH_BROWSER_PATH } : { channel: 'msedge' }), headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
const errors = [];
const requests = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', event => { if (event.type() === 'error') errors.push(event.text()); });
page.on('response', response => {
  if (new URL(response.url()).pathname.startsWith('/api/')) requests.push([response.request().method(), new URL(response.url()).pathname, response.status()]);
});
const nav = name => page.locator('.nav-item[data-view="' + name + '"]').click();
const visible = selector => page.locator(selector).first().waitFor({ state: 'visible', timeout: 55000 });
const request = (path, method = 'GET') => page.waitForResponse(
  response => new URL(response.url()).pathname === '/api' + path && response.request().method() === method, { timeout: 55000 }
);
async function clickRequest(locator, path, method = 'POST') {
  const [response] = await Promise.all([request(path, method), locator.click()]);
  assert.equal(response.status(), 200, path);
  return response.json();
}
const shot = name => page.screenshot({ path: join(output, name + '.png') });
await mkdir(output, { recursive: true });

try {
  await page.goto(base);
  await page.waitForFunction(() => document.querySelector('#dashboardTotals')?.textContent.includes('21 provedores'));
  await shot('01-dashboard');

  await nav('providers');
  const rss = page.locator('#providersTableBody tr').filter({ hasText: 'Documentação oficial' })
    .filter({ has: page.locator('strong', { hasText: /^rss$/ }) });
  await rss.waitFor();
  assert.equal(await page.locator('#providersTableBody tr').count(), 21);
  await shot('02-provedores');
  const duck = page.locator('#providersTableBody tr').filter({ has: page.locator('strong', { hasText: /^duckduckgo$/ }) });
  const probe = await clickRequest(duck.getByRole('button', { name: 'Testar conexão' }), '/providers/duckduckgo/test');
  assert.equal(probe.provider, 'duckduckgo');
  assert.equal(probe.execution.attempts.length, 1);
  assert.ok(probe.results.length > 0);
  await nav('providers');
  await clickRequest(rss.getByRole('button', { name: 'Desabilitar' }), '/providers/rss/disable');
  await clickRequest(rss.getByRole('button', { name: 'Habilitar' }), '/providers/rss/enable');
  await rss.getByRole('button', { name: 'Configurar' }).click();
  const priority = await page.locator('#editPriority').inputValue();
  await page.locator('#editPriority').fill(String(Number(priority) + 1));
  await clickRequest(page.locator('#modalConfirm'), '/providers/rss', 'PATCH');
  await rss.getByRole('button', { name: 'Configurar' }).click();
  await page.locator('#editPriority').fill(priority);
  await clickRequest(page.locator('#modalConfirm'), '/providers/rss', 'PATCH');
  await rss.getByRole('button', { name: 'Pesquisar' }).click();

  await page.locator('#searchSource').fill('https://nodejs.org/en/feed/blog.xml');
  await page.locator('#searchQuery').fill('');
  await page.locator('#searchMaxResults').fill('4');
  const feed = await clickRequest(page.locator('#searchBtn'), '/search');
  assert.equal(feed.provider, 'rss');
  assert.equal(feed.results.length, 4);
  assert.equal(feed.fromCache, false);
  await visible('.result-item');
  await shot('03-testador');

  await nav('quotas');
  await visible('#quotasGrid .quota-card');
  assert.equal(await page.locator('#quotasGrid .quota-card').count(), 21);
  await clickRequest(page.locator('#quotasGrid [data-account="firecrawl"]'), '/providers/firecrawl/account');
  await page.locator('#quotasGrid .quota-card').filter({ hasText: 'Conta:' }).first().waitFor();
  await shot('04-cotas');

  await nav('fallback');
  await visible('#fallbackOrderList .fallback-item');
  await page.locator('#fallbackOrderList button[data-step="1"]:enabled').first().click();
  await clickRequest(page.locator('#saveFallbackOrder'), '/admin/fallback', 'PUT');
  await clickRequest(page.locator('#resetFallbackBtn'), '/admin/fallback/reset');
  await page.locator('#fallbackTestQuery').fill('Node.js documentation');
  const fallback = await clickRequest(page.locator('#testFallbackBtn'), '/search');
  assert.ok(fallback.results.length > 0, 'Nenhum resultado web');
  await visible('#fallbackTestResults .hub-trace');
  await shot('05-fallback');

  await nav('history');
  await visible('#historyTableBody details');
  const next = page.locator('#historyPages').getByRole('button', { name: 'Próxima' });
  if (await next.isEnabled()) {
    const second = await clickRequest(next, '/history', 'GET');
    assert.equal(second.page, 2);
    const first = await clickRequest(page.locator('#historyPages').getByRole('button', { name: 'Anterior' }), '/history', 'GET');
    assert.equal(first.page, 1);
  }
  await page.locator('#historyFilters').getByRole('textbox', { name: 'Provedor' }).fill('rss');
  await clickRequest(page.locator('#historyFilters').getByRole('button', { name: 'Filtrar' }), '/history', 'GET');
  await visible('#historyTableBody details');
  await page.locator('#historyTableBody summary').first().click();
  await shot('06-historico');

  await nav('logs');
  await visible('#logsContainer time');
  await page.locator('#logsFilters').getByRole('combobox', { name: 'Status' }).selectOption('success');
  await clickRequest(page.locator('#logsFilters').getByRole('button', { name: 'Filtrar' }), '/logs', 'GET');
  await clickRequest(page.locator('#logsFilters').getByRole('button', { name: 'Atualizar' }), '/logs', 'GET');
  await shot('07-logs');

  await nav('settings');
  await page.waitForFunction(() => document.querySelector('#apiKey').value.length > 10);
  await page.locator('#toggleApiKey').click();
  assert.equal(await page.locator('#apiKey').getAttribute('type'), 'text');
  await page.locator('#toggleApiKey').click();
  await page.locator('#toggleAdminKey').click();
  assert.equal(await page.locator('#adminApiKey').getAttribute('type'), 'text');
  await page.locator('#toggleAdminKey').click();
  await page.locator('#copyKeyBtn').click();
  assert.ok(await page.evaluate(async () => await navigator.clipboard.readText() === document.querySelector('#apiKey').value));
  await clickRequest(page.locator('#saveApiKeysBtn'), '/admin/keys', 'PUT');
  await clickRequest(page.locator('#saveOriginsBtn'), '/admin/origins', 'PUT');
  await shot('08-configuracoes');

  await nav('discovery');
  await page.locator('#projectId').fill('nodejs-publicacoes');
  await page.locator('#projectTopic').fill('Publicações e documentação do Node.js');
  await page.locator('#projectQueries').fill('Node.js documentation');
  await page.locator('#projectSeeds').fill([
    'rss https://nodejs.org/en/feed/blog.xml',
    'atom https://go.dev/blog/feed.atom',
    'sitemap https://nodejs.org/sitemap.xml',
    'html https://nodejs.org/en/about',
  ].join('\n'));
  await page.locator('#projectMax').fill('20');
  await clickRequest(page.locator('#saveProject'), '/discovery/projects', 'PUT');
  await visible('#discoveryProjects [data-project="nodejs-publicacoes"]');
  await shot('09-discovery');
  const project = page.locator('#discoveryProjects article').filter({ hasText: 'nodejs-publicacoes' });
  await project.getByRole('button', { name: 'Editar' }).click();
  assert.equal(await page.locator('#projectId').inputValue(), 'nodejs-publicacoes');
  const run = await clickRequest(project.getByRole('button', { name: 'Executar agora' }), '/discovery/projects/nodejs-publicacoes/run');
  assert.ok(run.found > 0, JSON.stringify(run.errors));
  await visible('#runsList time, #runsList article');
  await shot('10-execucoes');

  await nav('sources');
  await page.locator('#sourcesFilters').getByRole('textbox', { name: 'Projeto' }).fill('nodejs-publicacoes');
  const sources = await clickRequest(page.locator('#sourcesFilters').getByRole('button', { name: 'Filtrar' }), '/discovery/sources', 'GET');
  assert.ok(sources.total > 0);
  await visible('#sourcesList a');
  await shot('11-fontes');
  assert.deepEqual(errors, []);
  assert.ok(requests.length >= 20);
  console.log(JSON.stringify({ requests: requests.length, browserErrors: errors.length, provider: fallback.provider,
    discoveryStatus: run.status, discovered: run.found, persisted: sources.total, added: run.added, errors: run.errors, output }));
} finally {
  await browser.close();
}
