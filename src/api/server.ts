import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { getSearchEngine } from '@/core/search-engine';
import { resolveAppConfig } from '@/config';
import { getLogger, createLogger } from '@/utils/logger';
import type { SearchQuery, SearchOptions, AppConfig } from '@/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// dist/api/server.js -> dist/public (packaged); src/api/server.ts -> <root>/public (dev)
const publicDir = [
  join(__dirname, '..', 'public'),
  join(__dirname, '..', '..', 'public'),
].find(p => existsSync(p)) ?? join(__dirname, '..', 'public');

const logger = getLogger().child({ component: 'api' });

function isAdminRequest(request: FastifyRequest): boolean {
  return request.url.startsWith('/api/providers/') && 
    (request.url.includes('/enable') || request.url.includes('/disable'));
}

function isApiRequest(request: FastifyRequest): boolean {
  return request.url.startsWith('/api/');
}

export async function createServer(config?: Partial<AppConfig>): Promise<FastifyInstance> {
  const appConfig = resolveAppConfig(config);
  createLogger(appConfig.server);

  const server = Fastify({
    logger: false,
    ajv: {
      customOptions: { coerceTypes: 'array' },
    },
  });

  await server.register(helmet, {
    contentSecurityPolicy: false,
  });

  const allowedOrigins = appConfig.server.allowedOrigins && appConfig.server.allowedOrigins.length > 0
    ? appConfig.server.allowedOrigins
    : (appConfig.server.nodeEnv === 'development' ? true : false);

  await server.register(cors, {
    origin: allowedOrigins,
    credentials: true,
  });

  await server.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip,
  });

  // Serve static files for admin panel
  await server.register(fastifyStatic, {
    root: publicDir,
    prefix: '/',
    decorateReply: true,
  });

  const searchEngine = getSearchEngine(appConfig);

  // Initialize the search engine (registers providers, connects storage)
  await searchEngine.initialize();

  server.addHook('onRequest', async (request, reply) => {
    // Skip auth for static files and admin panel
    if (!isApiRequest(request)) {
      return;
    }

    const apiKey = appConfig.server.apiKey;
    const adminApiKey = appConfig.server.adminApiKey;
    const authHeader = request.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      if (apiKey) {
        return reply.code(401).send({ error: 'Unauthorized', message: 'Missing or invalid API key' });
      }
      return;
    }

    const providedKey = authHeader.substring(7);

    if (isAdminRequest(request)) {
      if (!adminApiKey) {
        return reply.code(403).send({ error: 'Forbidden', message: 'Admin API key not configured' });
      }
      if (providedKey !== adminApiKey) {
        return reply.code(403).send({ error: 'Forbidden', message: 'Invalid admin API key' });
      }
    } else if (apiKey && providedKey !== apiKey) {
      return reply.code(401).send({ error: 'Unauthorized', message: 'Invalid API key' });
    }
  });

  // Admin panel routes - serve index.html for SPA routing
  server.get('/', async (request, reply) => {
    return reply.sendFile('index.html');
  });

  server.get('/admin', async (request, reply) => {
    return reply.sendFile('index.html');
  });

  server.get('/admin/*', async (request, reply) => {
    return reply.sendFile('index.html');
  });

  server.get('/api/health', async (request: FastifyRequest, reply: FastifyReply) => {
    const health = await searchEngine.healthCheck();
    const statusCode = health.status === 'healthy' ? 200 : health.status === 'degraded' ? 200 : 503;
    return reply.code(statusCode).send(health);
  });

  server.post('/api/search', async (request: FastifyRequest<{ Body: SearchQuery }>, reply: FastifyReply) => {
    const { query, options } = request.body;

    if (!query || typeof query !== 'string') {
      return reply.code(400).send({ error: 'Bad Request', message: 'Query is required' });
    }

    if (query.length > 500) {
      return reply.code(400).send({ error: 'Bad Request', message: 'Query too long (max 500 characters)' });
    }

    const validatedOptions: SearchOptions = {
      maxResults: Math.min(Math.max(options?.maxResults || 10, 1), 50),
      language: options?.language,
      region: options?.region,
      safeSearch: options?.safeSearch ?? true,
      timeRange: options?.timeRange,
      includeDomains: options?.includeDomains,
      excludeDomains: options?.excludeDomains,
      recencyDays: options?.recencyDays,
    };

    try {
      const response = await searchEngine.search({ query, options: validatedOptions });
      return reply.send(response);
    } catch (error) {
      logger.error({ error, query }, 'Search failed');
      return reply.code(500).send({
        error: 'Internal Server Error',
        message: 'Search failed',
        details: (error as Error).message,
      });
    }
  });

  server.get('/api/providers', async (request: FastifyRequest, reply: FastifyReply) => {
    const providers = await searchEngine.getProvidersStatus();
    return reply.send({ providers });
  });

  server.get('/api/providers/status', async (request: FastifyRequest, reply: FastifyReply) => {
    const providers = await searchEngine.getProvidersStatus();
    return reply.send({ providers });
  });

  server.get('/api/providers/quotas', async (request: FastifyRequest, reply: FastifyReply) => {
    const providers = await searchEngine.getProvidersStatus();
    const quotas = providers.map(p => ({
      name: p.name,
      used: p.quota.used,
      limit: p.quota.limit,
      remaining: p.quota.remaining,
    }));
    return reply.send({ quotas });
  });

  server.get('/api/metrics', async (request: FastifyRequest, reply: FastifyReply) => {
    const metrics = await searchEngine.getMetrics();
    return reply.send(metrics);
  });

  server.post('/api/providers/:provider/enable', async (request: FastifyRequest<{ Params: { provider: string } }>, reply: FastifyReply) => {
    const { provider } = request.params;
    const success = await searchEngine.enableProvider(provider);
    if (!success) {
      return reply.code(404).send({ error: 'Not Found', message: `Provider ${provider} not found` });
    }
    return reply.send({ success: true, message: `Provider ${provider} enabled` });
  });

  server.post('/api/providers/:provider/disable', async (request: FastifyRequest<{ Params: { provider: string } }>, reply: FastifyReply) => {
    const { provider } = request.params;
    const success = await searchEngine.disableProvider(provider);
    if (!success) {
      return reply.code(404).send({ error: 'Not Found', message: `Provider ${provider} not found` });
    }
    return reply.send({ success: true, message: `Provider ${provider} disabled` });
  });

  server.setNotFoundHandler((request, reply) => {
    return reply.code(404).send({ error: 'Not Found', message: `Route ${request.method} ${request.url} not found` });
  });

  server.setErrorHandler((error, request, reply) => {
    logger.error({ error, url: request.url }, 'Unhandled error');
    return reply.code(500).send({ error: 'Internal Server Error', message: error.message });
  });

  return server;
}

export async function startServer(config?: Partial<AppConfig>): Promise<FastifyInstance> {
  const server = await createServer(config);
  const appConfig = resolveAppConfig(config);

  try {
    await server.listen({ port: appConfig.server.port, host: appConfig.server.host });
    logger.info({ port: appConfig.server.port, host: appConfig.server.host }, 'Server started');
  } catch (error) {
    logger.error({ error }, 'Failed to start server');
    throw error;
  }

  return server;
}

// Entry point for direct execution (works on Windows and POSIX)
const isMainModule = !!process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMainModule) {
  startServer().catch(error => {
    logger.fatal({ error }, 'Failed to start server');
    process.exit(1);
  });
}