import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS, formatBadge } from './theme.js';
import { buildSafeReplyPayload, createPaginationRow, createUiEmbed } from './embedBuilder.js';
import { formatOrdinal } from '../db/lotteryStore.js';
import { formatIstDateTime } from '../utils/istTime.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { SNOWFLAKE_RE } from '../utils/validation.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_TRIAL_TICKET_PATH = path.join(PROJECT_ROOT, 'assets', 'lottery-ticket-trial.png');

const POSITION_MEDALS = Object.freeze({
  1: '🥇',
  2: '🥈',
  3: '🥉',
});

function formatVcStatusLine(userId, vcChannelId) {
  return vcChannelId ? `<@${userId}> is in <#${vcChannelId}>` : `<@${userId}> is not in VC / Stage`;
}

/**
 * Confirmation prompt embed (`start`, `end`, or `reminder`) with Yes / No buttons.
 */
export function buildLotteryConfirmPayload({ action, confirmId, ownerId, recipientCount = 0 }) {
  let title;
  let subtitle;
  if (action === 'start') {
    title = 'Confirm Lottery Start';
    subtitle = 'Are you sure you want to **start** a new lottery in this channel?';
  } else if (action === 'end') {
    title = 'Confirm Lottery End';
    subtitle = 'Are you sure you want to **end** the active lottery and close ticket claims?';
  } else {
    title = 'Confirm Lottery Reminder';
    subtitle = `Send a DM reminder to **${recipientCount}** ticket holder(s) that the lottery is about to start?`;
  }

  const embed = createUiEmbed({
    title,
    subtitle,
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
 * Ticket message matching the DM reference format + attached trial ticket PNG image.
 */
export function buildLotteryTicketPayload({
  ticketNumber,
  username,
  claimedAtMs = Date.now(),
  ticketImageBuffer = null,
  ticketImagePath = DEFAULT_TRIAL_TICKET_PATH,
}) {
  const safeUsername = escapeMarkdown(sanitizeSecretText(String(username ?? 'member')).trim().slice(0, 64));
  const claimedLabel = formatIstDateTime(claimedAtMs);
  const content = [
    `Ticket ID: #${ticketNumber}`,
    `Username: ${safeUsername}`,
    `Claimed: ${claimedLabel}`,
  ].join('\n');

  let files = [];
  if (Buffer.isBuffer(ticketImageBuffer)) {
    files = [new AttachmentBuilder(ticketImageBuffer, { name: 'lottery-ticket.png' })];
  } else if (ticketImagePath && fs.existsSync(ticketImagePath)) {
    files = [new AttachmentBuilder(ticketImagePath, { name: 'lottery-ticket.png' })];
  }

  return {
    content,
    files,
    allowedMentions: { parse: [], repliedUser: false },
  };
}

/**
 * DM reminder payload modeled after the reference UI with `Join Stage / VC` channel link.
 */
export function buildLotteryReminderPayload({ guildId, guildName, vcChannelId }) {
  const safeGuild = escapeMarkdown(sanitizeSecretText(String(guildName ?? 'the server')).slice(0, 80));
  const hasVc = SNOWFLAKE_RE.test(String(guildId ?? '')) && SNOWFLAKE_RE.test(String(vcChannelId ?? ''));
  const vcMention = hasVc ? `<#${vcChannelId}>` : 'the event Voice / Stage channel';

  const content = [
    '**Lottery Reminder**',
    '',
    `Lottery results in **${safeGuild}** will be announced soon!`,
    `Join ${vcMention} and get ready for the draw.`,
    '> ⚠️ You must be in the assigned VC / Stage when the winners are announced. If your name is selected and you are not connected, your entry will be rerolled.',
  ].join('\n');

  const components = hasVc
    ? [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel('Join Stage / VC')
            .setStyle(ButtonStyle.Link)
            .setURL(`https://discord.com/channels/${guildId}/${vcChannelId}`)
        ),
      ]
    : [];

  return buildSafeReplyPayload({ content, components });
}

/**
 * Inspiration-matched winner embed for `draw <position>` (without banner art).
 */
export function buildLotteryDrawPayload({
  position,
  winner,
  vcChannelId = null,
  avatarURL = null,
  timestampMs = Date.now(),
}) {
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
