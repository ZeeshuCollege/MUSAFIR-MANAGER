import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createStatsStore } from '../src/db/statsStore.js';
import { createVcStore } from '../src/db/vcStore.js';
import { createPaginationHandler } from '../src/interactions/paginationHandler.js';
import { createLogger } from '../src/utils/logger.js';

test('paginationHandler updates pages for owner, closes on X, and denies other users', async () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 8, 1, 0);
  const store = createStatsStore(db, { nowFn: () => now });
  const guildId = '111111111111111111';
  const ownerId = '807611873313685504';
  const intruderId = '999999999999999999';

  for (let i = 1; i <= 15; i++) {
    const uid = String(100000000000000000n + BigInt(i));
    for (let j = 0; j < i; j++) {
      store.recordMessage({ guildId, userId: uid, messageId: `p-${i}-${j}`, timestampMs: now });
    }
  }

  const logs = [];
  const logger = createLogger({ level: 'info', write: (l) => logs.push(JSON.parse(l)) });
  const handleButton = createPaginationHandler({ statsStore: store, logger });

  // Non-owner blocked with ephemeral notice
  let deniedReply = null;
  await handleButton({
    isButton: () => true,
    customId: `lb-m:next:${ownerId}:1`,
    guildId,
    user: { id: intruderId },
    reply: async (p) => { deniedReply = p; },
  });
  assert.ok(deniedReply);
  assert.equal(deniedReply.flags !== undefined || deniedReply.ephemeral === true, true);
  assert.ok(logs.some((e) => e.event === 'pagination_denied'));

  // Owner advances to Page 2
  let updatedPayload = null;
  await handleButton({
    isButton: () => true,
    customId: `lb-m:next:${ownerId}:1`,
    guildId,
    user: { id: ownerId },
    update: async (p) => { updatedPayload = p; },
  });
  assert.ok(updatedPayload);
  const embedPage2 = updatedPayload.embeds[0].toJSON();
  assert.match(embedPage2.footer.text, /^Page 2\/2 \|/);
  assert.match(embedPage2.description, /11 • \|/);
  assert.match(embedPage2.description, /15 • \|/);

  // Owner closes pagination row cleanly
  let closedPayload = null;
  await handleButton({
    isButton: () => true,
    customId: `lb-m:close:${ownerId}:2`,
    guildId,
    user: { id: ownerId },
    update: async (p) => { closedPayload = p; },
  });
  assert.deepEqual(closedPayload.components, []);

  // Voice leaderboard pagination (lb-vc & lb-dvc) also works cleanly
  const vcStore = createVcStore(db, { nowFn: () => now });
  for (let i = 1; i <= 12; i++) {
    const uid = String(200000000000000000n + BigInt(i));
    const vsJoin = { guild: { id: guildId }, id: uid, channelId: '555555555555555555', member: { user: { bot: false } } };
    const vsNull = { guild: { id: guildId }, id: uid, channelId: null, member: { user: { bot: false } } };
    vcStore.handleVoiceStateUpdate(vsNull, vsJoin);
    now += i * 60_000;
    vcStore.handleVoiceStateUpdate(vsJoin, vsNull);
  }
  const handleVcButton = createPaginationHandler({ statsStore: store, vcStore, logger });
  let vcUpdated = null;
  await handleVcButton({
    isButton: () => true,
    customId: `lb-vc:next:${ownerId}:1`,
    guildId,
    user: { id: ownerId },
    update: async (p) => { vcUpdated = p; },
  });
  assert.match(vcUpdated.embeds[0].toJSON().title, /Voice Leaderboard/);
  assert.match(vcUpdated.embeds[0].toJSON().footer.text, /^Page 2\/2 \|/);

  db.close();
});
