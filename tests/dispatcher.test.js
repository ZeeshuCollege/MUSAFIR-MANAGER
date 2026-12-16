import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../src/utils/rateLimiter.js';
import { createCommandRegistry } from '../src/core/commandRegistry.js';
import { createDispatcher } from '../src/core/dispatcher.js';
import { createLogger } from '../src/utils/logger.js';

const GOD_IDS = new Set(['807611873313685504', '1353329176920330310']);

test('RateLimiter enforces per-key limits and caps map cardinality', () => {
  let now = 1000;
  const limiter = new RateLimiter({ windowMs: 5000, maxRequests: 2, maxEntries: 3, nowFn: () => now });

  assert.equal(limiter.consume('u1').allowed, true);
  assert.equal(limiter.consume('u1').allowed, true);
  const blocked = limiter.consume('u1');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);

  limiter.consume('u2');
  limiter.consume('u3');
  limiter.consume('u4');
  assert.ok(limiter.size <= 3);

  now += 6000;
  assert.equal(limiter.consume('u1').allowed, true);
});

test('dispatcher enforces godOnly, guildOnly, rate limits, and hides error internals', async () => {
  const logs = [];
  const logger = createLogger({ level: 'info', secrets: ['SECRET_XYZ'], write: (l) => logs.push(JSON.parse(l)) });
  const replies = [];
  let now = 10_000;

  const registry = createCommandRegistry([
    {
      name: 'secretcmd',
      description: 'God only command',
      guildOnly: true,
      godOnly: true,
      cooldownMs: 1000,
      execute: async () => {},
    },
    {
      name: 'explode',
      description: 'Throws error',
      guildOnly: false,
      godOnly: false,
      cooldownMs: 0,
      execute: async () => {
        throw new Error('DB_PASSWORD=SECRET_XYZ at /internal/src/db.js:99');
      },
    },
  ]);

  const dispatch = createDispatcher({
    prefix: ',',
    godIds: GOD_IDS,
    registry,
    logger,
    rateLimiter: new RateLimiter({ windowMs: 5000, maxRequests: 1, nowFn: () => now }),
  });

  // Regular user denied from godOnly command
  await dispatch({
    id: 'm1',
    content: ',secretcmd',
    author: { id: '222222222222222222', bot: false, username: 'member' },
    webhookId: null,
    system: false,
    guildId: '111111111111111111',
    reply: async (p) => { replies.push(p); return { id: 'r1' }; },
  });
  assert.equal(replies.length, 1);
  assert.equal(replies[0].allowedMentions.repliedUser, false);
  assert.deepEqual(replies[0].allowedMentions.parse, []);
  assert.match(replies[0].embeds[0].toJSON().title, /Access Denied/i);

  // God user denied in DM for guildOnly command (same message window exhausted or fresh user)
  now += 6000;
  await dispatch({
    id: 'm2',
    content: 'secretcmd',
    author: { id: '807611873313685504', bot: false, username: 'god' },
    webhookId: null,
    system: false,
    guildId: null,
    reply: async (p) => { replies.push(p); return { id: 'r2' }; },
  });
  assert.match(replies[1].embeds[0].toJSON().description, /server/i);

  // Error path never leaks stack trace, internal path, or secrets to Discord reply
  now += 6000;
  await dispatch({
    id: 'm3',
    content: ',explode',
    author: { id: '333333333333333333', bot: false, username: 'user3' },
    webhookId: null,
    system: false,
    guildId: '111111111111111111',
    reply: async (p) => { replies.push(p); return { id: 'r3' }; },
  });
  const errEmbedJson = JSON.stringify(replies[2].embeds[0].toJSON());
  assert.doesNotMatch(errEmbedJson, /SECRET_XYZ/);
  assert.doesNotMatch(errEmbedJson, /\/internal\/src/);
  assert.match(errEmbedJson, /Reference:/i);

  // Rate limit blocks second rapid request
  await dispatch({
    id: 'm4',
    content: ',explode',
    author: { id: '333333333333333333', bot: false, username: 'user3' },
    webhookId: null,
    system: false,
    guildId: '111111111111111111',
    reply: async (p) => { replies.push(p); return { id: 'r4' }; },
  });
  assert.match(replies[3].embeds[0].toJSON().title, /Slow Down/i);
  assert.ok(logs.some((e) => e.event === 'command_denied'));
  assert.ok(logs.some((e) => e.event === 'command_error'));
});
