import { BOT_BRAND, formatBadge, formatDuration } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { formatIstDayLabel, formatResetCountdown, getMsUntilNextIstMidnight } from '../utils/istTime.js';
import {
  buildBotExcludedPayload,
  buildUserNotFoundPayload,
  resolveGuildTargetUser,
} from '../utils/userResolver.js';

function formatVcRankRow(badge, label, durationMs, rank) {
  const rankText = rank ? ` · \`#${rank}\`` : '';
  return `${formatBadge(badge)} **${label}** - **${formatDuration(durationMs)}**${rankText}`;
}

/**
 * Creates the `vc` and `vc <user>` voice statistics command scoped per guild.
 * Displays total VC time, today's IST time, active mic time, mute/deafen duration,
 * stream/camera time, session counts, and live channel presence.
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
          buildBotExcludedPayload('Voice Activity Stats', 'Bot accounts are excluded from voice activity tracking.', prefix)
        );
        return;
      }

      const stats = vcStore.getUserVcStats({
        guildId: message.guildId,
        userId: target.userId,
      });

      const dayLabel = formatIstDayLabel(stats.dayKey);
      const resetIn = formatResetCountdown(getMsUntilNextIstMidnight(stats.timestampMs));
      const presence = stats.isActive ? `Live in <#${stats.activeChannelId}>` : 'Offline';

      const embed = createUiEmbed({
        title: 'Voice Activity Stats',
        subtitle: `Voice summary for <@${stats.userId}> · ${presence}`,
        lines: [
          formatVcRankRow('ALL', 'All-Time VC', stats.total.vcMs, stats.total.rank),
          formatVcRankRow('DAY', 'Today (IST)', stats.daily.vcMs, stats.daily.rank),
          `${formatBadge('MIC')} **Active Mic** - **${formatDuration(stats.activeMicMs)}** (${stats.activeMicPct}%)`,
          `${formatBadge('MUTE')} **Muted Time** - **${formatDuration(stats.total.muteMs)}** (\`Today\` **${formatDuration(stats.daily.muteMs)}**)`,
          `${formatBadge('DEAF')} **Deafened Time** - **${formatDuration(stats.total.deafMs)}** (\`Today\` **${formatDuration(stats.daily.deafMs)}**)`,
          `${formatBadge('LIVE')} **Stream & Cam** - **${formatDuration(stats.total.streamMs)}** stream · **${formatDuration(stats.total.videoMs)}** cam`,
          `${formatBadge('SESS')} **Sessions** - **${stats.total.sessions}** total (**${stats.daily.sessions}** today IST)`,
          `${formatBadge('IST')} **Current Day** - **${dayLabel}** (Resets in ${resetIn})`,
        ],
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
      });

      await message.reply(buildSafeReplyPayload({ embeds: [embed] }));
    },
  };
}
