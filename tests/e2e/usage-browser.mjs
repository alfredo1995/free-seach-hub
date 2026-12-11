import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { FSH_BROWSER_URL: base, FSH_SCREENSHOTS: folder, FSH_SNAPSHOT: snapshotPath } = process.env;
assert.ok(base && folder && snapshotPath);
await mkdir(folder, { recursive: true });
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'));
const admin = JSON.parse(snapshot.quota_usage['hub:settings'].value).adminApiKey;
const require = createRequire(import.meta.url);
const { chromium } = require(join(process.env.FSH_PLAYWRIGHT_ROOT ?? join(tmpdir(), 'fsh-browser-tools'), 'node_modules', 'playwright-core'));
const browser = await chromium.launch({ channel: 'msedge' });
const views = [
  ['overview', 'Consumo Global'], ['services', 'Serviços'], ['projects', 'Projetos'], ['renewals', 'Renovação de Cotas'],
  ['history', 'Histórico de Consumo'], ['alerts', 'Alertas'], ['billing', 'Custos e Planos'], ['optimizer', 'Otimização de Recursos'],
];
const errors = [];
const delivered = [];
const url = part => new URL(part, base).href;

async function visit(device, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const failed = await context.request.get(url('/api/usage/overview'));
  assert.equal(failed.status(), 401);
  await page.goto(url('/admin#usage-overview'));
  await page.waitForURL('**/login#usage-overview');
  const signed = await context.request.post(url('/api/admin/session'), { headers: { Authorization: 'Bearer ' + admin } });
  assert.equal(signed.status(), 200);
  assert.equal((await signed.json()).authenticated, true);
  const capture = name => page.screenshot({ path: join(folder, device + '-' + name + '.png'), animations: 'disabled',
    maskColor: '#dce5ed', mask: ['#apiKeyDisplay', '#userInfo', '#ownerAdminKey', '#loginAdminKey'].map(selector => page.locator(selector)) });

  for (const [view, heading] of views) {
    const response = await page.goto(url('/admin#usage-' + view));
    if (response) assert.equal(response.status(), 200);
    const root = page.locator('#view-usage-' + view);
    await page.locator('#pageTitle').getByText(heading, { exact: true }).waitFor();
    await root.locator('.usage-card').first().waitFor();
    assert.equal(await page.locator('#pageError').isVisible(), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture(view);
    delivered.push({ device, view, url: page.url() });
  }

  if (device === 'desktop' && process.env.FSH_BROWSER_WRITE_TEST !== '1') {
    await page.goto(url('/admin#usage-services'));
    await page.getByRole('button', { name: 'GitHub e GitHub Actions', exact: true }).click();
    await page.getByRole('heading', { name: 'GitHub e GitHub Actions', exact: true }).waitFor();
    await capture('service-github');
    await page.goto(url('/admin#usage-projects'));
    await page.getByRole('button', { name: 'JOB AGENT AI', exact: true }).click();
    await page.getByRole('heading', { name: 'JOB AGENT AI', exact: true }).waitFor();
    await capture('project-job-agent');
  }

  if (device === 'desktop' && process.env.FSH_BROWSER_WRITE_TEST === '1') {
    await page.goto(url('/admin#usage-projects'));
    await page.getByRole('button', { name: 'Cadastrar projeto' }).click();
    const project = 'browser-stage4-' + Date.now();
    const projectName = 'Projeto de validação Edge ' + project.slice(-6);
    const projectForm = page.locator('[data-form="project"]:visible');
    await projectForm.getByLabel('Identificador', { exact: true }).fill(project);
    await projectForm.getByLabel('Nome', { exact: true }).fill(projectName);
    const projectSaved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/usage/projects' && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Salvar projeto' }).click();
    const projectResponse = await projectSaved;
    assert.equal(projectResponse.status(), 200, projectResponse.ok() ? undefined : await projectResponse.text());
    await page.getByRole('button', { name: projectName }).waitFor();
    await page.goto(url('/admin#usage-services'));
    await page.getByRole('button', { name: 'Cadastrar serviço' }).click();
    const serviceForm = page.locator('[data-form="service"]:visible');
    await serviceForm.getByLabel('Identificador', { exact: true }).fill(project);
    await serviceForm.getByLabel('Nome', { exact: true }).fill('Serviço de validação Edge');
    await serviceForm.getByLabel('Categoria', { exact: true }).fill('Validação');
    await serviceForm.getByLabel('Página oficial HTTPS').fill('https://example.com');
    await serviceForm.getByLabel(projectName, { exact: true }).check();
    await page.getByRole('button', { name: 'Adicionar recurso' }).click();
    const metric = page.locator('[data-metrics] fieldset');
    await metric.getByLabel('Identificador').fill('credits');
    await metric.getByLabel('Nome').fill('Créditos de validação');
    await metric.getByLabel('Unidade').fill('créditos');
    await metric.getByLabel('Limite cadastrado').fill('100');
    const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/usage/services' && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Salvar serviço' }).click();
    const result = await saved;
    assert.equal(result.status(), 200, result.ok() ? undefined : await result.text());
    await page.locator('#view-usage-services select[name=service]').selectOption(project);
    await page.getByRole('button', { name: 'Serviço de validação Edge' }).click();
    await page.getByRole('button', { name: 'Registrar leitura' }).click();
    await page.getByLabel('Consumido ou valor registrado').fill('76');
    await page.getByRole('button', { name: 'Registrar leitura', exact: true }).click();
    await page.locator('progress[value="76"]').waitFor();
  }
  await context.close();
}

try {
  await visit('desktop', { width: 1440, height: 1000 });
  if (process.env.FSH_BROWSER_WRITE_TEST !== '1') await visit('mobile', { width: 390, height: 844 });
  assert.deepEqual(errors, []);
  await writeFile(join(folder, 'browser.json'), JSON.stringify({ checkedAt: new Date().toISOString(), delivered, pageErrors: errors.length,
    writeTest: process.env.FSH_BROWSER_WRITE_TEST === '1' }, null, 2) + '\n');
} finally { await browser.close(); }
