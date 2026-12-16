import { BOT_BRAND, formatBadge } from './theme.js';
import { buildSafeReplyPayload, createPaginationRow, createUiEmbed } from './embedBuilder.js';
import {
  formatIstClock,
  formatIstDayLabel,
  formatResetCountdown,
  getMsUntilNextIstMidnight,
} from '../utils/istTime.js';

function formatLeaderboardRow(entry) {
  const rankBadge = formatBadge(`#${String(entry.rank).padStart(2, '0')}`);
  const noun = entry.count === 1 ? 'message' : 'messages';
  return `${rankBadge} <@${entry.userId}> - **${entry.count}** ${noun}`;
}

/**
 * Renders the Rose Purple leaderboard embed and Secondary pagination row
 * modeled after the reference UI cleanly without third-party branding.
 */
export function buildLeaderboardPayload({ data, ownerId }) {
  const isDaily = data.mode === 'dm';
  const title = isDaily ? 'Daily Messages Leaderboard' : 'Messages Leaderboard';

  let subtitle;
  let footerRight;
  if (isDaily) {
    const dayLabel = formatIstDayLabel(data.dayKey);
    const istClock = formatIstClock(data.timestampMs);
    const resetIn = formatResetCountdown(getMsUntilNextIstMidnight(data.timestampMs));
    subtitle = `Daily messages for **${dayLabel}** · **${istClock}** (Resets in ${resetIn})`;
    footerRight = `Today IST · ${BOT_BRAND}`;
  } else {
    subtitle = 'All-time server message rankings updated in real time.';
    footerRight = `${data.totalEntries} tracked · ${BOT_BRAND}`;
  }

  const lines =
    data.entries.length > 0
      ? data.entries.map(formatLeaderboardRow)
      : ['No messages recorded yet for this view.'];

  const embed = createUiEmbed({
    title,
    subtitle,
    lines,
    footerLeft: `Page ${data.page}/${data.totalPages}`,
    footerRight,
  });

  const paginationRow = createPaginationRow({
    namespace: isDaily ? 'lb-dm' : 'lb-m',
    ownerId,
    page: data.page,
    totalPages: data.totalPages,
  });

  return buildSafeReplyPayload({
    embeds: [embed],
    components: [paginationRow],
  });
}
