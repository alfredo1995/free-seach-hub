import { getLogger } from '@/utils/logger';
import { JsonStorageManager } from './json-storage';

export interface StorageOptions {
  path: string;
  format?: 'json';
}

export interface StorageBackend {
  flush?(): Promise<void>;
  initialize(): Promise<void>;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  increment(key: string, amount: number): Promise<number>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  cleanupExpired(): Promise<number>;
  getCache<T>(key: string): Promise<T | null>;
  setCache(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  deleteCache(key: string): Promise<void>;
  clearCache(): Promise<number>;
  recordMetric(provider: string, operation: string, success: boolean, latencyMs: number, error?: string): Promise<void>;
  getMetrics(provider?: string, since?: Date, limit?: number): Promise<Array<{
    provider: string;
    operation: string;
    success: boolean;
    latencyMs: number;
    error: string | null;
    timestamp: Date;
  }>>;
  cleanupMetrics(retentionDays: number): Promise<number>;
  addDiscoveredUrl(url: string, source: string, sourceType: string, title?: string): Promise<void>;
  getDiscoveredUrls(sourceType?: string, status?: string, limit?: number): Promise<Array<{
    id: number;
    url: string;
    source: string;
    sourceType: string;
    title: string | null;
    discoveredAt: Date;
    lastCrawledAt: Date | null;
    crawlStatus: string;
  }>>;
  updateCrawlStatus(id: number, status: string): Promise<void>;
  saveProviderHealth(
    provider: string,
    healthy: boolean,
    latencyMs: number | undefined,
    error: string | undefined,
    consecutiveFailures: number,
    circuitOpen: boolean,
    circuitOpenUntil: Date | undefined
  ): Promise<void>;
  getProviderHealth(provider: string): Promise<{
    healthy: boolean;
    lastCheck: Date;
    latencyMs: number | null;
    error: string | null;
    consecutiveFailures: number;
    circuitOpen: boolean;
    circuitOpenUntil: Date | null;
  } | null>;
  getAllProviderHealth(): Promise<Map<string, {
    healthy: boolean;
    lastCheck: Date;
    latencyMs: number | null;
    error: string | null;
    consecutiveFailures: number;
    circuitOpen: boolean;
    circuitOpenUntil: Date | null;
  }>>;
  close(): Promise<void>;
}

export { JsonStorageManager };

export type SqlParameter = string | number | null;
export interface SQLiteDatabase {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...parameters: SqlParameter[]): unknown;
    all(...parameters: SqlParameter[]): unknown[];
    run(...parameters: SqlParameter[]): { changes: number };
  };
  close(): void;
}

export class SQLiteStorageManager implements StorageBackend {
  private db: SQLiteDatabase | null = null;
  private readonly logger = getLogger().child({ component: 'sqlite-storage' });
  private readonly path: string;

  constructor(options: StorageOptions, private readonly database?: SQLiteDatabase) {
    this.path = options.path;
  }

  async initialize(): Promise<void> {
    if (this.db) return;

    if (this.database) {
      this.db = this.database;
    } else {
      const moduleName = 'better-sqlite3';
      const { default: Database } = (await import(moduleName)) as { default: typeof import('better-sqlite3') };
      const database = new Database(this.path);
      database.pragma('journal_mode = WAL');
      database.pragma('foreign_keys = ON');
      this.db = {
        exec: sql => { database.exec(sql); },
        prepare: sql => database.prepare<SqlParameter[]>(sql),
        close: () => { database.close(); },
      };
    }

    await this.runMigrations();
    this.logger.info({ path: this.path }, 'SQLite storage initialized');
  }

  private async runMigrations(): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS quota_usage (
        key TEXT PRIMARY KEY,
        value INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_quota_expires ON quota_usage(expires_at);

      CREATE TABLE IF NOT EXISTS search_cache (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_cache_expires ON search_cache(expires_at);

      CREATE TABLE IF NOT EXISTS metrics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT NOT NULL,
        operation TEXT NOT NULL,
        success INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        error TEXT,
        timestamp INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_metrics_provider ON metrics(provider);
      CREATE INDEX IF NOT EXISTS idx_metrics_timestamp ON metrics(timestamp);

      CREATE TABLE IF NOT EXISTS discovered_urls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL,
        source_type TEXT NOT NULL,
        title TEXT,
        discovered_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now')),
        last_crawled_at INTEGER,
        crawl_status TEXT DEFAULT 'pending'
      );

      CREATE INDEX IF NOT EXISTS idx_discovered_source ON discovered_urls(source);
      CREATE INDEX IF NOT EXISTS idx_discovered_status ON discovered_urls(crawl_status);

      CREATE TABLE IF NOT EXISTS provider_health (
        provider TEXT PRIMARY KEY,
        healthy INTEGER NOT NULL,
        last_check INTEGER NOT NULL,
        latency_ms INTEGER,
        error TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        circuit_open INTEGER NOT NULL DEFAULT 0,
        circuit_open_until INTEGER
      );
    `);
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.db) throw new Error('Database not initialized');

    const row = this.db.prepare('SELECT value FROM quota_usage WHERE key = ? AND expires_at > ?')
      .get(key, Date.now()) as { value: number } | undefined;

    if (!row) return null;

    try {
      return JSON.parse(String(row.value)) as T;
    } catch {
      return row.value as unknown as T;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    const expiresAt = Date.now() + ttlSeconds * 1000;
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);

    this.db.prepare(`
      INSERT INTO quota_usage (key, value, expires_at, updated_at)
      VALUES (?, ?, ?, strftime('%s', 'now'))
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        expires_at = excluded.expires_at,
        updated_at = strftime('%s', 'now')
    `).run(key, serialized, expiresAt);
  }

  async increment(key: string, amount = 1): Promise<number> {
    if (!this.db) throw new Error('Database not initialized');

    const result = this.db.prepare(`
      INSERT INTO quota_usage (key, value, expires_at, updated_at)
      VALUES (?, ?, ?, strftime('%s', 'now'))
      ON CONFLICT(key) DO UPDATE SET
        value = value + ?,
        updated_at = strftime('%s', 'now')
      RETURNING value
    `).get(key, amount, Date.now() + 86400000, amount) as { value: number };

    return result.value;
  }

  async exists(key: string): Promise<boolean> {
    if (!this.db) throw new Error('Database not initialized');

    const row = this.db.prepare('SELECT 1 FROM quota_usage WHERE key = ? AND expires_at > ?')
      .get(key, Date.now());

    return !!row;
  }

  async delete(key: string): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    this.db.prepare('DELETE FROM quota_usage WHERE key = ?').run(key);
  }

  async cleanupExpired(): Promise<number> {
    if (!this.db) throw new Error('Database not initialized');

    const result = this.db.prepare('DELETE FROM quota_usage WHERE expires_at <= ?').run(Date.now());
    return result.changes;
  }

  async getCache<T>(key: string): Promise<T | null> {
    if (!this.db) throw new Error('Database not initialized');

    const row = this.db.prepare('SELECT value FROM search_cache WHERE key = ? AND expires_at > ?')
      .get(key, Date.now()) as { value: string } | undefined;

    if (!row) return null;

    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  async setCache(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    const expiresAt = Date.now() + ttlSeconds * 1000;
    const serialized = JSON.stringify(value);

    this.db.prepare(`
      INSERT INTO search_cache (key, value, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        expires_at = excluded.expires_at
    `).run(key, serialized, expiresAt);
  }

  async deleteCache(key: string): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    this.db.prepare('DELETE FROM search_cache WHERE key = ?').run(key);
  }

  async clearCache(): Promise<number> {
    if (!this.db) throw new Error('Database not initialized');

    const result = this.db.prepare('DELETE FROM search_cache').run();
    return result.changes;
  }

  async recordMetric(
    provider: string,
    operation: string,
    success: boolean,
    latencyMs: number,
    error?: string
  ): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    this.db.prepare(`
      INSERT INTO metrics (provider, operation, success, latency_ms, error)
      VALUES (?, ?, ?, ?, ?)
    `).run(provider, operation, success ? 1 : 0, latencyMs, error || null);
  }

  async getMetrics(provider?: string, since?: Date, limit = 1000): Promise<Array<{
    provider: string;
    operation: string;
    success: boolean;
    latencyMs: number;
    error: string | null;
    timestamp: Date;
  }>> {
    if (!this.db) throw new Error('Database not initialized');

    let query = 'SELECT * FROM metrics WHERE 1=1';
    const params: SqlParameter[] = [];

    if (provider) {
      query += ' AND provider = ?';
      params.push(provider);
    }

    if (since) {
      query += ' AND timestamp >= ?';
      params.push(Math.floor(since.getTime() / 1000));
    }

    query += ' ORDER BY timestamp DESC LIMIT ?';
    params.push(limit);

    const rows = this.db.prepare(query).all(...params) as Array<{
      provider: string;
      operation: string;
      success: number;
      latency_ms: number;
      error: string | null;
      timestamp: number;
    }>;

    return rows.map(r => ({
      provider: r.provider,
      operation: r.operation,
      success: r.success === 1,
      latencyMs: r.latency_ms,
      error: r.error,
      timestamp: new Date(r.timestamp * 1000),
    }));
  }

  async cleanupMetrics(retentionDays: number): Promise<number> {
    if (!this.db) throw new Error('Database not initialized');

    const cutoff = Math.floor((Date.now() - retentionDays * 86400000) / 1000);
    const result = this.db.prepare('DELETE FROM metrics WHERE timestamp < ?').run(cutoff);
    return result.changes;
  }

  async addDiscoveredUrl(
    url: string,
    source: string,
    sourceType: string,
    title?: string
  ): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    this.db.prepare(`
      INSERT OR IGNORE INTO discovered_urls (url, source, source_type, title)
      VALUES (?, ?, ?, ?)
    `).run(url, source, sourceType, title || null);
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
    if (!this.db) throw new Error('Database not initialized');

    let query = 'SELECT * FROM discovered_urls WHERE 1=1';
    const params: SqlParameter[] = [];

    if (sourceType) {
      query += ' AND source_type = ?';
      params.push(sourceType);
    }

    if (status) {
      query += ' AND crawl_status = ?';
      params.push(status);
    }

    query += ' ORDER BY discovered_at DESC LIMIT ?';
    params.push(limit);

    const rows = this.db.prepare(query).all(...params) as Array<{
      id: number;
      url: string;
      source: string;
      source_type: string;
      title: string | null;
      discovered_at: number;
      last_crawled_at: number | null;
      crawl_status: string;
    }>;

    return rows.map(r => ({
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
    if (!this.db) throw new Error('Database not initialized');

    this.db.prepare(`
      UPDATE discovered_urls
      SET crawl_status = ?, last_crawled_at = strftime('%s', 'now')
      WHERE id = ?
    `).run(status, id);
  }

  async saveProviderHealth(
    provider: string,
    healthy: boolean,
    latencyMs: number | undefined,
    error: string | undefined,
    consecutiveFailures: number,
    circuitOpen: boolean,
    circuitOpenUntil: Date | undefined
  ): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    this.db.prepare(`
      INSERT INTO provider_health (provider, healthy, last_check, latency_ms, error, consecutive_failures, circuit_open, circuit_open_until)
      VALUES (?, ?, strftime('%s', 'now'), ?, ?, ?, ?, ?)
      ON CONFLICT(provider) DO UPDATE SET
        healthy = excluded.healthy,
        last_check = excluded.last_check,
        latency_ms = excluded.latency_ms,
        error = excluded.error,
        consecutive_failures = excluded.consecutive_failures,
        circuit_open = excluded.circuit_open,
        circuit_open_until = excluded.circuit_open_until
    `).run(
      provider,
      healthy ? 1 : 0,
      latencyMs || null,
      error || null,
      consecutiveFailures,
      circuitOpen ? 1 : 0,
      circuitOpenUntil ? Math.floor(circuitOpenUntil.getTime() / 1000) : null
    );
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
    if (!this.db) throw new Error('Database not initialized');

    const row = this.db.prepare('SELECT * FROM provider_health WHERE provider = ?')
      .get(provider) as {
      healthy: number;
      last_check: number;
      latency_ms: number | null;
      error: string | null;
      consecutive_failures: number;
      circuit_open: number;
      circuit_open_until: number | null;
    } | undefined;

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
    if (!this.db) throw new Error('Database not initialized');

    const rows = this.db.prepare('SELECT * FROM provider_health').all() as Array<{
      provider: string;
      healthy: number;
      last_check: number;
      latency_ms: number | null;
      error: string | null;
      consecutive_failures: number;
      circuit_open: number;
      circuit_open_until: number | null;
    }>;

    const result = new Map();
    for (const row of rows) {
      result.set(row.provider, {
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
    if (this.db) {
      this.db.close();
      this.db = null;
      this.logger.info('SQLite storage closed');
    }
  }
}

let storageInstance: StorageBackend | null = null;
let storageType: 'sqlite' | 'json' | null = null;

export async function createStorage(options: StorageOptions): Promise<StorageBackend> {
  if (storageInstance) return storageInstance;
  storageInstance = await openStorage(options);
  storageType = storageInstance instanceof JsonStorageManager ? 'json' : 'sqlite';
  return storageInstance;
}

export async function openStorage(options: StorageOptions): Promise<StorageBackend> {
  if (options.format !== 'json') {
    try {
      const sqliteStorage = new SQLiteStorageManager(options);
      await sqliteStorage.initialize();
      getLogger().info({ type: 'sqlite' }, 'Storage backend selected');
      return sqliteStorage;
    } catch (error) {
      getLogger().warn({ error: (error as Error).message }, 'SQLite storage unavailable, falling back to JSON storage');
    }
  }
  const jsonStorage = new JsonStorageManager(options);
  await jsonStorage.initialize();
  getLogger().info({ type: 'json' }, 'Storage backend selected');
  return jsonStorage;
}

export function getStorage(): StorageBackend | null {
  return storageInstance;
}

export function getStorageType(): 'sqlite' | 'json' | null {
  return storageType;
}

export async function resetStorage(): Promise<void> {
  if (storageInstance) {
    await storageInstance.close();
    storageInstance = null;
    storageType = null;
  }
}
