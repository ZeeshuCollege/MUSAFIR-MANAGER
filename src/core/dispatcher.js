import crypto from 'node:crypto';
import { RateLimiter } from '../utils/rateLimiter.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { parseMessageCommand } from './parser.js';

function createDenialPayload({ title, subtitle, line, prefix }) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        lines: line ? [line] : [],
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}

function getCooldownLimiter(commandLimiters, command) {
  if (command.cooldownMs <= 0) return null;
  let limiter = commandLimiters.get(command.name);
  if (!limiter) {
    limiter = new RateLimiter({
      windowMs: command.cooldownMs,
      maxRequests: 1,
      maxEntries: 5000,
    });
    commandLimiters.set(command.name, limiter);
  }
  return limiter;
}

function checkAuthorization(message, parsed) {
  const { command, isGod } = parsed;
  if (command.godOnly && !isGod) {
    return {
      allowed: false,
      reason: 'god_only',
      title: 'Access Denied',
      subtitle: 'You do not have permission to run this command.',
    };
  }
  if (command.guildOnly && !message.guildId) {
    return {
      allowed: false,
      reason: 'guild_only',
      title: 'Server Required',
      subtitle: 'This command can only be used inside a Discord server.',
    };
  }
  const hasRequired = command.requiredPermissions.length > 0;
  const hasAny = command.anyPermissions?.length > 0;
  if ((hasRequired || hasAny) && !isGod) {
    if (!message.guildId) {
      return {
        allowed: false,
        reason: 'guild_only_permission_check',
        title: 'Server Required',
        subtitle: 'This command requires server permissions.',
      };
    }
    const memberPerms = message.member?.permissions;
    const permOk =
      memberPerms &&
      typeof memberPerms.has === 'function' &&
      (!hasRequired || memberPerms.has(command.requiredPermissions)) &&
      (!hasAny || command.anyPermissions.some((perm) => memberPerms.has(perm)));
    if (!permOk) {
      return {
        allowed: false,
        reason: 'missing_permissions',
        title: 'Access Denied',
        subtitle: 'You do not have the required server permissions for this command.',
      };
    }
  }
  return { allowed: true };
}

/**
 * Builds the central prefix command dispatcher with authz, throttling, logging, and safe errors.
 */
export function createDispatcher({ prefix, godIds, registry, logger, rateLimiter }) {
  const userLimiter = rateLimiter ?? new RateLimiter({ windowMs: 5000, maxRequests: 5 });
  const commandLimiters = new Map();

  return async function dispatch(message) {
    const parsed = parseMessageCommand(message, { prefix, godIds, registry });
    if (!parsed) return;

    const correlationId = crypto.randomUUID();
    const userId = message.author.id;
    const guildId = message.guildId ?? 'dm';

    const authz = checkAuthorization(message, parsed);
    if (!authz.allowed) {
      logger.warn({
        event: 'command_denied',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
        reason: authz.reason,
      });
      await message.reply(
        createDenialPayload({ title: authz.title, subtitle: authz.subtitle, prefix })
      );
      return;
    }

    const globalLimit = userLimiter.consume(userId);
    const cmdLimiter = getCooldownLimiter(commandLimiters, parsed.command);
    const cmdLimit = cmdLimiter ? cmdLimiter.consume(userId) : { allowed: true, retryAfterMs: 0 };

    if (!globalLimit.allowed || !cmdLimit.allowed) {
      const waitSec = Math.max(
        1,
        Math.ceil(Math.max(globalLimit.retryAfterMs, cmdLimit.retryAfterMs) / 1000)
      );
      logger.warn({
        event: 'command_rate_limited',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
      });
      await message.reply(
        createDenialPayload({
          title: 'Slow Down',
          subtitle: `Please wait **${waitSec}s** before running another command.`,
          prefix,
        })
      );
      return;
    }

    try {
      await parsed.command.execute({
        message,
        args: parsed.args,
        prefix,
        isGod: parsed.isGod,
        invokedBy: parsed.invokedBy,
        correlationId,
      });
      logger.info({
        event: 'command_executed',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
        invokedBy: parsed.invokedBy,
      });
    } catch (err) {
      // ASVS V7 / V16.5: log internals server-side (redacted) and reply with opaque correlation ID only
      logger.error({
        event: 'command_error',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
        err,
      });
      await message.reply(
        createDenialPayload({
          title: 'Command Failed',
          subtitle: 'Something went wrong while running that command.',
          line: `Reference: \`${correlationId.slice(0, 8)}\``,
          prefix,
        })
      ).catch(() => {});
    }
  };
}
