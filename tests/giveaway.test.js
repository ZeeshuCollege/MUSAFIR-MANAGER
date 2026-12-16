import test from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle, PermissionFlagsBits } from 'discord.js';
import { openDatabase } from '../src/db/database.js';
import { createGiveawayStore, drawCsprngWinners } from '../src/db/giveawayStore.js';
import { parseDurationMs } from '../src/utils/duration.js';
import { createCommandRegistry } from '../src/core/commandRegistry.js';
import { createDispatcher } from '../src/core/dispatcher.js';
import { createGiveawayCommands } from '../src/commands/giveaway.js';
import { createGiveawayReactionHandler } from '../src/events/giveawayReactionHandler.js';
import { createGiveawayScheduler } from '../src/services/giveawayScheduler.js';
import { createLogger } from '../src/utils/logger.js';
import { COLORS } from '../src/ui/theme.js';

const GUILD_1 = '111111111111111111';
const GUILD_2 = '222222222222222222';
const CHANNEL_1 = '333333333333333333';
const GOD_USER = '807611873313685504';
const EVENT_MOD = '444444444444444444';
const MEMBER_A = '555555555555555555';
const MEMBER_B = '666666666666666666';
const MEMBER_C = '777777777777777777';

function makePermSet(flags = []) {
  const set = new Set(flags);
  return {
    has(required) {
      const list = Array.isArray(required) ? required : [required];
      return list.every((flag) => set.has(flag));
    },
  };
}

test('parseDurationMs parses 1s/1m/1h/1d/1h30m cleanly and rejects invalid/out-of-bounds/ReDoS strings', () => {
  assert.equal(parseDurationMs('1s'), 1000);
  assert.equal(parseDurationMs('45s'), 45_000);
  assert.equal(parseDurationMs('1m'), 60_000);
  assert.equal(parseDurationMs('1h'), 3600_000);
  assert.equal(parseDurationMs('1d'), 86_400_000);
  assert.equal(parseDurationMs('1h30m'), 5400_000);
  assert.equal(parseDurationMs('1w'), 7 * 86_400_000);

  assert.equal(parseDurationMs('0s'), null);
  assert.equal(parseDurationMs('-5s'), null);
  assert.equal(parseDurationMs('999d'), null); // > 30d limit
  assert.equal(parseDurationMs('abc'), null);
  assert.equal(parseDurationMs('1s1s'.repeat(20)), null);
});

test('giveawayStore enforces duplicate entry defense, expiry, atomic finalize, and CSPRNG rerolls', () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const store = createGiveawayStore(db, { nowFn: () => now });

  // CSPRNG draw bounds check
  assert.deepEqual(drawCsprngWinners([], 3), []);
  const drawn = drawCsprngWinners([MEMBER_A, MEMBER_B, MEMBER_C], 2);
  assert.equal(drawn.length, 2);
  assert.equal(new Set(drawn).size, 2);

  const gw = store.createGiveaway({
    id: '11111111-1111-4111-8111-111111111111',
    guildId: GUILD_1,
    channelId: CHANNEL_1,
    messageId: '999999999999999991',
    hostId: GOD_USER,
    prize: 'Nitro Classic',
    winnerCount: 1,
    endsAtMs: now + 60_000,
    bannerUrl: 'https://evil.example/payload.png', // must be ignored safely
  });
  assert.equal(gw.status, 'active');
  assert.equal(gw.bannerUrl, null);

  // Entry succeeds once, duplicate blocked cleanly, cross-guild blocked
  assert.deepEqual(store.addEntry({ giveawayId: gw.id, guildId: GUILD_1, userId: MEMBER_A }), {
    ok: true,
    added: true,
    entryCount: 1,
  });
  assert.deepEqual(store.addEntry({ giveawayId: gw.id, guildId: GUILD_1, userId: MEMBER_A }), {
    ok: true,
    added: false,
    entryCount: 1,
  });
  assert.deepEqual(store.addEntry({ giveawayId: gw.id, guildId: GUILD_2, userId: MEMBER_B }), {
    ok: false,
    reason: 'not_found',
  });
  store.addEntry({ giveawayId: gw.id, guildId: GUILD_1, userId: MEMBER_B });

  // Un-reacting removes entry while active
  store.addEntry({ giveawayId: gw.id, guildId: GUILD_1, userId: MEMBER_C });
  assert.deepEqual(store.removeEntry({ giveawayId: gw.id, guildId: GUILD_1, userId: MEMBER_C }), {
    ok: true,
    removed: true,
    entryCount: 2,
  });

  // Reroll rejected while still active (flow-security F1/F5)
  const prematureReroll = store.rerollGiveaway({ guildId: GUILD_1, messageId: gw.messageId });
  assert.equal(prematureReroll.ok, false);
  assert.equal(prematureReroll.reason, 'still_active');

  // Late entry and post-expiry un-react rejected once endsAtMs reached
  now += 60_000;
  assert.equal(store.addEntry({ giveawayId: gw.id, guildId: GUILD_1, userId: MEMBER_C }).reason, 'ended');
  assert.equal(store.removeEntry({ giveawayId: gw.id, guildId: GUILD_1, userId: MEMBER_B }).reason, 'ended');

  // Atomic finalize wins once; concurrent second finalize gets already_ended (TOCTOU safe)
  const firstEnd = store.finalizeGiveaway(gw.id);
  assert.equal(firstEnd.ok, true);
  assert.equal(firstEnd.winners.length, 1);
  assert.ok([MEMBER_A, MEMBER_B].includes(firstEnd.winners[0]));
  assert.equal(store.finalizeGiveaway(gw.id).reason, 'already_ended');

  // Reroll chooses non-previous winner when eligible alternative exists
  const reroll = store.rerollGiveaway({ guildId: GUILD_1, messageId: gw.messageId });
  assert.equal(reroll.ok, true);
  assert.equal(reroll.winners.length, 1);
  assert.notEqual(reroll.winners[0], firstEnd.winners[0]);

  db.close();
});

test('gstart and greroll enforce authz, duration/winner bounds, reply-ping requirement, and safe mentions', async () => {
  const db = openDatabase(':memory:');
  let now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const store = createGiveawayStore(db, { nowFn: () => now });
  const logs = [];
  const logger = createLogger({ level: 'info', write: (l) => logs.push(JSON.parse(l)) });

  let sentCounter = 0;
  const channelMessages = new Map();
  const channelSent = [];
  const makeChannel = (id = CHANNEL_1) => ({
    id,
    guildId: GUILD_1,
    async send(payload) {
      sentCounter += 1;
      const msgId = `88888888888888880${sentCounter}`;
      const record = { id: msgId, channelId: id, guildId: GUILD_1, payload, edits: [], replies: [], reactionsAdded: [] };
      record.react = async (emoji) => {
        record.reactionsAdded.push(emoji);
        return { emoji };
      };
      record.edit = async (p) => {
        record.edits.push(p);
        return record;
      };
      record.reply = async (p) => {
        record.replies.push(p);
        return { id: `rep-${sentCounter}` };
      };
      channelMessages.set(msgId, record);
      channelSent.push(record);
      return record;
    },
    messages: {
      async fetch(idToFetch) {
        return channelMessages.get(idToFetch) ?? null;
      },
    },
  });

  const ch = makeChannel(CHANNEL_1);
  const scheduler = createGiveawayScheduler({
    giveawayStore: store,
    client: {
      channels: {
        cache: new Map([[CHANNEL_1, ch]]),
        async fetch(idToFetch) {
          return idToFetch === CHANNEL_1 ? ch : null;
        },
      },
    },
    logger,
    nowFn: () => now,
  });

  const registry = createCommandRegistry(
    createGiveawayCommands({ giveawayStore: store, logger, nowFn: () => now })
  );
  const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER]), registry, logger });

  const serverBannerUrl = `https://cdn.discordapp.com/banners/${GUILD_1}/banner123.png?size=1024`;
  const fakeGuild = {
    id: GUILD_1,
    bannerURL: () => serverBannerUrl,
  };

  // Regular user without ManageGuild/ManageEvents denied
  const regReplies = [];
  await dispatch({
    id: 'm1',
    content: ',gstart 10s 1 Discord Nitro',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: ch,
    author: { id: MEMBER_A, bot: false },
    member: { id: MEMBER_A, permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => regReplies.push(p),
  });
  assert.match(regReplies[0].embeds[0].toJSON().title, /Access Denied/i);

  // Moderator with ManageEvents starts giveaway cleanly with @everyone text neutralized in prize
  const modReplies = [];
  await dispatch({
    id: 'm2',
    content: ',gstart 10s 1 @everyone Nitro Prize',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: ch,
    author: { id: EVENT_MOD, bot: false },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    webhookId: null,
    system: false,
    reply: async (p) => modReplies.push(p),
  });
  assert.equal(channelSent.length, 1);
  const gwMsg = channelSent[0];
  const gwEmbed = gwMsg.payload.embeds[0].toJSON();
  assert.equal(gwMsg.payload.content, '🎉 **New Giveaway** 🎉');
  assert.equal(gwEmbed.color, COLORS.ROSE_PURPLE);
  assert.match(gwEmbed.title, /^🎁 .*Nitro Prize 🎁$/);
  assert.match(gwEmbed.description, /• Winners: 1/);
  assert.match(gwEmbed.description, /• Ends: <t:\d+:R> \(<t:\d+:f>\)/);
  assert.match(gwEmbed.description, new RegExp(`• Hosted by: <@${EVENT_MOD}>`));
  assert.match(gwEmbed.description, /• React with 🎁 to participate!/);
  assert.equal(gwEmbed.image.url, serverBannerUrl);
  assert.equal(gwEmbed.footer.text, 'Ends at');
  assert.ok(gwEmbed.timestamp);
  assert.deepEqual(gwMsg.payload.allowedMentions, { parse: [], repliedUser: false });
  assert.deepEqual(gwMsg.payload.components, []);
  assert.deepEqual(gwMsg.reactionsAdded, ['🎁']);

  // Member joins & leaves via 🎁 reaction (bots & wrong emojis ignored; partial reaction supported)
  const reactions = createGiveawayReactionHandler({ giveawayStore: store, logger });
  await reactions.onReactionAdd(
    { partial: false, emoji: { name: '🎁', id: null }, message: { id: gwMsg.id, guildId: GUILD_1 } },
    { id: '999999999999999999', bot: true }
  );
  await reactions.onReactionAdd(
    { partial: false, emoji: { name: '🔥', id: null }, message: { id: gwMsg.id, guildId: GUILD_1 } },
    { id: MEMBER_A, bot: false }
  );
  await reactions.onReactionAdd(
    { partial: false, emoji: { name: '🎁', id: null }, message: { id: gwMsg.id, guildId: GUILD_1 } },
    { id: MEMBER_A, bot: false }
  );
  await reactions.onReactionRemove(
    { partial: false, emoji: { name: '🎁', id: null }, message: { id: gwMsg.id, guildId: GUILD_1 } },
    { id: MEMBER_A, bot: false }
  );
  await reactions.onReactionAdd(
    { partial: true, emoji: { name: '🎁', id: null }, message: { id: gwMsg.id, guildId: GUILD_1 } },
    { id: MEMBER_B, bot: false }
  );
  const trackedAfterReact = store.getGiveawayByMessage({ guildId: GUILD_1, messageId: gwMsg.id });
  assert.equal(trackedAfterReact.entryCount, 1);

  // greroll WITHOUT reply ping -> bot asks user to reply ping a giveaway
  const noReplyPrompts = [];
  await dispatch({
    id: 'm3',
    content: 'greroll',
    guildId: GUILD_1,
    guild: fakeGuild,
    channel: ch,
    author: { id: GOD_USER, bot: false },
    member: { id: GOD_USER, permissions: makePermSet([]) },
    reference: null,
    webhookId: null,
    system: false,
    reply: async (p) => noReplyPrompts.push(p),
  });
  assert.match(noReplyPrompts[0].embeds[0].toJSON().description, /reply.*giveaway/i);

  // Advance clock & run scheduler tick -> giveaway ends & announces winner safely with Giveaway Link button
  now += 15_000;
  await scheduler.tick();
  assert.equal(gwMsg.edits.length >= 1, true);
  assert.deepEqual(gwMsg.edits.at(-1).components, []);
  const endedEmbed = gwMsg.edits.at(-1).embeds[0].toJSON();
  assert.equal(gwMsg.edits.at(-1).content, '🎉 **Giveaway Ended** 🎉');
  assert.equal(endedEmbed.footer.text, 'Ended at');
  assert.equal(endedEmbed.image.url, serverBannerUrl);
  assert.equal(gwMsg.replies.length, 1);
  assert.match(
    gwMsg.replies[0].content,
    new RegExp(`^Congrats, <@${MEMBER_B}> you have won \\*\\*@\\u200beveryone Nitro Prize\\*\\*, hosted by <@${EVENT_MOD}>$`)
  );
  const linkBtn = gwMsg.replies[0].components[0].toJSON().components[0];
  assert.equal(linkBtn.style, ButtonStyle.Link);
  assert.equal(linkBtn.label, 'Giveaway Link');
  assert.equal(linkBtn.url, `https://discord.com/channels/${GUILD_1}/${CHANNEL_1}/${gwMsg.id}`);
  assert.deepEqual(gwMsg.replies[0].allowedMentions, {
    parse: [],
    users: [MEMBER_B],
    repliedUser: false,
  });

  // Add second participant check or reroll while referencing ended giveaway
  const rerollReplies = [];
  await dispatch({
    id: 'm4',
    content: ',greroll',
    guildId: GUILD_1,
    channel: ch,
    author: { id: EVENT_MOD, bot: false },
    member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
    reference: { guildId: GUILD_1, channelId: CHANNEL_1, messageId: gwMsg.id },
    webhookId: null,
    system: false,
    reply: async (p) => rerollReplies.push(p),
  });
  assert.equal(gwMsg.replies.length, 2);
  assert.match(gwMsg.replies[1].content, new RegExp(`Congrats, <@${MEMBER_B}> you have won.*hosted by <@${EVENT_MOD}>`));
  assert.equal(gwMsg.replies[1].components[0].toJSON().components[0].label, 'Giveaway Link');
  assert.deepEqual(gwMsg.replies[1].allowedMentions, {
    parse: [],
    users: [MEMBER_B],
    repliedUser: false,
  });

  // Invalid greroll reply to non-giveaway message fails cleanly
  const badRefReplies = [];
  await dispatch({
    id: 'm5',
    content: 'greroll',
    guildId: GUILD_1,
    channel: ch,
    author: { id: GOD_USER, bot: false },
    member: { id: GOD_USER, permissions: makePermSet([]) },
    reference: { guildId: GUILD_1, channelId: CHANNEL_1, messageId: '123456789012345678' },
    webhookId: null,
    system: false,
    reply: async (p) => badRefReplies.push(p),
  });
  assert.equal(badRefReplies[0].embeds[0].toJSON().color, COLORS.ROSE_ERROR);

  scheduler.stop();
  db.close();
});
