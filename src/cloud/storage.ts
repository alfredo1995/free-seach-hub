import { z } from 'zod';
import { SQLiteStorageManager, type SQLiteDatabase, type SqlParameter } from '@/storage';

interface SqlCursor {
  toArray(): Record<string, SqlParameter>[];
  rowsWritten: number;
}

export interface ObjectStorage {
  sql: { exec(query: string, ...bindings: SqlParameter[]): SqlCursor };
  transactionSync<T>(callback: () => T): T;
}

const scalar = z.union([z.string(), z.number(), z.null()]);
const counters = z.record(z.object({
  value: z.unknown(), expires_at: z.number(), created_at: z.number(), updated_at: z.number(),
}));
const cache = z.record(z.object({ value: z.string(), expires_at: z.number(), created_at: z.number() }));
const table = z.array(z.record(scalar));
const snapshot = z.object({
  quota_usage: counters,
  search_cache: cache,
  metrics: table,
  discovered_urls: table,
  provider_health: z.record(z.record(scalar)),
});

const managed = 'hub:';
const chunkLength = 120_000;

export class WorkerStorage extends SQLiteStorageManager {
  constructor(private readonly object: ObjectStorage) {
    const sql = object.sql;
    const database: SQLiteDatabase = {
      exec: text => { sql.exec(text); },
      prepare: text => ({
        get: (...bindings) => sql.exec(text, ...bindings).toArray()[0],
        all: (...bindings) => sql.exec(text, ...bindings).toArray(),
        run: (...bindings) => {
          sql.exec(text, ...bindings).toArray();
          return { changes: Number(sql.exec('SELECT changes() AS count').toArray()[0]?.count ?? 0) };
        },
      }),
      close: () => undefined,
    };
    super({ path: 'durable-object' }, database);
    sql.exec(`
      CREATE TABLE IF NOT EXISTS managed_state (
        key TEXT NOT NULL,
        part INTEGER NOT NULL,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (key, part)
      );
      CREATE TABLE IF NOT EXISTS imports (id INTEGER PRIMARY KEY CHECK (id = 1));
      CREATE TABLE IF NOT EXISTS activation (id INTEGER PRIMARY KEY CHECK (id = 1));
    `);
  }

  hasImport() { return this.object.sql.exec('SELECT id FROM imports').toArray().length > 0; }
  isActive() { return this.object.sql.exec('SELECT id FROM activation').toArray().length > 0; }
  activate() { this.object.sql.exec('INSERT OR IGNORE INTO activation VALUES (1)'); }

  private putManaged(key: string, value: string, expiresAt: number) {
    const sql = this.object.sql;
    sql.exec('DELETE FROM managed_state WHERE key = ?', key);
    for (let offset = 0; offset < value.length;) {
      let end = Math.min(offset + chunkLength, value.length);
      const last = value.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff && end < value.length) end--;
      sql.exec('INSERT INTO managed_state VALUES (?, ?, ?, ?)', key, offset, value.slice(offset, end), expiresAt);
      offset = end;
    }
  }

  override async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!key.startsWith(managed)) return super.set(key, value, ttlSeconds);
    this.object.transactionSync(() => this.putManaged(key, JSON.stringify(value), Date.now() + ttlSeconds * 1000));
  }

  override async get<T>(key: string): Promise<T | null> {
    if (!key.startsWith(managed)) return super.get<T>(key);
    const rows = this.object.sql.exec(
      'SELECT value FROM managed_state WHERE key = ? AND expires_at > ? ORDER BY part', key, Date.now(),
    ).toArray();
    return rows.length ? JSON.parse(rows.map(row => row.value).join('')) as T : null;
  }

  override async exists(key: string): Promise<boolean> {
    if (!key.startsWith(managed)) return super.exists(key);
    return this.object.sql.exec(
      'SELECT 1 FROM managed_state WHERE key = ? AND expires_at > ? LIMIT 1', key, Date.now(),
    ).toArray().length !== 0;
  }

  override async delete(key: string): Promise<void> {
    if (!key.startsWith(managed)) return super.delete(key);
    this.object.sql.exec('DELETE FROM managed_state WHERE key = ?', key);
  }

  importSnapshot(raw: unknown) {
    const data = snapshot.parse(raw);
    if (this.hasImport()) throw new Error('Base já importada');
    const sql = this.object.sql;
    const insert = (table: string, columns: string[], row: Record<string, SqlParameter>) =>
      sql.exec(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
        ...columns.map(column => row[column] ?? null));
    this.object.transactionSync(() => {
      for (const [key, entry] of Object.entries(data.quota_usage)) {
        const serialized = typeof entry.value === 'string' ? entry.value : JSON.stringify(entry.value);
        if (key.startsWith(managed)) this.putManaged(key, serialized, entry.expires_at);
        else sql.exec('INSERT INTO quota_usage VALUES (?, ?, ?, ?, ?)',
          key, serialized, entry.expires_at, entry.created_at, entry.updated_at);
      }
      for (const [key, entry] of Object.entries(data.search_cache)) {
        sql.exec('INSERT INTO search_cache VALUES (?, ?, ?, ?)', key, entry.value, entry.expires_at, entry.created_at);
      }
      for (const row of data.metrics) insert('metrics', ['id', 'provider', 'operation', 'success', 'latency_ms', 'error', 'timestamp'], row);
      for (const row of data.discovered_urls) insert('discovered_urls',
        ['id', 'url', 'source', 'source_type', 'title', 'discovered_at', 'last_crawled_at', 'crawl_status'], row);
      for (const [provider, row] of Object.entries(data.provider_health)) {
        insert('provider_health',
          ['provider', 'healthy', 'last_check', 'latency_ms', 'error', 'consecutive_failures', 'circuit_open', 'circuit_open_until'],
          { ...row, provider });
      }
      sql.exec('INSERT INTO imports VALUES (1)');
    });
    return {
      keys: Object.keys(data.quota_usage).length, cache: Object.keys(data.search_cache).length,
      metrics: data.metrics.length, discoveredUrls: data.discovered_urls.length, providers: Object.keys(data.provider_health).length,
    };
  }
}
