import { BOT_BRAND, COLORS, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';

const USER_MENTION_OR_ID_RE = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;

/**
 * Safely resolves an optional target guild member from command args or defaults to message.author.
 * ASVS V2.2 / V4.1: strictly validates Snowflake format and isolates lookups to current guild.
 * @param {import('discord.js').Message} message
 * @param {string[]} args
 * @param {(userId: string) => boolean} [hasExistingRecord]
 */
export async function resolveGuildTargetUser(message, args, hasExistingRecord = () => false) {
  if (!args[0]) {
    return { ok: true, userId: message.author.id, isBot: Boolean(message.author.bot) };
  }

  const match = USER_MENTION_OR_ID_RE.exec(String(args[0]).trim());
  if (!match) {
    return { ok: false, reason: 'invalid_format' };
  }

  const candidateId = match[1] ?? match[2];
  const mentioned = message.mentions?.users?.get?.(candidateId);
  if (mentioned) {
    return { ok: true, userId: mentioned.id, isBot: Boolean(mentioned.bot) };
  }

  const fetchedMember = await message.guild?.members?.fetch?.(candidateId).catch(() => null);
  if (fetchedMember) {
    return { ok: true, userId: candidateId, isBot: Boolean(fetchedMember.user?.bot) };
  }

  if (hasExistingRecord(candidateId)) {
    return { ok: true, userId: candidateId, isBot: false };
  }

  return { ok: false, reason: 'not_found' };
}

/**
 * Builds the Rose Purple error reply when a target member argument cannot be resolved.
 */
export function buildUserNotFoundPayload(prefix, commandName) {
  const embed = createUiEmbed({
    title: 'User Not Found',
    subtitle: 'Specify a valid server member mention or Discord user ID.',
    lines: [`${formatBadge('USE')} \`${prefix}${commandName}\` or \`${prefix}${commandName} @user\``],
    footerLeft: `Prefix: ${prefix}`,
    footerRight: BOT_BRAND,
    color: COLORS.ROSE_ERROR,
  });
  return buildSafeReplyPayload({ embeds: [embed] });
}

/**
 * Builds a clean Rose Purple exclusion embed when targeting a bot account.
 */
export function buildBotExcludedPayload(title, description, prefix) {
  const embed = createUiEmbed({
    title,
    subtitle: description,
    footerLeft: `Prefix: ${prefix}`,
    footerRight: BOT_BRAND,
  });
  return buildSafeReplyPayload({ embeds: [embed] });
}
