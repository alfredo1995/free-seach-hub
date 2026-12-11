import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { StorageBackend } from '@/storage';

export interface AccountPassword {
  salt: string;
  hash: string;
}

const passwordOptions = { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 };
const accountSessionPrefix = 'account-v1';
const hour = 3600000;
const accountDailyLimit = 20;
const aggregateDailyLimit = 200;

function passwordKey(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, passwordOptions, (error, key) => error ? reject(error) : resolve(key));
  });
}

export function signAccountSession(id: string, exp: number, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ id, exp })).toString('base64url');
  const message = `${accountSessionPrefix}.${payload}`;
  return message + '.' + createHmac('sha256', secret).update(message).digest('base64url');
}

export function readAccountSession(token: string, secret: string): string | undefined {
  const [prefix, payload, signature, extra] = token.split('.');
  if (prefix !== accountSessionPrefix || !payload || !signature || extra !== undefined) return;
  const expected = createHmac('sha256', secret).update(`${prefix}.${payload}`).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof session.id === 'string' && Number.isFinite(session.exp) && session.exp > Date.now()) return session.id;
  } catch { /* Ignore invalid session payloads. */ }
}

interface DailyUsage {
  total: number;
  accounts: Record<string, number>;
}

function usageToday() {
  const day = new Date().toISOString().slice(0, 10);
  return { key: 'account:searches:' + day, resetAt: new Date(Date.parse(day) + 24 * hour).toISOString() };
}

function accountUsage(today: DailyUsage, id: string) {
  return Object.hasOwn(today.accounts, id) ? today.accounts[id]! : 0;
}

export function createAccountControls(storage: StorageBackend) {
  let activeDerivations = 0;
  const signupCounts = new Map<string, number>();
  let signupHour = -1;
  let signupTotal = 0;
  let usageQueue: Promise<unknown> = Promise.resolve();
  const dummySalt = randomBytes(16);
  const dummyHash = randomBytes(32);

  async function derive(password: string, salt: Buffer) {
    if (activeDerivations >= 2) throw Object.assign(new Error('Tente novamente em alguns segundos'), { statusCode: 429 });
    activeDerivations++;
    try { return await passwordKey(password, salt); }
    finally { activeDerivations--; }
  }

  async function dailyUsage(key: string): Promise<DailyUsage> {
    return await storage.get<DailyUsage>(key) ?? { total: 0, accounts: {} };
  }

  return {
    async hashPassword(password: string): Promise<AccountPassword> {
      const salt = randomBytes(16);
      const hash = await derive(password, salt);
      return { salt: salt.toString('base64url'), hash: hash.toString('base64url') };
    },
    async matchesPassword(password: string, saved?: AccountPassword) {
      const actual = await derive(password, saved ? Buffer.from(saved.salt, 'base64url') : dummySalt);
      const expected = saved ? Buffer.from(saved.hash, 'base64url') : dummyHash;
      return actual.length === expected.length && timingSafeEqual(actual, expected) && Boolean(saved);
    },
    reserveSignup(ip: string) {
      const now = Math.floor(Date.now() / hour);
      if (signupHour !== now) {
        signupHour = now;
        signupCounts.clear();
        signupTotal = 0;
      }
      const used = signupCounts.get(ip) ?? 0;
      if (used >= 3 || signupTotal >= 25) return false;
      signupCounts.set(ip, used + 1);
      signupTotal++;
      return true;
    },
    async quota(id: string, limit = accountDailyLimit) {
      const { key, resetAt } = usageToday();
      const today = await dailyUsage(key);
      const used = accountUsage(today, id);
      return { used, limit, remaining: Math.max(0, Math.min(limit - used, aggregateDailyLimit - today.total)), resetAt };
    },
    reserveSearch(id: string, limit = accountDailyLimit) {
      const reservation = usageQueue.catch(() => undefined).then(async () => {
        const { key } = usageToday();
        const today = await dailyUsage(key);
        const used = accountUsage(today, id);
        if (used >= limit || today.total >= aggregateDailyLimit) return false;
        today.total++;
        today.accounts[id] = used + 1;
        await storage.set(key, today, 48 * 3600);
        await storage.flush?.();
        return true;
      });
      usageQueue = reservation;
      return reservation;
    },
  };
}
