import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { BOT_BRAND, COLORS } from './theme.js';
import { sanitizeDiscordCdnUrl } from '../utils/validation.js';

const MAX_TITLE = 256;
const MAX_DESCRIPTION = 4096;
const MAX_FOOTER = 2048;

function clip(text, max) {
  const str = String(text ?? '');
  return str.length > max ? `${str.slice(0, max - 3)}...` : str;
}

/**
 * Builds a Rose Purple UI embed matching the reference layout:
 * bold title, concise subtitle, compact left-badged markdown lines, and pipe-separated footer.
 */
export function createUiEmbed({
  title,
  subtitle = '',
  lines = [],
  fields = [],
  footerLeft = '',
  footerRight = BOT_BRAND,
  color = COLORS.ROSE_PURPLE,
  author = null,
  imageURL = null,
  thumbnailURL = null,
  timestampMs = null,
}) {
  const embed = new EmbedBuilder().setColor(color);

  if (author?.name) {
    const safeAuthor = { name: clip(author.name, MAX_TITLE) };
    const safeIcon = sanitizeDiscordCdnUrl(author.iconURL);
    if (safeIcon) {
      safeAuthor.iconURL = safeIcon;
    }
    embed.setAuthor(safeAuthor);
  }

  if (title) {
    embed.setTitle(clip(title, MAX_TITLE));
  }

  const blocks = [];
  if (subtitle) blocks.push(subtitle);
  if (lines.length > 0) blocks.push(lines.join('\n'));
  if (blocks.length > 0) {
    embed.setDescription(clip(blocks.join('\n\n'), MAX_DESCRIPTION));
  }

  if (Array.isArray(fields) && fields.length > 0) {
    embed.addFields(
      fields.slice(0, 25).map((f) => ({
        name: clip(f.name || '\u200b', MAX_TITLE),
        value: clip(f.value || '\u200b', 1024),
        inline: Boolean(f.inline),
      }))
    );
  }

  const safeThumbnail = sanitizeDiscordCdnUrl(thumbnailURL);
  if (safeThumbnail) {
    embed.setThumbnail(safeThumbnail);
  }

  const safeImage = sanitizeDiscordCdnUrl(imageURL);
  if (safeImage) {
    embed.setImage(safeImage);
  }

  const footerText = [footerLeft, footerRight].filter(Boolean).join(' | ');
  if (footerText) {
    embed.setFooter({ text: clip(footerText, MAX_FOOTER) });
  }

  if (typeof timestampMs === 'number' && Number.isFinite(timestampMs)) {
    embed.setTimestamp(timestampMs);
  }

  return embed;
}

/**
 * Reusable Secondary-style pagination bar for multi-page event & leaderboard embeds.
 * Encodes owning user ID in customId so component handlers can verify actor identity server-side.
 */
export function createPaginationRow({ namespace, ownerId, page, totalPages }) {
  const safeNs = String(namespace).replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'page';
  const safeOwner = String(ownerId).replace(/\D/g, '').slice(0, 20) || '0';
  const onFirst = page <= 1;
  const onLast = page >= totalPages;

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${safeNs}:first:${safeOwner}:${page}`)
      .setLabel('<<')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onFirst),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:prev:${safeOwner}:${page}`)
      .setLabel('<')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onFirst),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:close:${safeOwner}:${page}`)
      .setLabel('X')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:next:${safeOwner}:${page}`)
      .setLabel('>')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onLast),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:last:${safeOwner}:${page}`)
      .setLabel('>>')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onLast)
  );
}

/**
 * Ensures Discord replies never trigger accidental mass/role/user mentions (ASVS V13).
 */
export function buildSafeReplyPayload({ content, embeds = [], components = [] }) {
  const payload = {
    embeds,
    components,
    allowedMentions: { parse: [], repliedUser: false },
  };
  if (content !== undefined) {
    payload.content = content;
  }
  return payload;
}

/**
 * Standard Rose Error embed reply used uniformly across command modules.
 */
export function buildErrorEmbed(title, subtitle, prefix) {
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
