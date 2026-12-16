import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { allCommands, createCommands } from './commands/index.js';
import { createCommandRegistry } from './core/commandRegistry.js';
import { createDispatcher } from './core/dispatcher.js';
import { createPaginationHandler } from './interactions/paginationHandler.js';

function isTrackableGuildMessage(message) {
  return Boolean(
    message &&
      message.guildId &&
      message.author &&
      !message.author.bot &&
      !message.webhookId &&
      !message.system
  );
}

/**
 * Instantiates and wires the Discord.js Client without immediately logging in (DI-friendly).
 */
export function createBot({ config, logger, statsStore = null, commands }) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel],
    allowedMentions: { parse: [], repliedUser: false },
  });

  const commandList = commands ?? (statsStore ? createCommands(statsStore) : allCommands);
  const registry = createCommandRegistry(commandList);
  const dispatch = createDispatcher({
    prefix: config.prefix,
    godIds: config.godIds,
    registry,
    logger,
  });
  const handlePagination = statsStore ? createPaginationHandler({ statsStore, logger }) : null;

  client.once(Events.ClientReady, (readyClient) => {
    logger.info({
      event: 'bot_ready',
      botTag: readyClient.user.tag,
      guildCount: readyClient.guilds.cache.size,
      commandCount: registry.list().length,
      prefix: config.prefix,
      godCount: config.godIds.size,
    });
  });

  client.on(Events.MessageCreate, (message) => {
    if (statsStore && isTrackableGuildMessage(message)) {
      try {
        statsStore.recordMessage({
          guildId: message.guildId,
          userId: message.author.id,
          messageId: message.id,
          timestampMs: message.createdTimestamp || Date.now(),
        });
      } catch (err) {
        logger.error({ event: 'stats_record_failed', guildId: message.guildId, err });
      }
    }
    void dispatch(message);
  });

  client.on(Events.InteractionCreate, (interaction) => {
    if (!handlePagination) return;
    void handlePagination(interaction).catch((err) => {
      logger.error({
        event: 'interaction_error',
        guildId: interaction?.guildId ?? 'dm',
        userId: interaction?.user?.id ?? 'unknown',
        err,
      });
    });
  });

  client.on(Events.ShardResume, (id, replayedEvents) => {
    logger.info({ event: 'shard_resume', shardId: id, replayedEvents });
  });

  client.on(Events.ShardDisconnect, (_event, id) => {
    logger.warn({ event: 'shard_disconnect', shardId: id });
  });

  client.on(Events.ShardReconnecting, (id) => {
    logger.info({ event: 'shard_reconnecting', shardId: id });
  });

  client.on(Events.Error, (err) => {
    logger.error({ event: 'client_error', err });
  });

  client.on(Events.Warn, (warning) => {
    logger.warn({ event: 'client_warn', warning });
  });

  client.rest.on('rateLimited', (info) => {
    logger.warn({
      event: 'rest_rate_limited',
      route: info.route,
      retryAfterMs: info.retryAfter,
      global: info.global,
    });
  });

  return client;
}
