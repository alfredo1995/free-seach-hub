import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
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
  const identities = new WeakMap<FastifyRequest, Pick<HubRequest, 'consumer' | 'session' | 'account'>>();
  server.addHook('onClose', service.close);
  await server.register(helmet, { contentSecurityPolicy: {
    directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'", "'unsafe-inline'"] },
  } });
  await server.register(cors, { origin: (origin, cb) => cb(null, Boolean(origin && service.origins().includes(origin))) });
  await server.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  await server.register(fastifyStatic, {
    root: publicDir,
    setHeaders: response => response.setHeader('Cache-Control', 'no-cache'),
  });
  server.addHook('onRequest', async (request, reply) => {
    const adapted = adapt(request);
    if (!adapted.path.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    const failure = service.authorize(adapted);
    if (failure) return reply.code(failure.status).send({ message: failure.message });
    if (adapted.consumer || adapted.session || adapted.account) {
      identities.set(request, { consumer: adapted.consumer, session: adapted.session, account: adapted.account });
    }
  });
  for (const [route, file] of Object.entries({
    '/': 'index.html', '/admin': 'index.html', '/admin/*': 'index.html', '/login': 'login.html',
    '/consumer-login': 'login.html', '/account': 'account.html',
  })) {
    server.get(route, (_request, reply) => reply.header('Cache-Control', 'no-cache').sendFile(file));
  }
  for (const route of service.routes) {
    server.route({
      method: route.method,
      url: route.path,
      handler: async (request, reply) => {
        return route.handle({ ...adapt(request), ...identities.get(request) }, reply);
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
