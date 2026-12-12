import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.FSH_BROWSER_URL;
const admin = process.env.FSH_ADMIN_KEY;
const output = process.env.FSH_SCREENSHOTS;
assert.ok(base && admin && output, 'Defina FSH_BROWSER_URL, FSH_ADMIN_KEY e FSH_SCREENSHOTS');
await mkdir(output, { recursive: false });
const require = createRequire(import.meta.url);
const { chromium } = require(join(process.env.FSH_PLAYWRIGHT_ROOT ?? join(tmpdir(), 'fsh-browser-tools'), 'node_modules', 'playwright-core'));
const browser = await chromium.launch({ channel: 'msedge' });
const views = [
  ['dashboard', '01-dashboard', '#qualityMetrics dd'],
  ['providers', '02-provedores', '#providersTableBody td strong'],
  ['quotas', '03-cotas', '#quotasGrid .quota-card'],
  ['search-tester', '04-pesquisa-real', '#searchQuery'],
  ['fallback', '05-fallback', '#fallbackEffective'],
  ['discovery', '06-discovery', '#discoveryProjects article'],
  ['sources', '07-fontes', '#sourcesList tr strong'],
  ['runs', '08-execucoes', '#runsList article'],
  ['history', '09-historico', '#historyTableBody details'],
  ['logs', '10-logs', '#logsContainer time'],
  ['settings', '11-configuracoes', '#allowedOrigins'],
];
const errors = [];
const waits = (page, path, method) => page.waitForResponse(response =>
  new URL(response.url()).pathname === path && response.request().method() === method, { timeout: 90000 });
const navigate = async (page, view) => {
  if (page.viewportSize().width <= 1024) await page.locator('#openNavigation').click();
  await page.locator(`.nav-item[data-view="${view === 'runs' ? 'discovery' : view}"]`).click();
  if (view === 'runs') await page.locator('#sectionLinks a[href="#runs"]').click();
  await page.locator(`#view-${view}[aria-busy=false]`).waitFor();
};
const shot = (page, file) => page.screenshot({
  path: join(output, file + '.png'),
  animations: 'disabled',
  fullPage: true,
  mask: [page.locator('#keyValue'), page.locator('#adminApiKey'), page.locator('#apiKey')],
  maskColor: '#edf2f7',
});
async function open(viewport) {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(new URL('/login', base).href);
  await page.locator('summary', { hasText: 'Entrar com chave administrativa' }).click();
  await page.locator('#loginAdminKey').fill(admin);
  const pending = waits(page, '/api/admin/session', 'POST');
  await page.locator('#adminKeyForm button').click();
  assert.equal((await pending).status(), 200);
  await page.locator('#view-dashboard[aria-busy=false]').waitFor();
  return page;
}

try {
  const desktop = await open({ width: 1440, height: 1000 });
  let realSearch;
  let fallback;
  for (const [view, file, selector] of views) {
    if (view !== 'dashboard') await navigate(desktop, view);
    await desktop.locator(selector).first().waitFor({ state: 'visible' });
    assert.equal(await desktop.locator('#pageError').isVisible(), false, view);
    if (view === 'search-tester') {
      const pending = waits(desktop, '/api/search', 'POST');
      await desktop.locator('#searchQuery').fill('Node.js downloads documentation');
      await desktop.locator('#searchBtn').click();
      const response = await pending;
      assert.equal(response.status(), 200);
      realSearch = await response.json();
      assert.ok(realSearch.results.length > 0);
      await desktop.locator('#searchResults').waitFor();
    }
    if (view === 'fallback') {
      const pending = waits(desktop, '/api/search', 'POST');
      await desktop.locator('#fallbackTestQuery').fill('Node.js docs API streams');
      await desktop.locator('#testFallbackBtn').click();
      const response = await pending;
      assert.equal(response.status(), 200);
      fallback = (await response.json()).execution;
      await desktop.locator('#fallbackTestResults').waitFor();
    }
    await shot(desktop, file);
  }
  const mobile = await open({ width: 390, height: 844 });
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Layout dashboard');
  await shot(mobile, '12-mobile-dashboard');
  await navigate(desktop, 'dashboard');
  for (const [period, rows] of [['week', 7], ['month', 30]]) {
    await desktop.locator('#productivityPeriod').selectOption(period);
    assert.equal(await desktop.locator('#productivityValues tr').count(), rows);
    await shot(desktop, 'produtividade-' + period);
  }
  for (const [view, file] of [['providers', '13-mobile-provedores'], ['discovery', '14-mobile-discovery']]) {
    await navigate(mobile, view);
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Layout ${view}`);
    await shot(mobile, file);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ modules: views.length, mobileViews: 3, provider: realSearch.provider, results: realSearch.results.length,
    fallback: fallback.attempts.filter(attempt => attempt.status !== 'skipped').map(attempt => attempt.provider),
    browserErrors: errors.length, directory: output }));
} finally { await browser.close(); }
