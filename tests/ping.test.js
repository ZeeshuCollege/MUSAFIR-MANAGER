import test from 'node:test';
import assert from 'node:assert/strict';
import pingCommand from '../src/commands/ping.js';
import { COLORS } from '../src/ui/theme.js';

test('ping command returns Rose Purple embed with API, BOT, and UPT metrics and safe mentions', async () => {
  let editedPayload = null;
  let initialPayload = null;

  const fakeSent = {
    createdTimestamp: 1085,
    edit: async (payload) => {
      editedPayload = payload;
      return fakeSent;
    },
  };

  const fakeMessage = {
    createdTimestamp: 1000,
    client: {
      ws: { ping: 42 },
      uptime: 65_000,
    },
    reply: async (payload) => {
      initialPayload = payload;
      return fakeSent;
    },
  };

  await pingCommand.execute({ message: fakeMessage, prefix: ',' });

  assert.ok(initialPayload);
  assert.deepEqual(initialPayload.allowedMentions, { parse: [], repliedUser: false });
  assert.equal(initialPayload.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);

  assert.ok(editedPayload);
  assert.deepEqual(editedPayload.allowedMentions, { parse: [], repliedUser: false });
  const embed = editedPayload.embeds[0].toJSON();
  assert.equal(embed.color, COLORS.ROSE_PURPLE);
  assert.match(embed.description, /`API` \*\*WebSocket\*\* - \*\*42\*\* ms/);
  assert.match(embed.description, /`BOT` \*\*Roundtrip\*\* - \*\*85\*\* ms/);
  assert.match(embed.description, /`UPT` \*\*Uptime\*\* - \*\*1m 5s\*\*/);
  assert.equal(embed.footer.text, 'Prefix: , | Musafir Manager');
});

test('ping command displays Syncing cleanly when WebSocket heartbeat is negative on cold start', async () => {
  let editedPayload = null;
  const fakeSent = {
    createdTimestamp: 1010,
    edit: async (payload) => {
      editedPayload = payload;
      return fakeSent;
    },
  };
  await pingCommand.execute({
    message: {
      createdTimestamp: 1000,
      client: { ws: { ping: -1 }, uptime: 0 },
      reply: async () => fakeSent,
    },
    prefix: ',',
  });
  assert.match(editedPayload.embeds[0].toJSON().description, /`API` \*\*WebSocket\*\* - \*\*Syncing\*\*/);
});
