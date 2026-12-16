import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createVcStore, splitIntervalByIstDay } from '../src/db/vcStore.js';

const GUILD_A = '111111111111111111';
const GUILD_B = '222222222222222222';
const USER_1 = '807611873313685504';
const USER_2 = '1353329176920330310';
const CH_1 = '333333333333333333';
const CH_2 = '444444444444444444';

function makeVoiceState({
  guildId = GUILD_A,
  userId = USER_1,
  bot = false,
  channelId = CH_1,
  selfMute = false,
  serverMute = false,
  selfDeaf = false,
  serverDeaf = false,
  streaming = false,
  selfVideo = false,
} = {}) {
  return {
    guild: { id: guildId },
    id: userId,
    channelId,
    selfMute,
    serverMute,
    selfDeaf,
    serverDeaf,
    streaming,
    selfVideo,
    member: { id: userId, user: { id: userId, bot } },
  };
}

test('splitIntervalByIstDay divides intervals cleanly across 18:30Z IST midnight boundary', () => {
  const startMs = Date.UTC(2026, 11, 16, 18, 20, 0); // 23:50 IST on 2026-12-16
  const endMs = Date.UTC(2026, 11, 16, 18, 45, 0);   // 00:15 IST on 2026-12-17
  const chunks = splitIntervalByIstDay(startMs, endMs);

  assert.deepEqual(chunks, [
    { dayKey: '2026-12-16', durationMs: 10 * 60_000 },
    { dayKey: '2026-12-17', durationMs: 15 * 60_000 },
  ]);
});

test('vcStore tracks VC, mute, deafen, stream, video, sessions, live queries, and bots', () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 18, 20, 0); // 23:50 IST
  const vcStore = createVcStore(db, { nowFn: () => now });

  // Bot voice state must be ignored completely
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ userId: '999999999999999999', bot: true, channelId: null }),
    makeVoiceState({ userId: '999999999999999999', bot: true, channelId: CH_1 })
  );
  assert.equal(vcStore.getUserVcStats({ guildId: GUILD_A, userId: '999999999999999999' }).hasRecord, false);

  // USER_1 joins CH_1 unmuted for 5m
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ userId: USER_1, channelId: null }),
    makeVoiceState({ userId: USER_1, channelId: CH_1 })
  );

  // +5m -> toggles selfMute + streaming for 10m (crossing 23:55 -> 00:05 IST!)
  now += 5 * 60_000;
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ userId: USER_1, channelId: CH_1 }),
    makeVoiceState({ userId: USER_1, channelId: CH_1, selfMute: true, streaming: true })
  );

  // +10m -> moves to CH_2, enables serverDeaf + selfVideo, stops streaming for 5m (no duplicate session count!)
  now += 10 * 60_000;
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ userId: USER_1, channelId: CH_1, selfMute: true, streaming: true }),
    makeVoiceState({ userId: USER_1, channelId: CH_2, selfMute: true, serverDeaf: true, selfVideo: true })
  );

  // +5m -> query LIVE stats while still connected in CH_2
  now += 5 * 60_000;
  const liveStats = vcStore.getUserVcStats({ guildId: GUILD_A, userId: USER_1 });
  assert.equal(liveStats.isActive, true);
  assert.equal(liveStats.activeChannelId, CH_2);
  assert.equal(liveStats.total.vcMs, 20 * 60_000);
  assert.equal(liveStats.total.muteMs, 15 * 60_000);
  assert.equal(liveStats.total.deafMs, 5 * 60_000);
  assert.equal(liveStats.total.streamMs, 10 * 60_000);
  assert.equal(liveStats.total.videoMs, 5 * 60_000);
  assert.equal(liveStats.total.sessions, 1);

  // Daily breakdown at 00:10 IST on 2026-12-17: 10m of the 20m occurred on 2026-12-17!
  assert.equal(liveStats.dayKey, '2026-12-17');
  assert.equal(liveStats.daily.vcMs, 10 * 60_000);
  assert.equal(liveStats.daily.muteMs, 10 * 60_000);
  assert.equal(liveStats.daily.deafMs, 5 * 60_000);

  // Leave after 2 more minutes -> USER_2 joins after in Guild B -> tenant isolation check
  now += 2 * 60_000;
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ userId: USER_1, channelId: CH_2, selfMute: true, serverDeaf: true, selfVideo: true }),
    makeVoiceState({ userId: USER_1, channelId: null })
  );
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ guildId: GUILD_B, userId: USER_2, channelId: null }),
    makeVoiceState({ guildId: GUILD_B, userId: USER_2, channelId: CH_1 })
  );
  now += 30 * 60_000;

  const guildALb = vcStore.getLeaderboardPage({ guildId: GUILD_A, mode: 'vc', page: 1, pageSize: 10 });
  assert.equal(guildALb.entries.length, 1);
  assert.equal(guildALb.entries[0].userId, USER_1);
  assert.equal(guildALb.entries[0].count, 22 * 60_000);

  const guildBDaily = vcStore.getLeaderboardPage({ guildId: GUILD_B, mode: 'dvc', page: 1, pageSize: 10 });
  assert.equal(guildBDaily.entries.length, 1);
  assert.equal(guildBDaily.entries[0].userId, USER_2);
  assert.equal(guildBDaily.entries[0].count, 30 * 60_000);

  db.close();
});

test('vcStore rejects invalid Snowflakes/modes and prevents phantom crash accrual on startup reconcile', () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 10, 0, 0);
  const vcStore = createVcStore(db, { nowFn: () => now });

  assert.throws(() => vcStore.getUserVcStats({ guildId: '1 OR 1=1', userId: USER_1 }), /Invalid Snowflake/);
  assert.throws(() => vcStore.getLeaderboardPage({ guildId: GUILD_A, mode: 'invalid' }), /Invalid voice leaderboard mode/);

  // Simulate session started before unexpected process kill
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ userId: USER_1, channelId: null }),
    makeVoiceState({ userId: USER_1, channelId: CH_1 })
  );

  // Bot restarts 5 hours later without clean shutdown; reconcile discards orphan downtime
  now += 5 * 3600_000;
  vcStore.reconcileReadyGuilds([
    {
      id: GUILD_A,
      voiceStates: { cache: new Map([[USER_1, makeVoiceState({ userId: USER_1, channelId: CH_1 })]]) },
    },
  ]);

  now += 60_000; // 1 legitimate minute since bot came back online
  const stats = vcStore.getUserVcStats({ guildId: GUILD_A, userId: USER_1 });
  assert.equal(stats.total.vcMs, 60_000);

  vcStore.flushAllActive({ closeSessions: true });
  now += 3600_000; // Offline after shutdown -> no additional time added
  assert.equal(vcStore.getUserVcStats({ guildId: GUILD_A, userId: USER_1 }).total.vcMs, 60_000);

  db.close();
});
