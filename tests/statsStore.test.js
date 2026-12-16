import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createStatsStore } from '../src/db/statsStore.js';

test('statsStore records all-time and daily IST counts, ranks cleanly, and isolates guilds', () => {
  const db = openDatabase(':memory:');
  const store = createStatsStore(db);

  const day1 = Date.UTC(2026, 11, 16, 8, 0, 0); // 13:30 IST Dec 16
  const day2 = Date.UTC(2026, 11, 16, 19, 0, 0); // 00:30 IST Dec 17

  const g1 = '111111111111111111';
  const g2 = '222222222222222222';
  const u1 = '807611873313685504';
  const u2 = '1353329176920330310';

  for (let i = 0; i < 3; i++) {
    store.recordMessage({ guildId: g1, userId: u1, messageId: `m1-${i}`, timestampMs: day1 });
  }
  store.recordMessage({ guildId: g1, userId: u2, messageId: 'm2-0', timestampMs: day1 });
  // Duplicate gateway message replay must not double-count
  store.recordMessage({ guildId: g1, userId: u2, messageId: 'm2-0', timestampMs: day1 });
  // Different guild must stay completely isolated
  store.recordMessage({ guildId: g2, userId: u2, messageId: 'm3-0', timestampMs: day1 });
  // Next IST day resets daily count while keeping all-time total
  store.recordMessage({ guildId: g1, userId: u2, messageId: 'm2-1', timestampMs: day2 });

  const statsU1Day2 = store.getUserStats({ guildId: g1, userId: u1, timestampMs: day2 });
  assert.equal(statsU1Day2.totalMessages, 3);
  assert.equal(statsU1Day2.totalRank, 1);
  assert.equal(statsU1Day2.weeklyMessages, 3);
  assert.equal(statsU1Day2.dailyMessages, 0);
  assert.equal(statsU1Day2.dailyRank, null);

  const statsU2Day2 = store.getUserStats({ guildId: g1, userId: u2, timestampMs: day2 });
  assert.equal(statsU2Day2.totalMessages, 2);
  assert.equal(statsU2Day2.totalRank, 2);
  assert.equal(statsU2Day2.weeklyMessages, 2);
  assert.equal(statsU2Day2.dailyMessages, 1);
  assert.equal(statsU2Day2.dailyRank, 1);

  const lbAllG1 = store.getLeaderboardPage({ guildId: g1, mode: 'm', page: 1, pageSize: 10, timestampMs: day2 });
  assert.equal(lbAllG1.totalEntries, 2);
  assert.deepEqual(lbAllG1.entries, [
    { rank: 1, userId: u1, count: 3 },
    { rank: 2, userId: u2, count: 2 },
  ]);

  const lbDailyG1 = store.getLeaderboardPage({ guildId: g1, mode: 'dm', page: 1, pageSize: 10, timestampMs: day2 });
  assert.equal(lbDailyG1.totalEntries, 1);
  assert.deepEqual(lbDailyG1.entries, [{ rank: 1, userId: u2, count: 1 }]);

  const lbAllG2 = store.getLeaderboardPage({ guildId: g2, mode: 'm', page: 1, pageSize: 10, timestampMs: day2 });
  assert.equal(lbAllG2.totalEntries, 1);
  assert.deepEqual(lbAllG2.entries, [{ rank: 1, userId: u2, count: 1 }]);

  db.close();
});

test('statsStore rejects invalid Snowflakes, unknown modes, and SQLi-like arguments', () => {
  const db = openDatabase(':memory:');
  const store = createStatsStore(db);

  assert.throws(
    () => store.recordMessage({ guildId: "111'; DROP TABLE guild_user_totals;--", userId: '807611873313685504' }),
    /Invalid Snowflake/
  );
  assert.throws(
    () => store.getLeaderboardPage({ guildId: '111111111111111111', mode: 'invalid' }),
    /Invalid leaderboard mode/
  );

  db.close();
});
