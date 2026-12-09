import pino from 'pino';
import type { ServerConfig } from '@/types';

let logger: pino.Logger | null = null;

export function createLogger(config: ServerConfig): pino.Logger {
  const isDevelopment = config.nodeEnv === 'development';
  const logLevel = config.logLevel || 'info';

  const transport = isDevelopment
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss Z',
          ignore: 'pid,hostname',
        },
      }
    : undefined;

  logger = pino({
    level: logLevel,
    transport,
    redact: {
      paths: [
        '*.apiKey',
        '*.authorization',
        '*.cookie',
        '*.password',
        '*.token',
        '*.secret',
        'req.headers.authorization',
        'req.headers.cookie',
      ],
      censor: '[REDACTED]',
    },
    base: {
      service: 'free-search-hub',
    },
  });

  return logger;
}

export function getLogger(): pino.Logger {
  if (!logger) {
    logger = pino({ level: 'info' });
  }
  return logger;
}

export function setLogger(newLogger: pino.Logger): void {
  logger = newLogger;
}