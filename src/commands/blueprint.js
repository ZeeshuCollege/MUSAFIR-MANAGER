import { PermissionFlagsBits, AttachmentBuilder, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { formatIstDateTime } from '../utils/istTime.js';
import { createTicketBlueprintLoader } from '../services/ticketBlueprintRegistry.js';
import { renderTicketFromBlueprint } from '../services/ticketRenderer.js';
import {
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

function parseUserTargetArg(rawArg) {
  const trimmed = String(rawArg ?? '').trim();
  const mentionMatch = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/.exec(trimmed);
  const id = mentionMatch ? (mentionMatch[1] ?? mentionMatch[2]) : null;
  return id && SNOWFLAKE_RE.test(id) ? id : null;
}

/**
 * Simplified two-file blueprint command group (`blueprint` / `bp`):
 * - `bp validate` — validate `assets/ticket-blueprint/ticket_blueprint.png` + `details.json`
 * - `bp preview [@user]` — render and show sample ticket PNG without saving anything
 * - `bp reissue @user` — re-render participant's ticket from their lottery's immutable SQLite snapshot
 */
export function createBlueprintCommand({
  blueprintLoader = null,
  blueprintRegistry = null,
  lotteryStore = null,
  logger = null,
  renderOptions = {},
  nowFn = () => Date.now(),
}) {
  const activeLoader = blueprintLoader ?? blueprintRegistry ?? createTicketBlueprintLoader();

  return {
    name: 'blueprint',
    aliases: ['bp'],
    description: 'Validate, preview, and reissue the two-file ticket blueprint (`validate`, `preview [@user]`, `reissue @user`)',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 3000,

    async execute({ message, args, prefix, correlationId }) {
      const sub = String(args[0] ?? '').trim().toLowerCase();

      if (!sub) {
        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: '🎟️ Ticket Blueprint Commands',
                subtitle: [
                  'Configure your event artwork & details directly in `assets/ticket-blueprint/ticket_blueprint.png` and `assets/ticket-blueprint/details.json`:',
                  '',
                  `• \`${prefix}bp validate\` — Validate the currently installed PNG & \`details.json\``,
                  `• \`${prefix}bp preview [@user]\` — Render a sample ticket PNG for inspection`,
                  `• \`${prefix}bp reissue @user\` — Re-render a participant's ticket from their lottery's original snapshot`,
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

      if (sub === 'validate') {
        if (args.length > 1) {
          await message.reply(
            buildErrorEmbed(
              'Blueprint ID Not Supported',
              `Multi-blueprint IDs have been removed. Run \`${prefix}bp validate\` without arguments to validate \`assets/ticket-blueprint/\`.`,
              prefix
            )
          );
          return;
        }

        const res = await activeLoader.loadAndValidate();
        if (!res.ok) {
          await message.reply(
            buildErrorEmbed(
              'Ticket Blueprint Invalid',
              formatErrorList(res.errors),
              prefix
            )
          );
          return;
        }

        const bp = res.blueprint;
        // Dry-run placeholder & rendering check with no network fetch (fail closed on unidentifiable placeholders)
        try {
          await renderTicketFromBlueprint({
            blueprint: bp,
            imageBuffer: res.imageBuffer,
            user: { id: message.author.id, username: 'PreviewCheck', displayName: 'PreviewCheck' },
            ticketNumber: 1,
            claimedAtMs: nowFn(),
            fetchImpl: null,
          });
        } catch (renderErr) {
          await message.reply(
            buildErrorEmbed(
              'Ticket Blueprint Render Check Failed',
              renderErr?.message ?? 'Placeholder cleanup or overlay rendering failed.',
              prefix
            )
          );
          return;
        }

        const countByType = (cls) => bp.dynamicElements.filter((el) => el.classification === cls).length;
        const summary = [
          `**Files:** \`assets/ticket-blueprint/ticket_blueprint.png\` & \`details.json\` (\`schemaVersion: ${bp.schemaVersion}\`)`,
          `**Dimensions:** \`${bp.dimensions.width}×${bp.dimensions.height}\` · **PNG SHA-256:** \`${res.imageSha256.slice(0, 12)}\``,
          `**Event:** ${escapeMarkdown(bp.event.title || '(not set)')} · **Host:** ${escapeMarkdown(bp.event.hostName || '(not set)')}`,
          `**Date / Time:** ${escapeMarkdown(bp.event.date || '(not set)')} | ${escapeMarkdown(bp.event.time || '(not set)')}`,
          `**Avatar Slots:** ${bp.avatar.length} (${bp.avatar.map((a) => `${a.shape}/${a.crop.fit}`).join(', ')})`,
          `**BAKED (Untouched):** ${bp.bakedElements.length} · **Dynamic:** USER=${countByType('USER_DYNAMIC')} · EVENT=${countByType('EVENT_DYNAMIC')} · MANUAL=${countByType('MANUAL_DYNAMIC')}`,
        ].join('\n');

        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: '✅ Ticket Blueprint Valid',
                subtitle: summary,
                footerLeft: `Run ${prefix}bp preview or ${prefix}start`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (sub === 'preview') {
        let targetUserId = null;
        if (args[1]) {
          targetUserId = parseUserTargetArg(args[1]);
          if (!targetUserId) {
            await message.reply(
              buildErrorEmbed(
                'Invalid Preview Argument',
                `\`${prefix}bp preview\` no longer takes a blueprint ID. Use \`${prefix}bp preview\` or \`${prefix}bp preview @user\`.`,
                prefix
              )
            );
            return;
          }
        }

        const res = await activeLoader.loadAndValidate();
        if (!res.ok) {
          await message.reply(
            buildErrorEmbed('Preview Blocked — Blueprint Invalid', formatErrorList(res.errors), prefix)
          );
          return;
        }

        let targetMember = message.member;
        let targetAuthor = message.author;
        if (targetUserId && targetUserId !== message.author.id) {
          targetMember =
            message.guild?.members?.cache?.get?.(targetUserId) ??
            (await message.guild?.members?.fetch?.(targetUserId).catch(() => null));
          targetAuthor =
            targetMember?.user ??
            message.mentions?.users?.get?.(targetUserId) ??
            (await message.client?.users?.fetch?.(targetUserId).catch(() => null)) ??
            { id: targetUserId };
        }

        const sampleProfile = extractTicketUserProfile({ author: targetAuthor, member: targetMember });
        const claimedAtMs = nowFn();

        let rendered;
        try {
          rendered = await renderTicketFromBlueprint({
            blueprint: res.blueprint,
            imageBuffer: res.imageBuffer,
            user: sampleProfile,
            ticketNumber: 103,
            claimedAtMs,
            ...renderOptions,
          });
        } catch (renderErr) {
          await message.reply(
            buildErrorEmbed(
              'Preview Blocked',
              renderErr?.message ?? 'Rendering failed validation cleanly without modifying source artwork.',
              prefix
            )
          );
          return;
        }

        const previewEmbed = createUiEmbed({
          title: '🎟️ Ticket Blueprint Preview',
          subtitle: [
            `Rendered sample ticket **#103** for **${escapeMarkdown(sampleProfile.username)}**`,
            `Event: **${escapeMarkdown(res.blueprint.event.title || 'Configured Event')}** · Dimensions: \`${rendered.width}×${rendered.height}\` · Claimed: ${formatIstDateTime(claimedAtMs)}`,
          ].join('\n'),
          footerLeft: `Run ${prefix}start when ready`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        });

        await message.reply({
          embeds: [previewEmbed],
          files: [new AttachmentBuilder(rendered.buffer, { name: 'preview-ticket.png' })],
          allowedMentions: { parse: [], repliedUser: false },
        });
        return;
      }

      if (sub === 'reissue') {
        if (!lotteryStore) {
          await message.reply(buildErrorEmbed('Lottery Store Unavailable', 'Lottery system is not enabled.', prefix));
          return;
        }
        const targetUserId = parseUserTargetArg(args[1]);
        if (!targetUserId) {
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
              `<@${targetUserId}> does not have a registered ticket in any lottery in this server.`,
              prefix
            )
          );
          return;
        }

        const snapshot = lotteryStore.getLotteryBlueprintSnapshot(ticketLookup.lottery.id, message.guildId);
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
          lottery: ticketLookup.lottery,
          snapshot,
          blueprintLoader: activeLoader,
          guild: message.guild,
          user: profile,
          ticketNumber: ticketLookup.ticket.ticketNumber,
          claimedAtMs: ticketLookup.ticket.claimedAtMs,
          renderOptions,
        });

        if (!delivery.ok) {
          logger?.error({
            event: 'lottery_reissue_blueprint_error',
            correlationId,
            guildId: message.guildId,
            lotteryId: ticketLookup.lottery.id,
            targetUserId,
            errors: delivery.errors,
          });
          await message.reply(
            buildErrorEmbed('Ticket Snapshot Unavailable', formatErrorList(delivery.errors), prefix)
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
          subtitle: `Regenerated ticket **#${ticketLookup.ticket.ticketNumber}** for <@${targetUserId}> from its original lottery snapshot (number & claim timestamp preserved${sentTo === 'dm' ? '; sent via DM' : ''}).`,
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

      if (sub === 'list' || sub === 'set' || sub === 'event') {
        await message.reply(
          buildErrorEmbed(
            'Legacy Blueprint Action Removed',
            `\`${prefix}bp ${sub}\` has been removed. Edit \`assets/ticket-blueprint/ticket_blueprint.png\` & \`details.json\` directly, then use:\n• \`${prefix}bp validate\`\n• \`${prefix}bp preview [@user]\`\n• \`${prefix}bp reissue @user\``,
            prefix
          )
        );
        return;
      }

      await message.reply(
        buildErrorEmbed(
          'Unknown Blueprint Action',
          `Valid actions: \`${prefix}bp validate\`, \`${prefix}bp preview [@user]\`, \`${prefix}bp reissue @user\`.`,
          prefix
        )
      );
    },
  };
}
