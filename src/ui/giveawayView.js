import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS } from './theme.js';
import { buildSafeReplyPayload, createUiEmbed } from './embedBuilder.js';

/**
 * Builds active or ended Rose Purple giveaway embeds with Secondary interaction buttons.
 */
export function buildGiveawayMessagePayload(giveaway) {
  const isEnded = giveaway.status === 'ended';
  const safePrize = escapeMarkdown(String(giveaway.prize ?? 'Giveaway'))
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .slice(0, 240);
  const unixTimestamp = Math.floor((isEnded ? giveaway.endedAtMs ?? giveaway.endsAtMs : giveaway.endsAtMs) / 1000);

  const lines = [
    isEnded
      ? `Ended: <t:${unixTimestamp}:R> (<t:${unixTimestamp}:f>)`
      : `Ends: <t:${unixTimestamp}:R> (<t:${unixTimestamp}:f>)`,
    `Hosted by: <@${giveaway.hostId}>`,
    `Entries: **${giveaway.entryCount}**`,
  ];

  if (isEnded) {
    const winnersText =
      giveaway.winners?.length > 0
        ? giveaway.winners.map((id) => `<@${id}>`).join(', ')
        : 'None (no valid entries)';
    lines.push(`Winner(s): ${winnersText}`);
  } else {
    lines.push(`Winners: **${giveaway.winnerCount}**`);
  }

  const embed = createUiEmbed({
    title: `🎉 ${safePrize}`,
    subtitle: isEnded ? 'This giveaway has ended.' : 'Click **Enter Giveaway** below to join!',
    lines,
    footerLeft: isEnded ? 'Giveaway Ended' : 'Giveaway',
    footerRight: BOT_BRAND,
    color: COLORS.ROSE_PURPLE,
  });

  const button = new ButtonBuilder()
    .setCustomId(`gw:enter:${giveaway.id}`)
    .setLabel(isEnded ? 'Giveaway Ended' : 'Enter Giveaway')
    .setEmoji('🎉')
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(isEnded);

  return buildSafeReplyPayload({
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(button)],
  });
}

/**
 * Builds winner/reroll announcement message allowing pings ONLY for chosen winner IDs.
 * ASVS V13 / Domain #10: prevents mass @everyone/@here/role mention injection via prize text.
 */
export function buildWinnerAnnouncementPayload({ giveaway, winners, isReroll = false }) {
  const safePrize = escapeMarkdown(String(giveaway.prize ?? 'Giveaway'))
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .slice(0, 240);
  if (!winners || winners.length === 0) {
    return buildSafeReplyPayload({
      content: `No valid entries for **${safePrize}**, so no winner could be drawn.`,
    });
  }

  const mentions = winners.map((id) => `<@${id}>`).join(', ');
  const content = isReroll
    ? `🎉 Giveaway rerolled! Congratulations ${mentions}, you won **${safePrize}**!`
    : `🎉 Congratulations ${mentions}! You won **${safePrize}**!`;

  return {
    content,
    allowedMentions: {
      parse: [],
      users: [...winners],
      repliedUser: false,
    },
  };
}
