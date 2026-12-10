import { promises as fs } from 'fs';
import path from 'path';
import { setTimeout as delay } from 'node:timers/promises';
import { getLogger } from '@/utils/logger';
import type { StorageOptions } from './index';

interface JsonStorageData {
  quota_usage: Record<string, { value: unknown; expires_at: number; created_at: number; updated_at: number }>;
  search_cache: Record<string, { value: string; expires_at: number; created_at: number }>;
  metrics: Array<{
    id: number;
    provider: string;
    operation: string;
    success: number;
    latency_ms: number;
    error: string | null;
    timestamp: number;
  }>;
  discovered_urls: Array<{
    id: number;
    url: string;
    source: string;
    source_type: string;
    title: string | null;
    discovered_at: number;
    last_crawled_at: number | null;
    crawl_status: string;
  }>;
  provider_health: Record<string, {
    healthy: number;
    last_check: number;
    latency_ms: number | null;
    error: string | null;
    consecutive_failures: number;
    circuit_open: number;
    circuit_open_until: number | null;
  }>;
}

export class JsonStorageManager {
  private readonly logger = getLogger().child({ component: 'json-storage' });
  private readonly filePath: string;
  private data: JsonStorageData | null = null;
  private initialized = false;
  private saveDebounce: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  /** Serialises concurrent flush calls so writes never interleave. */
  private flushChain: Promise<void> = Promise.resolve();

  constructor(options: StorageOptions) {
    this.filePath = options.path.replace(/\.db$/, '.json');
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      const content = await fs.readFile(this.filePath, 'utf-8');
      this.data = JSON.parse(content) as JsonStorageData;
      this.validateData();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.data = this.getEmptyData();
      } else {
        this.logger.warn({ error: (error as Error).message }, 'Failed to load JSON storage, starting fresh');
        this.data = this.getEmptyData();
      }
    }

    await this.ensureDirectory();
    this.initialized = true;
    this.logger.info({ path: this.filePath }, 'JSON storage initialized');
  }

  private getEmptyData(): JsonStorageData {
    return {
      quota_usage: {},
      search_cache: {},
      metrics: [],
      discovered_urls: [],
      provider_health: {},
    };
  }

  private validateData(): void {
    if (!this.data) return;

    this.data.quota_usage = this.data.quota_usage || {};
    this.data.search_cache = this.data.search_cache || {};
    this.data.metrics = this.data.metrics || [];
    this.data.discovered_urls = this.data.discovered_urls || [];
    this.data.provider_health = this.data.provider_health || {};
  }

  private async ensureDirectory(): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveDebounce) return;      // already scheduled

    this.saveDebounce = setTimeout(() => {
      this.saveDebounce = null;
      // Chain onto the flush queue so writes never race
      this.flushChain = this.flushChain
        .then(() => this.flushNow())
        .catch(err => this.logger.error({ error: err }, 'Failed to save JSON storage'));
    }, 100);
  }

  async flush(): Promise<void> {
    // Cancel any pending debounce and flush immediately, still serialised
    if (this.saveDebounce) {
      clearTimeout(this.saveDebounce);
      this.saveDebounce = null;
    }
    this.flushChain = this.flushChain.catch(() => undefined).then(() => this.flushNow());
    return this.flushChain;
  }

  private async flushNow(): Promise<void> {
    if (!this.dirty || !this.data) return;

    const tmpPath = this.filePath + '.tmp';
    try {
      await this.ensureDirectory();
      this.dirty = false;
      const content = JSON.stringify(this.data, null, 2);
      // Write to a temp file first, then rename — atomic on POSIX and
      // best-effort on Windows (rename replaces the target atomically on
      // NTFS when both paths are on the same volume).
      await fs.writeFile(tmpPath, content, 'utf-8');
      for (let attempt = 0; ; attempt++) {
        try {
          await fs.rename(tmpPath, this.filePath);
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (attempt >= 5 || !code || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw error;
          await delay(25 * 2 ** attempt);
        }
      }
    } catch (error) {
      this.dirty = true;
      // Clean up orphaned temp file, best-effort
      await fs.rm(tmpPath, { force: true }).catch(() => undefined);
      this.logger.error({ error: (error as Error).message }, 'Failed to write JSON storage');
      throw error;
    }
  }

  // Quota methods
  async get<T>(key: string): Promise<T | null> {
    if (!this.data) throw new Error('Storage not initialized');

    const record = this.data.quota_usage[key];
    if (!record || record.expires_at <= Date.now()) return null;

    try {
      return JSON.parse(String(record.value)) as T;
    } catch {
      return record.value as unknown as T;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    const expiresAt = Date.now() + ttlSeconds * 1000;
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);

    this.data.quota_usage[key] = {
      value: serialized,
      expires_at: expiresAt,
      created_at: Date.now(),
      updated_at: Date.now(),
    };

    this.scheduleSave();
  }

  async increment(key: string, amount = 1): Promise<number> {
    if (!this.data) throw new Error('Storage not initialized');

    const now = Date.now();
    const existing = this.data.quota_usage[key];
    let currentValue = 0;

    if (existing && existing.expires_at > now) {
      try {
        currentValue = typeof existing.value === 'string' ? parseInt(existing.value, 10) || 0 : Number(existing.value) || 0;
      } catch {
        currentValue = 0;
      }
    } else {
      currentValue = 0;
    }

    const newValue = currentValue + amount;
    const expiresAt = existing && existing.expires_at > now ? existing.expires_at : now + 86400000;

    this.data.quota_usage[key] = {
      value: String(newValue),
      expires_at: expiresAt,
      created_at: existing?.created_at || now,
      updated_at: now,
    };

    this.scheduleSave();
    return newValue;
  }

  async exists(key: string): Promise<boolean> {
    if (!this.data) throw new Error('Storage not initialized');

    const record = this.data.quota_usage[key];
    return !!record && record.expires_at > Date.now();
  }

  async delete(key: string): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    delete this.data.quota_usage[key];
    this.scheduleSave();
  }

  async cleanupExpired(): Promise<number> {
    if (!this.data) throw new Error('Storage not initialized');

    const now = Date.now();
    const keys = Object.keys(this.data.quota_usage);
    let count = 0;

    for (const key of keys) {
      const record = this.data.quota_usage[key];
      if (record && record.expires_at <= now) {
        delete this.data.quota_usage[key];
        count++;
      }
    }

    if (count > 0) this.scheduleSave();
    return count;
  }

  // Cache methods
  async getCache<T>(key: string): Promise<T | null> {
    if (!this.data) throw new Error('Storage not initialized');

    const record = this.data.search_cache[key];
    if (!record || record.expires_at <= Date.now()) return null;

    try {
      return JSON.parse(record.value) as T;
    } catch {
      return null;
    }
  }

  async setCache(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    const expiresAt = Date.now() + ttlSeconds * 1000;
    const serialized = JSON.stringify(value);

    this.data.search_cache[key] = {
      value: serialized,
      expires_at: expiresAt,
      created_at: Date.now(),
    };

    this.scheduleSave();
  }

  async deleteCache(key: string): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    delete this.data.search_cache[key];
    this.scheduleSave();
  }

  async clearCache(): Promise<number> {
    if (!this.data) throw new Error('Storage not initialized');

    const count = Object.keys(this.data.search_cache).length;
    this.data.search_cache = {};
    this.scheduleSave();
    return count;
  }

  // Metrics methods
  async recordMetric(
    provider: string,
    operation: string,
    success: boolean,
    latencyMs: number,
    error?: string
  ): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    const id = this.data.metrics.length + 1;
    this.data.metrics.push({
      id,
      provider,
      operation,
      success: success ? 1 : 0,
      latency_ms: latencyMs,
      error: error || null,
      timestamp: Math.floor(Date.now() / 1000),
    });

    this.scheduleSave();
  }

  async getMetrics(
    provider?: string,
    since?: Date,
    limit = 1000
  ): Promise<Array<{
    provider: string;
    operation: string;
    success: boolean;
    latencyMs: number;
    error: string | null;
    timestamp: Date;
  }>> {
    if (!this.data) throw new Error('Storage not initialized');

    let results = this.data.metrics;

    if (provider) {
      results = results.filter(m => m.provider === provider);
    }

    if (since) {
      const cutoff = Math.floor(since.getTime() / 1000);
      results = results.filter(m => m.timestamp >= cutoff);
    }

    return results
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, limit)
      .map(r => ({
        provider: r.provider,
        operation: r.operation,
        success: r.success === 1,
        latencyMs: r.latency_ms,
        error: r.error,
        timestamp: new Date(r.timestamp * 1000),
      }));
  }

  async cleanupMetrics(retentionDays: number): Promise<number> {
    if (!this.data) throw new Error('Storage not initialized');

    const cutoff = Math.floor((Date.now() - retentionDays * 86400000) / 1000);
    const originalLength = this.data.metrics.length;
    this.data.metrics = this.data.metrics.filter(m => m.timestamp >= cutoff);
    const count = originalLength - this.data.metrics.length;

    if (count > 0) this.scheduleSave();
    return count;
  }

  // Discovered URLs
  async addDiscoveredUrl(
    url: string,
    source: string,
    sourceType: string,
    title?: string
  ): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    const exists = this.data.discovered_urls.some(u => u.url === url);
    if (exists) return;

    const id = this.data.discovered_urls.length + 1;
    this.data.discovered_urls.push({
      id,
      url,
      source,
      source_type: sourceType,
      title: title || null,
      discovered_at: Math.floor(Date.now() / 1000),
      last_crawled_at: null,
      crawl_status: 'pending',
    });

    this.scheduleSave();
  }

  async getDiscoveredUrls(
    sourceType?: string,
    status?: string,
    limit = 100
  ): Promise<Array<{
    id: number;
    url: string;
    source: string;
    sourceType: string;
    title: string | null;
    discoveredAt: Date;
    lastCrawledAt: Date | null;
    crawlStatus: string;
  }>> {
    if (!this.data) throw new Error('Storage not initialized');

    let results = this.data.discovered_urls;

    if (sourceType) {
      results = results.filter(u => u.source_type === sourceType);
    }

    if (status) {
      results = results.filter(u => u.crawl_status === status);
    }

    return results
      .sort((a, b) => b.discovered_at - a.discovered_at)
      .slice(0, limit)
      .map(r => ({
        id: r.id,
        url: r.url,
        source: r.source,
        sourceType: r.source_type,
        title: r.title,
        discoveredAt: new Date(r.discovered_at * 1000),
        lastCrawledAt: r.last_crawled_at ? new Date(r.last_crawled_at * 1000) : null,
        crawlStatus: r.crawl_status,
      }));
  }

  async updateCrawlStatus(id: number, status: string): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    const item = this.data.discovered_urls.find(u => u.id === id);
    if (item) {
      item.crawl_status = status;
      item.last_crawled_at = Math.floor(Date.now() / 1000);
      this.scheduleSave();
    }
  }

  // Provider health
  async saveProviderHealth(
    provider: string,
    healthy: boolean,
    latencyMs: number | undefined,
    error: string | undefined,
    consecutiveFailures: number,
    circuitOpen: boolean,
    circuitOpenUntil: Date | undefined
  ): Promise<void> {
    if (!this.data) throw new Error('Storage not initialized');

    this.data.provider_health[provider] = {
      healthy: healthy ? 1 : 0,
      last_check: Math.floor(Date.now() / 1000),
      latency_ms: latencyMs || null,
      error: error || null,
      consecutive_failures: consecutiveFailures,
      circuit_open: circuitOpen ? 1 : 0,
      circuit_open_until: circuitOpenUntil ? Math.floor(circuitOpenUntil.getTime() / 1000) : null,
    };

    this.scheduleSave();
  }

  async getProviderHealth(provider: string): Promise<{
    healthy: boolean;
    lastCheck: Date;
    latencyMs: number | null;
    error: string | null;
    consecutiveFailures: number;
    circuitOpen: boolean;
    circuitOpenUntil: Date | null;
  } | null> {
    if (!this.data) throw new Error('Storage not initialized');

    const row = this.data.provider_health[provider];
    if (!row) return null;

    return {
      healthy: row.healthy === 1,
      lastCheck: new Date(row.last_check * 1000),
      latencyMs: row.latency_ms,
      error: row.error,
      consecutiveFailures: row.consecutive_failures,
      circuitOpen: row.circuit_open === 1,
      circuitOpenUntil: row.circuit_open_until ? new Date(row.circuit_open_until * 1000) : null,
    };
  }

  async getAllProviderHealth(): Promise<Map<string, {
    healthy: boolean;
    lastCheck: Date;
    latencyMs: number | null;
    error: string | null;
    consecutiveFailures: number;
    circuitOpen: boolean;
    circuitOpenUntil: Date | null;
  }>> {
    if (!this.data) throw new Error('Storage not initialized');

    const result = new Map();

    for (const [provider, row] of Object.entries(this.data.provider_health)) {
      result.set(provider, {
        healthy: row.healthy === 1,
        lastCheck: new Date(row.last_check * 1000),
        latencyMs: row.latency_ms,
        error: row.error,
        consecutiveFailures: row.consecutive_failures,
        circuitOpen: row.circuit_open === 1,
        circuitOpenUntil: row.circuit_open_until ? new Date(row.circuit_open_until * 1000) : null,
      });
    }

    return result;
  }

  async close(): Promise<void> {
    if (this.saveDebounce) {
      clearTimeout(this.saveDebounce);
      this.saveDebounce = null;
    }
    // Wait for any in-flight flush to complete, then do a final flush
    await this.flushChain.catch(() => undefined);
    await this.flushNow().catch(err =>
      this.logger.error({ error: err }, 'Failed to flush JSON storage on close')
    );
    this.initialized = false;
    this.logger.info('JSON storage closed');
  }
}
