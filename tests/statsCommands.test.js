import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createStatsStore } from '../src/db/statsStore.js';
import { createMessageCommand } from '../src/commands/m.js';
import { createLeaderboardCommand } from '../src/commands/lb.js';
import { COLORS } from '../src/ui/theme.js';

function makeFakeMessage(overrides = {}) {
  const replies = [];
  return {
    id: '9001',
    guildId: '111111111111111111',
    author: { id: '807611873313685504', bot: false, username: 'owner', globalName: 'Owner' },
    member: { id: '807611873313685504', displayName: 'Owner' },
    mentions: { users: new Map() },
    guild: { members: { cache: new Map(), fetch: async () => null } },
    reply: async (payload) => {
      replies.push(payload);
      return { id: 'reply-1' };
    },
    _replies: replies,
    ...overrides,
  };
}

test('m command shows self stats cleanly and handles m <user> mention + invalid user safely', async () => {
  const db = openDatabase(':memory:');
  const now = Date.UTC(2026, 11, 16, 8, 0, 0);
  const store = createStatsStore(db, { nowFn: () => now });
  const guildId = '111111111111111111';
  const u1 = '807611873313685504';
  const u2 = '1353329176920330310';

  store.recordMessage({ guildId, userId: u1, messageId: '1', timestampMs: now });
  store.recordMessage({ guildId, userId: u2, messageId: '2', timestampMs: now });
  store.recordMessage({ guildId, userId: u2, messageId: '3', timestampMs: now });

  const mCmd = createMessageCommand(store);
  assert.equal(mCmd.guildOnly, true);

  // Self stats (,m or bare m)
  const selfMsg = makeFakeMessage({ guildId, author: { id: u1, bot: false, username: 'Zeeshu' }, member: { id: u1, displayName: 'Zeeshu' } });
  await mCmd.execute({ message: selfMsg, args: [], prefix: ',' });
  const selfEmbed = selfMsg._replies[0].embeds[0].toJSON();
  assert.equal(selfEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(selfEmbed.title, "Zeeshu's Messages");
  assert.match(selfEmbed.description, /\*\*All time\*\* - \*\*1\*\* message in this server/);
  assert.match(selfEmbed.description, /\*\*Weekly\*\* - \*\*1\*\* message in this server/);
  assert.match(selfEmbed.description, /\*\*Today\*\* - \*\*1\*\* message in this server/);
  assert.match(selfEmbed.footer.text, /^Messages are being updated in real-time \| Musafir Manager$/);
  assert.doesNotMatch(JSON.stringify(selfEmbed), /Falcon|premium dashboard/i);

  // Mentioned user stats (,m <@u2>)
  const mentionMsg = makeFakeMessage({
    guildId,
    author: { id: u1, bot: false },
    mentions: { users: new Map([[u2, { id: u2, bot: false, username: 'Friend' }]]) },
  });
  await mCmd.execute({ message: mentionMsg, args: [`<@${u2}>`], prefix: ',' });
  const mentionEmbed = mentionMsg._replies[0].embeds[0].toJSON();
  assert.equal(mentionEmbed.title, "Friend's Messages");
  assert.match(mentionEmbed.description, /\*\*All time\*\* - \*\*2\*\* messages in this server/);
  assert.match(mentionEmbed.description, /\*\*Weekly\*\* - \*\*2\*\* messages in this server/);
  assert.match(mentionEmbed.description, /\*\*Today\*\* - \*\*2\*\* messages in this server/);
  assert.deepEqual(mentionMsg._replies[0].allowedMentions, { parse: [], repliedUser: false });

  // Invalid user target fails closed with generic Rose Purple error embed
  const badMsg = makeFakeMessage({ guildId });
  await mCmd.execute({ message: badMsg, args: ['not-a-user'], prefix: ',' });
  assert.match(badMsg._replies[0].embeds[0].toJSON().title, /User Not Found/i);

  db.close();
});

test('lb m and lb dm list ranked Rose Purple leaderboard embeds with Secondary pagination buttons', async () => {
  const db = openDatabase(':memory:');
  const now = Date.UTC(2026, 11, 16, 8, 1, 0);
  const store = createStatsStore(db, { nowFn: () => now });
  const guildId = '111111111111111111';

  for (let i = 1; i <= 12; i++) {
    const uid = String(100000000000000000n + BigInt(i));
    for (let j = 0; j < i; j++) {
      store.recordMessage({ guildId, userId: uid, messageId: `m-${i}-${j}`, timestampMs: now });
    }
  }

  const lbCmd = createLeaderboardCommand(store);
  assert.equal(lbCmd.guildOnly, true);

  // lb m (all-time)
  const msgAll = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgAll, args: ['m'], prefix: ',' });
  const allReply = msgAll._replies[0];
  const allEmbed = allReply.embeds[0].toJSON();
  assert.equal(allEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(allEmbed.title, 'Messages Leaderboard');
  assert.match(allEmbed.description, /The messages are being updated in real-time!/);
  assert.match(allEmbed.description, /🥇 \| <@100000000000000012> - \*\*12\*\* messages/);
  assert.match(allEmbed.description, /10 • \| <@100000000000000003> - \*\*3\*\* messages/);
  assert.match(allEmbed.footer.text, /^Page 1\/2 \|/);
  assert.equal(allReply.components[0].toJSON().components.length, 5);
  assert.deepEqual(allReply.allowedMentions, { parse: [], repliedUser: false });

  // lb dm (daily IST)
  const msgDaily = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgDaily, args: ['dm'], prefix: ',' });
  const dailyEmbed = msgDaily._replies[0].embeds[0].toJSON();
  assert.equal(dailyEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(dailyEmbed.title, 'Daily Messages Leaderboard');
  assert.match(dailyEmbed.description, /The messages are being updated in real-time!/);
  assert.match(dailyEmbed.footer.text, /Page 1\/2 \| Today IST \(16 Dec 2026\)/);

  // lb (invalid/missing subcommand)
  const msgHelp = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgHelp, args: [], prefix: ',' });
  assert.match(msgHelp._replies[0].embeds[0].toJSON().title, /Leaderboard Usage/i);

  db.close();
});
