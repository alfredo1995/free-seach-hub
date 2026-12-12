import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { FSH_BROWSER_URL: base, FSH_SCREENSHOTS: folder, FSH_SNAPSHOT: snapshotPath } = process.env;
assert.ok(base && folder && snapshotPath);
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const require = createRequire(import.meta.url);
const { chromium } = require(join(process.env.FSH_PLAYWRIGHT_ROOT ?? join(tmpdir(), 'fsh-browser-tools'), 'node_modules', 'playwright-core'));
const screens = {
  dashboard: ['Dashboard', '#qualityMetrics .metric-card'],
  providers: ['Provedores', '#providersTableBody td strong'],
  quotas: ['Cotas', '#quotasGrid .quota-card'],
  fallback: ['Fallback', '#fallbackOrderList table'],
  'usage-services': ['Serviços', '.usage-card'],
  'usage-projects': ['Clientes', '#usageProjectContent .usage-card'],
  discovery: ['Discovery Engine', '#discoveryProjects article'],
  sources: ['Fontes descobertas', '#sourcesFilters select'],
  settings: ['Configurações', '#allowedOrigins'],
  'usage-overview': ['Consumo Global', '.usage-card', 'usage-services'],
  'usage-history': ['Histórico de Consumo', '.usage-card', 'usage-services'],
  'usage-alerts': ['Alertas', '.usage-card', 'usage-services'],
  'usage-billing': ['Custos e Planos', '.usage-card', 'usage-services'],
  'usage-optimizer': ['Otimização de Recursos', '.usage-card', 'usage-services'],
  'usage-renewals': ['Renovação de Cotas', '.usage-card', 'quotas'],
  'search-tester': ['Testador de Pesquisa', '#searchProvider', 'dashboard'],
  history: ['Histórico de Pesquisas', '#historyFilters select', 'dashboard'],
  logs: ['Logs', '#logsFilters select', 'dashboard'],
  runs: ['Execuções', '#runsFilters select', 'discovery'],
};
const evidence = [];
const url = path => new URL(path, base).href;

async function visit(device, viewport) {
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport, isMobile: device === 'mobile', hasTouch: device === 'mobile' });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    assert.equal((await context.request.get(url('/api/usage/overview'))).status(), 401);
    await page.goto(url('/admin#usage-renewals'));
    await page.waitForURL('**/login#usage-renewals');
    await page.locator('#adminKeyLogin summary').click();
    await page.locator('#loginAdminKey').fill(admin).catch(() => { throw new Error('O campo da chave administrativa não aceitou a entrada.'); });
    await page.locator('#adminKeyForm button').click();
    await page.waitForURL('**/admin#usage-renewals');
    await page.locator('#view-usage-renewals[aria-busy="false"] .usage-card').first().waitFor();
    const capture = name => page.screenshot({
      path: join(folder, device + '-' + name + '.png'), animations: 'disabled', maskColor: '#dce5ed',
      mask: ['#apiKeyDisplay', '#userInfo', '#adminApiKey', '#apiKey', '#consumerNewKey', '#loginAdminKey', '#ownerAdminKey']
        .map(selector => page.locator(selector)),
    });
    const sidebar = page.locator('#sidebar');
    const menu = page.locator('#openNavigation');
    assert.equal(await menu.isVisible(), device === 'mobile');
    const heading = page.locator('#pageTitle');
    const open = async section => {
      if (device === 'mobile') {
        await menu.click();
        assert.equal(await menu.getAttribute('aria-expanded'), 'true');
      }
      await sidebar.locator(`a[href="#${section}"]`).click();
    };
    for (const [view, [title, selector, section]] of Object.entries(screens)) {
      await open(section ?? view);
      if (section) await page.locator(`#sectionLinks [data-section="${section}"] a[href="#${view}"]`).click();
      await page.waitForURL('**/admin#' + view);
      const panel = page.locator('#view-' + view);
      await panel.and(page.locator('[aria-busy="false"]')).waitFor();
      await panel.locator(selector).first().waitFor();
      assert.equal(await heading.innerText(), title);
      assert.equal(await sidebar.locator('a.active').getAttribute('href'), '#' + (section ?? view));
      assert.equal(await page.locator('#pageError').isVisible(), false, view + ': ' + await page.locator('#pageErrorMessage').textContent());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), view + ' excede a largura');
      if (view === 'usage-projects') {
        await page.getByText('Consumidores registrados', { exact: true }).click();
        await panel.locator('#consumerList [data-consumer]').first().waitFor();
      }
      await capture(view);
      evidence.push({ device, view, url: page.url() });
    }
    await page.goBack();
    await page.waitForURL('**/admin#discovery');
    await page.goForward();
    await page.waitForURL('**/admin#runs');
    if (process.env.FSH_BROWSER_SEARCH_TEST === '1' && device === 'desktop') {
      await open('dashboard');
      await page.locator('#sectionLinks [data-section="dashboard"] a[href="#search-tester"]').click();
      await page.locator('#view-search-tester[aria-busy="false"]').waitFor();
      await page.locator('#searchProvider').selectOption('hackernews');
      await page.locator('#searchQuery').fill('TypeScript');
      await page.locator('#searchMaxResults').fill('3');
      await page.locator('#searchBtn').click();
      await page.locator('#resultsList .result-item a').first().waitFor();
      assert.equal(await page.locator('#resultsList .result-item a').count(), 3);
      await capture('hacker-news');
    }
    if (device === 'mobile') {
      await menu.click();
      await page.keyboard.press('Escape');
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      assert.equal(await sidebar.isVisible(), false);
    }
    await open('settings');
    await page.locator('#view-settings[aria-busy="false"]').waitFor();
    if (process.env.FSH_BROWSER_WRITE_TEST === '1' && device === 'desktop') {
      const origin = 'https://validation.example.com';
      await page.locator('#allowedOrigins').fill(origin);
      const save = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/origins' &&
        response.request().method() === 'PUT');
      await page.locator('#saveOriginsBtn').click();
      assert.equal((await save).status(), 200);
      await page.reload();
      await page.locator('#view-settings[aria-busy="false"]').waitFor();
      assert.equal(await page.locator('#allowedOrigins').inputValue(), origin);
    }
    await page.locator('#logoutBtnSettings').click();
    await page.waitForURL('**/login');
    assert.equal((await context.request.get(url('/api/usage/overview'))).status(), 401);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

await mkdir(folder, { recursive: true });
for (const [device, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }]]) {
  if (process.env.FSH_BROWSER_DEVICE && process.env.FSH_BROWSER_DEVICE !== device) continue;
  await visit(device, viewport);
  console.log(`${device}: ${Object.keys(screens).length} telas no Edge, com login, navegação e logout.`);
}
await writeFile(join(folder, 'browser.json'), JSON.stringify({ checkedAt: new Date().toISOString(), evidence, pageErrors: 0,
  writeTest: process.env.FSH_BROWSER_WRITE_TEST === '1', searchTest: process.env.FSH_BROWSER_SEARCH_TEST === '1' }, null, 2));
