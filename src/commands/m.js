import { BOT_BRAND } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildBotExcludedPayload,
  buildUserNotFoundPayload,
  resolveGuildTargetUser,
} from '../utils/userResolver.js';

function formatMessageStatLine(label, count) {
  const noun = count === 1 ? 'message' : 'messages';
  return `**${label}** - **${count}** ${noun} in this server`;
}

/**
 * Creates the `m` and `m <user>` message stats command scoped per guild.
 * ASVS V4.1 / V13: enforces guild scope, validates mentions safely, and blocks unsolicited pings.
 */
export function createMessageCommand(statsStore) {
  return {
    name: 'm',
    aliases: ['messages', 'msg'],
    description: 'Show message stats for yourself or a mentioned user',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 2000,

    async execute({ message, args, prefix }) {
      const target = await resolveGuildTargetUser(message, args, (candidateId) =>
        statsStore.getUserStats({ guildId: message.guildId, userId: candidateId }).hasRecord
      );
      if (!target.ok) {
        await message.reply(buildUserNotFoundPayload(prefix, 'm'));
        return;
      }

      if (target.isBot) {
        await message.reply(
          buildBotExcludedPayload('Messages', 'Bot accounts are excluded from member message tracking.', prefix)
        );
        return;
      }

      const stats = statsStore.getUserStats({
        guildId: message.guildId,
        userId: target.userId,
      });

      const embed = createUiEmbed({
        title: `${target.displayName}'s Messages`,
        lines: [
          formatMessageStatLine('All time', stats.totalMessages),
          formatMessageStatLine('Weekly', stats.weeklyMessages),
          formatMessageStatLine('Today', stats.dailyMessages),
        ],
        footerLeft: 'Messages are being updated in real-time',
        footerRight: BOT_BRAND,
      });

      await message.reply(buildSafeReplyPayload({ embeds: [embed] }));
    },
  };
}
