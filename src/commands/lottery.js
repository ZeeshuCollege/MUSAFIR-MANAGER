import crypto from 'node:crypto';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { BOT_BRAND, COLORS, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildLotteryConfirmPayload,
  buildLotteryDrawPayload,
  buildLotteryListPayload,
  buildLotteryRerollPayload,
} from '../ui/lotteryView.js';
import { MAX_LOTTERY_POSITION } from '../db/lotteryStore.js';
import { createBlueprintRegistry } from '../services/ticketBlueprintRegistry.js';
import {
  buildEventContext,
  buildRenderedTicketDelivery,
  extractTicketUserProfile,
} from '../services/ticketDelivery.js';
import { formatIstDateUpper, formatIstTime12h } from '../utils/istTime.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { sanitizeDiscordCdnUrl } from '../utils/validation.js';

export const DEFAULT_LOTTERY_BLUEPRINT_ID = 'strangerz-raffle-v1';

const POSITION_RE = /^\d{1,3}$/;
const CONFIRM_TTL_MS = 60_000;
const MAX_PENDING_CONFIRMS = 500;

function buildErrorEmbed(title, subtitle, prefix) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}

function prunePendingConfirms(pendingConfirms, nowMs) {
  for (const [id, entry] of pendingConfirms) {
    if (entry.expiresAtMs <= nowMs) pendingConfirms.delete(id);
  }
  while (pendingConfirms.size >= MAX_PENDING_CONFIRMS) {
    const oldestKey = pendingConfirms.keys().next().value;
    if (!oldestKey) break;
    pendingConfirms.delete(oldestKey);
  }
}

async function resolveWinnerContext(guild, userId, requiredVcChannelId) {
  const member =
    guild?.members?.cache?.get?.(userId) ?? (await guild?.members?.fetch?.(userId).catch(() => null));
  const cachedVc =
    guild?.voiceStates?.cache?.get?.(userId)?.channelId ?? member?.voice?.channelId ?? null;
  const freshVc =
    cachedVc ?? (await guild?.voiceStates?.fetch?.(userId).catch(() => null))?.channelId ?? null;
  const inRequiredVc = Boolean(requiredVcChannelId && freshVc === requiredVcChannelId);
  const rawAvatar = member?.displayAvatarURL?.() ?? member?.user?.displayAvatarURL?.() ?? null;
  return {
    vcChannelId: inRequiredVc ? requiredVcChannelId : null,
    avatarURL: sanitizeDiscordCdnUrl(rawAvatar),
  };
}

/**
 * Creates the 6 lottery management & participation commands:
 * `start`, `end`, `claim`, `draw <position>`, `reroll <position>`, and `list`.
 */
export function createLotteryCommands({
  lotteryStore,
  pendingConfirms = new Map(),
  blueprintRegistry = createBlueprintRegistry(),
  renderOptions = {},
  logger = null,
  nowFn = () => Date.now(),
}) {
  function createConfirmationCommand(action) {
    const isStart = action === 'start';
    return {
      name: action,
      aliases: [],
      description: isStart ? 'Ask confirmation to start a new lottery: start [blueprint-id]' : 'Ask confirmation to end the active lottery',
      guildOnly: true,
      godOnly: false,
      anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
      cooldownMs: 3000,

      async execute({ message, args, prefix }) {
        const active = lotteryStore.getActiveLottery(message.guildId);
        if (isStart && active) {
          await message.reply(
            buildErrorEmbed(
              'Lottery Already Active',
              `A lottery is already active in this server. End it with \`${prefix}end\` first.`,
              prefix
            )
          );
          return;
        }
        if (!isStart && !active) {
          await message.reply(
            buildErrorEmbed('No Active Lottery', 'There is no active lottery to end right now.', prefix)
          );
          return;
        }

        const nowMs = nowFn();
        let blueprintId = null;
        if (isStart) {
          if (args[0]) {
            const requestedId = String(args[0]).trim();
            const val = await blueprintRegistry.validateBlueprint(requestedId);
            if (!val.ok) {
              await message.reply(
                buildErrorEmbed(
                  `Blueprint Invalid: ${requestedId.slice(0, 64)}`,
                  val.errors.slice(0, 6).map((e) => `• ${e}`).join('\n'),
                  prefix
                )
              );
              return;
            }
            blueprintId = val.blueprint.id;
          } else {
            const defaultVal = await blueprintRegistry.validateBlueprint(DEFAULT_LOTTERY_BLUEPRINT_ID);
            if (defaultVal.ok) {
              blueprintId = defaultVal.blueprint.id;
            }
          }
        }

        const eventMeta = isStart
          ? {
              title: sanitizeSecretText(message.guild?.name ?? 'MUSAFIR RAFFLE').toUpperCase().slice(0, 80),
              displayDate: formatIstDateUpper(nowMs),
              displayTime: formatIstTime12h(nowMs),
              hostName: sanitizeSecretText(
                message.member?.displayName ?? message.author?.globalName ?? message.author?.username ?? 'HOST'
              ).slice(0, 48),
            }
          : null;

        prunePendingConfirms(pendingConfirms, nowMs);
        const confirmId = crypto.randomUUID();
        pendingConfirms.set(confirmId, {
          action,
          guildId: message.guildId,
          channelId: message.channel?.id ?? message.channelId,
          actorId: message.author.id,
          blueprintId,
          eventMeta,
          prefix,
          expiresAtMs: nowMs + CONFIRM_TTL_MS,
        });

        await message.reply(
          buildLotteryConfirmPayload({
            action,
            confirmId,
            ownerId: message.author.id,
          })
        );
      },
    };
  }

  const claim = {
    name: 'claim',
    aliases: [],
    description: 'Claim a lottery ticket via DM or private thread under the lottery channel',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 3000,

    async execute({ message, prefix, correlationId }) {
      const claimRes = lotteryStore.claimTicket({
        guildId: message.guildId,
        userId: message.author.id,
      });

      if (!claimRes.ok) {
        await message.reply(
          buildErrorEmbed(
            'No Active Lottery',
            'There is currently no active lottery open for ticket claims.',
            prefix
          )
        );
        return;
      }

      if (claimRes.alreadyClaimed) {
        if (claimRes.ticket.deliveryMethod !== 'pending') {
          await message.react('✅').catch(() => {});
          await message.reply(
            buildSafeReplyPayload({
              embeds: [
                createUiEmbed({
                  title: 'Ticket Already Claimed',
                  subtitle: 'You have already claimed your ticket for this lottery. Check your DMs or private ticket thread.',
                  footerLeft: `Prefix: ${prefix}`,
                  footerRight: BOT_BRAND,
                  color: COLORS.ROSE_PURPLE,
                }),
              ],
            })
          );
          return;
        }
      }

      const { lottery, ticket } = claimRes;
      const userProfile = extractTicketUserProfile({ author: message.author, member: message.member });
      const deliveryRes = await buildRenderedTicketDelivery({
        blueprintId: lottery.blueprintId,
        blueprintRegistry,
        user: userProfile,
        ticketNumber: ticket.ticketNumber,
        claimedAtMs: ticket.claimedAtMs,
        eventContext: buildEventContext({
          guild: message.guild,
          lottery,
          blueprintId: lottery.blueprintId,
        }),
        renderOptions,
      });

      if (!deliveryRes.ok) {
        if (!claimRes.alreadyClaimed) {
          lotteryStore.rollbackPendingTicket({ lotteryId: lottery.id, userId: message.author.id });
        }
        logger?.error({
          event: 'lottery_blueprint_render_blocked',
          correlationId,
          guildId: message.guildId,
          lotteryId: lottery.id,
          blueprintId: deliveryRes.blueprintId,
          errors: deliveryRes.errors,
        });
        await message.reply(
          buildErrorEmbed(
            'Ticket Blueprint Error',
            `Configured ticket blueprint \`${deliveryRes.blueprintId}\` failed validation and cannot fall back automatically:\n${deliveryRes.errors
              .slice(0, 5)
              .map((e) => `• ${e}`)
              .join('\n')}`,
            prefix
          )
        );
        return;
      }

      const ticketPayload = deliveryRes.payload;

      let deliveredVia = null;
      let threadId = null;

      try {
        await message.author.send(ticketPayload);
        deliveredVia = 'dm';
      } catch {
        // Fallback: create a strictly private thread under the lottery channel for bot + user only
        try {
          const cachedChannel = message.guild?.channels?.cache?.get?.(lottery.channelId);
          const lotteryChannel =
            cachedChannel ??
            (await message.guild?.channels?.fetch?.(lottery.channelId).catch(() => null));
          if (lotteryChannel && typeof lotteryChannel.threads?.create === 'function') {
            const safeSlug = sanitizeSecretText(message.author?.username ?? message.author.id)
              .replace(/[^a-z0-9_-]/gi, '')
              .slice(0, 24) || 'member';
            const thread = await lotteryChannel.threads.create({
              name: `ticket-${ticket.ticketNumber}-${safeSlug}`.slice(0, 90),
              type: ChannelType.PrivateThread,
              invitable: false,
              reason: sanitizeSecretText(`Lottery ticket #${ticket.ticketNumber} (${message.author.id})`).slice(0, 512),
            });
            if (typeof thread.members?.add === 'function') {
              await thread.members.add(message.author.id);
            }
            await thread.send(ticketPayload);
            deliveredVia = 'thread';
            threadId = thread.id;
          }
        } catch (threadErr) {
          logger?.warn({
            event: 'lottery_thread_fallback_failed',
            correlationId,
            guildId: message.guildId,
            lotteryId: lottery.id,
            userId: message.author.id,
            err: threadErr,
          });
        }
      }

      if (!deliveredVia) {
        lotteryStore.rollbackPendingTicket({ lotteryId: lottery.id, userId: message.author.id });
        await message.reply(
          buildErrorEmbed(
            'Ticket Delivery Failed',
            'Your DMs are closed and I could not create a private ticket thread in the lottery channel.',
            prefix
          )
        );
        return;
      }

      lotteryStore.markTicketDelivered({
        lotteryId: lottery.id,
        userId: message.author.id,
        deliveryMethod: deliveredVia,
        threadId,
      });

      await message.react('✅').catch(() => {});

      logger?.info({
        event: 'lottery_ticket_claimed',
        correlationId,
        guildId: message.guildId,
        lotteryId: lottery.id,
        userId: message.author.id,
        ticketNumber: ticket.ticketNumber,
        deliveryMethod: deliveredVia,
      });
    },
  };

  function parsePositionArg(rawArg) {
    const s = String(rawArg ?? '').trim();
    if (!POSITION_RE.test(s)) return null;
    const pos = Number.parseInt(s, 10);
    return pos >= 1 && pos <= MAX_LOTTERY_POSITION ? pos : null;
  }

  const draw = {
    name: 'draw',
    aliases: [],
    description: 'Draw a random winner for a lottery position: draw <position>',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 2000,

    async execute({ message, args, prefix, invokedBy, correlationId }) {
      const position = parsePositionArg(args[0]);
      if (!position) {
        await message.reply(
          buildErrorEmbed(
            'Invalid Position',
            `Specify a position between \`1\` and \`${MAX_LOTTERY_POSITION}\`, e.g. \`${prefix}draw 1\`.`,
            prefix
          )
        );
        return;
      }

      const res = lotteryStore.drawPosition({ guildId: message.guildId, position });
      if (!res.ok) {
        const msgMap = {
          no_lottery: ['No Lottery Found', `Start a lottery first using \`${prefix}start\`.`],
          vc_not_set: [
            'Voice / Stage Channel Not Set',
            `Drawing cannot start until a channel is set. Run \`${prefix}vc set <#voice-or-stage>\` first.`,
          ],
          already_drawn: [
            'Position Already Drawn',
            `Position #${position} already has winner <@${res.existingWinner?.userId}> (Ticket #${res.existingWinner?.ticketNumber}). Use \`${prefix}reroll ${position}\` instead.`,
          ],
          no_eligible_tickets: [
            'No Eligible Tickets',
            'There are no remaining unclaimed-win tickets available for this draw.',
          ],
        };
        const [title, subtitle] = msgMap[res.reason] ?? ['Draw Failed', 'Could not draw a winner for that position.'];
        await message.reply(buildErrorEmbed(title, subtitle, prefix));
        return;
      }

      const { vcChannelId, avatarURL } = await resolveWinnerContext(
        message.guild,
        res.winner.userId,
        res.requiredVcChannelId
      );
      logger?.info({
        event: 'lottery_position_drawn',
        correlationId,
        guildId: message.guildId,
        lotteryId: res.lottery.id,
        position,
        winnerId: res.winner.userId,
        ticketNumber: res.winner.ticketNumber,
        invokedBy,
      });

      await message.reply(
        buildLotteryDrawPayload({
          position,
          winner: res.winner,
          vcChannelId,
          avatarURL,
          timestampMs: nowFn(),
        })
      );
    },
  };

  const reroll = {
    name: 'reroll',
    aliases: [],
    description: 'Reroll the winner for a drawn lottery position: reroll <position>',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 2000,

    async execute({ message, args, prefix, invokedBy, correlationId }) {
      const position = parsePositionArg(args[0]);
      if (!position) {
        await message.reply(
          buildErrorEmbed(
            'Invalid Position',
            `Specify a position between \`1\` and \`${MAX_LOTTERY_POSITION}\`, e.g. \`${prefix}reroll 1\`.`,
            prefix
          )
        );
        return;
      }

      const res = lotteryStore.rerollPosition({ guildId: message.guildId, position });
      if (!res.ok) {
        const msgMap = {
          no_lottery: ['No Lottery Found', `Start a lottery first using \`${prefix}start\`.`],
          vc_not_set: [
            'Voice / Stage Channel Not Set',
            `Rerolling cannot start until a channel is set. Run \`${prefix}vc set <#voice-or-stage>\` first.`,
          ],
          not_drawn: [
            'Position Not Drawn',
            `No winner has been drawn for Position #${position} yet. Run \`${prefix}draw ${position}\` first.`,
          ],
          no_eligible_tickets: [
            'No Eligible Tickets',
            'There are no remaining eligible ticket holders to reroll to.',
          ],
        };
        const [title, subtitle] = msgMap[res.reason] ?? ['Reroll Failed', 'Could not reroll that position.'];
        await message.reply(buildErrorEmbed(title, subtitle, prefix));
        return;
      }

      const { vcChannelId, avatarURL } = await resolveWinnerContext(
        message.guild,
        res.winner.userId,
        res.requiredVcChannelId
      );
      logger?.info({
        event: 'lottery_position_rerolled',
        correlationId,
        guildId: message.guildId,
        lotteryId: res.lottery.id,
        position,
        previousWinnerId: res.previousWinner.userId,
        winnerId: res.winner.userId,
        ticketNumber: res.winner.ticketNumber,
        invokedBy,
      });

      await message.reply(
        buildLotteryRerollPayload({
          position,
          previousWinner: res.previousWinner,
          winner: res.winner,
          vcChannelId,
          avatarURL,
          timestampMs: nowFn(),
        })
      );
    },
  };

  const list = {
    name: 'list',
    aliases: [],
    description: 'List all lottery winners ordered by position',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 3000,

    async execute({ message, prefix }) {
      const data = lotteryStore.listWinners({ guildId: message.guildId, page: 1, pageSize: 10 });
      if (!data.lottery) {
        await message.reply(
          buildErrorEmbed(
            'No Lottery Found',
            `No lottery has been started yet in this server. Use \`${prefix}start\` to begin one.`,
            prefix
          )
        );
        return;
      }

      await message.reply(buildLotteryListPayload({ data, ownerId: message.author.id }));
    },
  };

  const reminder = {
    name: 'reminder',
    aliases: [],
    description: 'Ask confirmation and DM all ticket holders that the lottery is about to start',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 5000,

    async execute({ message, prefix }) {
      const recipients = lotteryStore.listTicketRecipients(message.guildId);
      if (!recipients.lottery) {
        await message.reply(
          buildErrorEmbed('No Lottery Found', `Start a lottery first using \`${prefix}start\`.`, prefix)
        );
        return;
      }
      if (!recipients.requiredVcChannelId) {
        await message.reply(
          buildErrorEmbed(
            'Voice / Stage Channel Not Set',
            `Reminders cannot start until a channel is set. Run \`${prefix}vc set <#voice-or-stage>\` first.`,
            prefix
          )
        );
        return;
      }
      if (recipients.userIds.length === 0) {
        await message.reply(
          buildErrorEmbed('No Ticket Holders', 'No members have claimed a lottery ticket yet.', prefix)
        );
        return;
      }

      const nowMs = nowFn();
      prunePendingConfirms(pendingConfirms, nowMs);
      const confirmId = crypto.randomUUID();
      pendingConfirms.set(confirmId, {
        action: 'reminder',
        guildId: message.guildId,
        guildName: message.guild?.name ?? 'this server',
        channelId: message.channel?.id ?? message.channelId,
        actorId: message.author.id,
        prefix,
        expiresAtMs: nowMs + CONFIRM_TTL_MS,
      });

      await message.reply(
        buildLotteryConfirmPayload({
          action: 'reminder',
          confirmId,
          ownerId: message.author.id,
          recipientCount: recipients.userIds.length,
        })
      );
    },
  };

  return [
    createConfirmationCommand('start'),
    createConfirmationCommand('end'),
    claim,
    draw,
    reroll,
    list,
    reminder,
  ];
}
