import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { createUiEmbed } from '../ui/embedBuilder.js';

const LOT_CONFIRM_RE = /^lot:confirm:(yes|no):([a-f0-9-]{8,64})$/i;

function canManageLottery(interaction, godIds) {
  if (godIds?.has?.(interaction.user?.id)) return true;
  const perms = interaction.member?.permissions;
  if (!perms || typeof perms.has !== 'function') return false;
  return (
    perms.has(PermissionFlagsBits.ManageGuild) || perms.has(PermissionFlagsBits.ManageEvents)
  );
}

/**
 * Handles `lot:confirm:(yes|no):<id>` interactions with actor verification, live permission
 * checks (anti-TOCTOU), TTL expiration, and single-use atomic consumption.
 */
export function createLotteryConfirmHandler({
  lotteryStore,
  pendingConfirms,
  godIds,
  logger = null,
  nowFn = () => Date.now(),
}) {
  return async function handleLotteryConfirm(interaction) {
    if (!interaction?.isButton?.()) return;

    const match = LOT_CONFIRM_RE.exec(String(interaction.customId ?? ''));
    if (!match) return;

    const [, choice, confirmId] = match;
    const pending = pendingConfirms.get(confirmId);

    if (!pending || pending.expiresAtMs <= nowFn()) {
      pendingConfirms.delete(confirmId);
      await interaction.reply({
        content: 'This confirmation prompt has expired. Run the command again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.guildId || interaction.guildId !== pending.guildId) {
      await interaction.reply({
        content: 'Lottery confirmations are scoped to the originating server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.user?.id !== pending.actorId) {
      await interaction.reply({
        content: 'Only the moderator who initiated this confirmation can press Yes or No.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!canManageLottery(interaction, godIds)) {
      pendingConfirms.delete(confirmId);
      await interaction.reply({
        content: 'You no longer hold permission to manage lotteries in this server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Consume pending confirmation atomically before executing state change (prevents replay)
    pendingConfirms.delete(confirmId);

    if (choice === 'no') {
      const cancelEmbed = createUiEmbed({
        title: pending.action === 'start' ? 'Lottery Start Cancelled' : 'Lottery End Cancelled',
        subtitle: 'No changes were made.',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      await interaction.update({ embeds: [cancelEmbed], components: [] });
      return;
    }

    if (pending.action === 'start') {
      const res = lotteryStore.startLottery({
        guildId: pending.guildId,
        channelId: pending.channelId,
        hostId: pending.actorId,
      });

      if (!res.ok) {
        const errEmbed = createUiEmbed({
          title: 'Lottery Already Active',
          subtitle: 'Another lottery is already active in this server. End it before starting a new one.',
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_ERROR,
        });
        await interaction.update({ embeds: [errEmbed], components: [] });
        return;
      }

      logger?.info({
        event: 'lottery_started',
        guildId: pending.guildId,
        channelId: pending.channelId,
        lotteryId: res.lottery.id,
        hostId: pending.actorId,
      });

      const startedEmbed = createUiEmbed({
        title: '🎟️ Lottery Started',
        subtitle: `Ticket claims are now open! Members can use \`${pending.prefix}claim\` to receive their ticket.`,
        footerLeft: 'Claims open',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      await interaction.update({ embeds: [startedEmbed], components: [] });
      return;
    }

    const endRes = lotteryStore.endLottery({ guildId: pending.guildId });
    if (!endRes.ok) {
      const errEmbed = createUiEmbed({
        title: 'No Active Lottery',
        subtitle: 'There is no active lottery to end right now.',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      });
      await interaction.update({ embeds: [errEmbed], components: [] });
      return;
    }

    logger?.info({
      event: 'lottery_ended',
      guildId: pending.guildId,
      lotteryId: endRes.lottery.id,
      actorId: pending.actorId,
      ticketCount: endRes.lottery.ticketCount,
      winnerCount: endRes.lottery.winnerCount,
    });

    const endedEmbed = createUiEmbed({
      title: '🏁 Lottery Ended',
      subtitle: `Ticket claims are closed. Total tickets claimed: **${endRes.lottery.ticketCount}**.`,
      footerRight: BOT_BRAND,
      color: COLORS.ROSE_PURPLE,
    });
    await interaction.update({ embeds: [endedEmbed], components: [] });
  };
}
