import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fastifyCookie from '@fastify/cookie';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { resolveAppConfig } from '@/config';
import { errorMessage } from '@/core/operations';
import type { AppConfig } from '@/types';
import { getLogger } from '@/utils/logger';
import { apiError, createHubService, type HubRequest } from './routes';

const logger = getLogger().child({ component: 'api' });
const dir = dirname(fileURLToPath(import.meta.url));
const publicDir = [join(dir, '..', 'public'), join(dir, '..', '..', 'public')].find(existsSync)!;

function adapt(request: FastifyRequest): HubRequest {
  return {
    headers: request.headers,
    path: request.routeOptions.url ?? request.url.split('?')[0]!,
    method: request.method,
    remoteAddress: request.raw.socket.remoteAddress,
    params: (request.params ?? {}) as Record<string, string>,
    query: request.query,
    body: request.body,
  };
}

export async function createServer(config?: Partial<AppConfig>): Promise<FastifyInstance> {
  const service = await createHubService(config);
  const server = Fastify({ logger: false, bodyLimit: 262144 });
  const consumers = new WeakMap<FastifyRequest, string>();
  server.addHook('onClose', service.close);
  await server.register(helmet, { contentSecurityPolicy: {
    directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'", "'unsafe-inline'"] },
  } });
  await server.register(cors, { origin: (origin, cb) => cb(null, Boolean(origin && service.origins().includes(origin))) });
  await server.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  await server.register(fastifyCookie, { secret: process.env.SESSION_SECRET, hook: 'onRequest' });
  await server.register(fastifyStatic, {
    root: publicDir,
    setHeaders: response => response.setHeader('Cache-Control', 'no-cache'),
  });
  server.addHook('onRequest', async (request, reply) => {
    const adapted = adapt(request);
    if (!adapted.path.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    const cookies = request.cookies;
    if (cookies && cookies.fsh_admin_session) {
      adapted.headers.cookie = `fsh_admin_session=${cookies.fsh_admin_session}`;
    } else if (request.headers.cookie && !adapted.headers.cookie) {
      const cookieHeader = Array.isArray(request.headers.cookie) ? request.headers.cookie.join('; ') : request.headers.cookie;
      const match = cookieHeader.match(/fsh_admin_session=([^;]+)/);
      if (match) {
        adapted.headers.cookie = `fsh_admin_session=${match[1]}`;
      }
    }
    const failure = service.authorize(adapted);
    if (failure) return reply.code(failure.status).send({ message: failure.message });
    if (adapted.consumer) {
      consumers.set(request, adapted.consumer);
      (request as unknown as Record<string, unknown>).adminConsumer = adapted.consumer;
    }
    if (adapted.session) {
      (request as unknown as Record<string, unknown>).adminSession = adapted.session;
    }
  });
  for (const route of ['/', '/admin', '/admin/*', '/login']) {
    server.get(route, (_request, reply) => {
      if (route === '/login') {
        return reply.header('Cache-Control', 'no-cache').sendFile('login.html');
      }
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  }
  for (const route of service.routes) {
    server.route({
      method: route.method,
      url: route.path,
      handler: async (request, reply) => {
        const adapted = adapt(request);
        const reqRecord = request as unknown as Record<string, unknown>;
        if (reqRecord.adminSession) {
          adapted.session = reqRecord.adminSession as { username: string; exp: number };
        }
        if (reqRecord.adminConsumer) {
          adapted.consumer = reqRecord.adminConsumer as string;
        }
        return route.handle(adapted, reply);
      },
    });
  }
  server.setErrorHandler((error, request, reply) => {
    const { status, payload } = apiError(error, { method: request.method, route: request.routeOptions.url, id: request.id });
    return reply.code(status).send(payload);
  });
  return server;
}

export async function startServer(config?: Partial<AppConfig>): Promise<FastifyInstance> {
  const server = await createServer(config);
  const { port, host } = resolveAppConfig(config).server;
  try {
    await server.listen({ port, host });
    logger.info({ port, host }, 'Server started');
    return server;
  } catch (error) {
    await server.close();
    throw error;
  }
}

if (process.argv?.[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  startServer().then(server => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void server.close(); });
  }).catch(error => {
    logger.fatal({ error: errorMessage(error) }, 'Failed to start server');
    process.exitCode = 1;
  });
}