import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createStatsStore } from '../src/db/statsStore.js';
import { createVcStore } from '../src/db/vcStore.js';
import { createVcCommand } from '../src/commands/vc.js';
import { createLeaderboardCommand } from '../src/commands/lb.js';
import { COLORS } from '../src/ui/theme.js';

function makeVoiceState({
  guildId,
  userId,
  channelId,
  afkChannelId = '777777777777777777',
  selfMute = false,
  selfDeaf = false,
  streaming = false,
  selfVideo = false,
}) {
  return {
    guild: { id: guildId, afkChannelId },
    id: userId,
    channelId,
    selfMute,
    serverMute: false,
    selfDeaf,
    serverDeaf: false,
    streaming,
    selfVideo,
    member: { id: userId, user: { id: userId, bot: false } },
  };
}

function makeFakeMessage(overrides = {}) {
  const replies = [];
  return {
    id: '9001',
    guildId: '111111111111111111',
    author: {
      id: '807611873313685504',
      bot: false,
      username: 'owner',
      globalName: 'Zeeshu',
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/807611873313685504/abc.png',
    },
    member: {
      id: '807611873313685504',
      displayName: 'Zeeshu',
      displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/807611873313685504/abc.png',
    },
    mentions: { users: new Map() },
    guild: {
      members: {
        cache: new Map(),
        fetch: async () => null,
      },
    },
    reply: async (p) => {
      replies.push(p);
      return { id: 'reply-1' };
    },
    _replies: replies,
    ...overrides,
  };
}

test('vc command renders All Time, Daily, and Weekly breakdowns matching context in Rose Purple', async () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 8, 0, 0);
  const vcStore = createVcStore(db, { nowFn: () => now });
  const guildId = '111111111111111111';
  const u1 = '807611873313685504';
  const u2 = '1353329176920330310';

  // u1: 6m unmuted, 3m muted, 1m muted+deafened, 2m AFK => 12m total (6m unmuted, 4m muted, 1m deafened, 2m AFK)
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ guildId, userId: u1, channelId: null }),
    makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555' })
  );
  now += 6 * 60_000;
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555' }),
    makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555', selfMute: true, streaming: true })
  );
  now += 3 * 60_000;
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555', selfMute: true, streaming: true }),
    makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555', selfMute: true, selfDeaf: true, selfVideo: true })
  );
  now += 1 * 60_000;
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555', selfMute: true, selfDeaf: true }),
    makeVoiceState({ guildId, userId: u1, channelId: '777777777777777777', selfMute: true, selfDeaf: true })
  );
  now += 2 * 60_000;
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ guildId, userId: u1, channelId: '777777777777777777' }),
    makeVoiceState({ guildId, userId: u1, channelId: null })
  );

  // u2: 20m active in VC
  vcStore.handleVoiceStateUpdate(
    makeVoiceState({ guildId, userId: u2, channelId: null }),
    makeVoiceState({ guildId, userId: u2, channelId: '666666666666666666' })
  );
  now += 20 * 60_000;

  const vcCmd = createVcCommand(vcStore);
  assert.equal(vcCmd.guildOnly, true);

  // Self vc
  const selfMsg = makeFakeMessage({ guildId, author: { id: u1, bot: false, username: 'Zeeshu' } });
  await vcCmd.execute({ message: selfMsg, args: [], prefix: ',' });
  const embed1 = selfMsg._replies[0].embeds[0].toJSON();
  assert.equal(embed1.color, COLORS.ROSE_PURPLE);
  assert.equal(embed1.author.name, "Zeeshu's Voice Stats");
  assert.match(embed1.description, /spent a total of \*\*0h 12m 0s\*\* in voice channels!/);
  assert.match(embed1.description, /\*\*All Time Breakdown:\*\*/);
  assert.match(embed1.description, /\*\*Daily Breakdown:\*\*/);
  assert.match(embed1.description, /\*\*Weekly Breakdown:\*\*/);
  assert.match(embed1.description, /Unmuted: \*\*0h 6m 0s\*\*/);
  assert.match(embed1.description, /Muted: \*\*0h 4m 0s\*\*/);
  assert.match(embed1.description, /Deafened: \*\*0h 1m 0s\*\*/);
  assert.match(embed1.description, /AFK: \*\*0h 2m 0s\*\*/);
  assert.match(embed1.footer.text, /Voice states are being updated in real time/);
  assert.doesNotMatch(JSON.stringify(embed1), /Falcon/i);
  assert.deepEqual(selfMsg._replies[0].allowedMentions, { parse: [], repliedUser: false });

  // Target vc <@u2>
  const targetMsg = makeFakeMessage({
    guildId,
    author: { id: u1, bot: false, username: 'Zeeshu' },
    mentions: {
      users: new Map([[u2, { id: u2, bot: false, username: 'friend', globalName: 'FriendUser' }]]),
    },
  });
  await vcCmd.execute({ message: targetMsg, args: [`<@${u2}>`], prefix: ',' });
  const embed2 = targetMsg._replies[0].embeds[0].toJSON();
  assert.equal(embed2.author.name, "FriendUser's Voice Stats");
  assert.match(embed2.description, /spent a total of \*\*0h 20m 0s\*\* in voice channels!/);

  db.close();
});

test('lb vc / lb dvc render ranked Voice Leaderboards in Rose Purple matching reference context', async () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 18, 25, 0); // 23:55 IST
  const statsStore = createStatsStore(db, { nowFn: () => now });
  const vcStore = createVcStore(db, { nowFn: () => now });
  const guildId = '111111111111111111';

  for (let i = 1; i <= 12; i++) {
    const uid = String(100000000000000000n + BigInt(i));
    vcStore.handleVoiceStateUpdate(
      makeVoiceState({ guildId, userId: uid, channelId: null }),
      makeVoiceState({ guildId, userId: uid, channelId: '555555555555555555' })
    );
    now += i * 60_000;
    vcStore.handleVoiceStateUpdate(
      makeVoiceState({ guildId, userId: uid, channelId: '555555555555555555' }),
      makeVoiceState({ guildId, userId: uid, channelId: null })
    );
  }

  const lbCmd = createLeaderboardCommand({ statsStore, vcStore });

  // lb vc (all-time) & lb voice alias
  const msgVc = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgVc, args: ['vc'], prefix: ',' });
  const vcReply = msgVc._replies[0];
  const vcEmbed = vcReply.embeds[0].toJSON();
  assert.equal(vcEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(vcEmbed.title, 'Voice Leaderboard');
  assert.match(vcEmbed.description, /Voice state is being updated in real-time!/);
  assert.match(vcEmbed.description, /🥇 \| <@100000000000000012> - \*\*0h, 12m, 0s\*\* in the vc/);
  assert.match(vcEmbed.description, /4 • \| <@100000000000000009> - \*\*0h, 9m, 0s\*\* in the vc/);
  assert.match(vcEmbed.footer.text, /^Page 1\/2 \|/);
  assert.match(vcReply.components[0].toJSON().components[0].custom_id, /^lb-vc:first:/);

  // lb dvc (daily IST) & lb dailyvoice alias
  const msgDvc = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgDvc, args: ['dvc'], prefix: ',' });
  const dvcReply = msgDvc._replies[0];
  const dvcEmbed = dvcReply.embeds[0].toJSON();
  assert.equal(dvcEmbed.title, 'Daily Voice Leaderboard');
  assert.match(dvcEmbed.description, /Voice state is being updated in real-time!/);
  assert.match(dvcEmbed.description, /in the vc/);
  assert.match(dvcReply.components[0].toJSON().components[0].custom_id, /^lb-dvc:first:/);

  const msgAlias = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgAlias, args: ['dailyvoice'], prefix: ',' });
  assert.equal(msgAlias._replies[0].embeds[0].toJSON().title, 'Daily Voice Leaderboard');

  db.close();
});
