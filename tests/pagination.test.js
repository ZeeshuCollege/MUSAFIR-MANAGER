import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createStatsStore } from '../src/db/statsStore.js';
import { createPaginationHandler } from '../src/interactions/paginationHandler.js';
import { createLogger } from '../src/utils/logger.js';

test('paginationHandler updates pages for owner, closes on X, and denies other users', async () => {
  const db = openDatabase(':memory:');
  const now = Date.UTC(2026, 11, 16, 8, 1, 0);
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
  assert.match(embedPage2.description, /`#11`/);
  assert.match(embedPage2.description, /`#15`/);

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

  db.close();
});
