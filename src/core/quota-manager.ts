import type { ProviderQuotaStatus, ProviderConfig } from '@/types';
import { getLogger } from '@/utils/logger';
import { StorageBackend } from '@/storage';

export class QuotaManager {
  private readonly logger = getLogger().child({ component: 'quota-manager' });
  private readonly storage: StorageBackend;
  private readonly quotaResetDay: number;
  private readonly reservations = new Map<string, Promise<unknown>>();

  constructor(storage: StorageBackend, quotaResetDay: number) {
    this.storage = storage;
    this.quotaResetDay = quotaResetDay;
  }

  async initializeProvider(config: ProviderConfig): Promise<void> {
    await this.ensureQuotaRecord(config.name);
  }

  private async ensureQuotaRecord(providerName: string): Promise<void> {
    const now = new Date();
    const currentMonth = this.getMonthKey(now);
    const currentDay = this.getDayKey(now);

    const monthlyKey = `quota:${providerName}:monthly:${currentMonth}`;
    const dailyKey = `quota:${providerName}:daily:${currentDay}`;

    const [monthlyExists, dailyExists] = await Promise.all([
      this.storage.exists(monthlyKey),
      this.storage.exists(dailyKey),
    ]);

    if (!monthlyExists) {
      await this.storage.set(monthlyKey, 0, this.getMonthTTL(now));
    }
    if (!dailyExists) {
      await this.storage.set(dailyKey, 0, this.getDayTTL(now));
    }
  }

  async incrementUsage(providerName: string, count = 1): Promise<void> {
    const now = new Date();
    const currentMonth = this.getMonthKey(now);
    const currentDay = this.getDayKey(now);

    const monthlyKey = `quota:${providerName}:monthly:${currentMonth}`;
    const dailyKey = `quota:${providerName}:daily:${currentDay}`;

    await Promise.all([
      this.storage.increment(monthlyKey, count),
      this.storage.increment(dailyKey, count),
    ]);

    this.logger.debug({ provider: providerName, count }, 'Quota usage incremented');
  }

  async getQuotaStatus(providerName: string, config: ProviderConfig): Promise<ProviderQuotaStatus> {
    const now = new Date();
    const currentMonth = this.getMonthKey(now);
    const currentDay = this.getDayKey(now);

    const monthlyLimit = config.monthlyQuota || undefined;
    const dailyLimit = config.dailyQuota || undefined;

    const monthlyKey = `quota:${providerName}:monthly:${currentMonth}`;
    const dailyKey = `quota:${providerName}:daily:${currentDay}`;

    const [monthlyUsed, dailyUsed] = await Promise.all([
      this.storage.get<number>(monthlyKey).then(v => v || 0),
      this.storage.get<number>(dailyKey).then(v => v || 0),
    ]);

    const period = (used: number, limit: number | undefined, resetAt: Date) => ({
      used, limit: limit ?? null, remaining: limit === undefined ? null : Math.max(0, limit - used), resetAt,
    });
    const daily = period(dailyUsed, dailyLimit, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const monthly = period(monthlyUsed, monthlyLimit, this.getNextResetDate(now));
    const limiting = (daily.remaining ?? Infinity) < (monthly.remaining ?? Infinity) ? daily : monthly;
    return {
      provider: providerName,
      used: limiting.used,
      limit: limiting.limit ?? Infinity,
      remaining: limiting.remaining ?? Infinity,
      resetAt: limiting.resetAt,
      isExhausted: daily.remaining === 0 || monthly.remaining === 0,
      daily,
      monthly,
    };
  }

  async reserve(config: ProviderConfig, durable: boolean): Promise<boolean> {
    const name = config.name;
    const previous = this.reservations.get(name) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(async () => {
      if (!(await this.isQuotaAvailable(name, config))) return false;
      await this.ensureQuotaRecord(name);
      await this.incrementUsage(name);
      if (durable) await this.storage.flush?.();
      return true;
    });
    this.reservations.set(name, next);
    try {
      return await next;
    } finally {
      if (this.reservations.get(name) === next) this.reservations.delete(name);
    }
  }

  async isQuotaAvailable(providerName: string, config: ProviderConfig): Promise<boolean> {
    const status = await this.getQuotaStatus(providerName, config);
    return !status.isExhausted;
  }

  async getRemainingQuota(providerName: string, config: ProviderConfig): Promise<number> {
    const status = await this.getQuotaStatus(providerName, config);
    return status.remaining;
  }

  async resetQuota(providerName: string): Promise<void> {
    const now = new Date();
    const currentMonth = this.getMonthKey(now);
    const currentDay = this.getDayKey(now);

    const monthlyKey = `quota:${providerName}:monthly:${currentMonth}`;
    const dailyKey = `quota:${providerName}:daily:${currentDay}`;

    await Promise.all([
      this.storage.set(monthlyKey, 0, this.getMonthTTL(now)),
      this.storage.set(dailyKey, 0, this.getDayTTL(now)),
    ]);

    this.logger.info({ provider: providerName }, 'Quota manually reset');
  }

  private getMonthKey(date: Date): string {
    const start = new Date(date.getFullYear(), date.getMonth() - Number(date.getDate() < this.quotaResetDay), this.quotaResetDay);
    return `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;
  }

  private getDayKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private getMonthTTL(date: Date): number {
    const nextMonth = this.getNextResetDate(date);
    return Math.ceil((nextMonth.getTime() - date.getTime()) / 1000);
  }

  private getDayTTL(date: Date): number {
    const nextDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    return Math.ceil((nextDay.getTime() - date.getTime()) / 1000);
  }

  private getNextResetDate(date: Date): Date {
    const day = date.getDate();
    let resetDate: Date;

    if (day < this.quotaResetDay) {
      resetDate = new Date(date.getFullYear(), date.getMonth(), this.quotaResetDay);
    } else {
      resetDate = new Date(date.getFullYear(), date.getMonth() + 1, this.quotaResetDay);
    }

    resetDate.setHours(0, 0, 0, 0);
    return resetDate;
  }
}
