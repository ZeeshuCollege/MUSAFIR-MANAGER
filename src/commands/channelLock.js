import { PermissionFlagsBits } from 'discord.js';
import { COLORS } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { sanitizeSecretText } from '../utils/logger.js';

const CHANNEL_MENTION_OR_ID_RE = /^(?:<#(\d{17,20})>|(\d{17,20}))$/;

function buildErrorPayload(title, subtitle, prefix) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        footerRight: prefix ? `Prefix: ${prefix}` : '',
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}

async function resolveTargetChannel(message, args) {
  if (!args[0]) {
    return { ok: true, channel: message.channel };
  }
  const match = CHANNEL_MENTION_OR_ID_RE.exec(String(args[0]).trim());
  if (!match) {
    return { ok: false, reason: 'invalid_format' };
  }

  const candidateId = match[1] ?? match[2];
  const cached = message.guild?.channels?.cache?.get?.(candidateId);
  const fetched = cached ?? (await message.guild?.channels?.fetch?.(candidateId).catch(() => null));
  if (!fetched || fetched.guildId !== message.guildId) {
    return { ok: false, reason: 'not_found' };
  }
  return { ok: true, channel: fetched };
}

function createSingleChannelLockCommand(action, logger) {
  const isLock = action === 'lock';

  return {
    name: action,
    aliases: [],
    description: isLock
      ? 'Lock the current or mentioned channel for @everyone'
      : 'Unlock the current or mentioned channel for @everyone',
    guildOnly: true,
    godOnly: false,
    requiredPermissions: [PermissionFlagsBits.ManageChannels],
    cooldownMs: 2000,

    async execute({ message, args, prefix, isGod, invokedBy, correlationId }) {
      if (!message.guildId || !message.guild) {
        await message.reply(buildErrorPayload('Server Required', 'Channel moderation is only available in servers.', prefix));
        return;
      }

      const resolved = await resolveTargetChannel(message, args);
      if (!resolved.ok || !resolved.channel) {
        await message.reply(
          buildErrorPayload('Channel Not Found', 'Specify a valid channel in this server or omit the argument.', prefix)
        );
        return;
      }

      const targetChannel = resolved.channel;
      if (
        targetChannel.guildId !== message.guildId ||
        targetChannel.isThread?.() ||
        typeof targetChannel.permissionOverwrites?.edit !== 'function'
      ) {
        await message.reply(
          buildErrorPayload(
            'Unsupported Channel',
            'Only standard server channels with permission overwrites can be locked or unlocked.',
            prefix
          )
        );
        return;
      }

      // ASVS V8.2 / V8.3: enforce channel-level ManageChannels for non-God actors server-side
      if (!isGod && typeof targetChannel.permissionsFor === 'function') {
        const actor = message.member ?? message.author?.id;
        const actorPerms = targetChannel.permissionsFor(actor);
        if (!actorPerms || !actorPerms.has(PermissionFlagsBits.ManageChannels)) {
          logger?.warn({
            event: `channel_${action}_denied`,
            correlationId,
            guildId: message.guildId,
            channelId: targetChannel.id,
            userId: message.author?.id ?? 'unknown',
            reason: 'missing_channel_permissions',
          });
          await message.reply(
            buildErrorPayload('Access Denied', 'You lack Manage Channels permission in that target channel.', prefix)
          );
          return;
        }
      }

      const botMember =
        message.guild.members?.me ?? (await message.guild.members?.fetchMe?.().catch(() => null));
      if (botMember && typeof targetChannel.permissionsFor === 'function') {
        const botPerms = targetChannel.permissionsFor(botMember);
        if (
          !botPerms ||
          !botPerms.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])
        ) {
          await message.reply(
            buildErrorPayload(
              'Missing Bot Permissions',
              'I need **Manage Channels** and **Manage Permissions** in that channel.',
              prefix
            )
          );
          return;
        }
      }

      const everyoneId = message.guild.roles?.everyone?.id ?? message.guildId;
      const existingOverwrite = targetChannel.permissionOverwrites?.cache?.get?.(everyoneId);
      const currentlyLocked = Boolean(existingOverwrite?.deny?.has?.(PermissionFlagsBits.SendMessages));

      if (isLock === currentlyLocked) {
        const icon = isLock ? '🔒' : '🔓';
        const stateWord = isLock ? 'locked' : 'unlocked';
        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                subtitle: `${icon} <#${targetChannel.id}> is already ${stateWord}.`,
                footerRight: '',
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      const actorLabel = message.author?.tag ?? message.author?.username ?? message.author?.id ?? 'unknown';
      const reason = sanitizeSecretText(
        `${isLock ? 'Locked' : 'Unlocked'} by ${actorLabel} (${message.author?.id ?? 'unknown'})`
      ).slice(0, 512);

      try {
        // Set SendMessages: null on unlock rather than true so inherited/muted restrictions stay intact
        await targetChannel.permissionOverwrites.edit(
          everyoneId,
          { SendMessages: isLock ? false : null },
          { reason }
        );
      } catch (err) {
        logger?.error({
          event: `channel_${action}_failed`,
          correlationId,
          guildId: message.guildId,
          channelId: targetChannel.id,
          userId: message.author?.id ?? 'unknown',
          err,
        });
        const isPermErr = err?.code === 50013 || /missing permissions/i.test(String(err?.message ?? ''));
        await message.reply(
          buildErrorPayload(
            isPermErr ? 'Missing Bot Permissions' : 'Channel Update Failed',
            isPermErr
              ? 'Discord rejected the permission change. Check my role hierarchy and **Manage Permissions**.'
              : 'Could not update channel permissions right now.',
            prefix
          )
        );
        return;
      }

      logger?.info({
        event: isLock ? 'channel_locked' : 'channel_unlocked',
        correlationId,
        guildId: message.guildId,
        channelId: targetChannel.id,
        userId: message.author?.id ?? 'unknown',
        invokedBy,
      });

      const statusText = isLock ? 'locked 🔒' : 'unlocked 🔓';
      await message.reply(
        buildSafeReplyPayload({
          embeds: [
            createUiEmbed({
              subtitle: `✅ <#${targetChannel.id}> has been ${statusText}.`,
              footerRight: '',
              color: COLORS.ROSE_PURPLE,
            }),
          ],
        })
      );
    },
  };
}

/**
 * Creates paired `lock` and `unlock` channel moderation commands sharing authz & error defenses.
 */
export function createChannelLockCommands({ logger = null } = {}) {
  return [
    createSingleChannelLockCommand('lock', logger),
    createSingleChannelLockCommand('unlock', logger),
  ];
}
