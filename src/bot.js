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
export function createBot({ config, logger, statsStore = null, vcStore = null, commands, onActivated = null }) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
    ],
    partials: [Partials.Channel],
    allowedMentions: { parse: [], repliedUser: false },
  });

  const commandList =
    commands ?? (statsStore || vcStore ? createCommands({ statsStore, vcStore, logger }) : allCommands);
  const registry = createCommandRegistry(commandList);
  const dispatch = createDispatcher({
    prefix: config.prefix,
    godIds: config.godIds,
    registry,
    logger,
  });
  const handlePagination =
    statsStore || vcStore ? createPaginationHandler({ statsStore, vcStore, logger }) : null;
  let shuttingDown = false;
  client.markShuttingDown = () => {
    shuttingDown = true;
  };

  client.once(Events.ClientReady, (readyClient) => {
    if (vcStore) {
      try {
        vcStore.reconcileReadyGuilds(readyClient.guilds?.cache?.values?.() ?? []);
      } catch (err) {
        logger.error({ event: 'vc_reconcile_failed', err });
      }
    }
    const commandNames = registry.list().map((cmd) => cmd.name);
    logger.info({
      event: 'bot_ready',
      botTag: readyClient.user.tag,
      guildCount: readyClient.guilds.cache.size,
      commandCount: commandNames.length,
      prefix: config.prefix,
      godCount: config.godIds.size,
    });
    if (typeof onActivated === 'function') {
      onActivated({
        botTag: readyClient.user.tag,
        guildCount: readyClient.guilds.cache.size,
        commandNames,
        prefix: config.prefix,
        godCount: config.godIds.size,
      });
    }
  });

  client.on(Events.MessageCreate, (message) => {
    if (shuttingDown) return;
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
    if (shuttingDown || !handlePagination) return;
    void handlePagination(interaction).catch((err) => {
      logger.error({
        event: 'interaction_error',
        guildId: interaction?.guildId ?? 'dm',
        userId: interaction?.user?.id ?? 'unknown',
        err,
      });
    });
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (shuttingDown || !vcStore) return;
    try {
      vcStore.handleVoiceStateUpdate(oldState, newState);
    } catch (err) {
      logger.error({
        event: 'vc_record_failed',
        guildId: (newState ?? oldState)?.guild?.id ?? 'unknown',
        err,
      });
    }
  });

  client.on(Events.ShardResume, (id, replayedEvents) => {
    if (shuttingDown) return;
    logger.info({ event: 'shard_resume', shardId: id, replayedEvents });
  });

  client.on(Events.ShardDisconnect, (_event, id) => {
    if (shuttingDown) return;
    logger.warn({ event: 'shard_disconnect', shardId: id });
  });

  client.on(Events.ShardReconnecting, (id) => {
    if (shuttingDown) return;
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
