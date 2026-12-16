import { BOT_BRAND, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { buildLeaderboardPayload } from '../ui/leaderboardView.js';

const LB_SUBCOMMAND_ALIASES = Object.freeze({
  m: 'm',
  dm: 'dm',
  vc: 'vc',
  voice: 'vc',
  dvc: 'dvc',
  dailyvoice: 'dvc',
});

/**
 * Creates the `lb` command supporting message (`m`, `dm`) and voice (`vc`, `dvc`) leaderboards.
 */
export function createLeaderboardCommand(deps) {
  const isDirectStore = deps && typeof deps.getLeaderboardPage === 'function';
  const statsStore = isDirectStore ? deps : deps?.statsStore ?? null;
  const vcStore = isDirectStore ? null : deps?.vcStore ?? null;

  return {
    name: 'lb',
    aliases: ['leaderboard'],
    description: 'List message (m/dm) or voice (vc/dvc) leaderboards',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 3000,

    async execute({ message, args, prefix }) {
      const rawSub = String(args[0] ?? '').trim().toLowerCase();
      const subcommand = LB_SUBCOMMAND_ALIASES[rawSub] ?? '';
      const targetStore =
        subcommand === 'm' || subcommand === 'dm'
          ? statsStore
          : subcommand === 'vc' || subcommand === 'dvc'
            ? vcStore
            : null;

      if (!targetStore) {
        const helpEmbed = createUiEmbed({
          title: 'Leaderboard Usage',
          subtitle: 'Choose which leaderboard to view.',
          lines: [
            `${formatBadge('ALL')} \`${prefix}lb m\` - All-time message leaderboard`,
            `${formatBadge('IST')} \`${prefix}lb dm\` - Daily message leaderboard (IST)`,
            `${formatBadge('VC')} \`${prefix}lb vc\` - All-time voice leaderboard`,
            `${formatBadge('IST')} \`${prefix}lb dvc\` - Daily voice leaderboard (IST)`,
          ],
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
        });
        await message.reply(buildSafeReplyPayload({ embeds: [helpEmbed] }));
        return;
      }

      const data = targetStore.getLeaderboardPage({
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
