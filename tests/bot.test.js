import test from 'node:test';
import assert from 'node:assert/strict';
import { Events, GatewayIntentBits, Partials } from 'discord.js';
import { createBot } from '../src/bot.js';
import { openDatabase } from '../src/db/database.js';
import { createStatsStore } from '../src/db/statsStore.js';
import { createVcStore } from '../src/db/vcStore.js';
import { createLogger } from '../src/utils/logger.js';

const FAKE_TOKEN = 'MTAwMDAwMDAwMDAwMDAwMDAwMA.aaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('createBot fires onActivated cleanly and suppresses shard logs after markShuttingDown', async () => {
  const logs = [];
  const logger = createLogger({ level: 'info', secrets: [FAKE_TOKEN], write: (l) => logs.push(JSON.parse(l)) });
  let activatedInfo = null;

  const client = createBot({
    config: {
      discordToken: FAKE_TOKEN,
      godIds: new Set(['807611873313685504', '1353329176920330310']),
      prefix: ',',
      logLevel: 'info',
    },
    logger,
    onActivated: (info) => {
      activatedInfo = info;
    },
  });

  client.emit(Events.ClientReady, {
    user: { tag: 'MUSAFIR MANAGER#7921' },
    guilds: { cache: { size: 1 } },
  });

  assert.deepEqual(activatedInfo, {
    botTag: 'MUSAFIR MANAGER#7921',
    guildCount: 1,
    commandNames: ['ping'],
    prefix: ',',
    godCount: 2,
  });

  client.markShuttingDown();
  client.emit(Events.ShardReconnecting, 0);
  client.emit(Events.ShardDisconnect, {}, 0);
  assert.equal(logs.some((e) => e.event === 'shard_reconnecting' || e.event === 'shard_disconnect'), false);

  await client.destroy();
});

test('createBot tracks guild messages and voice sessions, and handles ping, m, vc, lb vc/dvc', async () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 8, 1, 0); // 13:31 IST
  const statsStore = createStatsStore(db, { nowFn: () => now });
  const vcStore = createVcStore(db, { nowFn: () => now });
  const logs = [];
  const logger = createLogger({ level: 'info', secrets: [FAKE_TOKEN], write: (l) => logs.push(JSON.parse(l)) });
  const client = createBot({
    config: {
      discordToken: FAKE_TOKEN,
      godIds: new Set(['807611873313685504', '1353329176920330310']),
      prefix: ',',
      logLevel: 'info',
    },
    logger,
    statsStore,
    vcStore,
  });

  assert.ok(client.options.intents.has(GatewayIntentBits.Guilds));
  assert.ok(client.options.intents.has(GatewayIntentBits.GuildMessages));
  assert.ok(client.options.intents.has(GatewayIntentBits.DirectMessages));
  assert.ok(client.options.intents.has(GatewayIntentBits.MessageContent));
  assert.ok(client.options.intents.has(GatewayIntentBits.GuildVoiceStates));
  assert.ok(client.options.intents.has(GatewayIntentBits.GuildMessageReactions));
  assert.ok(client.options.partials.includes(Partials.Message));
  assert.ok(client.options.partials.includes(Partials.Reaction));
  assert.deepEqual(client.options.allowedMentions, { parse: [], repliedUser: false });

  const guildId = '999999999999999999';
  const replies = [];

  // Bot message must be ignored from counting & commands
  client.emit('messageCreate', {
    id: 'm-bot',
    content: ',ping',
    createdTimestamp: now,
    guildId,
    author: { id: '777777777777777777', bot: true },
    webhookId: null,
    system: false,
    reply: async () => { throw new Error('Should not reply to bot'); },
  });

  // God user invokes bare "lb dm" (prefix bypass) -> message is counted (1) + leaderboard sent
  client.emit('messageCreate', {
    id: 'm-god-1',
    content: 'lb dm',
    createdTimestamp: now,
    guildId,
    author: { id: '807611873313685504', bot: false },
    webhookId: null,
    system: false,
    mentions: { users: new Map() },
    client: { ws: { ping: 25 }, uptime: 5000 },
    reply: async (p) => {
      replies.push(p);
      return { createdTimestamp: now + 20, edit: async () => {} };
    },
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(replies.length, 1);
  const lbEmbed = replies[0].embeds[0].toJSON();
  assert.equal(lbEmbed.title, 'Daily Messages Leaderboard');
  assert.match(lbEmbed.description, /<@807611873313685504> - \*\*1\*\* message/);

  // Non-god user invokes ",m @god"
  client.emit('messageCreate', {
    id: 'm-reg-1',
    content: ',m <@807611873313685504>',
    createdTimestamp: now,
    guildId,
    author: { id: '222222222222222222', bot: false },
    webhookId: null,
    system: false,
    mentions: { users: new Map([['807611873313685504', { id: '807611873313685504', bot: false }]]) },
    reply: async (p) => {
      replies.push(p);
      return { id: 'r-2' };
    },
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(replies.length, 2);
  assert.match(replies[1].embeds[0].toJSON().title, /Messages/);
  assert.match(replies[1].embeds[0].toJSON().description, /\*\*1\*\* message in this server/);

  // Voice state update tracked via client and queried via "vc"
  const godId = '807611873313685504';
  client.emit(
    Events.VoiceStateUpdate,
    { guild: { id: guildId }, id: godId, channelId: null, member: { user: { bot: false } } },
    { guild: { id: guildId }, id: godId, channelId: '555555555555555555', member: { user: { bot: false } } }
  );
  now += 5 * 60_000;
  client.emit('messageCreate', {
    id: 'm-god-vc',
    content: 'vc',
    createdTimestamp: now,
    guildId,
    author: { id: godId, bot: false },
    webhookId: null,
    system: false,
    mentions: { users: new Map() },
    reply: async (p) => {
      replies.push(p);
      return { id: 'r-3' };
    },
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(replies.length, 3);
  assert.match(replies[2].embeds[0].toJSON().author.name, /Voice Stats/);
  assert.match(replies[2].embeds[0].toJSON().description, /0h 5m 0s/);

  await client.destroy();
  db.close();
});
