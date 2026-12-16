import { MessageFlags } from 'discord.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import { buildLeaderboardPayload } from '../ui/leaderboardView.js';
import { buildLotteryListPayload } from '../ui/lotteryView.js';

const PAGE_CUSTOM_ID_RE = /^(lb-(?:m|dm|vc|dvc)|lot-list):(first|prev|close|next|last):(\d{17,20}):(\d{1,5})$/;

function resolveNextPage(action, currentPage, totalPages) {
  switch (action) {
    case 'first':
      return 1;
    case 'prev':
      return Math.max(1, currentPage - 1);
    case 'next':
      return Math.min(totalPages, currentPage + 1);
    case 'last':
      return totalPages;
    default:
      return currentPage;
  }
}

/**
 * Handles leaderboard button interactions with server-side actor verification and throttling.
 * ASVS V4.1 / V2.4: binds customId ownerId to interaction.user.id and scopes queries to guildId.
 */
export function createPaginationHandler({ statsStore, vcStore = null, lotteryStore = null, logger, rateLimiter }) {
  const buttonLimiter = rateLimiter ?? new RateLimiter({ windowMs: 4000, maxRequests: 6 });

  return async function handleInteraction(interaction) {
    if (!interaction?.isButton?.()) return;

    const match = PAGE_CUSTOM_ID_RE.exec(String(interaction.customId ?? ''));
    if (!match) return;

    const [, namespace, action, ownerId, rawPage] = match;
    const mode = namespace.startsWith('lb-') ? namespace.slice(3) : namespace;

    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Leaderboard controls are only available inside servers.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.user?.id !== ownerId) {
      logger.warn({
        event: 'pagination_denied',
        guildId: interaction.guildId,
        userId: interaction.user?.id ?? 'unknown',
        ownerId,
        mode,
        action,
      });
      await interaction.reply({
        content: 'Only the user who opened this leaderboard can use these buttons.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const limit = buttonLimiter.consume(interaction.user.id);
    if (!limit.allowed) {
      await interaction.reply({
        content: 'Slow down before clicking pagination buttons again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (action === 'close') {
      await interaction.update({ components: [] });
      return;
    }

    if (namespace === 'lot-list') {
      if (!lotteryStore) return;
      const currentData = lotteryStore.listWinners({
        guildId: interaction.guildId,
        page: Number.parseInt(rawPage, 10),
        pageSize: 10,
      });
      const targetPage = resolveNextPage(action, currentData.page, currentData.totalPages);
      const updatedData =
        targetPage === currentData.page
          ? currentData
          : lotteryStore.listWinners({
              guildId: interaction.guildId,
              page: targetPage,
              pageSize: 10,
            });
      await interaction.update(buildLotteryListPayload({ data: updatedData, ownerId }));
      return;
    }

    const targetStore = mode === 'vc' || mode === 'dvc' ? vcStore : statsStore;
    if (!targetStore) return;

    const currentData = targetStore.getLeaderboardPage({
      guildId: interaction.guildId,
      mode,
      page: Number.parseInt(rawPage, 10),
      pageSize: 10,
    });

    const targetPage = resolveNextPage(action, currentData.page, currentData.totalPages);
    const updatedData =
      targetPage === currentData.page
        ? currentData
        : targetStore.getLeaderboardPage({
            guildId: interaction.guildId,
            mode,
            page: targetPage,
            pageSize: 10,
          });

    await interaction.update(
      buildLeaderboardPayload({
        data: updatedData,
        ownerId,
      })
    );
  };
}
