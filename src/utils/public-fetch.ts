import axios, { type AxiosRequestConfig } from 'axios';
import { resolve4 } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import robotsParser from 'robots-parser';
import { readLimitedBody } from './limited-body';

const contentLimit = 5 * 1024 * 1024;
let workerTransport = false;

export function useWorkerPublicFetch(): void { workerTransport = true; }

export function publicUrl(raw: string, base?: string): URL {
  const url = new URL(raw, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Use uma URL HTTP(S) pública, sem credenciais ou porta personalizada');
  }
  if (isIP(url.hostname) === 6 || url.hostname.startsWith('[') || !url.hostname.includes('.')
      || (isIP(url.hostname) === 4 && !isPublicIPv4(url.hostname))
      || /(?:^|\.)(?:localhost|local|internal|test|invalid|onion)\.?$/i.test(url.hostname)) {
    throw new Error('Endereço público inválido');
  }
  return url;
}

function isPublicIPv4(ip: string): boolean {
  const [a, b, c] = ip.split('.').map(Number);
  return a !== undefined && b !== undefined && a > 0 && a < 224
    && ![10, 127].includes(a)
    && !(a === 100 && b >= 64 && b <= 127)
    && !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31)
    && !(a === 192 && [0, 168].includes(b))
    && !(a === 198 && ([18, 19].includes(b) || b === 51 && c === 100))
    && !(a === 203 && b === 0 && c === 113);
}

export interface PublicFetchOptions {
  timeoutMs: number;
  userAgent?: string;
  respectRobotsTxt?: boolean;
}

export async function postPublicJson(raw: string, data: object, options: PublicFetchOptions) {
  const url = publicUrl(raw);
  if (url.protocol !== 'https:') throw new Error('Webhook exige HTTPS');
  const ips = isIP(url.hostname) === 4 ? [url.hostname] : await resolve4(url.hostname);
  const address = ips[0];
  if (!address || ips.some(ip => !isPublicIPv4(ip))) throw new Error('Destino privado ou reservado');
  const signal = AbortSignal.timeout(options.timeoutMs);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': options.userAgent ?? 'FreeSearchHub/1.0' };
  const body = JSON.stringify(data);
  if (Buffer.byteLength(body) > 65536) throw new Error('Evento excede o limite de 64 KiB');
  let status: number;
  if (workerTransport) {
    const response = await fetch(url.href, { method: 'POST', body, headers, signal, redirect: 'manual' });
    status = response.status;
    await response.body?.cancel();
  } else {
    const httpsAgent = new HttpsAgent();
    const lookup: AxiosRequestConfig['lookup'] = async () => [{ address, family: 4 }];
    try {
      const response = await axios.post(url.href, body, {
        headers, signal, httpsAgent, lookup, proxy: false, maxRedirects: 0,
        timeout: options.timeoutMs, responseType: 'stream', validateStatus: () => true,
      });
      status = response.status;
      response.data.destroy();
    } finally { httpsAgent.destroy(); }
  }
  if (status < 200 || status >= 300) throw new Error(`Webhook HTTP ${status}`);
}

async function download(raw: string, options: PublicFetchOptions) {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = publicUrl(raw);
  for (let hop = 0; hop < 5; hop++) {
    const ips = isIP(url.hostname) === 4 ? [url.hostname] : await resolve4(url.hostname);
    const address = ips[0];
    if (!address || ips.some(ip => !isPublicIPv4(ip))) throw new Error('Destino privado ou reservado');
    const headers = { 'User-Agent': options.userAgent ?? 'FreeSearchHub/1.0', Accept: '*/*' };
    if (workerTransport) {
      // Worker egress is restricted to the public Internet by global_fetch_strictly_public.
      const response = await fetch(url.href, { signal, headers, redirect: 'manual' });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        url = publicUrl(location, url.href);
        continue;
      }
      const text = (await readLimitedBody(response.body, contentLimit)).toString('utf8');
      return { status: response.status, text, url: url.href };
    }
    const httpAgent = new HttpAgent();
    const httpsAgent = new HttpsAgent();
    const lookup: AxiosRequestConfig['lookup'] = async () => [{ address, family: 4 }];
    try {
      const response = await axios.get<string>(url.href, {
        signal, timeout: options.timeoutMs, headers,
        responseType: 'text', maxContentLength: contentLimit, maxRedirects: 0, proxy: false,
        httpAgent, httpsAgent, lookup, validateStatus: () => true,
      });
      if (response.status >= 300 && response.status < 400 && response.headers.location) {
        url = publicUrl(String(response.headers.location), url.href);
        continue;
      }
      return { status: response.status, text: response.data, url: url.href };
    } finally {
      httpAgent.destroy();
      httpsAgent.destroy();
    }
  }
  throw new Error('Limite de redirecionamentos atingido');
}

export async function fetchPublicText(raw: string, options: PublicFetchOptions) {
  let sitemaps: string[] = [];
  if (options.respectRobotsTxt) {
    const url = publicUrl(raw);
    const robotsUrl = new URL('/robots.txt', url).href;
    const robots = await download(robotsUrl, options);
    if (robots.status >= 500 || robots.status === 429) throw new Error(`robots.txt indisponível (HTTP ${robots.status})`);
    if (robots.status >= 200 && robots.status < 300
        && robotsParser(robotsUrl, robots.text).isAllowed(url.href, options.userAgent ?? 'FreeSearchHub/1.0') === false) {
      throw new Error('Acesso a esta URL bloqueado pelo robots.txt');
    }
    if (robots.status >= 200 && robots.status < 300) {
      sitemaps = [...robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].slice(0, 3).map(match => match[1]!);
    }
  }
  const response = await download(raw, options);
  if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status} em ${new URL(response.url).origin}`);
  return { ...response, sitemaps };
}
