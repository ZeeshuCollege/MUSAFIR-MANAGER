import test from 'node:test';
import assert from 'node:assert/strict';
import { GatewayIntentBits } from 'discord.js';
import { createBot } from '../src/bot.js';
import { createLogger } from '../src/utils/logger.js';

const FAKE_TOKEN = 'MTAwMDAwMDAwMDAwMDAwMDAwMA.aaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('createBot configures MessageContent intent, safe mentions, and dispatches prefix + God bypass ping', async () => {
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
  });

  assert.ok(client.options.intents.has(GatewayIntentBits.Guilds));
  assert.ok(client.options.intents.has(GatewayIntentBits.GuildMessages));
  assert.ok(client.options.intents.has(GatewayIntentBits.DirectMessages));
  assert.ok(client.options.intents.has(GatewayIntentBits.MessageContent));
  assert.deepEqual(client.options.allowedMentions, { parse: [], repliedUser: false });

  let lastEdit = null;
  const fakeSent = {
    createdTimestamp: 2050,
    edit: async (payload) => {
      lastEdit = payload;
      return fakeSent;
    },
  };

  client.emit('messageCreate', {
    id: 'msg-1',
    content: 'ping',
    createdTimestamp: 2000,
    guildId: '999999999999999999',
    author: { id: '807611873313685504', bot: false },
    webhookId: null,
    system: false,
    client: { ws: { ping: 31 }, uptime: 5000 },
    reply: async () => fakeSent,
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.ok(lastEdit);
  assert.match(lastEdit.embeds[0].toJSON().description, /\*\*31\*\* ms/);

  await client.destroy();
});
