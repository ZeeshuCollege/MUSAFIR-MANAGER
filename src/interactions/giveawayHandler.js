import { MessageFlags, escapeMarkdown } from 'discord.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import { buildGiveawayMessagePayload } from '../ui/giveawayView.js';

const GW_BUTTON_RE = /^gw:enter:([a-f0-9-]{8,64})$/i;

/**
 * Handles `gw:enter:<id>` giveaway entry buttons with guild scoping, bot filtering,
 * duplicate protection (DB unique PK), and per-user throttling.
 */
export function createGiveawayHandler({ giveawayStore, logger, rateLimiter }) {
  const buttonLimiter = rateLimiter ?? new RateLimiter({ windowMs: 4000, maxRequests: 4 });

  return async function handleGiveawayInteraction(interaction) {
    if (!interaction?.isButton?.()) return;

    const match = GW_BUTTON_RE.exec(String(interaction.customId ?? ''));
    if (!match) return;

    const giveawayId = match[1];
    if (!interaction.guildId || !interaction.user || interaction.user.bot) {
      await interaction.reply({
        content: 'Giveaway entries are only available to server members.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const limit = buttonLimiter.consume(interaction.user.id);
    if (!limit.allowed) {
      await interaction.reply({
        content: 'Please wait a few seconds before clicking again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const result = giveawayStore.addEntry({
      giveawayId,
      guildId: interaction.guildId,
      userId: interaction.user.id,
    });

    if (!result.ok) {
      const msg =
        result.reason === 'ended'
          ? 'This giveaway has already ended.'
          : 'This giveaway could not be found.';
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
      return;
    }

    if (!result.added) {
      await interaction.reply({
        content: 'You have already entered this giveaway!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const updated = giveawayStore.getGiveawayById(giveawayId);
    if (updated && typeof interaction.message?.edit === 'function') {
      await interaction.message.edit(buildGiveawayMessagePayload(updated)).catch(() => {});
    }

    logger?.info({
      event: 'giveaway_entry_added',
      guildId: interaction.guildId,
      giveawayId,
      userId: interaction.user.id,
      entryCount: result.entryCount,
    });

    const safePrize = escapeMarkdown(String(updated?.prize ?? 'the prize'));
    await interaction.reply({
      content: `🎉 You have entered the giveaway for **${safePrize}**!`,
      flags: MessageFlags.Ephemeral,
    });
  };
}
