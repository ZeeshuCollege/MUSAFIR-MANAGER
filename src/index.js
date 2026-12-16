import { loadConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { createBot } from './bot.js';

function main() {
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    secrets: [config.discordToken],
  });

  const client = createBot({ config, logger });

  async function shutdown(signal) {
    logger.info({ event: 'bot_shutdown', signal });
    try {
      await client.destroy();
    } catch (err) {
      logger.error({ event: 'shutdown_error', err });
    } finally {
      process.exit(0);
    }
  }

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ event: 'unhandled_rejection', err: reason instanceof Error ? reason : String(reason) });
  });

  client.login(config.discordToken).catch((err) => {
    logger.error({ event: 'login_failed', err });
    process.exit(1);
  });
}

main();
