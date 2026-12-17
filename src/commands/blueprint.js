import { PermissionFlagsBits, AttachmentBuilder, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { formatIstDateTime, formatIstDateUpper, formatIstTime12h } from '../utils/istTime.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { renderTicketFromBlueprint } from '../services/ticketRenderer.js';
import {
  buildEventContext,
  buildRenderedTicketDelivery,
  extractTicketUserProfile,
} from '../services/ticketDelivery.js';
import { SNOWFLAKE_RE } from '../utils/validation.js';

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

function formatErrorList(errors) {
  const visible = errors.slice(0, 8).map((err) => `• ${err}`);
  if (errors.length > 8) visible.push(`• ...and ${errors.length - 8} more issue(s).`);
  return visible.join('\n');
}

/**
 * Prefix command group for managing ChatGPT-authored ticket blueprints:
 * - `blueprint list`
 * - `blueprint validate <id>`
 * - `blueprint preview <id> [@user]`
 * - `blueprint set <id>`
 */
export function createBlueprintCommand({
  blueprintRegistry,
  lotteryStore = null,
  logger = null,
  renderOptions = {},
  nowFn = () => Date.now(),
}) {
  return {
    name: 'blueprint',
    aliases: ['bp'],
    description: 'Manage manual ticket blueprints (`list`, `validate`, `preview`, `set`)',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 3000,

    async execute({ message, args, prefix, correlationId }) {
      const sub = String(args[0] ?? 'list').trim().toLowerCase();

      if (sub === 'list') {
        const entries = await blueprintRegistry.listBlueprints();
        if (entries.length === 0) {
          await message.reply(
            buildSafeReplyPayload({
              embeds: [
                createUiEmbed({
                  title: 'Ticket Blueprints',
                  subtitle:
                    'No blueprint folders found under `assets/ticket-blueprints/`.\nCreate `assets/ticket-blueprints/<id>/background.png` and `blueprint.json` to add one.',
                  footerLeft: `Prefix: ${prefix}`,
                  footerRight: BOT_BRAND,
                  color: COLORS.ROSE_PURPLE,
                }),
              ],
            })
          );
          return;
        }

        const lines = entries.map((entry) => {
          if (entry.ok) {
            const bp = entry.blueprint;
            return `✅ **\`${bp.id}\`** — \`${bp.dimensions.width}×${bp.dimensions.height}\` (${bp.imageFilename})`;
          }
          return `❌ **\`${entry.blueprintId}\`** — ${entry.errors[0]}`;
        });

        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: 'Ticket Blueprints',
                subtitle: lines.join('\n'),
                footerLeft: `${entries.length} discovered | ${prefix}bp preview <id>`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (sub === 'event') {
        if (!lotteryStore) {
          await message.reply(buildErrorEmbed('Lottery Store Unavailable', 'Lottery system is not enabled.', prefix));
          return;
        }
        const rawSpec = args.slice(1).join(' ');
        const parts = rawSpec.split('|').map((s) => sanitizeSecretText(s).replace(/[\r\n]/g, ' ').trim());
        const [title, displayDate, displayTime, hostArg] = parts;
        if (!title || !displayDate || !displayTime) {
          await message.reply(
            buildErrorEmbed(
              'Event Details Required',
              `Format: \`${prefix}bp event <Event Title> | <Event Date> | <Event Time> | [Host Name]\`\nExample: \`${prefix}bp event STRANGERZ RAFFLE | DEC 25, 2026 | 09:00 PM IST | RASHIKA\``,
              prefix
            )
          );
          return;
        }
        const hostName =
          hostArg ||
          message.member?.displayName ||
          message.author?.globalName ||
          message.author?.username ||
          'HOST';

        const metaRes = lotteryStore.setEventMetadata({
          guildId: message.guildId,
          eventMeta: {
            title: title.slice(0, 80),
            displayDate: displayDate.slice(0, 40),
            displayTime: displayTime.slice(0, 40),
            hostName: hostName.slice(0, 48),
          },
        });
        if (!metaRes.ok) {
          await message.reply(
            buildErrorEmbed(
              'No Lottery Found',
              `Start a lottery first using \`${prefix}start\`, then set its event details.`,
              prefix
            )
          );
          return;
        }

        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: '🎟️ Event Ticket Details Saved',
                subtitle: [
                  `**Title:** ${escapeMarkdown(metaRes.eventMeta.title)}`,
                  `**Date / Time:** ${escapeMarkdown(metaRes.eventMeta.displayDate)} | ${escapeMarkdown(metaRes.eventMeta.displayTime)}`,
                  `**Host:** ${escapeMarkdown(metaRes.eventMeta.hostName)}`,
                ].join('\n'),
                footerLeft: `Prefix: ${prefix}`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      const targetId = String(args[1] ?? '').trim();
      if (!targetId) {
        await message.reply(
          buildErrorEmbed(
            'Blueprint ID Required',
            `Usage: \`${prefix}blueprint ${sub} <blueprint-id>\``,
            prefix
          )
        );
        return;
      }

      if (sub === 'validate') {
        const res = await blueprintRegistry.validateBlueprint(targetId);
        if (!res.ok) {
          await message.reply(
            buildErrorEmbed(
              `Blueprint Invalid: ${escapeMarkdown(targetId)}`,
              formatErrorList(res.errors),
              prefix
            )
          );
          return;
        }

        const bp = res.blueprint;
        const countByType = (cls) => bp.dynamicElements.filter((el) => el.classification === cls).length;
        const summary = [
          `**ID:** \`${bp.id}\``,
          `**Image:** \`${bp.imageFilename}\` (\`${bp.dimensions.width}×${bp.dimensions.height}\`)`,
          `**Avatar Slots:** ${bp.avatar.length} (${bp.avatar.map((a) => `${a.shape}/${a.crop.fit}`).join(', ')})`,
          `**BAKED (Untouched):** ${bp.bakedElements.length}`,
          `**Editable Dynamic Inventory:** USER=${countByType('USER_DYNAMIC')} · EVENT=${countByType('EVENT_DYNAMIC')} · MANUAL=${countByType('MANUAL_DYNAMIC')}`,
        ].join('\n');

        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: `✅ Blueprint Valid: ${bp.id}`,
                subtitle: summary,
                footerLeft: `Use ${prefix}bp preview ${bp.id}`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (sub === 'preview') {
        const res = await blueprintRegistry.validateBlueprint(targetId);
        if (!res.ok) {
          await message.reply(
            buildErrorEmbed(
              `Preview Blocked: ${escapeMarkdown(targetId)}`,
              formatErrorList(res.errors),
              prefix
            )
          );
          return;
        }

        const mentionedMember = message.mentions?.members?.first?.() ?? null;
        const mentionedUser = message.mentions?.users?.first?.() ?? null;
        const sampleProfile = mentionedUser
          ? extractTicketUserProfile({ author: mentionedUser, member: mentionedMember })
          : extractTicketUserProfile({ author: message.author, member: message.member });

        const claimedAtMs = nowFn();
        const activeLottery = lotteryStore?.getActiveLottery?.(message.guildId) ?? null;
        const previewCtx = buildEventContext({
          guild: message.guild,
          lottery: activeLottery,
          blueprintId: res.blueprint.id,
          fallbackHostName: sampleProfile.username,
        });
        if (!previewCtx['event.title']) {
          const fallbackTitle = sanitizeSecretText(message.guild?.name ?? 'STRANGERZ RAFFLE').toUpperCase().slice(0, 80);
          previewCtx.title = fallbackTitle;
          previewCtx['event.title'] = fallbackTitle;
        }
        if (!previewCtx['event.displayDate']) {
          const d = formatIstDateUpper(claimedAtMs);
          previewCtx.displayDate = d;
          previewCtx['event.displayDate'] = d;
        }
        if (!previewCtx['event.displayTime']) {
          const t = formatIstTime12h(claimedAtMs);
          previewCtx.displayTime = t;
          previewCtx['event.displayTime'] = t;
        }
        const rendered = await renderTicketFromBlueprint({
          blueprint: res.blueprint,
          user: sampleProfile,
          ticketNumber: 103,
          claimedAtMs,
          eventContext: previewCtx,
          ...renderOptions,
        });

        const previewEmbed = createUiEmbed({
          title: `🎟️ Blueprint Preview: ${res.blueprint.id}`,
          subtitle: [
            `Rendered sample ticket **#103** for **${escapeMarkdown(sampleProfile.username)}**`,
            `Dimensions preserved: \`${rendered.width}×${rendered.height}\` · Claimed: ${formatIstDateTime(claimedAtMs)}`,
          ].join('\n'),
          footerLeft: `Run ${prefix}bp set ${res.blueprint.id} to assign`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        });

        await message.reply({
          embeds: [previewEmbed],
          files: [new AttachmentBuilder(rendered.buffer, { name: `preview-${res.blueprint.id}.png` })],
          allowedMentions: { parse: [], repliedUser: false },
        });
        return;
      }

      if (sub === 'set') {
        if (!lotteryStore) {
          await message.reply(buildErrorEmbed('Lottery Store Unavailable', 'Lottery system is not enabled.', prefix));
          return;
        }

        const res = await blueprintRegistry.validateBlueprint(targetId);
        if (!res.ok) {
          await message.reply(
            buildErrorEmbed(
              `Blueprint Invalid: ${escapeMarkdown(targetId)}`,
              formatErrorList(res.errors),
              prefix
            )
          );
          return;
        }

        const setRes = lotteryStore.setBlueprintId({
          guildId: message.guildId,
          blueprintId: res.blueprint.id,
        });
        if (!setRes.ok) {
          await message.reply(
            buildErrorEmbed(
              'No Lottery Found',
              `Start a lottery first using \`${prefix}start ${res.blueprint.id}\`, then assign a blueprint.`,
              prefix
            )
          );
          return;
        }

        logger?.info({
          event: 'lottery_blueprint_assigned',
          correlationId,
          guildId: message.guildId,
          lotteryId: setRes.lotteryId,
          blueprintId: res.blueprint.id,
          actorId: message.author.id,
        });

        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: '🎟️ Ticket Blueprint Assigned',
                subtitle: `Active lottery now uses blueprint **\`${res.blueprint.id}\`** (\`${res.blueprint.dimensions.width}×${res.blueprint.dimensions.height}\`).`,
                footerLeft: `Prefix: ${prefix}`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (sub === 'reissue') {
        if (!lotteryStore) {
          await message.reply(buildErrorEmbed('Lottery Store Unavailable', 'Lottery system is not enabled.', prefix));
          return;
        }
        const mentionMatch = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/.exec(targetId);
        const targetUserId = mentionMatch ? (mentionMatch[1] ?? mentionMatch[2]) : null;
        if (!targetUserId || !SNOWFLAKE_RE.test(targetUserId)) {
          await message.reply(
            buildErrorEmbed('User Required', `Mention or provide a valid user ID: \`${prefix}bp reissue @user\`.`, prefix)
          );
          return;
        }

        const ticketLookup = lotteryStore.getUserTicket({ guildId: message.guildId, userId: targetUserId });
        if (!ticketLookup.ok) {
          await message.reply(
            buildErrorEmbed(
              'Ticket Not Found',
              `<@${targetUserId}> does not have a registered ticket in the current lottery.`,
              prefix
            )
          );
          return;
        }

        const targetMember =
          message.guild?.members?.cache?.get?.(targetUserId) ??
          (await message.guild?.members?.fetch?.(targetUserId).catch(() => null));
        const targetUser =
          targetMember?.user ??
          message.mentions?.users?.get?.(targetUserId) ??
          (await message.client?.users?.fetch?.(targetUserId).catch(() => null));

        const profile = extractTicketUserProfile({
          author: targetUser ?? { id: targetUserId },
          member: targetMember,
        });

        const delivery = await buildRenderedTicketDelivery({
          blueprintId: ticketLookup.lottery.blueprintId,
          blueprintRegistry,
          user: profile,
          ticketNumber: ticketLookup.ticket.ticketNumber,
          claimedAtMs: ticketLookup.ticket.claimedAtMs,
          eventContext: buildEventContext({
            guild: message.guild,
            lottery: ticketLookup.lottery,
            blueprintId: ticketLookup.lottery.blueprintId,
          }),
          renderOptions,
        });

        if (!delivery.ok) {
          await message.reply(
            buildErrorEmbed(
              `Ticket Blueprint Error: ${delivery.blueprintId}`,
              formatErrorList(delivery.errors),
              prefix
            )
          );
          return;
        }

        let sentTo = 'channel';
        try {
          if (targetUser && typeof targetUser.send === 'function') {
            await targetUser.send(delivery.payload);
            sentTo = 'dm';
          }
        } catch {
          sentTo = 'channel';
        }

        const reissueEmbed = createUiEmbed({
          title: '🔄 Ticket Regenerated',
          subtitle: `Regenerated ticket **#${ticketLookup.ticket.ticketNumber}** for <@${targetUserId}> (original number & claim timestamp preserved${sentTo === 'dm' ? '; sent via DM' : ''}).`,
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        });

        await message.reply(
          sentTo === 'dm'
            ? buildSafeReplyPayload({ embeds: [reissueEmbed] })
            : {
                embeds: [reissueEmbed],
                files: delivery.payload.files,
                allowedMentions: { parse: [], repliedUser: false },
              }
        );
        return;
      }

      await message.reply(
        buildErrorEmbed(
          'Unknown Blueprint Action',
          `Valid actions: \`${prefix}bp list\`, \`${prefix}bp validate <id>\`, \`${prefix}bp preview <id> [@user]\`, \`${prefix}bp set <id>\`, \`${prefix}bp event <title> | <date> | <time> | [host]\`, \`${prefix}bp reissue @user\`.`,
          prefix
        )
      );
    },
  };
}
