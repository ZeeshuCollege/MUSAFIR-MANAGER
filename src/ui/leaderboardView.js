import { BOT_BRAND, formatBadge, formatHms } from './theme.js';
import { buildSafeReplyPayload, createPaginationRow, createUiEmbed } from './embedBuilder.js';
import {
  formatIstClock,
  formatIstDayLabel,
  formatResetCountdown,
  getMsUntilNextIstMidnight,
} from '../utils/istTime.js';

const LEADERBOARD_META = Object.freeze({
  m: {
    title: 'Messages Leaderboard',
    kind: 'messages',
    daily: false,
    allTimeSubtitle: 'All-time server message rankings updated in real time.',
    emptyText: 'No messages recorded yet for this view.',
  },
  dm: {
    title: 'Daily Messages Leaderboard',
    kind: 'messages',
    daily: true,
    dailySubject: 'Daily messages',
    emptyText: 'No messages recorded yet for this view.',
  },
  vc: {
    title: 'Voice Leaderboard',
    kind: 'voice',
    daily: false,
    allTimeSubtitle: 'Voice state is being updated in real-time!',
    emptyText: 'No voice activity recorded yet for this view.',
  },
  dvc: {
    title: 'Daily Voice Leaderboard',
    kind: 'voice',
    daily: true,
    voiceSubtitle: 'Voice state is being updated in real-time!',
    emptyText: 'No voice activity recorded yet for this view.',
  },
});

const VOICE_MEDALS = Object.freeze({
  1: '🥇 |',
  2: '🥈 |',
  3: '🥉 |',
});

function formatLeaderboardRow(entry, kind) {
  if (kind === 'voice') {
    const rankPrefix = VOICE_MEDALS[entry.rank] ?? `${entry.rank} • |`;
    return `${rankPrefix} <@${entry.userId}> - **${formatHms(entry.count, { comma: true })}** in the vc`;
  }
  const rankBadge = formatBadge(`#${String(entry.rank).padStart(2, '0')}`);
  const noun = entry.count === 1 ? 'message' : 'messages';
  return `${rankBadge} <@${entry.userId}> - **${entry.count}** ${noun}`;
}

/**
 * Renders the Rose Purple leaderboard embed and Secondary pagination row
 * across both message (`m`, `dm`) and voice (`vc`, `dvc`) modes.
 */
export function buildLeaderboardPayload({ data, ownerId }) {
  const meta = LEADERBOARD_META[data.mode] ?? LEADERBOARD_META.m;

  let subtitle;
  let footerRight;
  if (meta.kind === 'voice') {
    subtitle = meta.daily ? meta.voiceSubtitle : meta.allTimeSubtitle;
    footerRight = meta.daily ? `Today IST · ${BOT_BRAND}` : `${data.totalEntries} tracked · ${BOT_BRAND}`;
  } else if (meta.daily) {
    const dayLabel = formatIstDayLabel(data.dayKey);
    const istClock = formatIstClock(data.timestampMs);
    const resetIn = formatResetCountdown(getMsUntilNextIstMidnight(data.timestampMs));
    subtitle = `${meta.dailySubject} for **${dayLabel}** · **${istClock}** (Resets in ${resetIn})`;
    footerRight = `Today IST · ${BOT_BRAND}`;
  } else {
    subtitle = meta.allTimeSubtitle;
    footerRight = `${data.totalEntries} tracked · ${BOT_BRAND}`;
  }

  const lines =
    data.entries.length > 0
      ? data.entries.map((entry) => formatLeaderboardRow(entry, meta.kind))
      : [meta.emptyText];

  const embed = createUiEmbed({
    title: meta.title,
    subtitle,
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
