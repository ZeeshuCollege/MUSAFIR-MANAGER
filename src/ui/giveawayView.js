import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from 'discord.js';
import { COLORS } from './theme.js';
import { buildSafeReplyPayload, createUiEmbed } from './embedBuilder.js';
import { SNOWFLAKE_RE } from '../utils/validation.js';

function formatPrizeText(prize) {
  return escapeMarkdown(String(prize ?? 'Giveaway'))
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .slice(0, 240);
}

/**
 * Builds active or ended Rose Purple giveaway embeds modeled after the reference UI,
 * displaying the guild's server banner (when set) and live participant count button.
 */
export function buildGiveawayMessagePayload(giveaway) {
  const isEnded = giveaway.status === 'ended';
  const safePrize = formatPrizeText(giveaway.prize);
  const targetMs = isEnded ? giveaway.endedAtMs ?? giveaway.endsAtMs : giveaway.endsAtMs;
  const unixTimestamp = Math.floor(targetMs / 1000);

  const lines = [
    `• Winners: ${giveaway.winnerCount}`,
    `• ${isEnded ? 'Ended' : 'Ends'}: <t:${unixTimestamp}:R> (<t:${unixTimestamp}:f>)`,
    `• Hosted by: <@${giveaway.hostId}>`,
    '',
  ];

  if (isEnded) {
    const winnersText =
      giveaway.winners?.length > 0
        ? giveaway.winners.map((id) => `<@${id}>`).join(', ')
        : 'None (no valid entries)';
    lines.push(`• Winner(s): ${winnersText}`);
  } else {
    lines.push('• Click 🎁 button to participate!');
  }

  const embed = createUiEmbed({
    title: `🎁 ${safePrize} 🎁`,
    lines,
    imageURL: giveaway.bannerUrl ?? null,
    footerLeft: isEnded ? 'Ended at' : 'Ends at',
    footerRight: '',
    timestampMs: targetMs,
    color: COLORS.ROSE_PURPLE,
  });

  const button = new ButtonBuilder()
    .setCustomId(`gw:enter:${giveaway.id}`)
    .setEmoji('🎁')
    .setLabel(String(giveaway.entryCount ?? 0))
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(isEnded);

  return buildSafeReplyPayload({
    content: isEnded ? '🎉 **Giveaway Ended** 🎉' : '🎉 **New Giveaway** 🎉',
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(button)],
  });
}

function buildGiveawayLinkRow(giveaway) {
  if (
    !SNOWFLAKE_RE.test(String(giveaway?.guildId ?? '')) ||
    !SNOWFLAKE_RE.test(String(giveaway?.channelId ?? '')) ||
    !SNOWFLAKE_RE.test(String(giveaway?.messageId ?? ''))
  ) {
    return [];
  }
  const linkBtn = new ButtonBuilder()
    .setLabel('Giveaway Link')
    .setStyle(ButtonStyle.Link)
    .setURL(`https://discord.com/channels/${giveaway.guildId}/${giveaway.channelId}/${giveaway.messageId}`);
  return [new ActionRowBuilder().addComponents(linkBtn)];
}

/**
 * Builds winner/reroll announcement message with `Giveaway Link` button,
 * restricting user pings strictly to drawn winners (ASVS V13 / Domain #10).
 */
export function buildWinnerAnnouncementPayload({ giveaway, winners, isReroll = false }) {
  const safePrize = formatPrizeText(giveaway.prize);
  const components = buildGiveawayLinkRow(giveaway);

  if (!winners || winners.length === 0) {
    return buildSafeReplyPayload({
      content: `No valid entries for **${safePrize}**, hosted by <@${giveaway.hostId}>.`,
      components,
    });
  }

  const mentions = winners.map((id) => `<@${id}>`).join(', ');
  const content = isReroll
    ? `Congrats, ${mentions} you have won the reroll for **${safePrize}**, hosted by <@${giveaway.hostId}>`
    : `Congrats, ${mentions} you have won **${safePrize}**, hosted by <@${giveaway.hostId}>`;

  return {
    content,
    components,
    allowedMentions: {
      parse: [],
      users: [...winners],
      repliedUser: false,
    },
  };
}
