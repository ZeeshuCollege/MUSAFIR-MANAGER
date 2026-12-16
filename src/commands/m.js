import { BOT_BRAND, COLORS, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { formatIstDayLabel, formatResetCountdown, getMsUntilNextIstMidnight } from '../utils/istTime.js';

const MENTION_OR_ID_RE = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;

function formatRankRow(badge, label, count, rank) {
  const noun = count === 1 ? 'message' : 'messages';
  const rankText = rank ? ` · \`#${rank}\`` : '';
  return `${formatBadge(badge)} **${label}** - **${count}** ${noun}${rankText}`;
}

async function resolveTargetUser(message, args, statsStore) {
  if (!args[0]) {
    return { ok: true, userId: message.author.id, isBot: Boolean(message.author.bot) };
  }

  const match = MENTION_OR_ID_RE.exec(String(args[0]).trim());
  if (!match) {
    return { ok: false, reason: 'invalid_format' };
  }

  const candidateId = match[1] ?? match[2];
  const mentioned = message.mentions?.users?.get(candidateId);
  if (mentioned) {
    return { ok: true, userId: mentioned.id, isBot: Boolean(mentioned.bot) };
  }

  const fetchedMember = await message.guild?.members?.fetch?.(candidateId).catch(() => null);
  if (fetchedMember) {
    return { ok: true, userId: candidateId, isBot: Boolean(fetchedMember.user?.bot) };
  }

  const existing = statsStore.getUserStats({ guildId: message.guildId, userId: candidateId });
  if (existing.hasRecord) {
    return { ok: true, userId: candidateId, isBot: false };
  }

  return { ok: false, reason: 'not_found' };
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
      const target = await resolveTargetUser(message, args, statsStore);
      if (!target.ok) {
        const errorEmbed = createUiEmbed({
          title: 'User Not Found',
          subtitle: 'Specify a valid server member mention or Discord user ID.',
          lines: [`${formatBadge('USE')} \`${prefix}m\` or \`${prefix}m @user\``],
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_ERROR,
        });
        await message.reply(buildSafeReplyPayload({ embeds: [errorEmbed] }));
        return;
      }

      if (target.isBot) {
        const botEmbed = createUiEmbed({
          title: 'Message Stats',
          subtitle: 'Bot accounts are excluded from member message tracking.',
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
        });
        await message.reply(buildSafeReplyPayload({ embeds: [botEmbed] }));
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
