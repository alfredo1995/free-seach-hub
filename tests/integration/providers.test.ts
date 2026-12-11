import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '@/api/server';

describe('Hub HTTP com rede externa e proteção de custo', () => {
  const key = 'integration-consumer';
  let directory: string;
  let server: Awaited<ReturnType<typeof createServer>>;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'fsh-real-integration-'));
    server = await createServer({
      databaseUrl: `sqlite:${join(directory, 'state.db')}`,
      server: { apiKey: key, adminApiKey: 'integration-admin', host: '127.0.0.1', nodeEnv: 'test', port: 3000, logLevel: 'silent' },
    });
  });

  afterAll(async () => {
    await server?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it.each([
    ['rss', 'https://nodejs.org/en/feed/blog.xml'],
    ['atom', 'https://go.dev/blog/feed.atom'],
    ['sitemap', 'https://nodejs.org/sitemap.xml'],
  ])('retorna links reais normalizados consultando %s', async (provider, url) => {
    const res = await server.inject({
      method: 'POST', url: '/api/search', headers: { authorization: `Bearer ${key}` },
      payload: { query: '', options: { provider, sourceUrls: [url], maxResults: 3 } },
    });
    expect(res.statusCode, res.body).toBe(200);
    const search = res.json();
    expect(search.results.length).toBeGreaterThan(0);
    expect(search.results.length).toBeLessThanOrEqual(3);
    expect(search.provider).toBe(provider);
    expect(search.fromCache).toBe(false);
    expect(search.execution.attempts.map((row: { provider: string }) => row.provider)).toEqual([provider]);
    for (const result of search.results) {
      expect(result.title).toBeTruthy();
      expect(result.url).toMatch(/^https?:\/\//);
      expect(result.deduplicationKey).toBeTruthy();
    }
  });

  it.each([
    ['documentação Node.js', 'pt', 'BR'],
    ['Node.js documentation', 'en', 'US'],
  ])('retorna resultados reais para %s', async (query, language, region) => {
    const res = await server.inject({
      method: 'POST', url: '/api/search', headers: { authorization: `Bearer ${key}` },
      payload: { query, options: { language, region, maxResults: 3, bypassCache: true } },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().results.length, res.body).toBeGreaterThan(0);
  });

  it('pesquisa histórias públicas pela API do Hacker News', async () => {
    const res = await server.inject({
      method: 'POST', url: '/api/search', headers: { authorization: `Bearer ${key}` },
      payload: { query: 'TypeScript', options: { provider: 'hackernews', maxResults: 3 } },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().execution).toMatchObject({ provider: 'hackernews', status: 'success', fromCache: false });
    expect(res.json().results.every((row: { url: string }) => /^https?:\/\//.test(row.url))).toBe(true);
  });

  it('registra falha de formato sem derrubar o provedor RSS', async () => {
    const headers = { authorization: `Bearer ${key}` };
    const result = await server.inject({ method: 'POST', url: '/api/search', headers, payload: {
      query: '', options: { provider: 'rss', sourceUrls: ['https://nodejs.org/sitemap.xml'] },
    } });
    expect(result.json().execution.attempts[0]).toMatchObject({ status: 'error', sourceError: true });
    const status = await server.inject({ url: '/api/providers/status', headers });
    expect(status.json().providers.find((row: { name: string }) => row.name === 'rss')).toMatchObject({ status: 'available' });
  });

  it('descobre fontes públicas e mantém a deduplicação entre execuções', async () => {
    const headers = { authorization: `Bearer ${key}` };
    const saved = await server.inject({ method: 'PUT', url: '/api/discovery/projects', headers, payload: {
      id: 'real-nodejs', topic: 'Node.js', maxResults: 3, seeds: [{ type: 'rss', url: 'https://nodejs.org/en/feed/blog.xml' }],
    } });
    expect(saved.statusCode, saved.body).toBe(200);
    const execute = () => server.inject({ method: 'POST', url: '/api/discovery/projects/real-nodejs/run', headers });
    const first = await execute();
    expect(first.json(), first.body).toMatchObject({ status: 'success', added: 3 });
    const second = await execute();
    expect(second.json(), second.body).toMatchObject({ status: 'success', added: 0 });
    const sources = await server.inject({ method: 'GET', url: '/api/discovery/sources?project=real-nodejs', headers });
    expect(sources.json().total).toBe(3);
    expect(sources.json().items.some((source: { lastChecked?: string }) => source.lastChecked)).toBe(true);
    expect(sources.json().items[0]).toMatchObject({ provider: 'rss', availability: 'available' });
    const dashboard = await server.inject({ url: '/api/admin/dashboard', headers: { authorization: 'Bearer integration-admin' } });
    expect(dashboard.json().productivity).toMatchObject({
      totalSources: 3, sourcesByProvider: { rss: 3 },
      projects: expect.arrayContaining([expect.objectContaining({ id: 'real-nodejs', searches: 2, newSources: 3 })]),
    });
  });
});
