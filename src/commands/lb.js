import { BOT_BRAND, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { buildLeaderboardPayload } from '../ui/leaderboardView.js';

/**
 * Creates the `lb` command supporting `lb m` (all-time) and `lb dm` (daily IST).
 */
export function createLeaderboardCommand(statsStore) {
  return {
    name: 'lb',
    aliases: ['leaderboard'],
    description: 'List message leaderboards (m for all-time, dm for daily IST)',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 3000,

    async execute({ message, args, prefix }) {
      const subcommand = String(args[0] ?? '').trim().toLowerCase();
      if (subcommand !== 'm' && subcommand !== 'dm') {
        const helpEmbed = createUiEmbed({
          title: 'Leaderboard Usage',
          subtitle: 'Choose which message leaderboard to view.',
          lines: [
            `${formatBadge('ALL')} \`${prefix}lb m\` - All-time message leaderboard`,
            `${formatBadge('IST')} \`${prefix}lb dm\` - Daily message leaderboard (IST)`,
          ],
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
        });
        await message.reply(buildSafeReplyPayload({ embeds: [helpEmbed] }));
        return;
      }

      const data = statsStore.getLeaderboardPage({
        guildId: message.guildId,
        mode: subcommand,
        page: 1,
        pageSize: 10,
      });

      await message.reply(
        buildLeaderboardPayload({
          data,
          ownerId: message.author.id,
        })
      );
    },
  };
}
