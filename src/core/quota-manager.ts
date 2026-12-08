import type { ProviderQuotaStatus, ProviderConfig } from '@/types';
import { getLogger } from '@/utils/logger';
import { StorageManager } from '@/storage';

export class QuotaManager {
  private readonly logger = getLogger().child({ component: 'quota-manager' });
  private readonly storage: StorageManager;
  private readonly quotaResetDay: number;
  private readonly providerLimits: Map<string, { monthly?: number; daily?: number }> = new Map();

  constructor(storage: StorageManager, quotaResetDay: number) {
    this.storage = storage;
    this.quotaResetDay = quotaResetDay;
  }

  async initializeProvider(config: ProviderConfig): Promise<void> {
    if (config.monthlyQuota) {
      this.providerLimits.set(config.name, {
        monthly: config.monthlyQuota,
        daily: config.dailyQuota,
      });
    }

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

    const limits = this.providerLimits.get(providerName);
    const monthlyLimit = config.monthlyQuota || limits?.monthly;
    const dailyLimit = config.dailyQuota || limits?.daily;

    const monthlyKey = `quota:${providerName}:monthly:${currentMonth}`;
    const dailyKey = `quota:${providerName}:daily:${currentDay}`;

    const [monthlyUsed, dailyUsed] = await Promise.all([
      this.storage.get<number>(monthlyKey).then(v => v || 0),
      this.storage.get<number>(dailyKey).then(v => v || 0),
    ]);

    const effectiveMonthlyLimit = monthlyLimit || Infinity;
    const effectiveDailyLimit = dailyLimit || Infinity;
    const used = Math.max(monthlyUsed, dailyUsed);
    const limit = Math.min(effectiveMonthlyLimit, effectiveDailyLimit);
    const remaining = Math.max(0, limit - used);
    const isExhausted = used >= limit;

    const resetAt = this.getNextResetDate(now);

    return {
      provider: providerName,
      used,
      limit,
      remaining,
      resetAt,
      isExhausted,
    };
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
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  private getDayKey(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private getMonthTTL(date: Date): number {
    const nextMonth = new Date(date.getFullYear(), date.getMonth() + 1, 1);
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