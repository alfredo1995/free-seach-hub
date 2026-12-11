import { createHash } from 'node:crypto';
import type { ProviderConfig, SearchResponse } from '@/types';
import type { StorageBackend } from '@/storage';

export interface ProviderAttempt {
  provider: string;
  status: 'success' | 'empty' | 'error' | 'skipped';
  reason?: string;
  latencyMs?: number;
  usefulResults?: number;
  sourceError?: boolean;
}

export interface SearchExecution {
  id: string;
  timestamp: string;
  query: string;
  requestedProvider: string;
  provider?: string;
  consumer?: string;
  project?: string;
  results: number;
  beforeDeduplication: number;
  latencyMs: number;
  status: 'success' | 'empty' | 'error';
  fromCache: boolean;
  fallbacks: number;
  error?: string;
  attempts: ProviderAttempt[];
  usage?: Record<string, unknown>;
  resultProofs?: string[];
}

export const resultProof = (url: string) => createHash('sha256').update(url).digest('hex').slice(0, 32);

export interface ProviderObservation {
  timestamp: string;
  success: boolean;
  results?: number;
  latencyMs: number;
  error?: string;
  lastSuccess?: string;
  lastError?: string;
  cooldownUntil?: number;
  executions: number;
  successes: number;
  usefulSearches?: number;
  usefulResults?: number;
  consecutiveFailures?: number;
  lastUsefulAt?: string;
  averageLatencyMs: number;
}

export type ProviderOverrides = Partial<Pick<ProviderConfig, 'enabled' | 'priority' | 'apiKey' | 'actorId' | 'dailyQuota' | 'monthlyQuota' | 'freeOnly'>>;
export interface ManagedSettings {
  apiKey?: string;
  adminApiKey?: string;
  allowedOrigins?: string[];
  ownerLogin?: { username: string; password: { salt: string; hash: string } };
  fallbackOrder?: string[];
  providers?: Record<string, ProviderOverrides>;
  consumers?: Array<{
    id: string;
    label: string;
    tokenHash?: string;
    createdAt: string;
    validationKey?: { tokenHash: string; expiresAt: number };
    password?: { salt: string; hash: string };
    paused?: boolean;
    removedAt?: string;
    dailySearchLimit?: number;
  }>;
}

export const STATE_TTL = 100 * 365 * 24 * 60 * 60;
export const SETTINGS_KEY = 'hub:settings';
export const SEARCH_HISTORY_KEY = 'hub:search-history';

export async function writeState(storage: StorageBackend, key: string, value: unknown): Promise<void> {
  await storage.set(key, value, STATE_TTL);
  await storage.flush?.();
}

export class SearchExecutionError extends Error {
  constructor(message: string, readonly execution: SearchExecution) {
    super(message);
  }
}

export class SourceDocumentError extends Error {}

export function attachExecution(response: SearchResponse, execution: SearchExecution): SearchResponse {
  return { ...response, execution };
}

export function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/https?:\/\/[^\s)]+/gi, address => address.split(/[?#]/)[0]!)
    .replace(/(?:Bearer\s+|(?:api[-_]?key|token|password)\s*[:=]\s*)[^\s&,]+/gi, '[redacted]')
    .slice(0, 500);
}
