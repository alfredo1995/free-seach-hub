import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(join(process.env.FSH_PLAYWRIGHT_ROOT ?? join(tmpdir(), 'fsh-browser-tools'), 'node_modules', 'playwright-core'));
const base = process.env.FSH_BROWSER_URL ?? 'http://localhost:3000';
const output = process.env.FSH_SCREENSHOTS;
const browser = await chromium.launch(process.env.FSH_BROWSER_PATH
  ? { executablePath: process.env.FSH_BROWSER_PATH } : { channel: 'msedge' });

const modules = [
  ['dashboard', '/api/admin/dashboard', '#availableProvidersList .provider-item', '01-dashboard'],
  ['providers', '/api/providers', '#providersTableBody tr td strong', '02-provedores'],
  ['search-tester', '/api/providers', '#searchProvider', '03-testador'],
  ['quotas', '/api/providers', '#quotasGrid .quota-card', '04-cotas'],
  ['fallback', '/api/admin/fallback', '#fallbackOrderList .fallback-item', '05-fallback'],
  ['history', '/api/history', '#historyTableBody details', '06-historico'],
  ['logs', '/api/logs', '#logsContainer time', '07-logs'],
  ['settings', '/api/admin/settings', '#apiKey[type=password]', '08-configuracoes'],
  ['discovery', '/api/discovery/projects', '#discoveryProjects article', '09-discovery'],
  ['runs', '/api/discovery/runs', '#runsList article', '10-execucoes'],
  ['sources', '/api/discovery/sources', '#sourcesList a', '11-fontes'],
];
const responseFor = (page, path, method = 'GET') => page.waitForResponse(response =>
  new URL(response.url()).pathname === path && response.request().method() === method, { timeout: 20000 });
const navigate = (page, view) => page.locator(`.nav-item[data-view="${view}"]`).click();
const snapshot = (page, name) => output && page.screenshot({
  path: join(output, name + '.png'),
  animations: 'disabled',
  fullPage: name === '05-fallback',
  mask: [page.locator('#keyValue'), page.locator('#adminApiKey'), page.locator('#apiKey')],
  maskColor: '#edf2f7',
});
const settled = (page, view) => page.locator(`#view-${view}[aria-busy=false]`).waitFor({ timeout: 20000 });

async function cleanPage(run) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    return await run(page);
  } finally {
    await context.close();
  }
}

try {
  if (output) await mkdir(output, { recursive: true });
  await cleanPage(async page => {
    const errors = [];
    const trace = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('response', response => {
      const path = new URL(response.url()).pathname;
      if (path.startsWith('/api/')) trace.push(`${response.status()} ${response.request().method()} ${path}`);
    });
    await page.addInitScript(() => {
      window.initialStorage = [localStorage.length, sessionStorage.length];
    });
    const session = responseFor(page, '/api/admin/session', 'POST');
    const dashboard = responseFor(page, '/api/admin/dashboard');
    await page.goto(base);
    assert.deepEqual(await page.evaluate(() => window.initialStorage), [0, 0]);
    assert.equal((await session).status(), 200);
    const inventory = await (await dashboard).json();
    assert.ok(inventory.metrics.totalSearches > 0);
    let sources;
    for (const [view, route, selector, evidence] of modules) {
      if (view !== 'dashboard') {
        const response = responseFor(page, route);
        await navigate(page, view);
        const result = await response;
        assert.equal(result.status(), 200, view);
        if (view === 'sources') sources = (await result.json()).total;
      }
      await settled(page, view);
      await page.locator(selector).first().waitFor({ state: 'visible' });
      assert.equal(await page.locator('#pageError').isVisible(), false, view);
      if (view === 'dashboard') {
        assert.equal(Number(await page.locator('#metricTotalSearches').textContent()), inventory.metrics.totalSearches);
        assert.equal(await page.locator('#statusIndicator').evaluate(node => node.classList.contains('degraded')), inventory.health.status === 'degraded');
        if (inventory.health.status === 'degraded') {
          assert.equal(await page.locator('#statusIndicator').evaluate(node => {
            const probe = document.createElement('span');
            probe.style.background = 'var(--warning)';
            node.after(probe);
            const same = getComputedStyle(node).backgroundColor === getComputedStyle(probe).backgroundColor;
            probe.remove();
            return same;
          }), true);
        }
      }
      if (view === 'providers') assert.equal(await page.locator(selector).count(), inventory.providers.length);
      if (view === 'search-tester') assert.equal(await page.locator('#searchProvider option').count(), inventory.providers.length + 1);
      if (view === 'fallback') assert.equal(await page.locator('#fallbackOrderList table tbody tr').count(), inventory.providers.length);
      await snapshot(page, evidence);
    }
    assert.ok(sources > 0);
    assert.deepEqual(errors, []);
    assert.ok(trace.every(row => row.startsWith('200 ')), trace.join('\n'));
    console.log(JSON.stringify({ modules: modules.length, browserErrors: errors.length, searches: inventory.metrics.totalSearches,
      providers: inventory.providers.length, sources, health: inventory.health.status, trace }));
  });

  await cleanPage(async page => {
    await page.route('**/api/admin/settings', route => route.fulfill({ status: 500, json: { message: 'Erro interno do Hub' } }));
    await page.goto(base);
    await settled(page, 'dashboard');
    assert.ok(Number(await page.locator('#metricTotalSearches').textContent()) > 0);
    assert.equal(await page.locator('#pageError').isVisible(), false);
    assert.ok(await page.evaluate(() => Boolean(sessionStorage.getItem('fsh_admin_key'))));
    const verified = responseFor(page, '/api/admin/session');
    const dashboard = responseFor(page, '/api/admin/dashboard');
    await page.reload();
    assert.equal((await verified).status(), 200);
    assert.equal((await dashboard).status(), 200);
    await settled(page, 'dashboard');
    assert.ok(Number(await page.locator('#metricTotalSearches').textContent()) > 0);
    assert.equal(await page.locator('#pageError').isVisible(), false);
  });

  await cleanPage(async page => {
    await page.addInitScript(() => sessionStorage.setItem('fsh_admin_key', 'invalid-test-key'));
    await page.route('**/api/admin/settings', route => route.fulfill({ status: 500, json: { message: 'Erro interno do Hub' } }));
    const rejected = responseFor(page, '/api/admin/session');
    const session = responseFor(page, '/api/admin/session', 'POST');
    const providers = responseFor(page, '/api/providers');
    await page.goto(base + '/#providers');
    assert.equal((await rejected).status(), 403);
    assert.equal((await session).status(), 200);
    assert.equal((await providers).status(), 200);
    await settled(page, 'providers');
    await page.locator('#providersTableBody tr strong').first().waitFor();
    assert.equal(await page.locator('#pageError').isVisible(), false);
    await snapshot(page, '15-provedores-sessao-recuperada');
  });

  await cleanPage(async page => {
    await page.addInitScript(() => {
      for (const storage of ['localStorage', 'sessionStorage']) {
        Object.defineProperty(window, storage, { get() { throw new DOMException('Blocked', 'SecurityError'); } });
      }
    });
    await page.goto(base + '/#providers');
    await settled(page, 'providers');
    await page.locator('#providersTableBody tr strong').first().waitFor();
  });

  await cleanPage(async page => {
    await page.route('**/api/admin/dashboard', route => route.fulfill({ status: 500, json: { message: 'Erro interno do Hub' } }), { times: 1 });
    await page.goto(base);
    await settled(page, 'dashboard');
    assert.match(await page.locator('#pageErrorMessage').textContent(), /HTTP 500.*dashboard/);
    assert.equal(await page.locator('#metricTotalSearches').textContent(), '—');
    assert.equal(await page.locator('#view-dashboard .loading').first().isVisible(), false);
    await snapshot(page, '12-dashboard-http500');
    await page.locator('#retryView').click();
    await page.waitForFunction(() => Number(document.querySelector('#metricTotalSearches').textContent) > 0);
    assert.equal(await page.locator('#pageError').isVisible(), false);

    await page.route('**/api/providers', route => route.fulfill({ status: 404, contentType: 'text/html', body: '<h1>Not found</h1>' }), { times: 1 });
    await navigate(page, 'providers');
    await settled(page, 'providers');
    assert.match(await page.locator('#pageErrorMessage').textContent(), /HTTP 404.*providers/);
    assert.equal(await page.locator('#providersTableBody .loading').isVisible(), false);
    await snapshot(page, '13-provedores-http404');
    await page.locator('#retryView').click();
    await settled(page, 'providers');
    await page.locator('#providersTableBody tr strong').first().waitFor();
  });

  await cleanPage(async page => {
    await page.route('**/api/admin/dashboard', () => {}, { times: 1 });
    await page.goto(base);
    await settled(page, 'dashboard');
    assert.match(await page.locator('#pageErrorMessage').textContent(), /demorou para responder.*dashboard/);
    assert.equal(await page.locator('#view-dashboard .loading').first().isVisible(), false);
    await snapshot(page, '14-dashboard-timeout');
  });
  console.log('5 cenários de regressão aprovados');
} finally {
  await browser.close();
}
