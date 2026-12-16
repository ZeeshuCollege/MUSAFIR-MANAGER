import { BOT_BRAND, formatHms } from './theme.js';
import { buildSafeReplyPayload, createPaginationRow, createUiEmbed } from './embedBuilder.js';
import { formatIstDayLabel } from '../utils/istTime.js';

const LEADERBOARD_META = Object.freeze({
  m: {
    title: 'Messages Leaderboard',
    kind: 'messages',
    daily: false,
    subtitle: 'The messages are being updated in real-time!',
    emptyText: 'No messages recorded yet for this view.',
  },
  dm: {
    title: 'Daily Messages Leaderboard',
    kind: 'messages',
    daily: true,
    subtitle: 'The messages are being updated in real-time!',
    emptyText: 'No messages recorded yet for this view.',
  },
  vc: {
    title: 'Voice Leaderboard',
    kind: 'voice',
    daily: false,
    subtitle: 'Voice state is being updated in real-time!',
    emptyText: 'No voice activity recorded yet for this view.',
  },
  dvc: {
    title: 'Daily Voice Leaderboard',
    kind: 'voice',
    daily: true,
    subtitle: 'Voice state is being updated in real-time!',
    emptyText: 'No voice activity recorded yet for this view.',
  },
});

const RANK_MEDALS = Object.freeze({
  1: '🥇 |',
  2: '🥈 |',
  3: '🥉 |',
});

function formatLeaderboardRow(entry, kind) {
  const rankPrefix = RANK_MEDALS[entry.rank] ?? `${entry.rank} • |`;
  if (kind === 'voice') {
    return `${rankPrefix} <@${entry.userId}> - **${formatHms(entry.count, { comma: true })}** in the vc`;
  }
  const noun = entry.count === 1 ? 'message' : 'messages';
  return `${rankPrefix} <@${entry.userId}> - **${entry.count}** ${noun}`;
}

/**
 * Renders the Rose Purple leaderboard embed and Secondary pagination row
 * across both message (`m`, `dm`) and voice (`vc`, `dvc`) modes.
 */
export function buildLeaderboardPayload({ data, ownerId }) {
  const meta = LEADERBOARD_META[data.mode] ?? LEADERBOARD_META.m;
  const footerRight = meta.daily
    ? `Today IST (${formatIstDayLabel(data.dayKey)}) · ${BOT_BRAND}`
    : `${data.totalEntries} tracked · ${BOT_BRAND}`;

  const lines =
    data.entries.length > 0
      ? data.entries.map((entry) => formatLeaderboardRow(entry, meta.kind))
      : [meta.emptyText];

  const embed = createUiEmbed({
    title: meta.title,
    subtitle: meta.subtitle,
    lines,
    footerLeft: `Page ${data.page}/${data.totalPages}`,
    footerRight,
  });

  const paginationRow = createPaginationRow({
    namespace: `lb-${data.mode}`,
    ownerId,
    page: data.page,
    totalPages: data.totalPages,
  });

  return buildSafeReplyPayload({
    embeds: [embed],
    components: [paginationRow],
  });
}
