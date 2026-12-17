import { ChannelType, PermissionFlagsBits, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS, formatHms } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildBotExcludedPayload,
  buildUserNotFoundPayload,
  resolveGuildTargetUser,
} from '../utils/userResolver.js';

const CHANNEL_MENTION_OR_ID_RE = /^(?:<#(\d{17,20})>|(\d{17,20}))$/;

function formatBreakdownSection(heading, bucket, { includeTotal = true } = {}) {
  const rows = [`**${heading}:**`];
  if (includeTotal) {
    rows.push(`▸ • Total: **${formatHms(bucket.vcMs)}**`);
  }
  rows.push(`▸ • Unmuted: **${formatHms(bucket.unmutedMs)}**`);
  rows.push(`▸ • Muted: **${formatHms(bucket.muteMs)}**`);
  rows.push(`▸ • Deafened: **${formatHms(bucket.deafMs)}**`);
  rows.push(`▸ • AFK: **${formatHms(bucket.afkMs)}**`);
  return rows.join('\n');
}

function canSetLotteryVc(message, isGod) {
  if (isGod) return true;
  const perms = message.member?.permissions;
  if (!perms || typeof perms.has !== 'function') return false;
  return (
    perms.has(PermissionFlagsBits.ManageGuild) || perms.has(PermissionFlagsBits.ManageEvents)
  );
}

async function handleVcSet({ message, args, prefix, isGod, lotteryStore }) {
  if (!canSetLotteryVc(message, isGod)) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Access Denied',
            subtitle: 'You need **Manage Server** or **Manage Events** permission to configure the lottery VC.',
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  if (!lotteryStore) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Lottery Store Unavailable',
            subtitle: 'Lottery configuration is not enabled.',
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  const match = CHANNEL_MENTION_OR_ID_RE.exec(String(args[1] ?? '').trim());
  if (!match) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Invalid Voice Channel',
            subtitle: `Mention or provide a Voice / Stage channel ID: \`${prefix}vc set <#voice-or-stage>\`.`,
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  const candidateId = match[1] ?? match[2];
  const cached = message.guild?.channels?.cache?.get?.(candidateId);
  const channel = cached ?? (await message.guild?.channels?.fetch?.(candidateId).catch(() => null));
  const isVoiceOrStage =
    Boolean(channel) &&
    channel.guildId === message.guildId &&
    (channel.isVoiceBased?.() ||
      channel.type === ChannelType.GuildVoice ||
      channel.type === ChannelType.GuildStageVoice);

  if (!isVoiceOrStage) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Voice / Stage Channel Required',
            subtitle: 'Please mention a valid **Voice** or **Stage** channel inside this server.',
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  const setRes = lotteryStore.setRequiredVcChannel({
    guildId: message.guildId,
    channelId: channel.id,
    actorId: message.author.id,
  });

  if (!setRes.ok) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'No Lottery Found',
            subtitle: `Start a lottery first using \`${prefix}start\`, then set its VC / Stage with \`${prefix}vc set <#voice-or-stage>\`.`,
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  await message.reply(
    buildSafeReplyPayload({
      embeds: [
        createUiEmbed({
          title: 'Lottery VC Channel Set',
          subtitle: `Winners must be connected to <#${channel.id}> for this lottery's reminders and draws.`,
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        }),
      ],
    })
  );
}

/**
 * Creates the `vc` command:
 * - `vc` / `vc <user>` shows Voice Activity Stats (All Time, Daily, Weekly).
 * - `vc set <voicechannel/stage>` configures the required Lottery Voice / Stage channel.
 */
export function createVcCommand(vcStore, lotteryStore = null) {
  return {
    name: 'vc',
    aliases: ['voice'],
    description: 'Show voice stats or configure lottery VC channel (`vc set <channel>`)',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 2000,

    async execute({ message, args, prefix, isGod }) {
      if (String(args[0] ?? '').trim().toLowerCase() === 'set') {
        await handleVcSet({ message, args, prefix, isGod, lotteryStore });
        return;
      }

      const target = await resolveGuildTargetUser(message, args, (candidateId) =>
        vcStore.getUserVcStats({ guildId: message.guildId, userId: candidateId }).hasRecord
      );
      if (!target.ok) {
        await message.reply(buildUserNotFoundPayload(prefix, 'vc'));
        return;
      }

      if (target.isBot) {
        await message.reply(
          buildBotExcludedPayload('Voice Stats', 'Bot accounts are excluded from voice activity tracking.', prefix)
        );
        return;
      }

      const stats = vcStore.getUserVcStats({
        guildId: message.guildId,
        userId: target.userId,
      });

      const safeNameMarkdown = escapeMarkdown(target.displayName);
      const summaryLine = `**${safeNameMarkdown}** spent a total of **${formatHms(stats.total.vcMs)}** in voice channels!`;

      const embed = createUiEmbed({
        author: {
          name: `${target.displayName}'s Voice Stats`,
          iconURL: target.avatarURL,
        },
        subtitle: summaryLine,
        lines: [
          formatBreakdownSection('All Time Breakdown', stats.total, { includeTotal: false }),
          '',
          formatBreakdownSection('Daily Breakdown', stats.daily, { includeTotal: true }),
          '',
          formatBreakdownSection('Weekly Breakdown', stats.weekly, { includeTotal: true }),
        ],
        footerLeft: 'Voice states are being updated in real time',
        footerRight: BOT_BRAND,
      });

      await message.reply(buildSafeReplyPayload({ embeds: [embed] }));
    },
  };
}
