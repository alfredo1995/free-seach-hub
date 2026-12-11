import { randomUUID, timingSafeEqual } from 'node:crypto';
import axios from 'axios';
import { apiError, createHubService, type HubRequest } from '@/api/routes';
import { resolveAppConfig } from '@/config';
import { useWorkerPublicFetch } from '@/utils/public-fetch';
import { readLimitedBody } from '@/utils/limited-body';
import { WorkerStorage, type ObjectStorage } from './storage';

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

interface Env {
  ASSETS: Fetcher;
  HUB: { getByName(name: string): Fetcher };
  FSH_IMPORT_KEY?: string;
}

const bootstrapPath = '/api/admin/import-local-state';
const scheduledPath = '/internal/scheduled';
useWorkerPublicFetch();
axios.defaults.adapter = 'fetch';

function json(data: object, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.split('=');
    if (name && rest.length) {
      cookies[name.trim()] = rest.join('=').trim();
    }
  }
  return cookies;
}

function setSessionCookieHeaders(headers: Headers, token: string, maxAge: number) {
  headers.append('Set-Cookie', `fsh_admin_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`);
}

function clearSessionCookieHeaders(headers: Headers) {
  headers.append('Set-Cookie', 'fsh_admin_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
}

export class HubObject implements Fetcher {
  private readonly storage: WorkerStorage;
  private service?: ReturnType<typeof createHubService>;
  private requests = new Map<string, number>();
  private minute = -1;

  constructor(context: { storage: ObjectStorage }, private readonly env: Env) {
    this.storage = new WorkerStorage(context.storage);
  }

  private initialize() {
    if (this.service) return this.service;
    const config = resolveAppConfig();
    this.service = createHubService({ ...config, server: { ...config.server, nodeEnv: 'production' } }, {
      storage: this.storage,
      scheduleDiscovery: false,
    }).then(service => {
      this.storage.activate();
      return service;
    }).catch(error => {
      this.service = undefined;
      throw error;
    });
    return this.service;
  }

  private async importState(request: Request) {
    const secret = this.env.FSH_IMPORT_KEY;
    if (!secret || request.method !== 'POST') return json({ message: 'Rota indisponível' }, 404);
    const input = Buffer.from(request.headers.get('Authorization') ?? '');
    const expected = Buffer.from(`Bearer ${secret}`);
    if (input.length !== expected.length || !timingSafeEqual(input, expected)) {
      return json({ message: 'Credencial de migração inválida' }, 401);
    }
    if (this.service || this.storage.hasImport() || this.storage.isActive()) return json({ message: 'A base já foi inicializada' }, 409);
    const contents = await readLimitedBody(request.body, 12 * 1024 * 1024);
    try {
      const data: unknown = JSON.parse(contents.toString('utf8'));
      await this.storage.initialize();
      if (this.service || this.storage.hasImport() || this.storage.isActive()) return json({ message: 'A base já foi inicializada' }, 409);
      return json(this.storage.importSnapshot(data), 201);
    } catch {
      return json({ message: 'A base JSON não pôde ser importada' }, 422);
    }
  }

  private rateLimited(ip: string) {
    const now = Math.floor(Date.now() / 60000);
    if (this.minute !== now) {
      this.requests.clear();
      this.minute = now;
    }
    const requests = (this.requests.get(ip) ?? 0) + 1;
    this.requests.set(ip, requests);
    return requests > 100;
  }

  async fetch(request: Request) {
    const url = new URL(request.url);
    const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' });
    const send = (status: number, data?: object) => data === undefined || request.method === 'HEAD'
      ? new Response(null, { status, headers }) : Response.json(data, { status, headers });
    let routePath: string | undefined;
    try {
      if (url.pathname === bootstrapPath) return await this.importState(request);
      if (this.env.FSH_IMPORT_KEY && !this.storage.hasImport() && !this.storage.isActive()) {
        return json({ message: 'Migração aguardando a base JSON' }, 503);
      }
      const service = await this.initialize();
      if (url.pathname === scheduledPath) {
        await service.discovery.runDue();
        await this.storage.cleanupExpired();
        return new Response(null, { status: 204 });
      }
      const origin = request.headers.get('Origin');
      if (origin && service.origins().includes(origin)) {
        headers.set('Access-Control-Allow-Origin', origin);
        if (request.method === 'OPTIONS') {
          headers.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH');
          headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
          return send(204);
        }
      }
      const remoteAddress = request.headers.get('CF-Connecting-IP') ?? '127.0.0.1';
      if (this.rateLimited(remoteAddress)) return send(429, { message: 'Limite de requisições atingido' });
      const match = this.matchRoute(service.routes, url, request.method);
      routePath = match?.route.path;
      let cookieHeader = request.headers.get('Cookie');
      if (!cookieHeader) cookieHeader = request.headers.get('X-Forwarded-Cookie');
      const sessionTokenHeader = request.headers.get('X-Session-Token');
      const cookies = parseCookies(cookieHeader);
      const adapted: HubRequest = {
        path: routePath ?? url.pathname, method: request.method, remoteAddress,
        headers: Object.fromEntries(request.headers), query: Object.fromEntries(url.searchParams), params: match?.params ?? {},
      };
      if (cookies.fsh_admin_session) {
        adapted.headers.cookie = `fsh_admin_session=${cookies.fsh_admin_session}`;
      } else if (sessionTokenHeader) {
        adapted.headers.cookie = `fsh_admin_session=${sessionTokenHeader}`;
      }
      const failure = service.authorize(adapted);
      if (failure) return send(failure.status, { message: failure.message });
      if (!match) return send(404, { message: 'Rota inexistente' });
      const payload = await readLimitedBody(request.body, 262144);
      if (payload.length) {
        if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
          return send(415, { message: 'Use Content-Type application/json' });
        }
        try { adapted.body = JSON.parse(payload.toString('utf8')); }
        catch { return send(400, { message: 'Corpo JSON inválido' }); }
      }
      let status = 200;
      const replyHeaders = new Headers();
      const replyCookies: string[] = [];
      const reply = {
        code(value: number) { status = value; return reply; },
        send(_payload: unknown) { return reply; },
        setCookie(name: string, value: string, options: { httpOnly: boolean; secure: boolean; sameSite: 'lax' | 'strict' | 'none'; path: string; maxAge: number }) {
          const cookie = `${name}=${value}; HttpOnly; Secure; SameSite=${options.sameSite}; Path=${options.path}; Max-Age=${options.maxAge}`;
          replyCookies.push(cookie);
          return reply;
        },
        clearCookie(name: string, options: { path: string }) {
          const cookie = `${name}=; HttpOnly; Secure; SameSite=Lax; Path=${options.path}; Max-Age=0`;
          replyCookies.push(cookie);
          return reply;
        },
        header(name: string, value: string) { replyHeaders.set(name, value); return reply; },
      };
      const data = await match.route.handle(adapted, reply);
      if (replyCookies.length) {
        for (const cookie of replyCookies) {
          headers.append('Set-Cookie', cookie);
        }
      }
      if (adapted.path === '/api/admin/login' && data && typeof data === 'object' && 'authenticated' in data && data.authenticated) {
        const sessionToken = (data as { sessionToken?: string }).sessionToken;
        if (sessionToken) setSessionCookieHeaders(headers, sessionToken, 8 * 60 * 60);
      }
      if (adapted.path === '/api/admin/logout') {
        clearSessionCookieHeaders(headers);
      }
      return send(status, data as object | undefined);
    } catch (error) {
      const { status, payload } = apiError(error, { id: randomUUID(), method: request.method, route: routePath });
      return send(status, payload);
    }
  }

  private matchRoute(routes: Awaited<ReturnType<typeof createHubService>>['routes'], url: URL, method: string) {
    const segments = url.pathname.split('/');
    const verb = method === 'HEAD' ? 'GET' : method;
    for (const route of routes) {
      const pattern = route.path.split('/');
      if (route.method !== verb || pattern.length !== segments.length) continue;
      if (!pattern.every((part, index) => part.startsWith(':') || part === segments[index])) continue;
      const params = Object.fromEntries(pattern.flatMap((part, index) =>
        part.startsWith(':') ? [[part.slice(1), decodeURIComponent(segments[index]!)]] : []));
      return { route, params };
    }
  }
}

export default {
  fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const newRequest = new Request(request);
      const cookie = request.headers.get('Cookie');
      if (cookie) {
        const match = cookie.match(/fsh_admin_session=([^;]+)/);
        if (match) {
          newRequest.headers.set('X-Session-Token', match[1]);
        }
        newRequest.headers.set('Cookie', cookie);
        newRequest.headers.set('X-Forwarded-Cookie', cookie);
      }
      return env.HUB.getByName('primary').fetch(newRequest);
    }
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) url.pathname = '/';
    if (url.pathname === '/login') return env.ASSETS.fetch(new Request(url, request));
    return env.ASSETS.fetch(new Request(url, request));
  },
  async scheduled(_event: unknown, env: Env) {
    const result = await env.HUB.getByName('primary').fetch(new Request('https://hub.internal' + scheduledPath, { method: 'POST' }));
    if (!result.ok && result.status !== 503) throw new Error(`Discovery cron failed (${result.status})`);
  },
};