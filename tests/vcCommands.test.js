import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createStatsStore } from '../src/db/statsStore.js';
import { createVcStore } from '../src/db/vcStore.js';
import { createVcCommand } from '../src/commands/vc.js';
import { createLeaderboardCommand } from '../src/commands/lb.js';
import { COLORS } from '../src/ui/theme.js';

function makeVoiceState({ guildId, userId, channelId, selfMute = false, selfDeaf = false, streaming = false, selfVideo = false }) {
  return {
    guild: { id: guildId },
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
    author: { id: '807611873313685504', bot: false },
    mentions: { users: new Map() },
    guild: { members: { fetch: async () => null } },
    reply: async (p) => {
      replies.push(p);
      return { id: 'reply-1' };
    },
    _replies: replies,
    ...overrides,
  };
}

test('vc command displays detailed Voice Activity Stats for self and vc <user>', async () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 8, 0, 0);
  const vcStore = createVcStore(db, { nowFn: () => now });
  const guildId = '111111111111111111';
  const u1 = '807611873313685504';
  const u2 = '1353329176920330310';

  // u1: 10m VC (4m muted, 1m deafened, 2m streaming)
  vcStore.handleVoiceStateUpdate(makeVoiceState({ guildId, userId: u1, channelId: null }), makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555' }));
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
  vcStore.handleVoiceStateUpdate(makeVoiceState({ guildId, userId: u1, channelId: '555555555555555555' }), makeVoiceState({ guildId, userId: u1, channelId: null }));

  // u2: 20m active still in VC
  vcStore.handleVoiceStateUpdate(makeVoiceState({ guildId, userId: u2, channelId: null }), makeVoiceState({ guildId, userId: u2, channelId: '666666666666666666' }));
  now += 20 * 60_000;

  const vcCmd = createVcCommand(vcStore);
  assert.equal(vcCmd.guildOnly, true);

  // Self vc
  const selfMsg = makeFakeMessage({ guildId, author: { id: u1, bot: false } });
  await vcCmd.execute({ message: selfMsg, args: [], prefix: ',' });
  const embed1 = selfMsg._replies[0].embeds[0].toJSON();
  assert.equal(embed1.color, COLORS.ROSE_PURPLE);
  assert.equal(embed1.title, 'Voice Activity Stats');
  assert.match(embed1.description, /Offline/);
  assert.match(embed1.description, /`ALL` \*\*All-Time VC\*\* - \*\*10m 0s\*\* · `#2`/);
  assert.match(embed1.description, /`MIC` \*\*Active Mic\*\* - \*\*6m 0s\*\* \(60%\)/);
  assert.match(embed1.description, /`MUTE` \*\*Muted Time\*\* - \*\*4m 0s\*\*/);
  assert.match(embed1.description, /`DEAF` \*\*Deafened Time\*\* - \*\*1m 0s\*\*/);
  assert.match(embed1.description, /`LIVE` \*\*Stream & Cam\*\* - \*\*3m 0s\*\* stream · \*\*1m 0s\*\* cam/);
  assert.match(embed1.description, /`SESS` \*\*Sessions\*\* - \*\*1\*\* total/);
  assert.deepEqual(selfMsg._replies[0].allowedMentions, { parse: [], repliedUser: false });

  // Target vc <@u2>
  const targetMsg = makeFakeMessage({
    guildId,
    author: { id: u1, bot: false },
    mentions: { users: new Map([[u2, { id: u2, bot: false }]]) },
  });
  await vcCmd.execute({ message: targetMsg, args: [`<@${u2}>`], prefix: ',' });
  const embed2 = targetMsg._replies[0].embeds[0].toJSON();
  assert.match(embed2.description, /Live in <#666666666666666666>/);
  assert.match(embed2.description, /`ALL` \*\*All-Time VC\*\* - \*\*20m 0s\*\* · `#1`/);

  db.close();
});

test('lb vc and lb dvc list ranked Rose Purple VC leaderboards with pagination buttons', async () => {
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

  // lb vc (all-time)
  const msgVc = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgVc, args: ['vc'], prefix: ',' });
  const vcReply = msgVc._replies[0];
  const vcEmbed = vcReply.embeds[0].toJSON();
  assert.equal(vcEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(vcEmbed.title, 'Voice Leaderboard');
  assert.match(vcEmbed.description, /`#01` <@100000000000000012> - \*\*12m 0s\*\*/);
  assert.match(vcEmbed.footer.text, /^Page 1\/2 \|/);
  assert.match(vcReply.components[0].toJSON().components[0].custom_id, /^lb-vc:first:/);

  // lb dvc (daily IST)
  const msgDvc = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgDvc, args: ['dvc'], prefix: ',' });
  const dvcReply = msgDvc._replies[0];
  const dvcEmbed = dvcReply.embeds[0].toJSON();
  assert.equal(dvcEmbed.title, 'Daily Voice Leaderboard');
  assert.match(dvcEmbed.description, /IST/);
  assert.match(dvcReply.components[0].toJSON().components[0].custom_id, /^lb-dvc:first:/);

  // Invalid subcommand displays all 4 options cleanly
  const msgHelp = makeFakeMessage({ guildId });
  await lbCmd.execute({ message: msgHelp, args: [], prefix: ',' });
  assert.match(msgHelp._replies[0].embeds[0].toJSON().description, /,lb vc/);
  assert.match(msgHelp._replies[0].embeds[0].toJSON().description, /,lb dvc/);

  db.close();
});
