import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { JsonStorageManager } from '@/storage/json-storage';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

describe('JsonStorageManager', () => {
  let storage: JsonStorageManager;
  let tmpDir: string;
  let dbPath: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-test-'));
    dbPath = path.join(tmpDir, 'test.db');
    storage = new JsonStorageManager({ path: dbPath });
    await storage.initialize();
  });

  afterEach(async () => {
    await storage.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('key-value operations', () => {
    it('sets and gets a value', async () => {
      await storage.set('key1', 42, 3600);
      const val = await storage.get<number>('key1');
      expect(val).toBe(42);
    });

    it('returns null for missing key', async () => {
      const val = await storage.get('nonexistent');
      expect(val).toBeNull();
    });

    it('returns null for expired key', async () => {
      await storage.set('expires', 'value', -1); // already expired TTL
      const val = await storage.get('expires');
      expect(val).toBeNull();
    });

    it('checks existence', async () => {
      await storage.set('exists', 'yes', 3600);
      expect(await storage.exists('exists')).toBe(true);
      expect(await storage.exists('nope')).toBe(false);
    });

    it('increments a counter', async () => {
      await storage.set('counter', 0, 86400);
      const v1 = await storage.increment('counter', 1);
      expect(v1).toBe(1);
      const v2 = await storage.increment('counter', 5);
      expect(v2).toBe(6);
    });

    it('deletes a key', async () => {
      await storage.set('del', 'val', 3600);
      await storage.delete('del');
      expect(await storage.exists('del')).toBe(false);
    });
  });

  describe('cache operations', () => {
    it('stores and retrieves cached objects', async () => {
      const data = { results: [{ title: 'Test' }] };
      await storage.setCache('q:test', data, 300);
      const cached = await storage.getCache('q:test');
      expect(cached).toEqual(data);
    });

    it('returns null for missing cache key', async () => {
      expect(await storage.getCache('missing')).toBeNull();
    });

    it('deletes cache entry', async () => {
      await storage.setCache('c', {}, 300);
      await storage.deleteCache('c');
      expect(await storage.getCache('c')).toBeNull();
    });

    it('clears all cache', async () => {
      await storage.setCache('c1', {}, 300);
      await storage.setCache('c2', {}, 300);
      const count = await storage.clearCache();
      expect(count).toBe(2);
      expect(await storage.getCache('c1')).toBeNull();
    });
  });

  describe('metrics', () => {
    it('records and retrieves metrics', async () => {
      await storage.recordMetric('brave', 'search', true, 150);
      await storage.recordMetric('brave', 'search', false, 300, 'timeout');
      const metrics = await storage.getMetrics();
      expect(metrics.length).toBe(2);
      const failed = metrics.find(m => !m.success);
      expect(failed?.error).toBe('timeout');
      expect(failed?.latencyMs).toBe(300);
    });

    it('filters metrics by provider', async () => {
      await storage.recordMetric('brave', 'search', true, 100);
      await storage.recordMetric('ddg', 'search', true, 200);
      const braveMetrics = await storage.getMetrics('brave');
      expect(braveMetrics).toHaveLength(1);
      expect(braveMetrics[0].provider).toBe('brave');
    });

    it('cleans up old metrics', async () => {
      await storage.recordMetric('brave', 'search', true, 100);
      // cleanup with -1 day retention: cutoff is tomorrow, so current metrics are "old"
      // We use a negative value as a trick: retentionDays=-1 means cutoff is 1 day in future
      // which removes everything recorded so far
      const deleted = await storage.cleanupMetrics(-1);
      expect(deleted).toBeGreaterThan(0);
    });
  });

  describe('provider health', () => {
    it('saves and retrieves provider health', async () => {
      await storage.saveProviderHealth('brave', true, 150, undefined, 0, false, undefined);
      const health = await storage.getProviderHealth('brave');
      expect(health).not.toBeNull();
      expect(health!.healthy).toBe(true);
      expect(health!.latencyMs).toBe(150);
      expect(health!.consecutiveFailures).toBe(0);
    });

    it('returns null for unknown provider', async () => {
      const health = await storage.getProviderHealth('unknown');
      expect(health).toBeNull();
    });

    it('updates existing health record', async () => {
      await storage.saveProviderHealth('brave', true, 100, undefined, 0, false, undefined);
      await storage.saveProviderHealth('brave', false, 200, 'error', 1, true, new Date(Date.now() + 30000));
      const health = await storage.getProviderHealth('brave');
      expect(health!.healthy).toBe(false);
      expect(health!.consecutiveFailures).toBe(1);
      expect(health!.circuitOpen).toBe(true);
    });

    it('gets all provider health', async () => {
      await storage.saveProviderHealth('p1', true, 100, undefined, 0, false, undefined);
      await storage.saveProviderHealth('p2', false, 200, 'err', 1, false, undefined);
      const all = await storage.getAllProviderHealth();
      expect(all.size).toBe(2);
      expect(all.get('p1')?.healthy).toBe(true);
      expect(all.get('p2')?.healthy).toBe(false);
    });
  });

  describe('discovered URLs', () => {
    it('adds and retrieves discovered URLs', async () => {
      await storage.addDiscoveredUrl('https://example.com', 'manual', 'rss', 'Example');
      const urls = await storage.getDiscoveredUrls();
      expect(urls).toHaveLength(1);
      expect(urls[0].url).toBe('https://example.com');
      expect(urls[0].title).toBe('Example');
      expect(urls[0].crawlStatus).toBe('pending');
    });

    it('ignores duplicate URLs', async () => {
      await storage.addDiscoveredUrl('https://example.com', 's1', 'rss');
      await storage.addDiscoveredUrl('https://example.com', 's2', 'rss');
      const urls = await storage.getDiscoveredUrls();
      expect(urls).toHaveLength(1);
    });

    it('updates crawl status', async () => {
      await storage.addDiscoveredUrl('https://example.com', 'manual', 'sitemap');
      const [url] = await storage.getDiscoveredUrls();
      await storage.updateCrawlStatus(url.id, 'done');
      const updated = await storage.getDiscoveredUrls();
      expect(updated[0].crawlStatus).toBe('done');
    });

    it('filters by source type', async () => {
      await storage.addDiscoveredUrl('https://rss.com/feed', 'manual', 'rss');
      await storage.addDiscoveredUrl('https://site.com/sitemap.xml', 'manual', 'sitemap');
      const rssUrls = await storage.getDiscoveredUrls('rss');
      expect(rssUrls).toHaveLength(1);
      expect(rssUrls[0].sourceType).toBe('rss');
    });
  });

  describe('persistence', () => {
    it('persists data across close/reopen', async () => {
      await storage.set('persistent', 'value', 86400);
      await storage.close();

      const storage2 = new JsonStorageManager({ path: dbPath });
      await storage2.initialize();
      const val = await storage2.get<string>('persistent');
      expect(val).toBe('value');
      await storage2.close();
    });
  });

  describe('cleanup', () => {
    it('cleanupExpired removes expired entries', async () => {
      await storage.set('expired', 'val', -100);
      await storage.set('valid', 'val2', 86400);
      const count = await storage.cleanupExpired();
      expect(count).toBeGreaterThan(0);
      expect(await storage.get('valid')).toBe('val2');
    });
  });
});
