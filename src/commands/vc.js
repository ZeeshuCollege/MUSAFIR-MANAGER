import { escapeMarkdown } from 'discord.js';
import { BOT_BRAND, formatHms } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildBotExcludedPayload,
  buildUserNotFoundPayload,
  resolveGuildTargetUser,
} from '../utils/userResolver.js';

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

/**
 * Creates the `vc` and `vc <user>` voice statistics command scoped per guild.
 * Renders All Time, Daily (IST), and Weekly (IST) breakdowns in Rose Purple UI.
 */
export function createVcCommand(vcStore) {
  return {
    name: 'vc',
    aliases: ['voice'],
    description: 'Show voice activity stats for yourself or a mentioned user',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 2000,

    async execute({ message, args, prefix }) {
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
