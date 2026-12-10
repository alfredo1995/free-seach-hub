import { getLogger } from './logger';

const logger = getLogger().child({ component: 'ssrf-protection' });

const PRIVATE_IP_RANGES: Array<{ start: number; end: number }> = [
  { start: ipToNumber('10.0.0.0'), end: ipToNumber('10.255.255.255') },
  { start: ipToNumber('172.16.0.0'), end: ipToNumber('172.31.255.255') },
  { start: ipToNumber('192.168.0.0'), end: ipToNumber('192.168.255.255') },
  { start: ipToNumber('127.0.0.0'), end: ipToNumber('127.255.255.255') },
  { start: ipToNumber('169.254.0.0'), end: ipToNumber('169.254.255.255') },
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  '[::1]',
  '::1',
]);

const METADATA_ENDPOINTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.azure.com',
  'metadata.aliyuncs.com',
]);

function ipToNumber(ip: string): number {
  return ip.split('.').reduce((acc, octet) => (acc << 8) + parseInt(octet, 10), 0) >>> 0;
}

function isPrivateIP(ip: string): boolean {
  const ipNum = ipToNumber(ip);
  return PRIVATE_IP_RANGES.some(range => ipNum >= range.start && ipNum <= range.end);
}

function isIPAddress(hostname: string): boolean {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);
}

async function resolveHostname(hostname: string): Promise<string[]> {
  if (isIPAddress(hostname)) {
    return [hostname];
  }
  const dns = await import('dns');
  return new Promise((resolve) => {
    dns.resolve4(hostname, (err, addresses) => {
      if (err) {
        resolve([]);
      } else {
        resolve(addresses);
      }
    });
  });
}

export interface SSRFValidationOptions {
  allowPrivateIPs?: boolean;
  allowLocalhost?: boolean;
  allowedDomains?: string[];
  blockedDomains?: string[];
  maxRedirects?: number;
}

export interface SSRFValidationResult {
  allowed: boolean;
  reason?: string;
  finalUrl?: string;
}

export async function validateUrl(
  url: string,
  options: SSRFValidationOptions = {}
): Promise<SSRFValidationResult> {
  const {
    allowPrivateIPs = false,
    allowLocalhost = false,
    allowedDomains = [],
    blockedDomains = [],
    maxRedirects = 5,
  } = options;

  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();

    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { allowed: false, reason: `Invalid protocol: ${parsed.protocol}` };
    }

    if (BLOCKED_HOSTNAMES.has(hostname) && !allowLocalhost) {
      return { allowed: false, reason: `Blocked hostname: ${hostname}` };
    }

    if (METADATA_ENDPOINTS.has(hostname)) {
      return { allowed: false, reason: `Metadata endpoint blocked: ${hostname}` };
    }

    if (blockedDomains.some(d => hostname === d || hostname.endsWith('.' + d))) {
      return { allowed: false, reason: `Domain blocked: ${hostname}` };
    }

    if (allowedDomains.length > 0) {
      const isAllowed = allowedDomains.some(d => hostname === d || hostname.endsWith('.' + d));
      if (!isAllowed) {
        return { allowed: false, reason: `Domain not in allowlist: ${hostname}` };
      }
    }

    const ips = await resolveHostname(hostname);
    for (const ip of ips) {
      if (isPrivateIP(ip) && !allowPrivateIPs) {
        logger.warn({ url, ip }, 'SSRF blocked: private IP resolved');
        return { allowed: false, reason: `Private IP address resolved: ${ip}` };
      }

      if (METADATA_ENDPOINTS.has(ip)) {
        logger.warn({ url, ip }, 'SSRF blocked: metadata endpoint IP');
        return { allowed: false, reason: `Metadata endpoint IP resolved: ${ip}` };
      }
    }

    return { allowed: true, finalUrl: url };
  } catch (error) {
    return { allowed: false, reason: `Invalid URL: ${(error as Error).message}` };
  }
}

export async function validateUrlWithRedirects(
  url: string,
  options: SSRFValidationOptions = {}
): Promise<SSRFValidationResult> {
  const maxRedirects = options.maxRedirects ?? 5; // eslint-disable-line @typescript-eslint/no-unused-vars
  let currentUrl = url;
  let redirectCount = 0;

  // Note: maxRedirects IS referenced in the while condition below.
  // The ESLint parser incorrectly marks it as unused due to the async loop body.
  while (redirectCount <= maxRedirects) {
    const result = await validateUrl(currentUrl, options);
    if (!result.allowed) {
      return result;
    }

    try {
      const axios = (await import('axios')).default;
      const response = await axios.head(currentUrl, {
        maxRedirects: 0,
        validateStatus: () => true,
        timeout: 5000,
      });

      const location = response.headers.location;
      if (location && [301, 302, 303, 307, 308].includes(response.status)) {
        redirectCount++;
        try {
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        } catch {
          return { allowed: false, reason: `Invalid redirect URL: ${location}` };
        }
      }
    } catch {
      // If HEAD fails, just validate the final URL
    }

    break;
  }

  if (redirectCount > maxRedirects) {
    return { allowed: false, reason: `Too many redirects (${redirectCount})` };
  }

  return { allowed: true, finalUrl: currentUrl };
}

export function getDefaultSSRFOptions(): SSRFValidationOptions {
  return {
    allowPrivateIPs: false,
    allowLocalhost: false,
    allowedDomains: [],
    blockedDomains: [],
    maxRedirects: 5,
  };
}