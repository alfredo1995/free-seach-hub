import axios, { type AxiosInstance, type AxiosRequestConfig } from 'axios';
import { AxiosError } from 'axios';
import type {
  SearchQuery,
  SearchResponse,
  SearchResult,
  ProviderConfig,
  ProviderHealthStatus,
  ProviderQuotaStatus,
} from '@/types';
import type { ProviderAdapter } from '@/providers/types';
import { getLogger } from '@/utils/logger';

export abstract class BaseProviderAdapter implements ProviderAdapter {
  public readonly providerName: string;
  protected readonly logger: ReturnType<typeof getLogger>;
  protected client: AxiosInstance;
  protected config: ProviderConfig;

  constructor(providerName: string, baseUrl: string, defaultHeaders: Record<string, string> = {}) {
    this.providerName = providerName;
    this.logger = getLogger().child({ component: `adapter:${providerName}` });
    this.client = axios.create({
      baseURL: baseUrl,
      timeout: 10000,
      headers: {
        'User-Agent': 'FreeSearchHub/1.0',
        'Accept': 'application/json',
        ...defaultHeaders,
      },
    });

    this.config = {
      name: providerName,
      enabled: true,
      baseUrl,
      timeoutMs: 10000,
      maxRetries: 2,
      priority: 100,
    };
  }

  abstract search(query: SearchQuery): Promise<SearchResponse>;
  abstract healthCheck(config: ProviderConfig): Promise<ProviderHealthStatus>;
  abstract getQuotaStatus(config: ProviderConfig): Promise<ProviderQuotaStatus>;
  abstract normalizeResults(rawResults: unknown[]): SearchResult[];
  abstract validateResult(result: SearchResult): boolean;

  protected async makeRequest<T>(
    method: 'get' | 'post',
    url: string,
    data?: unknown,
    params?: Record<string, unknown>,
    customHeaders?: Record<string, string>
  ): Promise<T> {
    const requestConfig: AxiosRequestConfig = {
      method,
      url,
      data,
      params,
      headers: customHeaders,
      timeout: this.config.timeoutMs,
    };

    let lastError: Error | undefined;
    const maxRetries = this.config.maxRetries;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const response = await this.client.request<T>(requestConfig);
        return response.data;
      } catch (error) {
        lastError = error as Error;

        if (error instanceof AxiosError) {
          const status = error.response?.status;

          if (status === 401 || status === 403) {
            throw new Error(`Authentication failed: ${status}`);
          }

          if (status === 402) {
            throw new Error('Quota exceeded (402)');
          }

          if (status === 429) {
            const retryAfter = error.response?.headers['retry-after'];
            const waitTime = retryAfter ? parseInt(retryAfter, 10) * 1000 : 1000 * Math.pow(2, attempt);
            throw new Error(`Rate limited (429), retry after ${waitTime}ms`);
          }

          if (status && status >= 500) {
            if (attempt < maxRetries) {
              await this.sleep(1000 * Math.pow(2, attempt));
              continue;
            }
          }

          if (!status || status >= 400) {
            throw new Error(`HTTP ${status}: ${error.message}`);
          }
        }

        if (attempt < maxRetries) {
          await this.sleep(1000 * Math.pow(2, attempt));
          continue;
        }

        throw error;
      }
    }

    throw lastError;
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  protected generateId(): string {
    return `${this.providerName}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  updateConfig(config: ProviderConfig): void {
    this.config = { ...this.config, ...config };
    this.client.defaults.timeout = config.timeoutMs;
  }

  getConfig(): ProviderConfig {
    return this.config;
  }
}