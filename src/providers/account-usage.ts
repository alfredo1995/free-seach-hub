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
const brave = z.object({
  usage: z.object({
    queries: z.number().nonnegative(), plan_limit: z.number().positive(), plan_name: z.string(),
  }),
});
const jina = z.object({
  data: z.object({
    usage: z.number().nonnegative(), limit: z.number().positive(), plan: z.string(),
  }),
});
const zenrows = z.object({
  usage: z.object({
    credits_used: z.number().nonnegative(), credits_limit: z.number().positive(), plan_name: z.string(),
  }),
});
const apify = z.object({
  user: z.object({
    username: z.string(), plan: z.object({ name: z.string(), monthly_limit_usd: z.number().nullable() }),
    usage: z.object({ total_usd: z.number().nonnegative() }).nullish(),
  }),
});
const zyte = z.object({
  usage: z.object({
    current_period: z.object({ used: z.number().nonnegative(), limit: z.number().positive() }),
    plan: z.string(),
  }),
});
const linkup = z.object({
  usage: z.object({
    searches_used: z.number().nonnegative(), searches_limit: z.number().positive(), plan: z.string(),
  }),
});
const serper = z.object({
  credits: z.number().nonnegative(), plan: z.string(),
});
const youcom = z.object({
  usage: z.object({
    searches_used: z.number().nonnegative(), searches_limit: z.number().positive(), plan: z.string(),
  }),
});

const usageEndpoints = {
  firecrawl: 'https://api.firecrawl.dev/v2/team/credit-usage',
  tavily: 'https://api.tavily.com/usage',
  scraperapi: 'https://api.scraperapi.com/account',
  scrapingbee: 'https://app.scrapingbee.com/api/v1/usage',
  searchapi: 'https://www.searchapi.io/api/v1/me',
  brave: 'https://api.search.brave.com/app/usage',
  jina: 'https://api.jina.ai/v1/usage',
  zenrows: 'https://api.zenrows.com/v1/usage',
  apify: 'https://api.apify.com/v2/users/me',
  zyte: 'https://api.zyte.com/v1/account/stats',
  linkup: 'https://api.linkup.so/v1/usage',
  serper: 'https://google.serper.dev/usage',
  youcom: 'https://api.you.com/v1/usage',
  socialcrawl: 'https://www.socialcrawl.dev/v1/credits/balance',
};
export const supportedAccountUsage = ['firecrawl', 'tavily', 'scraperapi', 'scrapingbee', 'searchapi', 'brave', 'jina', 'zenrows', 'apify', 'zyte', 'linkup', 'serper', 'youcom', 'socialcrawl'] as const;
export type AccountProvider = typeof supportedAccountUsage[number];

export async function readAccountUsage(provider: AccountProvider, credential: string, timeout = 10000) {
  let data: unknown;
  const endpoint = usageEndpoints[provider];
  const headers: Record<string, string> = { Accept: 'application/json' };
  const params: Record<string, string> = {};

  if (provider === 'scraperapi') {
    params.api_key = credential;
  } else if (provider === 'socialcrawl') {
    headers['x-api-key'] = credential;
  } else if (provider === 'apify') {
    headers.Authorization = `Bearer ${credential}`;
  } else if (provider === 'zyte') {
    const auth = Buffer.from(`${credential}:`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${auth}`;
  } else {
    headers.Authorization = `Bearer ${credential}`;
  }

  try {
    const response = await axios.get<unknown>(endpoint, {
      timeout, maxRedirects: 0, fetchOptions: { redirect: 'error' }, headers, params,
    });
    data = response.data;
  } catch (error) {
    const code = axios.isAxiosError(error) ? error.response?.status ?? error.code : undefined;
    throw new Error(`Consulta de saldo indisponível (${code ?? 'rede'})`);
  }

  const common = { checkedAt: new Date().toISOString(), resetAt: null as string | null, freePlan: false, plan: undefined as string | undefined };

  if (provider === 'socialcrawl') {
    const { data: account } = z.object({
      data: z.object({ balance: z.number().nonnegative(), auto_recharge: z.object({ enabled: z.boolean(), has_card: z.boolean() }) }),
    }).parse(data);
    return { ...common, used: null, limit: null, remaining: account.balance,
      freePlan: !account.auto_recharge.enabled && !account.auto_recharge.has_card };
  }
  if (provider === 'firecrawl') {
    const metadata = firecrawl.parse(data).data;
    const { remainingCredits, planCredits, billingPeriodStart, billingPeriodEnd } = metadata;
    const freePlan = planCredits === 1000 && remainingCredits <= planCredits
      && Date.parse(billingPeriodStart) <= Date.now() && Date.now() < Date.parse(billingPeriodEnd);
    return { ...common, remaining: remainingCredits, limit: planCredits,
      used: Math.max(0, planCredits - remainingCredits), resetAt: billingPeriodEnd, freePlan };
  }
  if (provider === 'tavily') {
    const account = tavily.parse(data).account;
    return { ...common, used: account.plan_usage, limit: account.plan_limit,
      remaining: Math.max(0, account.plan_limit - account.plan_usage), plan: account.current_plan,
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
  if (provider === 'searchapi') {
    const usage = z.object({
      account: z.object({ current_month_usage: z.number(), monthly_allowance: z.number(), remaining_credits: z.number() }),
      subscription: z.object({ period_end: z.string().nullish() }).nullish(),
    }).parse(data);
    return { ...common, used: usage.account.current_month_usage, limit: usage.account.monthly_allowance || null,
      remaining: usage.account.remaining_credits, resetAt: usage.subscription?.period_end ?? null };
  }
  if (provider === 'brave') {
    const usage = brave.parse(data).usage;
    const freePlan = usage.plan_name.toLowerCase().includes('free') && usage.plan_limit > 0;
    return { ...common, used: usage.queries, limit: usage.plan_limit, remaining: Math.max(0, usage.plan_limit - usage.queries), freePlan };
  }
  if (provider === 'jina') {
    const usage = jina.parse(data).data;
    const freePlan = usage.plan.toLowerCase().includes('free') && usage.limit > 0;
    return { ...common, used: usage.usage, limit: usage.limit, remaining: Math.max(0, usage.limit - usage.usage), freePlan };
  }
  if (provider === 'zenrows') {
    const usage = zenrows.parse(data).usage;
    const freePlan = usage.plan_name.toLowerCase().includes('free') && usage.credits_limit > 0;
    return { ...common, used: usage.credits_used, limit: usage.credits_limit, remaining: Math.max(0, usage.credits_limit - usage.credits_used), freePlan };
  }
  if (provider === 'apify') {
    const user = apify.parse(data).user;
    const freePlan = user.plan.name.toLowerCase().includes('free') && (user.plan.monthly_limit_usd === null || user.plan.monthly_limit_usd === 0);
    const used = user.usage?.total_usd ?? 0;
    const limit = user.plan.monthly_limit_usd ?? 0;
    return { ...common, used, limit, remaining: limit > 0 ? Math.max(0, limit - used) : null, freePlan };
  }
  if (provider === 'zyte') {
    const usage = zyte.parse(data).usage;
    const freePlan = usage.plan.toLowerCase().includes('free') || usage.plan.toLowerCase().includes('trial');
    return { ...common, used: usage.current_period.used, limit: usage.current_period.limit, remaining: Math.max(0, usage.current_period.limit - usage.current_period.used), freePlan };
  }
  if (provider === 'linkup') {
    const usage = linkup.parse(data).usage;
    const freePlan = usage.plan.toLowerCase().includes('free') && usage.searches_limit > 0;
    return { ...common, used: usage.searches_used, limit: usage.searches_limit, remaining: Math.max(0, usage.searches_limit - usage.searches_used), freePlan };
  }
  if (provider === 'serper') {
    const usage = serper.parse(data);
    const freePlan = usage.plan.toLowerCase().includes('free') && usage.credits > 0;
    return { ...common, used: 0, limit: usage.credits, remaining: usage.credits, freePlan };
  }
  if (provider === 'youcom') {
    const usage = youcom.parse(data).usage;
    const freePlan = usage.plan.toLowerCase().includes('free') && usage.searches_limit > 0;
    return { ...common, used: usage.searches_used, limit: usage.searches_limit, remaining: Math.max(0, usage.searches_limit - usage.searches_used), freePlan };
  }

  throw new Error(`Provider ${provider} not implemented`);
}
