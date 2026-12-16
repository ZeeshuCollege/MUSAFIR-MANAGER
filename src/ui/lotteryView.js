import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS, formatBadge } from './theme.js';
import { buildSafeReplyPayload, createPaginationRow, createUiEmbed } from './embedBuilder.js';
import { formatOrdinal } from '../db/lotteryStore.js';

const POSITION_MEDALS = Object.freeze({
  1: '🥇',
  2: '🥈',
  3: '🥉',
});

function formatVcStatusLine(userId, vcChannelId) {
  return vcChannelId ? `<@${userId}> is in <#${vcChannelId}>` : `<@${userId}> is not in VC / Stage`;
}

/**
 * Confirmation prompt embed (`start` or `end`) with Yes / No buttons.
 */
export function buildLotteryConfirmPayload({ action, confirmId, ownerId }) {
  const isStart = action === 'start';
  const embed = createUiEmbed({
    title: isStart ? 'Confirm Lottery Start' : 'Confirm Lottery End',
    subtitle: isStart
      ? 'Are you sure you want to **start** a new lottery in this channel?'
      : 'Are you sure you want to **end** the active lottery and close ticket claims?',
    footerLeft: `Requested by ID ${ownerId}`,
    footerRight: BOT_BRAND,
    color: COLORS.ROSE_PURPLE,
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`lot:confirm:yes:${confirmId}`)
      .setLabel('Yes')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`lot:confirm:no:${confirmId}`)
      .setLabel('No')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Secondary)
  );

  return buildSafeReplyPayload({ embeds: [embed], components: [row] });
}

/**
 * Private ticket card delivered via DM or private ticket thread.
 */
export function buildLotteryTicketPayload({ guildName, ticketNumber, userId }) {
  const safeGuildName = escapeMarkdown(String(guildName ?? 'this server')).slice(0, 100);
  const embed = createUiEmbed({
    title: '🎟️ Official Lottery Ticket',
    subtitle: `You are registered for the lottery in **${safeGuildName}**!`,
    lines: [
      `${formatBadge('NO')} **Ticket Number** - **#${ticketNumber}**`,
      `${formatBadge('USER')} **Holder** - <@${userId}>`,
      `${formatBadge('STAT')} **Status** - **Registered ✅**`,
    ],
    footerLeft: 'Keep this ticket safe until winners are drawn',
    footerRight: BOT_BRAND,
    color: COLORS.ROSE_PURPLE,
  });

  return buildSafeReplyPayload({ embeds: [embed] });
}

/**
 * Inspiration-matched winner embed for `draw <position>` (without banner art).
 */
export function buildLotteryDrawPayload({ position, winner, vcChannelId = null, avatarURL = null, timestampMs = Date.now() }) {
  const posLabel = formatOrdinal(position);
  const embed = createUiEmbed({
    title: `${posLabel} Place Winner`,
    subtitle: `Congratulations to the ${posLabel} place winner!\n\n${formatVcStatusLine(winner.userId, vcChannelId)}`,
    fields: [
      { name: 'Winner', value: `<@${winner.userId}>`, inline: true },
      { name: 'Ticket Number', value: `#${winner.ticketNumber}`, inline: true },
      { name: 'Position', value: `${posLabel} Place`, inline: true },
    ],
    thumbnailURL: avatarURL,
    timestampMs,
    footerLeft: '',
    footerRight: '',
    color: COLORS.ROSE_PURPLE,
  });

  return {
    embeds: [embed],
    components: [],
    allowedMentions: {
      parse: [],
      users: [winner.userId],
      repliedUser: false,
    },
  };
}

/**
 * Inspiration-matched reroll embed for `reroll <position>` (without banner art).
 */
export function buildLotteryRerollPayload({
  position,
  previousWinner,
  winner,
  vcChannelId = null,
  avatarURL = null,
  timestampMs = Date.now(),
}) {
  const posLabel = formatOrdinal(position);
  const embed = createUiEmbed({
    title: `${posLabel} Place Rerolled`,
    subtitle: formatVcStatusLine(winner.userId, vcChannelId),
    fields: [
      {
        name: 'Previous Winner',
        value: `<@${previousWinner.userId}> (Ticket #${previousWinner.ticketNumber})`,
        inline: false,
      },
      {
        name: 'New Winner',
        value: `<@${winner.userId}> (Ticket #${winner.ticketNumber})`,
        inline: false,
      },
      {
        name: 'Position',
        value: `${posLabel} Place`,
        inline: false,
      },
    ],
    thumbnailURL: avatarURL,
    timestampMs,
    footerLeft: '',
    footerRight: '',
    color: COLORS.ROSE_PURPLE,
  });

  return {
    embeds: [embed],
    components: [],
    allowedMentions: {
      parse: [],
      users: [winner.userId],
      repliedUser: false,
    },
  };
}

/**
 * Structured Rose Purple winners summary for `list`, ordered by position.
 */
export function buildLotteryListPayload({ data, ownerId }) {
  const { lottery, winners, page, totalPages, totalEntries } = data;
  const statusText = lottery?.status === 'active' ? 'Active' : 'Ended';
  const lines =
    winners.length > 0
      ? winners.map((w) => {
          const medal = POSITION_MEDALS[w.position] ?? formatBadge(`#${w.position}`);
          return `${medal} **${formatOrdinal(w.position)} Place** · <@${w.userId}> — Ticket \`#${w.ticketNumber}\``;
        })
      : ['No lottery positions have been drawn yet.'];

  const embed = createUiEmbed({
    title: '🏆 Lottery Winners',
    subtitle: `Status: **${statusText}** · Tickets Claimed: **${lottery?.ticketCount ?? 0}** · Drawn: **${totalEntries}**`,
    lines,
    footerLeft: `Page ${page}/${totalPages}`,
    footerRight: BOT_BRAND,
    timestampMs: Date.now(),
    color: COLORS.ROSE_PURPLE,
  });

  const components =
    totalPages > 1
      ? [
          createPaginationRow({
            namespace: 'lot-list',
            ownerId,
            page,
            totalPages,
          }),
        ]
      : [];

  return buildSafeReplyPayload({ embeds: [embed], components });
}
