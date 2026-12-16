import { BOT_BRAND, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { formatIstDayLabel, formatResetCountdown, getMsUntilNextIstMidnight } from '../utils/istTime.js';
import {
  buildBotExcludedPayload,
  buildUserNotFoundPayload,
  resolveGuildTargetUser,
} from '../utils/userResolver.js';

function formatRankRow(badge, label, count, rank) {
  const noun = count === 1 ? 'message' : 'messages';
  const rankText = rank ? ` · \`#${rank}\`` : '';
  return `${formatBadge(badge)} **${label}** - **${count}** ${noun}${rankText}`;
}

/**
 * Creates the `m` and `m <user>` message stats command scoped per guild.
 * ASVS V4.1 / V13: enforces guild scope, validates mentions safely, and blocks unsolicited pings.
 */
export function createMessageCommand(statsStore) {
  return {
    name: 'm',
    aliases: ['messages', 'msg'],
    description: 'Show message stats for yourself or a mentioned user',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 2000,

    async execute({ message, args, prefix }) {
      const target = await resolveGuildTargetUser(message, args, (candidateId) =>
        statsStore.getUserStats({ guildId: message.guildId, userId: candidateId }).hasRecord
      );
      if (!target.ok) {
        await message.reply(buildUserNotFoundPayload(prefix, 'm'));
        return;
      }

      if (target.isBot) {
        await message.reply(
          buildBotExcludedPayload('Message Stats', 'Bot accounts are excluded from member message tracking.', prefix)
        );
        return;
      }

      const stats = statsStore.getUserStats({
        guildId: message.guildId,
        userId: target.userId,
      });

      const dayLabel = formatIstDayLabel(stats.dayKey);
      const resetIn = formatResetCountdown(getMsUntilNextIstMidnight());

      const embed = createUiEmbed({
        title: 'Message Stats',
        subtitle: `Activity summary for <@${stats.userId}>.`,
        lines: [
          formatRankRow('ALL', 'All-Time', stats.totalMessages, stats.totalRank),
          formatRankRow('DAY', 'Today (IST)', stats.dailyMessages, stats.dailyRank),
          `${formatBadge('IST')} **Current Day** - **${dayLabel}** (Resets in ${resetIn})`,
        ],
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
      });

      await message.reply(buildSafeReplyPayload({ embeds: [embed] }));
    },
  };
}
