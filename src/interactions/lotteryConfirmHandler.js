import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { createUiEmbed } from '../ui/embedBuilder.js';
import { buildLotteryReminderPayload } from '../ui/lotteryView.js';

const LOT_CONFIRM_RE = /^lot:confirm:(yes|no):([a-f0-9-]{8,64})$/i;

function canManageLottery(interaction, godIds) {
  if (godIds?.has?.(interaction.user?.id)) return true;
  const perms = interaction.member?.permissions;
  if (!perms || typeof perms.has !== 'function') return false;
  return (
    perms.has(PermissionFlagsBits.ManageGuild) || perms.has(PermissionFlagsBits.ManageEvents)
  );
}

function getCancelledTitle(action) {
  if (action === 'start') return 'Lottery Start Cancelled';
  if (action === 'end') return 'Lottery End Cancelled';
  return 'Lottery Reminder Cancelled';
}

/**
 * Handles `lot:confirm:(yes|no):<id>` interactions with actor verification, live permission
 * checks (anti-TOCTOU), TTL expiration, paced reminder DM dispatch, and single-use consumption.
 */
export function createLotteryConfirmHandler({
  lotteryStore,
  pendingConfirms,
  godIds,
  blueprintLoader = null,
  client = null,
  logger = null,
  nowFn = () => Date.now(),
  delayFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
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
        title: getCancelledTitle(pending.action),
        subtitle: 'No changes were made.',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      await interaction.update({ embeds: [cancelEmbed], components: [] });
      return;
    }

    if (pending.action === 'start') {
      let snapshotToPersist = pending.snapshot ?? null;
      if (blueprintLoader && typeof blueprintLoader.loadAndValidate === 'function') {
        const freshVal = await blueprintLoader.loadAndValidate();
        if (!freshVal.ok) {
          const invalidEmbed = createUiEmbed({
            title: 'Ticket Blueprint Validation Failed',
            subtitle: `Cannot start lottery because \`assets/ticket-blueprint/\` is invalid:\n${freshVal.errors
              .slice(0, 5)
              .map((e) => `• ${e}`)
              .join('\n')}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          });
          await interaction.update({ embeds: [invalidEmbed], components: [] });
          return;
        }
        snapshotToPersist = {
          imagePng: freshVal.imageBuffer,
          detailsJson: freshVal.detailsJson,
          imageSha256: freshVal.imageSha256,
          detailsSha256: freshVal.detailsSha256,
        };
      }

      const res = lotteryStore.startLottery({
        guildId: pending.guildId,
        channelId: pending.channelId,
        hostId: pending.actorId,
        snapshot: snapshotToPersist,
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
        imageSha256: res.snapshotHashes?.imageSha256 ?? null,
        detailsSha256: res.snapshotHashes?.detailsSha256 ?? null,
        hostId: pending.actorId,
      });

      const snapNote = res.snapshotHashes
        ? `\nImmutable Ticket Snapshot Captured (\`${res.snapshotHashes.imageSha256.slice(0, 12)}\`).`
        : '';
      const startedEmbed = createUiEmbed({
        title: '🎟️ Lottery Started',
        subtitle: `Ticket claims are now open! Members can use \`${pending.prefix}claim\` to receive their ticket.${snapNote}\nSet a new VC/Stage channel with \`${pending.prefix}vc set <#voice-or-stage>\` before running \`${pending.prefix}reminder\` or \`${pending.prefix}draw\`.`,
        footerLeft: 'Claims open',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      await interaction.update({ embeds: [startedEmbed], components: [] });
      return;
    }

    if (pending.action === 'reminder') {
      const recipientData = lotteryStore.listTicketRecipients(pending.guildId);
      if (!recipientData.lottery || !recipientData.requiredVcChannelId) {
        const noVcEmbed = createUiEmbed({
          title: 'Voice / Stage Channel Not Set',
          subtitle: `Reminders cannot start until a channel is set. Run \`${pending.prefix}vc set <#voice-or-stage>\` first.`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_ERROR,
        });
        await interaction.update({ embeds: [noVcEmbed], components: [] });
        return;
      }
      if (recipientData.userIds.length === 0) {
        const emptyEmbed = createUiEmbed({
          title: 'No Ticket Holders',
          subtitle: 'No ticket holders are registered for reminders.',
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_ERROR,
        });
        await interaction.update({ embeds: [emptyEmbed], components: [] });
        return;
      }

      const supportsEditReply = typeof interaction.editReply === 'function';
      if (supportsEditReply) {
        const progressEmbed = createUiEmbed({
          title: '⏳ Sending Lottery Reminders',
          subtitle: `Delivering DMs to **${recipientData.userIds.length}** ticket holder(s)...`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        });
        await interaction.update({ embeds: [progressEmbed], components: [] });
      }

      const dmPayload = buildLotteryReminderPayload({
        guildId: pending.guildId,
        guildName: interaction.guild?.name ?? pending.guildName ?? 'this server',
        vcChannelId: recipientData.requiredVcChannelId,
      });

      const userResolver = client ?? interaction.client;
      let deliveredCount = 0;
      let failedCount = 0;

      for (let i = 0; i < recipientData.userIds.length; i++) {
        const targetId = recipientData.userIds[i];
        try {
          const user = await userResolver?.users?.fetch?.(targetId);
          if (!user || typeof user.send !== 'function') {
            failedCount += 1;
          } else {
            await user.send(dmPayload);
            deliveredCount += 1;
          }
        } catch {
          failedCount += 1;
        }
        if (i < recipientData.userIds.length - 1) {
          await delayFn(100);
        }
      }

      logger?.info({
        event: 'lottery_reminder_sent',
        guildId: pending.guildId,
        lotteryId: recipientData.lottery.id,
        actorId: pending.actorId,
        deliveredCount,
        failedCount,
      });

      const summaryEmbed = createUiEmbed({
        title: '📬 Lottery Reminder Sent',
        subtitle: `Delivered: **${deliveredCount}** · Closed / Failed DMs: **${failedCount}**`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      if (supportsEditReply) {
        await interaction.editReply({ embeds: [summaryEmbed], components: [] });
      } else {
        await interaction.update({ embeds: [summaryEmbed], components: [] });
      }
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
