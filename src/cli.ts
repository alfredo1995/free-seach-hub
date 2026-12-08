import { startServer } from '@/api/server';
import { configurationManager } from '@/config';
import { getLogger } from '@/utils/logger';

const logger = getLogger().child({ component: 'cli' });

async function main(): Promise<void> {
  try {
    const config = configurationManager.load();
    logger.info('Starting FREE SEARCH HUB server...');
    logger.info({ env: config.server.nodeEnv }, 'Environment loaded');

    const server = await startServer(config);

    const shutdown = async (signal: string) => {
      logger.info({ signal }, 'Shutting down...');
      await server.close();
      logger.info('Server closed');
      process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    logger.fatal({ error }, 'Failed to start');
    process.exit(1);
  }
}

main();