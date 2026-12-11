import axios from 'axios';
import { z } from 'zod';

const firecrawl = z.object({
  data: z.object({
    remainingCredits: z.number().nonnegative(), planCredits: z.number().positive(),
    billingPeriodStart: z.string().datetime({ offset: true }), billingPeriodEnd: z.string().datetime({ offset: true }),
  }),
});
const tavily = z.object({
  account: z.object({
    current_plan: z.string(), plan_usage: z.number().nonnegative(), plan_limit: z.number().positive(),
    paygo_limit: z.number().nullable(), paygo_usage: z.number().nonnegative(),
  }),
});

const usageEndpoints = {
  firecrawl: 'https://api.firecrawl.dev/v2/team/credit-usage',
  tavily: 'https://api.tavily.com/usage',
  scraperapi: 'https://api.scraperapi.com/account',
  scrapingbee: 'https://app.scrapingbee.com/api/v1/usage',
  searchapi: 'https://www.searchapi.io/api/v1/me',
};
export const supportedAccountUsage = ['firecrawl', 'tavily', 'scraperapi', 'scrapingbee', 'searchapi'] as const;
export type AccountProvider = typeof supportedAccountUsage[number];

export async function readAccountUsage(provider: AccountProvider, credential: string, timeout = 10000) {
  let data: unknown;
  try {
    const response = await axios.get<unknown>(usageEndpoints[provider], {
      timeout, maxRedirects: 0, headers: {
        Accept: 'application/json', ...(provider !== 'scraperapi' ? { Authorization: `Bearer ${credential}` } : {}),
      },
      ...(provider === 'scraperapi' ? { params: { api_key: credential } } : {}),
    });
    data = response.data;
  } catch (error) {
    const code = axios.isAxiosError(error) ? error.response?.status ?? error.code : undefined;
    throw new Error(`Consulta de saldo indisponível (${code ?? 'rede'})`);
  }
  if (provider === 'firecrawl') {
    const metadata = firecrawl.parse(data).data;
    const { remainingCredits, planCredits, billingPeriodStart, billingPeriodEnd } = metadata;
    // Firecrawl documents a unique 1,000-credit Free plan without pay-as-you-go.
    const freePlan = planCredits === 1000 && remainingCredits <= planCredits
      && Date.parse(billingPeriodStart) <= Date.now() && Date.now() < Date.parse(billingPeriodEnd);
    return { checkedAt: new Date().toISOString(), remaining: remainingCredits, limit: planCredits,
      used: Math.max(0, planCredits - remainingCredits), resetAt: billingPeriodEnd, freePlan };
  }
  const common = { checkedAt: new Date().toISOString(), resetAt: null, freePlan: false };
  if (provider === 'tavily') {
    const account = tavily.parse(data).account;
    return { ...common, used: account.plan_usage, limit: account.plan_limit,
      remaining: Math.max(0, account.plan_limit - account.plan_usage),
      freePlan: account.current_plan === 'Researcher' && account.paygo_limit === 0 && account.paygo_usage === 0 };
  }
  if (provider === 'scraperapi') {
    const usage = z.object({ requestCount: z.number(), requestLimit: z.number() }).parse(data);
    return { ...common, used: usage.requestCount, limit: usage.requestLimit, remaining: Math.max(0, usage.requestLimit - usage.requestCount) };
  }
  if (provider === 'scrapingbee') {
    const usage = z.object({ used_api_credit: z.number(), max_api_credit: z.number(), renewal_subscription_date: z.string().nullish() }).parse(data);
    return { ...common, used: usage.used_api_credit, limit: usage.max_api_credit,
      remaining: Math.max(0, usage.max_api_credit - usage.used_api_credit), resetAt: usage.renewal_subscription_date ?? null };
  }
  const usage = z.object({
    account: z.object({ current_month_usage: z.number(), monthly_allowance: z.number(), remaining_credits: z.number() }),
    subscription: z.object({ period_end: z.string().nullish() }).nullish(),
  }).parse(data);
  return { ...common, used: usage.account.current_month_usage, limit: usage.account.monthly_allowance || null,
    remaining: usage.account.remaining_credits, resetAt: usage.subscription?.period_end ?? null };
}
