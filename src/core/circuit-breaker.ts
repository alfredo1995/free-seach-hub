import type { CircuitBreakerConfig } from '@/types';
import { getLogger } from '@/utils/logger';

export enum CircuitState {
  CLOSED = 'closed',
  OPEN = 'open',
  HALF_OPEN = 'half_open',
}

export interface CircuitBreakerStats {
  state: CircuitState;
  failures: number;
  successes: number;
  lastFailure?: Date;
  lastSuccess?: Date;
  nextAttempt?: Date;
}

export class CircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED;
  private failures = 0;
  private probeInProgress = false;
  private successes = 0;
  private lastFailure?: Date;
  private lastSuccess?: Date;
  private nextAttempt?: Date;
  private readonly config: CircuitBreakerConfig;
  private readonly name: string;
  private readonly logger = getLogger().child({ component: 'circuit-breaker' });

  constructor(name: string, config: CircuitBreakerConfig) {
    this.name = name;
    this.config = config;
  }

  async execute<T>(
    operation: () => Promise<T>, didRun: (value: T) => boolean = () => true,
    countsAsFailure: (error: unknown) => boolean = () => true,
  ): Promise<T> {
    if (this.state === CircuitState.OPEN) {
      if (this.nextAttempt && Date.now() >= this.nextAttempt.getTime()) {
        this.logger.info({ name: this.name }, 'Circuit half-open, attempting request');
        this.state = CircuitState.HALF_OPEN;
      } else {
        const waitTime = this.nextAttempt ? this.nextAttempt.getTime() - Date.now() : this.config.resetTimeoutMs;
        throw new Error(`Circuit breaker OPEN for ${this.name}. Retry in ${waitTime}ms`);
      }
    }

    const probing = this.state === CircuitState.HALF_OPEN;
    if (probing && this.probeInProgress) throw new Error(`Circuit breaker probe in progress for ${this.name}`);
    if (probing) this.probeInProgress = true;
    try {
      const result = await operation();
      if (didRun(result)) this.onSuccess();
      return result;
    } catch (error) {
      if (countsAsFailure(error)) this.onFailure();
      throw error;
    } finally {
      if (probing) this.probeInProgress = false;
    }
  }

  private onSuccess(): void {
    this.failures = 0;
    this.successes++;
    this.lastSuccess = new Date();

    if (this.state === CircuitState.HALF_OPEN) {
      this.logger.info({ name: this.name }, 'Circuit closed after successful request');
      this.state = CircuitState.CLOSED;
    }
  }

  private onFailure(): void {
    this.failures++;
    this.successes = 0;
    this.lastFailure = new Date();

    if (this.state === CircuitState.HALF_OPEN) {
      this.logger.warn({ name: this.name }, 'Circuit re-opened after failed half-open request');
      this.state = CircuitState.OPEN;
      this.nextAttempt = new Date(Date.now() + this.config.resetTimeoutMs);
    } else if (this.failures >= this.config.threshold) {
      this.logger.warn({ name: this.name, failures: this.failures }, 'Circuit breaker opened');
      this.state = CircuitState.OPEN;
      this.nextAttempt = new Date(Date.now() + this.config.resetTimeoutMs);
    }
  }

  getStats(): CircuitBreakerStats {
    return {
      state: this.state,
      failures: this.failures,
      successes: this.successes,
      lastFailure: this.lastFailure,
      lastSuccess: this.lastSuccess,
      nextAttempt: this.nextAttempt,
    };
  }

  reset(): void {
    this.state = CircuitState.CLOSED;
    this.failures = 0;
    this.successes = 0;
    this.lastFailure = undefined;
    this.lastSuccess = undefined;
    this.nextAttempt = undefined;
    this.logger.info({ name: this.name }, 'Circuit breaker manually reset');
  }

  forceOpen(): void {
    this.state = CircuitState.OPEN;
    this.nextAttempt = new Date(Date.now() + this.config.resetTimeoutMs);
    this.logger.warn({ name: this.name }, 'Circuit breaker forced open');
  }

  forceClose(): void {
    this.state = CircuitState.CLOSED;
    this.failures = 0;
    this.successes = 0;
    this.nextAttempt = undefined;
    this.logger.info({ name: this.name }, 'Circuit breaker forced closed');
  }

  isAvailable(): boolean {
    if (this.state === CircuitState.CLOSED) return true;
    if (this.state === CircuitState.HALF_OPEN) return !this.probeInProgress;
    if (this.state === CircuitState.OPEN && this.nextAttempt && Date.now() >= this.nextAttempt.getTime()) {
      return true;
    }
    return false;
  }
}
