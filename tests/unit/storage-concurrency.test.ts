/**
 * Tests for JSON storage concurrency, durability and recovery.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JsonStorageManager } from '@/storage/json-storage';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

function makeTmpStorage(): { storage: JsonStorageManager; dir: string; jsonPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-conc-'));
  const storage = new JsonStorageManager({ path: path.join(dir, 'db.db') });
  const jsonPath = path.join(dir, 'db.json');
  return { storage, dir, jsonPath };
}

describe('JsonStorageManager — concurrency and durability', () => {
  let dir: string;
  let storage: JsonStorageManager;
  let jsonPath: string;

  beforeEach(async () => {
    ({ storage, dir, jsonPath } = makeTmpStorage());
    await storage.initialize();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await storage.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('concurrent writes', () => {
    it('repete a troca de arquivo após EPERM e salva mutações feitas durante a espera', async () => {
      let notify!: () => void;
      const blocked = new Promise<void>(resolve => { notify = resolve; });
      let unblock!: () => void;
      const allowed = new Promise<void>(resolve => { unblock = resolve; });
      const realRename = fs.promises.rename.bind(fs.promises);
      const rename = vi.spyOn(fs.promises, 'rename').mockImplementation(realRename).mockImplementationOnce(async () => {
        notify();
        await allowed;
        throw Object.assign(new Error('sharing violation'), { code: 'EPERM' });
      });
      await storage.set('before', 1, 60);
      const beforeFlush = storage.flush();
      await blocked;
      await storage.set('during', 2, 60);
      unblock();
      await beforeFlush;
      await storage.flush();
      expect(rename).toHaveBeenCalledTimes(3);
      const stored = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      expect(JSON.parse(stored.quota_usage.before.value)).toBe(1);
      expect(JSON.parse(stored.quota_usage.during.value)).toBe(2);
    });
    it('all concurrent increments are accounted for', async () => {
      await storage.set('counter', 0, 86400);

      // Fire 20 increments without awaiting each — the write lock must
      // serialise them so none is lost.
      const ops = Array.from({ length: 20 }, () => storage.increment('counter', 1));
      const values = await Promise.all(ops);

      const finalVal = await storage.get<number>('counter');
      expect(finalVal).toBe(20);

      // Each increment returned a unique running total
      const sorted = [...values].sort((a, b) => a - b);
      expect(sorted[0]).toBe(1);
      expect(sorted[19]).toBe(20);
    });

    it('concurrent set operations do not corrupt other keys', async () => {
      // Write to 10 independent keys simultaneously
      const writes = Array.from({ length: 10 }, (_, i) =>
        storage.set(`key${i}`, `value${i}`, 86400)
      );
      await Promise.all(writes);

      for (let i = 0; i < 10; i++) {
        const v = await storage.get<string>(`key${i}`);
        expect(v).toBe(`value${i}`);
      }
    });

    it('concurrent metric writes are all recorded', async () => {
      const writes = Array.from({ length: 15 }, (_, i) =>
        storage.recordMetric('brave', 'search', i % 2 === 0, 100 + i)
      );
      await Promise.all(writes);

      const metrics = await storage.getMetrics();
      expect(metrics.length).toBe(15);
    });

    it('concurrent cache writes do not interleave incorrectly', async () => {
      const writes = Array.from({ length: 10 }, (_, i) =>
        storage.setCache(`q${i}`, { result: i }, 300)
      );
      await Promise.all(writes);

      for (let i = 0; i < 10; i++) {
        const v = await storage.getCache<{ result: number }>(`q${i}`);
        expect(v?.result).toBe(i);
      }
    });
  });

  describe('durability — data survives close/reopen', () => {
    it('key-value data persists after close', async () => {
      await storage.set('durable-key', { nested: true }, 86400);
      await storage.close();

      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();
      const val = await s2.get<{ nested: boolean }>('durable-key');
      expect(val?.nested).toBe(true);
      await s2.close();
    });

    it('metrics persist after close', async () => {
      await storage.recordMetric('ddg', 'search', true, 200);
      await storage.close();

      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();
      const m = await s2.getMetrics();
      expect(m.length).toBe(1);
      expect(m[0].provider).toBe('ddg');
      await s2.close();
    });

    it('cache entries persist after close', async () => {
      await storage.setCache('cache-durable', { x: 42 }, 3600);
      await storage.close();

      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();
      const cached = await s2.getCache<{ x: number }>('cache-durable');
      expect(cached?.x).toBe(42);
      await s2.close();
    });

    it('provider health persists after close', async () => {
      await storage.saveProviderHealth('brave', true, 150, undefined, 0, false, undefined);
      await storage.close();

      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();
      const h = await s2.getProviderHealth('brave');
      expect(h?.healthy).toBe(true);
      expect(h?.latencyMs).toBe(150);
      await s2.close();
    });

    it('debounced writes are flushed before close returns', async () => {
      // Trigger writes that go through the debounce path
      storage.set('debounce-1', 'a', 3600);
      storage.set('debounce-2', 'b', 3600);
      storage.set('debounce-3', 'c', 3600);
      // close must flush even if debounce has not fired yet
      await storage.close();

      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();
      expect(await s2.get('debounce-1')).toBe('a');
      expect(await s2.get('debounce-2')).toBe('b');
      expect(await s2.get('debounce-3')).toBe('c');
      await s2.close();
    });
  });

  describe('recovery from corrupted file', () => {
    it('starts fresh when JSON file is corrupted', async () => {
      await storage.set('pre-corrupt', 'value', 86400);
      await storage.close();

      // Corrupt the file
      await fs.promises.writeFile(jsonPath, '{ corrupted json {{{{', 'utf-8');

      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();

      // Data is gone (started fresh), but no crash
      const val = await s2.get('pre-corrupt');
      expect(val).toBeNull();
      await s2.close();
    });

    it('handles missing file gracefully (creates fresh data)', async () => {
      await storage.close();
      await fs.promises.rm(jsonPath, { force: true });

      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();
      const val = await s2.get('anything');
      expect(val).toBeNull();
      await s2.close();
    });

    it('recovers from partial write (temp file left behind)', async () => {
      // Simulate a crashed write: orphaned .tmp file
      const tmpPath = jsonPath + '.tmp';
      await fs.promises.writeFile(tmpPath, '{ "orphan": true }', 'utf-8');

      // The storage should still initialise (it reads .json, not .tmp)
      const s2 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await s2.initialize();
      await s2.set('alive', 1, 3600);
      await s2.close();

      const v = JSON.parse(await fs.promises.readFile(jsonPath, 'utf-8'));
      expect(v.quota_usage['alive']).toBeDefined();
    });
  });

  describe('atomic write', () => {
    it('writes via temp file then renames', async () => {
      await storage.set('atomic', 'test', 86400);
      await storage.flush();

      // The .json file exists and is valid JSON
      const content = await fs.promises.readFile(jsonPath, 'utf-8');
      const parsed = JSON.parse(content);
      expect(parsed.quota_usage['atomic']).toBeDefined();

      // No temp file left behind
      const tmpExists = fs.existsSync(jsonPath + '.tmp');
      expect(tmpExists).toBe(false);
    });
  });

  describe('multiple independent instances (separate files)', () => {
    it('two storages writing different files do not interfere', async () => {
      const { storage: s2, dir: dir2 } = makeTmpStorage();
      await s2.initialize();

      await storage.set('from-s1', 'a', 3600);
      await s2.set('from-s2', 'b', 3600);

      await storage.close();
      await s2.close();

      // Reopen and verify isolation
      const r1 = new JsonStorageManager({ path: path.join(dir, 'db.db') });
      await r1.initialize();
      expect(await r1.get('from-s1')).toBe('a');
      expect(await r1.get('from-s2')).toBeNull();
      await r1.close();

      const r2 = new JsonStorageManager({ path: path.join(dir2, 'db.db') });
      await r2.initialize();
      expect(await r2.get('from-s2')).toBe('b');
      expect(await r2.get('from-s1')).toBeNull();
      await r2.close();

      fs.rmSync(dir2, { recursive: true, force: true });
    });
  });
});
