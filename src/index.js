import { loadConfig } from './config/env.js';
import { createLogger } from './utils/logger.js';
import { openDatabase } from './db/database.js';
import { createStatsStore } from './db/statsStore.js';
import { createBot } from './bot.js';

function main() {
  const config = loadConfig();
  const logger = createLogger({
    level: config.logLevel,
    secrets: [config.discordToken],
  });

  const db = openDatabase(config.dbPath);
  const statsStore = createStatsStore(db);
  const client = createBot({ config, logger, statsStore });

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    logger.info({ event: 'bot_shutdown', signal });
    try {
      await client.destroy();
    } catch (err) {
      logger.error({ event: 'shutdown_error', err });
    }
    try {
      db.close();
    } catch (err) {
      logger.error({ event: 'db_close_error', err });
    }
    process.exit(0);
  }

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ event: 'unhandled_rejection', err: reason instanceof Error ? reason : String(reason) });
  });

  client.login(config.discordToken).catch((err) => {
    logger.error({ event: 'login_failed', err });
    try {
      db.close();
    } catch {
      // ignore close failure on aborted boot
    }
    process.exit(1);
  });
}

main();
