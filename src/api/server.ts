import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { SearchEngine, getSearchEngine } from '@/core/search-engine';
import { configurationManager } from '@/config';
import { getLogger, createLogger } from '@/utils/logger';
import type { SearchQuery, SearchOptions, AppConfig } from '@/types';

const logger = getLogger().child({ component: 'api' });

export async function createServer(config?: Partial<AppConfig>): Promise<FastifyInstance> {
  const appConfig = (config || configurationManager.load()) as AppConfig;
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

  await server.register(cors, {
    origin: true,
    credentials: true,
  });

  await server.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip,
  });

  const searchEngine = getSearchEngine(appConfig);

  server.addHook('onRequest', async (request, reply) => {
    const apiKey = appConfig.server.apiKey;
    if (apiKey) {
      const authHeader = request.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return reply.code(401).send({ error: 'Unauthorized', message: 'Missing or invalid API key' });
      }
      const providedKey = authHeader.substring(7);
      if (providedKey !== apiKey) {
        return reply.code(401).send({ error: 'Unauthorized', message: 'Invalid API key' });
      }
    }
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
  const appConfig = (config || configurationManager.load()) as AppConfig;

  try {
    await server.listen({ port: appConfig.server.port, host: appConfig.server.host });
    logger.info({ port: appConfig.server.port, host: appConfig.server.host }, 'Server started');
  } catch (error) {
    logger.error({ error }, 'Failed to start server');
    throw error;
  }

  return server;
}

// Entry point for direct execution
if (require.main === module) {
  startServer().catch(error => {
    logger.fatal({ error }, 'Failed to start server');
    process.exit(1);
  });
}