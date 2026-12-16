import crypto from 'node:crypto';
import { PermissionFlagsBits } from 'discord.js';
import { BOT_BRAND, COLORS, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildGiveawayMessagePayload,
  buildWinnerAnnouncementPayload,
} from '../ui/giveawayView.js';
import { parseDurationMs } from '../utils/duration.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { SNOWFLAKE_RE, sanitizeDiscordCdnUrl } from '../utils/validation.js';

const WINNER_COUNT_RE = /^\d{1,2}$/;
const MAX_PRIZE_LENGTH = 256;

function buildUsageError(title, subtitle, lines, prefix) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        lines,
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}

/**
 * Creates `gstart` and `greroll` giveaway management commands with CSPRNG draws,
 * atomic SQLite persistence, guild/permission validation, and safe reply announcements.
 */
export function createGiveawayCommands({ giveawayStore, logger = null, nowFn = () => Date.now() }) {
  const gstart = {
    name: 'gstart',
    aliases: ['giveawaystart'],
    description: 'Start a giveaway: gstart <duration> <winners> <prize>',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 3000,

    async execute({ message, args, prefix, invokedBy, correlationId }) {
      const durationMs = parseDurationMs(args[0]);
      const rawWinners = String(args[1] ?? '').trim();
      const winnersOk = WINNER_COUNT_RE.test(rawWinners);
      const winnerCount = winnersOk ? Number.parseInt(rawWinners, 10) : 0;
      const prize = sanitizeSecretText(args.slice(2).join(' ')).trim().slice(0, MAX_PRIZE_LENGTH);

      if (!durationMs || winnerCount < 1 || winnerCount > 50 || !prize) {
        await message.reply(
          buildUsageError(
            'Invalid Giveaway Usage',
            'Provide a valid duration (`1s`..`30d`), winners (`1`..`50`), and prize.',
            [
              `${formatBadge('USE')} \`${prefix}gstart <duration> <winners> <prize>\``,
              `${formatBadge('EG')} \`${prefix}gstart 1h 2 Nitro Basic\``,
            ],
            prefix
          )
        );
        return;
      }

      const giveawayId = crypto.randomUUID();
      const endsAtMs = nowFn() + durationMs;
      const rawBanner =
        message.guild?.bannerURL?.({ size: 1024 }) ?? message.guild?.bannerURL?.() ?? null;
      const bannerUrl = sanitizeDiscordCdnUrl(rawBanner);
      const draftGiveaway = {
        id: giveawayId,
        guildId: message.guildId,
        channelId: message.channel?.id ?? message.channelId,
        hostId: message.author.id,
        prize,
        bannerUrl,
        winnerCount,
        endsAtMs,
        status: 'active',
        winners: [],
        entryCount: 0,
      };

      const payload = buildGiveawayMessagePayload(draftGiveaway);
      const sentMessage =
        typeof message.channel?.send === 'function'
          ? await message.channel.send(payload)
          : await message.reply(payload);

      try {
        giveawayStore.createGiveaway({
          ...draftGiveaway,
          messageId: sentMessage.id,
        });
      } catch (err) {
        await sentMessage.delete?.().catch(() => {});
        throw err;
      }

      if (typeof sentMessage.react === 'function') {
        await sentMessage.react('🎁').catch((err) => {
          logger?.warn({
            event: 'giveaway_react_seed_failed',
            correlationId,
            guildId: message.guildId,
            messageId: sentMessage.id,
            err,
          });
        });
      }

      logger?.info({
        event: 'giveaway_started',
        correlationId,
        guildId: message.guildId,
        channelId: draftGiveaway.channelId,
        giveawayId,
        messageId: sentMessage.id,
        hostId: message.author.id,
        winnerCount,
        durationMs,
        invokedBy,
      });
    },
  };

  const greroll = {
    name: 'greroll',
    aliases: ['reroll'],
    description: 'Reroll an ended giveaway by replying to the giveaway message',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 3000,

    async execute({ message, args, prefix, invokedBy, correlationId }) {
      const ref = message.reference;
      if (!ref?.messageId) {
        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: 'Reply Required',
                subtitle: `Please reply to the giveaway message you want to reroll, then run \`${prefix}greroll\`.`,
                footerLeft: `Prefix: ${prefix}`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (
        (ref.guildId && ref.guildId !== message.guildId) ||
        !SNOWFLAKE_RE.test(String(ref.messageId))
      ) {
        await message.reply(
          buildUsageError(
            'Invalid Giveaway Reference',
            'Please reply to a giveaway message inside this server.',
            [],
            prefix
          )
        );
        return;
      }

      const rawCount = String(args[0] ?? '').trim();
      const rerollCount = WINNER_COUNT_RE.test(rawCount) ? Number.parseInt(rawCount, 10) : 1;

      const outcome = giveawayStore.rerollGiveaway({
        guildId: message.guildId,
        messageId: ref.messageId,
        count: rerollCount,
      });

      if (!outcome.ok) {
        const reasonMap = {
          not_found: ['Not a Giveaway', 'That replied message is not a tracked giveaway in this server.'],
          still_active: ['Giveaway Still Running', 'Wait until this giveaway ends before rerolling it.'],
          no_entries: ['No Entries', 'No one entered this giveaway, so no winner can be drawn.'],
        };
        const [title, subtitle] = reasonMap[outcome.reason] ?? ['Reroll Failed', 'Could not reroll this giveaway.'];
        await message.reply(buildUsageError(title, subtitle, [], prefix));
        return;
      }

      logger?.info({
        event: 'giveaway_rerolled',
        correlationId,
        guildId: message.guildId,
        giveawayId: outcome.giveaway.id,
        messageId: ref.messageId,
        userId: message.author.id,
        winners: outcome.winners,
        invokedBy,
      });

      const announcement = buildWinnerAnnouncementPayload({
        giveaway: outcome.giveaway,
        winners: outcome.winners,
        isReroll: true,
      });

      const refChannelId = ref.channelId ?? message.channelId;
      const targetMsg =
        refChannelId === (message.channel?.id ?? message.channelId)
          ? await message.channel?.messages?.fetch?.(ref.messageId).catch(() => null)
          : null;

      if (targetMsg && typeof targetMsg.reply === 'function') {
        await targetMsg.reply(announcement);
        return;
      }
      await message.reply(announcement);
    },
  };

  return [gstart, greroll];
}
