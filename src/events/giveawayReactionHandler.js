import { RateLimiter } from '../utils/rateLimiter.js';

export const GIVEAWAY_REACTION_EMOJI = '🎁';

/**
 * Handles `messageReactionAdd` and `messageReactionRemove` for `🎁` giveaway participation.
 * Supports partial reaction/user objects across restarts while ignoring bots and foreign guilds.
 */
export function createGiveawayReactionHandler({ giveawayStore, logger = null, rateLimiter = null }) {
  const reactionLimiter = rateLimiter ?? new RateLimiter({ windowMs: 4000, maxRequests: 8 });

  async function processReaction(reaction, user, action) {
    if (!reaction || !user) return false;
    if (reaction.emoji?.id || reaction.emoji?.name !== GIVEAWAY_REACTION_EMOJI) return false;

    const resolvedUser = user.partial ? await user.fetch?.().catch(() => null) : user;
    if (!resolvedUser || resolvedUser.bot || !resolvedUser.id) return false;

    const guildId = reaction.message?.guildId;
    const messageId = reaction.message?.id;
    if (!guildId || !messageId) return false;

    const giveaway = giveawayStore.getGiveawayByMessage({ guildId, messageId });
    if (!giveaway || giveaway.status !== 'active') return false;

    if (action === 'add' && !reactionLimiter.consume(resolvedUser.id).allowed) {
      return false;
    }

    const result =
      action === 'add'
        ? giveawayStore.addEntry({ giveawayId: giveaway.id, guildId, userId: resolvedUser.id })
        : giveawayStore.removeEntry({ giveawayId: giveaway.id, guildId, userId: resolvedUser.id });

    if (result.ok && (result.added || result.removed)) {
      logger?.info({
        event: action === 'add' ? 'giveaway_entry_added' : 'giveaway_entry_removed',
        guildId,
        giveawayId: giveaway.id,
        userId: resolvedUser.id,
        entryCount: result.entryCount,
      });
    }
    return true;
  }

  return Object.freeze({
    onReactionAdd: (reaction, user) => processReaction(reaction, user, 'add'),
    onReactionRemove: (reaction, user) => processReaction(reaction, user, 'remove'),
  });
}
