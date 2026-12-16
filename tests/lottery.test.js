import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { openDatabase } from '../src/db/database.js';
import { createLotteryStore, formatOrdinal } from '../src/db/lotteryStore.js';
import { createCommandRegistry } from '../src/core/commandRegistry.js';
import { createDispatcher } from '../src/core/dispatcher.js';
import { createLotteryCommands } from '../src/commands/lottery.js';
import { createLotteryConfirmHandler } from '../src/interactions/lotteryConfirmHandler.js';
import { createPaginationHandler } from '../src/interactions/paginationHandler.js';
import { createStatsStore } from '../src/db/statsStore.js';
import { createVcStore } from '../src/db/vcStore.js';
import { createVcCommand } from '../src/commands/vc.js';
import { createLogger } from '../src/utils/logger.js';
import { COLORS } from '../src/ui/theme.js';

const GUILD_1 = '111111111111111111';
const GUILD_2 = '222222222222222222';
const LOT_CHANNEL = '333333333333333333';
const VC_CHANNEL = '999999999999999991';
const GOD_USER = '807611873313685504';
const EVENT_MOD = '444444444444444444';
const USER_1 = '555555555555555555';
const USER_2 = '666666666666666666';
const USER_3 = '777777777777777777';

function makePermSet(flags = []) {
  const set = new Set(flags);
  return {
    has(required) {
      const list = Array.isArray(required) ? required : [required];
      return list.every((flag) => set.has(flag));
    },
  };
}

test('formatOrdinal renders 1st/2nd/3rd/4th/11th/12th/13th/21st accurately', () => {
  assert.equal(formatOrdinal(1), '1st');
  assert.equal(formatOrdinal(2), '2nd');
  assert.equal(formatOrdinal(3), '3rd');
  assert.equal(formatOrdinal(4), '4th');
  assert.equal(formatOrdinal(6), '6th');
  assert.equal(formatOrdinal(11), '11th');
  assert.equal(formatOrdinal(12), '12th');
  assert.equal(formatOrdinal(13), '13th');
  assert.equal(formatOrdinal(21), '21st');
});

test('lotteryStore enforces single active lottery, sequential tickets, rollback, CSPRNG draw/reroll, and unique wins', () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 16, 0, 0);
  const store = createLotteryStore(db, { nowFn: () => now });

  const started = store.startLottery({ guildId: GUILD_1, channelId: LOT_CHANNEL, hostId: GOD_USER });
  assert.equal(started.ok, true);
  assert.equal(started.lottery.status, 'active');

  // Cannot start second simultaneous active lottery in the same guild
  const duplicateStart = store.startLottery({ guildId: GUILD_1, channelId: LOT_CHANNEL, hostId: GOD_USER });
  assert.equal(duplicateStart.ok, false);
  assert.equal(duplicateStart.reason, 'already_active');

  // Guild 2 isolated
  assert.equal(store.startLottery({ guildId: GUILD_2, channelId: LOT_CHANNEL, hostId: GOD_USER }).ok, true);

  // Claim sequential tickets (#1, #2, #3); duplicate claim returns alreadyClaimed
  const c1 = store.claimTicket({ guildId: GUILD_1, userId: USER_1 });
  assert.deepEqual({ ok: c1.ok, alreadyClaimed: c1.alreadyClaimed, ticketNumber: c1.ticket.ticketNumber }, {
    ok: true,
    alreadyClaimed: false,
    ticketNumber: 1,
  });
  const c1Dup = store.claimTicket({ guildId: GUILD_1, userId: USER_1 });
  assert.equal(c1Dup.alreadyClaimed, true);
  assert.equal(c1Dup.ticket.ticketNumber, 1);

  const c2 = store.claimTicket({ guildId: GUILD_1, userId: USER_2 });
  assert.equal(c2.ticket.ticketNumber, 2);

  // Failed delivery rollback removes pending ticket cleanly
  const c3 = store.claimTicket({ guildId: GUILD_1, userId: USER_3 });
  assert.equal(c3.ticket.ticketNumber, 3);
  store.rollbackPendingTicket({ lotteryId: started.lottery.id, userId: USER_3 });
  assert.equal(store.claimTicket({ guildId: GUILD_1, userId: USER_3 }).ok, true);

  // Reroll before drawing rejected; draw/reroll before vc set rejected cleanly
  assert.equal(store.drawPosition({ guildId: GUILD_1, position: 1 }).reason, 'vc_not_set');
  assert.equal(store.rerollPosition({ guildId: GUILD_1, position: 1 }).reason, 'vc_not_set');

  store.setRequiredVcChannel({ guildId: GUILD_1, channelId: VC_CHANNEL, actorId: GOD_USER });
  assert.equal(store.rerollPosition({ guildId: GUILD_1, position: 1 }).reason, 'not_drawn');

  // Draw position 1 -> unique winner; re-draw position 1 rejected
  const d1 = store.drawPosition({ guildId: GUILD_1, position: 1 });
  assert.equal(d1.ok, true);
  assert.equal(d1.winner.position, 1);
  assert.equal(store.drawPosition({ guildId: GUILD_1, position: 1 }).reason, 'already_drawn');

  // Draw position 2 & 3 -> distinct winners (same user never wins twice)
  const d2 = store.drawPosition({ guildId: GUILD_1, position: 2 });
  const d3 = store.drawPosition({ guildId: GUILD_1, position: 3 });
  assert.equal(new Set([d1.winner.userId, d2.winner.userId, d3.winner.userId]).size, 3);

  // Reroll position 2 when 0 unclaimed remain? Add USER 4 so reroll swaps cleanly!
  const USER_4 = '888888888888888888';
  store.claimTicket({ guildId: GUILD_1, userId: USER_4 });
  const r2 = store.rerollPosition({ guildId: GUILD_1, position: 2 });
  assert.equal(r2.ok, true);
  assert.equal(r2.previousWinner.userId, d2.winner.userId);
  assert.equal(r2.winner.userId, USER_4);

  const listRes = store.listWinners({ guildId: GUILD_1 });
  assert.deepEqual(listRes.winners.map((w) => w.position), [1, 2, 3]);

  // End lottery closes future claims
  assert.equal(store.endLottery({ guildId: GUILD_1 }).ok, true);
  assert.equal(store.claimTicket({ guildId: GUILD_1, userId: '999999999999999992' }).reason, 'no_active_lottery');

  db.close();
});

test('lottery commands enforce confirmation, DM + private thread fallback, draw/reroll UI, and list', async () => {
  const db = openDatabase(':memory:');
  const lotteryStore = createLotteryStore(db);
  const statsStore = createStatsStore(db);
  const vcStore = createVcStore(db);
  const logs = [];
  const logger = createLogger({ level: 'info', write: (l) => logs.push(JSON.parse(l)) });
  const pendingConfirms = new Map();
  const userDmsByTarget = new Map();

  const fakeClient = {
    users: {
      async fetch(uid) {
        if (uid === USER_2) {
          return {
            id: uid,
            async send() {
              const err = new Error('Cannot send messages to this user');
              err.code = 50007;
              throw err;
            },
          };
        }
        return {
          id: uid,
          async send(p) {
            const list = userDmsByTarget.get(uid) ?? [];
            list.push(p);
            userDmsByTarget.set(uid, list);
            return { id: `rem-${list.length}` };
          },
        };
      },
    },
  };

  const { commands, handleConfirm } = {
    commands: [
      ...createLotteryCommands({ lotteryStore, pendingConfirms, logger }),
      createVcCommand(vcStore, lotteryStore),
    ],
    handleConfirm: createLotteryConfirmHandler({
      lotteryStore,
      pendingConfirms,
      godIds: new Set([GOD_USER]),
      client: fakeClient,
      delayFn: async () => {},
      logger,
    }),
  };
  const registry = createCommandRegistry(commands);
  const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER]), registry, logger });

  const createdThreads = [];
  const dmSent = [];
  const lotChannel = {
    id: LOT_CHANNEL,
    guildId: GUILD_1,
    threads: {
      async create(opts) {
        const threadMsgs = [];
        const threadMembers = [];
        const th = {
          id: String(777777777777777700n + BigInt(createdThreads.length + 1)),
          opts,
          members: {
            async add(uid) {
              threadMembers.push(uid);
            },
          },
          async send(payload) {
            threadMsgs.push(payload);
            return { id: 'tm-1' };
          },
          _msgs: threadMsgs,
          _members: threadMembers,
        };
        createdThreads.push(th);
        return th;
      },
    },
  };

  const memberVoices = new Map([[USER_2, VC_CHANNEL]]);
  const memberMap = new Map([
    [
      USER_1,
      {
        id: USER_1,
        user: { id: USER_1, bot: false },
        displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${USER_1}/a1.png`,
        voice: { channelId: null },
      },
    ],
    [
      USER_2,
      {
        id: USER_2,
        user: { id: USER_2, bot: false },
        displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${USER_2}/a2.png`,
        voice: { channelId: VC_CHANNEL },
      },
    ],
  ]);

  const fakeGuild = {
    id: GUILD_1,
    name: 'Musafir Server',
    channels: {
      cache: new Map([
        [LOT_CHANNEL, { ...lotChannel, isVoiceBased: () => false, type: ChannelType.GuildText }],
        [VC_CHANNEL, { id: VC_CHANNEL, guildId: GUILD_1, type: ChannelType.GuildStageVoice, isVoiceBased: () => true }],
      ]),
      async fetch(cid) {
        return this.cache.get(cid) ?? null;
      },
    },
    members: {
      cache: memberMap,
      async fetch(uid) {
        return memberMap.get(uid) ?? null;
      },
    },
    voiceStates: {
      cache: new Map(
        [...memberVoices.entries()].map(([uid, cid]) => [uid, { id: uid, channelId: cid }])
      ),
    },
  };

  // Regular member cannot run ,start
  const regStartReplies = [];
  await dispatch({
    id: 'm1',
    content: ',start',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: USER_1, bot: false },
    member: { id: USER_1, permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => regStartReplies.push(p),
  });
  assert.match(regStartReplies[0].embeds[0].toJSON().title, /Access Denied/i);

  // Moderator runs ,start -> asks confirmation first
  const startPromptReplies = [];
  await dispatch({
    id: 'm2',
    content: ',start',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: EVENT_MOD, bot: false },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    webhookId: null,
    system: false,
    reply: async (p) => startPromptReplies.push(p),
  });
  const yesCustomId = startPromptReplies[0].components[0].toJSON().components[0].custom_id;
  assert.match(yesCustomId, /^lot:confirm:yes:/);

  // Non-owner clicking Yes denied ephemerally
  const hijackReplies = [];
  await handleConfirm({
    isButton: () => true,
    customId: yesCustomId,
    guildId: GUILD_1,
    user: { id: USER_1 },
    member: { id: USER_1, permissions: makePermSet([]) },
    reply: async (p) => hijackReplies.push(p),
  });
  assert.ok(hijackReplies[0].flags !== undefined);

  // Moderator clicks Yes -> lottery starts!
  const confirmStartUpdates = [];
  await handleConfirm({
    isButton: () => true,
    customId: yesCustomId,
    guildId: GUILD_1,
    user: { id: EVENT_MOD },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    update: async (p) => confirmStartUpdates.push(p),
  });
  assert.match(confirmStartUpdates[0].embeds[0].toJSON().title, /Lottery Started/i);
  assert.deepEqual(confirmStartUpdates[0].components, []);

  // USER_1 claims with open DM -> sent via DM + ✅ reaction on message (no thread!)
  const user1Reactions = [];
  await dispatch({
    id: 'm3',
    content: ',claim',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: {
      id: USER_1,
      bot: false,
      username: 'UserOne',
      async send(p) {
        dmSent.push({ userId: USER_1, payload: p });
        return { id: 'dm-1' };
      },
    },
    member: memberMap.get(USER_1),
    webhookId: null,
    system: false,
    async react(emoji) {
      user1Reactions.push(emoji);
    },
    reply: async () => {},
  });
  assert.equal(dmSent.length, 1);
  assert.match(dmSent[0].payload.content, /Ticket ID: #1/);
  assert.match(dmSent[0].payload.content, /Username: UserOne/);
  assert.match(dmSent[0].payload.content, /Claimed: /);
  assert.equal(dmSent[0].payload.files.length, 1);
  assert.deepEqual(user1Reactions, ['✅']);
  assert.equal(createdThreads.length, 0);

  // USER_2 claims with CLOSED DM -> creates private thread (invitable: false) under lottery channel + ✅
  const user2Reactions = [];
  await dispatch({
    id: 'm4',
    content: ',claim',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: {
      id: USER_2,
      bot: false,
      username: 'UserTwo',
      async send() {
        const err = new Error('Cannot send messages to this user');
        err.code = 50007;
        throw err;
      },
    },
    member: memberMap.get(USER_2),
    webhookId: null,
    system: false,
    async react(emoji) {
      user2Reactions.push(emoji);
    },
    reply: async () => {},
  });
  assert.equal(createdThreads.length, 1);
  assert.equal(createdThreads[0].opts.type, ChannelType.PrivateThread);
  assert.equal(createdThreads[0].opts.invitable, false);
  assert.deepEqual(createdThreads[0]._members, [USER_2]);
  assert.match(createdThreads[0]._msgs[0].content, /Ticket ID: #2/);
  assert.equal(createdThreads[0]._msgs[0].files.length, 1);
  assert.deepEqual(user2Reactions, ['✅']);

  // draw 1 BEFORE vc set MUST fail closed
  const preVcDrawReplies = [];
  await dispatch({
    id: 'm4b',
    content: ',draw 1',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: EVENT_MOD, bot: false },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    webhookId: null,
    system: false,
    reply: async (p) => preVcDrawReplies.push(p),
  });
  assert.equal(preVcDrawReplies[0].embeds[0].toJSON().color, COLORS.ROSE_ERROR);
  assert.match(preVcDrawReplies[0].embeds[0].toJSON().title, /Channel Not Set/i);

  // Regular user denied ,vc set; non-voice channel rejected; moderator sets VC/Stage cleanly
  const badVcPermReplies = [];
  await dispatch({
    id: 'm4c',
    content: `,vc set <#${VC_CHANNEL}>`,
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: USER_1, bot: false },
    member: { id: USER_1, permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => badVcPermReplies.push(p),
  });
  assert.match(badVcPermReplies[0].embeds[0].toJSON().title, /Access Denied/i);

  const nonVoiceVcReplies = [];
  await dispatch({
    id: 'm4c2',
    content: `vc set <#${LOT_CHANNEL}>`,
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: GOD_USER, bot: false },
    member: { id: GOD_USER, permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => nonVoiceVcReplies.push(p),
  });
  assert.equal(nonVoiceVcReplies[0].embeds[0].toJSON().color, COLORS.ROSE_ERROR);
  assert.match(nonVoiceVcReplies[0].embeds[0].toJSON().title, /Voice \/ Stage Channel Required/i);

  const vcSetReplies = [];
  await dispatch({
    id: 'm4d',
    content: `,vc set <#${VC_CHANNEL}>`,
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: EVENT_MOD, bot: false },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    webhookId: null,
    system: false,
    reply: async (p) => vcSetReplies.push(p),
  });
  assert.match(vcSetReplies[0].embeds[0].toJSON().title, /Lottery VC Channel Set/i);

  // reminder asks confirmation -> Yes sends DM reminder to claimed users (handles closed DMs cleanly)
  const remPromptReplies = [];
  await dispatch({
    id: 'm4e',
    content: ',reminder',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: EVENT_MOD, bot: false },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    webhookId: null,
    system: false,
    reply: async (p) => remPromptReplies.push(p),
  });
  const remYesId = remPromptReplies[0].components[0].toJSON().components[0].custom_id;
  assert.match(remYesId, /^lot:confirm:yes:/);

  const remSummaryUpdates = [];
  await handleConfirm({
    isButton: () => true,
    customId: remYesId,
    guildId: GUILD_1,
    user: { id: EVENT_MOD },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    guild: fakeGuild,
    update: async (p) => remSummaryUpdates.push(p),
  });
  assert.equal((userDmsByTarget.get(USER_1) ?? []).length, 1);
  assert.match(userDmsByTarget.get(USER_1)[0].content, /Lottery Reminder/);
  assert.match(remSummaryUpdates[0].embeds[0].toJSON().description, /Delivered: \*\*1\*\*/);
  assert.match(remSummaryUpdates[0].embeds[0].toJSON().description, /Closed \/ Failed DMs: \*\*1\*\*/);

  // Host draws position 1 -> renders Place Winner embed with VC status, thumbnail, inline fields, NO big image
  const drawReplies = [];
  await dispatch({
    id: 'm5',
    content: 'draw 1',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: GOD_USER, bot: false },
    member: { id: GOD_USER, permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => drawReplies.push(p),
  });
  const drawEmbed = drawReplies[0].embeds[0].toJSON();
  assert.equal(drawEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(drawEmbed.title, '1st Place Winner');
  assert.equal(drawEmbed.fields.length, 3);
  assert.equal(drawEmbed.image, undefined);
  assert.ok(drawEmbed.thumbnail.url.startsWith('https://cdn.discordapp.com/avatars/'));

  // Host rerolls position 1 -> renders 1st Place Rerolled embed with Previous Winner, New Winner, Position
  const rerollReplies = [];
  await dispatch({
    id: 'm6',
    content: ',reroll 1',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: EVENT_MOD, bot: false },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    webhookId: null,
    system: false,
    reply: async (p) => rerollReplies.push(p),
  });
  const rerollEmbed = rerollReplies[0].embeds[0].toJSON();
  assert.equal(rerollEmbed.title, '1st Place Rerolled');
  assert.equal(rerollEmbed.image, undefined);
  assert.match(rerollEmbed.fields[0].name, /Previous Winner/);
  assert.match(rerollEmbed.fields[1].name, /New Winner/);

  const combinedDescriptions = `${drawEmbed.description}\n${rerollEmbed.description}`;
  assert.ok(
    combinedDescriptions.includes(`<@${USER_2}> is in <#${VC_CHANNEL}>`),
    'Expected connected winner to report in configured VC/Stage channel'
  );
  assert.ok(
    combinedDescriptions.includes(`<@${USER_1}> is not in VC / Stage`),
    'Expected disconnected winner to report not in VC / Stage'
  );

  // Member runs ,list -> lists winners sorted by position
  const listReplies = [];
  await dispatch({
    id: 'm7',
    content: ',list',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: USER_1, bot: false },
    member: { id: USER_1, permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => listReplies.push(p),
  });
  const listEmbed = listReplies[0].embeds[0].toJSON();
  assert.equal(listEmbed.color, COLORS.ROSE_PURPLE);
  assert.match(listEmbed.title, /Lottery Winners/);
  assert.match(listEmbed.description, /1st Place/);

  // Pagination handler smoke check on lot-list namespace
  const pager = createPaginationHandler({ statsStore, lotteryStore, logger });
  assert.equal(typeof pager, 'function');

  // Moderator runs ,end -> asks confirmation -> clicks Yes -> ends lottery
  const endReplies = [];
  await dispatch({
    id: 'm8',
    content: 'end',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: lotChannel,
    author: { id: GOD_USER, bot: false },
    member: { id: GOD_USER, permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => endReplies.push(p),
  });
  const endYesId = endReplies[0].components[0].toJSON().components[0].custom_id;
  const confirmEndUpdates = [];
  await handleConfirm({
    isButton: () => true,
    customId: endYesId,
    guildId: GUILD_1,
    user: { id: GOD_USER },
    member: { id: GOD_USER, permissions: makePermSet([]) },
    update: async (p) => confirmEndUpdates.push(p),
  });
  assert.match(confirmEndUpdates[0].embeds[0].toJSON().title, /Lottery Ended/i);

  db.close();
});
