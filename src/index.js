import { loadConfig } from './config/env.js';
import { createLogger, formatActivationBanner, sanitizeSecretText } from './utils/logger.js';
import { openDatabase } from './db/database.js';
import { createStatsStore } from './db/statsStore.js';
import { createVcStore } from './db/vcStore.js';
import { createGiveawayStore } from './db/giveawayStore.js';
import { createLotteryStore } from './db/lotteryStore.js';
import { createBot } from './bot.js';

function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    process.stderr.write(`Bot startup failed: ${sanitizeSecretText(err?.message || err)}\n`);
    process.exit(1);
  }

  const secrets = [config.discordToken];
  const logger = createLogger({
    level: config.logLevel,
    secrets,
    logFilePath: config.logFilePath,
  });

  const db = openDatabase(config.dbPath);
  const statsStore = createStatsStore(db);
  const vcStore = createVcStore(db);
  const giveawayStore = createGiveawayStore(db);
  const lotteryStore = createLotteryStore(db);
  const client = createBot({
    config,
    logger,
    statsStore,
    vcStore,
    giveawayStore,
    lotteryStore,
    onActivated: (info) => {
      process.stdout.write(formatActivationBanner(info));
    },
  });

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    client.markShuttingDown();
    try {
      vcStore.flushAllActive({ closeSessions: true });
    } catch (err) {
      logger.error({ event: 'vc_flush_error', err });
    }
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
    await logger.close();
    process.exit(0);
  }

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ event: 'unhandled_rejection', err: reason instanceof Error ? reason : String(reason) });
  });

  client.login(config.discordToken).catch(async (err) => {
    logger.error({ event: 'login_failed', err });
    try {
      db.close();
    } catch {
      // ignore close failure on aborted boot
    }
    await logger.close();
    process.stderr.write(`Bot login failed: ${sanitizeSecretText(err?.message || err, secrets)}\n`);
    process.exit(1);
  });
}

main();
