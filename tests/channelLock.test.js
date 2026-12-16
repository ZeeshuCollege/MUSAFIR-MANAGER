import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import { createCommandRegistry } from '../src/core/commandRegistry.js';
import { createDispatcher } from '../src/core/dispatcher.js';
import { createLogger } from '../src/utils/logger.js';
import { createChannelLockCommands } from '../src/commands/channelLock.js';
import { COLORS } from '../src/ui/theme.js';

const GOD_IDS = new Set(['807611873313685504']);

function makePermSet(flags = []) {
  const set = new Set(flags);
  return {
    has(required) {
      const list = Array.isArray(required) ? required : [required];
      return list.every((flag) => set.has(flag));
    },
  };
}

function makeFakeChannel({
  id = '555555555555555555',
  guildId = '111111111111111111',
  isThread = false,
  alreadyLocked = false,
  memberPerms = [PermissionFlagsBits.ManageChannels],
  botPerms = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
  ],
  onEditError = null,
} = {}) {
  const edits = [];
  const everyoneId = guildId;
  const cache = new Map();
  if (alreadyLocked) {
    cache.set(everyoneId, { deny: makePermSet([PermissionFlagsBits.SendMessages]) });
  }

  return {
    id,
    guildId,
    isThread: () => isThread,
    permissionsFor(target) {
      if (target?.id === 'BOT_ID') return makePermSet(botPerms);
      return makePermSet(memberPerms);
    },
    permissionOverwrites: {
      cache,
      async edit(roleId, overwrites, options) {
        if (onEditError) throw onEditError;
        edits.push({ roleId, overwrites, options });
        if (overwrites.SendMessages === false) {
          cache.set(roleId, { deny: makePermSet([PermissionFlagsBits.SendMessages]) });
        } else if (overwrites.SendMessages === null) {
          cache.delete(roleId);
        }
      },
    },
    _edits: edits,
  };
}

function makeFakeGuild({ guildId = '111111111111111111', channels = [] } = {}) {
  const channelMap = new Map(channels.map((ch) => [ch.id, ch]));
  return {
    id: guildId,
    roles: { everyone: { id: guildId } },
    members: { me: { id: 'BOT_ID' } },
    channels: {
      cache: channelMap,
      async fetch(id) {
        return channelMap.get(id) ?? null;
      },
    },
  };
}

test('lock and unlock enforce ManageChannels, allow GOD_IDS bypass, and render Rose Purple embeds', async () => {
  const logs = [];
  const logger = createLogger({ level: 'info', write: (l) => logs.push(JSON.parse(l)) });
  const registry = createCommandRegistry(createChannelLockCommands({ logger }));
  const dispatch = createDispatcher({ prefix: ',', godIds: GOD_IDS, registry, logger });

  const guildId = '111111111111111111';
  const channel = makeFakeChannel({ id: '555555555555555555', guildId });
  const guild = makeFakeGuild({ guildId, channels: [channel] });

  // Regular user without ManageChannels is denied by dispatcher
  const deniedReplies = [];
  await dispatch({
    id: 'm1',
    content: ',lock',
    guildId,
    channel,
    guild,
    author: { id: '222222222222222222', bot: false, username: 'member' },
    member: { id: '222222222222222222', permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => deniedReplies.push(p),
  });
  assert.match(deniedReplies[0].embeds[0].toJSON().title, /Access Denied/i);
  assert.equal(channel._edits.length, 0);

  // Moderator with ManageChannels locks channel cleanly
  const modReplies = [];
  await dispatch({
    id: 'm2',
    content: ',lock',
    guildId,
    channel,
    guild,
    author: { id: '333333333333333333', bot: false, username: 'mod', tag: 'mod#0001' },
    member: { id: '333333333333333333', permissions: makePermSet([PermissionFlagsBits.ManageChannels]) },
    webhookId: null,
    system: false,
    reply: async (p) => modReplies.push(p),
  });
  assert.equal(channel._edits.length, 1);
  assert.equal(channel._edits[0].roleId, guildId);
  assert.deepEqual(channel._edits[0].overwrites, { SendMessages: false });
  const lockEmbed = modReplies[0].embeds[0].toJSON();
  assert.equal(lockEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(lockEmbed.description, '✅ <#555555555555555555> has been locked 🔒.');
  assert.deepEqual(modReplies[0].allowedMentions, { parse: [], repliedUser: false });
  assert.ok(logs.some((e) => e.event === 'channel_locked' && e.channelId === '555555555555555555'));

  // Repeat lock by another mod when already locked skips REST write cleanly
  await dispatch({
    id: 'm3',
    content: ',lock',
    guildId,
    channel,
    guild,
    author: { id: '444444444444444444', bot: false, username: 'mod2' },
    member: { id: '444444444444444444', permissions: makePermSet([PermissionFlagsBits.ManageChannels]) },
    webhookId: null,
    system: false,
    reply: async (p) => modReplies.push(p),
  });
  assert.equal(channel._edits.length, 1);
  assert.match(modReplies[1].embeds[0].toJSON().description, /already locked/i);

  // GOD user unlocks without prefix and sets SendMessages: null (inherit, NOT true)
  const godReplies = [];
  await dispatch({
    id: 'm4',
    content: 'unlock',
    guildId,
    channel,
    guild,
    author: { id: '807611873313685504', bot: false, username: 'god' },
    member: { id: '807611873313685504', permissions: makePermSet([]) },
    webhookId: null,
    system: false,
    reply: async (p) => godReplies.push(p),
  });
  assert.equal(channel._edits.length, 2);
  assert.deepEqual(channel._edits[1].overwrites, { SendMessages: null });
  const unlockEmbed = godReplies[0].embeds[0].toJSON();
  assert.equal(unlockEmbed.color, COLORS.ROSE_PURPLE);
  assert.equal(unlockEmbed.description, '✅ <#555555555555555555> has been unlocked 🔓.');
  assert.ok(logs.some((e) => e.event === 'channel_unlocked' && e.invokedBy === 'god-bypass'));
});

test('lock/unlock fail closed on threads, cross-guild channels, channel denials, and missing bot perms', async () => {
  const logs = [];
  const logger = createLogger({ level: 'info', write: (l) => logs.push(JSON.parse(l)) });
  const [lockCmd, unlockCmd] = createChannelLockCommands({ logger });

  const guildId = '111111111111111111';
  const modMember = { id: '333333333333333333', permissions: makePermSet([PermissionFlagsBits.ManageChannels]) };

  // Thread rejected cleanly
  const thread = makeFakeChannel({ id: '666666666666666666', guildId, isThread: true });
  const guild = makeFakeGuild({ guildId, channels: [thread] });
  const threadReplies = [];
  await lockCmd.execute({
    message: { guildId, guild, channel: thread, author: { id: '333333333333333333' }, member: modMember, reply: async (p) => threadReplies.push(p) },
    args: [],
    prefix: ',',
    isGod: false,
    invokedBy: 'prefix',
    correlationId: 'c1',
  });
  assert.equal(threadReplies[0].embeds[0].toJSON().color, COLORS.ROSE_ERROR);

  // Target channel outside current guild rejected cleanly
  const foreignChannel = makeFakeChannel({ id: '777777777777777777', guildId: '999999999999999999' });
  const localGuild = makeFakeGuild({ guildId, channels: [foreignChannel] });
  const foreignReplies = [];
  await unlockCmd.execute({
    message: { guildId, guild: localGuild, channel: thread, author: { id: '807611873313685504' }, member: modMember, reply: async (p) => foreignReplies.push(p) },
    args: ['<#777777777777777777>'],
    prefix: ',',
    isGod: true,
    invokedBy: 'prefix',
    correlationId: 'c2',
  });
  assert.equal(foreignReplies[0].embeds[0].toJSON().color, COLORS.ROSE_ERROR);
  assert.equal(foreignChannel._edits.length, 0);

  // Bot lacking ManageRoles fails closed without throwing
  const noBotPermCh = makeFakeChannel({ id: '888888888888888888', guildId, botPerms: [PermissionFlagsBits.ViewChannel] });
  const guildNoBotPerm = makeFakeGuild({ guildId, channels: [noBotPermCh] });
  const noBotReplies = [];
  await lockCmd.execute({
    message: { guildId, guild: guildNoBotPerm, channel: noBotPermCh, author: { id: '333333333333333333' }, member: modMember, reply: async (p) => noBotReplies.push(p) },
    args: [],
    prefix: ',',
    isGod: false,
    invokedBy: 'prefix',
    correlationId: 'c3',
  });
  assert.equal(noBotReplies[0].embeds[0].toJSON().color, COLORS.ROSE_ERROR);
  assert.match(noBotReplies[0].embeds[0].toJSON().description, /Manage Channels|Manage Permissions/i);

  // Non-God mod denied ManageChannels on target channel overwrite is blocked even with guild perm
  const restrictedCh = makeFakeChannel({ id: '899999999999999999', guildId, memberPerms: [] });
  const restrictedGuild = makeFakeGuild({ guildId, channels: [restrictedCh] });
  const restrictedReplies = [];
  await lockCmd.execute({
    message: { guildId, guild: restrictedGuild, channel: restrictedCh, author: { id: '333333333333333333' }, member: modMember, reply: async (p) => restrictedReplies.push(p) },
    args: [],
    prefix: ',',
    isGod: false,
    invokedBy: 'prefix',
    correlationId: 'c4',
  });
  assert.equal(restrictedReplies[0].embeds[0].toJSON().color, COLORS.ROSE_ERROR);
  assert.equal(restrictedCh._edits.length, 0);
});
