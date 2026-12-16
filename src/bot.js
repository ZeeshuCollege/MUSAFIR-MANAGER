import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { allCommands } from './commands/index.js';
import { createCommandRegistry } from './core/commandRegistry.js';
import { createDispatcher } from './core/dispatcher.js';

/**
 * Instantiates and wires the Discord.js Client without immediately logging in (DI-friendly).
 */
export function createBot({ config, logger, commands = allCommands }) {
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

  const registry = createCommandRegistry(commands);
  const dispatch = createDispatcher({
    prefix: config.prefix,
    godIds: config.godIds,
    registry,
    logger,
  });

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
    void dispatch(message);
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
