import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.FSH_BROWSER_URL;
const output = process.env.FSH_SCREENSHOTS;
const snapshotPath = process.env.FSH_SNAPSHOT;
assert.ok(base && output && snapshotPath);
await mkdir(output);
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const require = createRequire(import.meta.url);
const { chromium } = require(join(process.env.FSH_PLAYWRIGHT_ROOT ?? join(tmpdir(), 'fsh-browser-tools'), 'node_modules', 'playwright-core'));
const browser = await chromium.launch({ channel: 'msedge' });
const username = 'validacao-etapa3-' + randomBytes(5).toString('hex');
const password = randomBytes(24).toString('base64url');
const project = 'Validação da descoberta TypeScript';
const errors = [];

function capture(page, file) {
  return page.screenshot({
    path: join(output, file + '.png'), fullPage: true, animations: 'disabled',
    mask: ['#password', '#registerPassword', '#confirmPassword', '#ownerAdminKey', '#loginAdminKey'].map(id => page.locator(id)),
  });
}

async function request(context, path, method = 'GET', data, token) {
  return context.request.fetch(new URL('/api' + path, base).href, {
    method, data, headers: token ? { Authorization: 'Bearer ' + token } : {},
  });
}

const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
let registered = false;
try {
  const page = await desktop.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(new URL('/login', base).href);
  await capture(page, '01-login');
  await page.locator('#showRegister').click();
  await capture(page, '02-cadastro');
  await page.locator('#projectName').fill(project);
  await page.locator('#registerUsername').fill(username);
  await page.locator('#registerPassword').fill(password);
  await page.locator('#confirmPassword').fill(password);
  const signup = page.waitForResponse(response => new URL(response.url()).pathname === '/api/register');
  await page.locator('#registerForm button[type=submit]').click();
  const signed = await signup;
  registered = signed.status() === 201;
  assert.equal(signed.status(), 201);
  await page.waitForURL('**/account');
  await page.locator('#accountTitle').filter({ hasText: project }).waitFor();
  assert.equal(await page.locator('#generateKey').count(), 0);
  await page.locator('.account-nav a[data-nav="sources"]').click();
  await page.locator('#accountSourcesSummary').filter({ hasText: /Nenhum projeto/ }).waitFor();
  await page.locator('.account-nav a[data-nav="dashboard"]').click();
  const issued = await request(desktop, '/account/key', 'POST', {});
  assert.equal(issued.status(), 200, await issued.text());
  const key = (await issued.json()).apiKey;
  assert.ok(key.startsWith('fsh_'));
  const access = await request(desktop, '/admin/dashboard');
  assert.ok([401, 403].includes(access.status()));
  const query = { query: 'TypeScript', options: { provider: 'hackernews', maxResults: 3 } };
  const searchResponse = await request(desktop, '/search', 'POST', query, key);
  assert.equal(searchResponse.status(), 200, await searchResponse.text());
  const search = await searchResponse.json();
  assert.equal(search.execution.consumer, username);
  assert.ok(search.results.length > 0);
  const feedback = { searchId: search.execution.id, url: search.results[0].url, status: 'accepted' };
  assert.equal((await request(desktop, '/feedback', 'POST', feedback, key)).status(), 200);
  assert.equal((await request(desktop, '/feedback', 'POST', feedback, key)).status(), 200);
  const metrics = await (await request(desktop, '/metrics', 'GET', undefined, key)).json();
  assert.equal(metrics.feedback.accepted, 1);
  assert.deepEqual(Object.keys(metrics.searchesByConsumer), [username]);
  assert.equal((await request(desktop, '/discovery/run', 'POST', { project: 'job-agent-ai-fontes' }, key)).status(), 404);
  await page.locator('.account-nav a[data-nav="discovery"]').click();
  await page.locator('#objective').fill('Publicações técnicas do Node.js');
  await page.locator('#seed').fill('rss https://nodejs.org/en/feed/blog.xml');
  const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/account/project');
  await page.locator('#accountProject button[type=submit]').click();
  assert.equal((await saved).status(), 200);
  await capture(page, '03-conta');

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await mobile.newPage();
  phone.on('pageerror', error => errors.push(error.message));
  await phone.goto(new URL('/login', base).href);
  await phone.locator('#showRegister').click();
  await capture(phone, '04-cadastro-mobile');
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.locator('#showRegister').click();
  await phone.locator('#username').fill(username);
  await phone.locator('#password').fill(password);
  await phone.locator('#loginForm button[type=submit]').click();
  await phone.waitForURL('**/account');
  await phone.locator('#accountMenuToggle').click();
  await phone.locator('#accountTitle').filter({ hasText: project }).waitFor();
  await capture(phone, '05-conta-mobile');
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.locator('#accountLogout').click();
  await phone.waitForURL('**/login');
  assert.equal((await request(mobile, '/account')).status(), 401);
  assert.deepEqual(errors, []);
  await writeFile(join(output, 'resultado.json'), JSON.stringify({
    registration: signed.status(), results: search.results.length, feedback: metrics.feedback, isolatedMetrics: true,
    projectSaved: true, desktop: true, mobile: true, logout: true, browserErrors: errors.length,
  }, null, 2));
} finally {
  try {
    if (registered) {
      const removed = await request(desktop, '/admin/consumers/' + username, 'PATCH', { remove: true }, admin);
      assert.equal(removed.status(), 200, await removed.text());
    }
  } finally { await browser.close(); }
}
