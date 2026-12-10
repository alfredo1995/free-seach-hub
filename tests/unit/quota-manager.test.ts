import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { QuotaManager } from '@/core/quota-manager';
import { JsonStorageManager } from '@/storage/json-storage';
import type { ProviderConfig } from '@/types';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

function makeConfig(monthly?: number, daily?: number): ProviderConfig {
  return {
    name: 'brave',
    enabled: true,
    priority: 1,
    timeoutMs: 5000,
    maxRetries: 0,
    monthlyQuota: monthly,
    dailyQuota: daily,
  };
}

describe('QuotaManager', () => {
  let storage: JsonStorageManager;
  let quotaManager: QuotaManager;
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fsh-quota-'));
    storage = new JsonStorageManager({ path: path.join(tmpDir, 'quota.db') });
    await storage.initialize();
    quotaManager = new QuotaManager(storage, 1);
  });

  afterEach(async () => {
    await storage.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('initializes provider quota records', async () => {
    const config = makeConfig(2000);
    await quotaManager.initializeProvider(config);
    const status = await quotaManager.getQuotaStatus('brave', config);
    expect(status.used).toBe(0);
    expect(status.limit).toBe(2000);
    expect(status.remaining).toBe(2000);
    expect(status.isExhausted).toBe(false);
  });

  it('increments usage', async () => {
    const config = makeConfig(100);
    await quotaManager.initializeProvider(config);
    await quotaManager.incrementUsage('brave', 1);
    await quotaManager.incrementUsage('brave', 4);
    const status = await quotaManager.getQuotaStatus('brave', config);
    expect(status.used).toBe(5);
    expect(status.remaining).toBe(95);
  });

  it('reports quota exhausted when limit reached', async () => {
    const config = makeConfig(5);
    await quotaManager.initializeProvider(config);
    for (let i = 0; i < 5; i++) {
      await quotaManager.incrementUsage('brave', 1);
    }
    const status = await quotaManager.getQuotaStatus('brave', config);
    expect(status.isExhausted).toBe(true);
    expect(status.remaining).toBe(0);
  });

  it('isQuotaAvailable returns false when exhausted', async () => {
    const config = makeConfig(2);
    await quotaManager.initializeProvider(config);
    await quotaManager.incrementUsage('brave', 2);
    const available = await quotaManager.isQuotaAvailable('brave', config);
    expect(available).toBe(false);
  });

  it('isQuotaAvailable returns true when under limit', async () => {
    const config = makeConfig(100);
    await quotaManager.initializeProvider(config);
    await quotaManager.incrementUsage('brave', 50);
    const available = await quotaManager.isQuotaAvailable('brave', config);
    expect(available).toBe(true);
  });

  it('reports unlimited quota for providers without limits', async () => {
    const config = makeConfig(); // no limits
    await quotaManager.initializeProvider(config);
    const status = await quotaManager.getQuotaStatus('brave', config);
    expect(status.isExhausted).toBe(false);
    expect(status.remaining).toBe(Infinity);
  });

  it('respects daily quota when it is more restrictive', async () => {
    const config = makeConfig(2000, 10); // 2000/month, 10/day
    await quotaManager.initializeProvider(config);
    for (let i = 0; i < 10; i++) {
      await quotaManager.incrementUsage('brave', 1);
    }
    const status = await quotaManager.getQuotaStatus('brave', config);
    expect(status.isExhausted).toBe(true);
  });

  it('resets quota manually', async () => {
    const config = makeConfig(5);
    await quotaManager.initializeProvider(config);
    await quotaManager.incrementUsage('brave', 5);
    await quotaManager.resetQuota('brave');
    const status = await quotaManager.getQuotaStatus('brave', config);
    expect(status.used).toBe(0);
  });

  it('provides a next reset date', async () => {
    const config = makeConfig(100);
    await quotaManager.initializeProvider(config);
    const status = await quotaManager.getQuotaStatus('brave', config);
    expect(status.resetAt).toBeInstanceOf(Date);
    expect(status.resetAt.getTime()).toBeGreaterThan(Date.now());
  });
});
