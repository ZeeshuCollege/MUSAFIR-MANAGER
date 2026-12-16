import { getIstDayKey, getIstWeekStartKey } from '../utils/istTime.js';
import { assertSnowflake, clampInt } from '../utils/validation.js';

const VALID_MODES = new Set(['m', 'dm']);
const MAX_DEDUP_IDS = 5000;

/**
 * Parameterized, guild-scoped SQLite store for all-time and daily (IST) message counts.
 * ASVS V4.1 / V12.1: prepared statements only and strict guild_id scoping on every query.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{nowFn?: () => number}} [options]
 */
export function createStatsStore(db, { nowFn = () => Date.now() } = {}) {
  const recentMessageIds = new Set();

  const upsertTotalStmt = db.prepare(`
    INSERT INTO guild_user_totals (guild_id, user_id, total_messages, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT (guild_id, user_id)
    DO UPDATE SET total_messages = total_messages + 1, updated_at = excluded.updated_at
  `);

  const upsertDailyStmt = db.prepare(`
    INSERT INTO guild_user_daily (guild_id, day_ist, user_id, message_count, updated_at)
    VALUES (?, ?, ?, 1, ?)
    ON CONFLICT (guild_id, day_ist, user_id)
    DO UPDATE SET message_count = message_count + 1, updated_at = excluded.updated_at
  `);

  const getUserTotalStmt = db.prepare(`
    SELECT total_messages FROM guild_user_totals WHERE guild_id = ? AND user_id = ?
  `);

  const getUserTotalRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_user_totals
    WHERE guild_id = ?
      AND (total_messages > ? OR (total_messages = ? AND user_id < ?))
  `);

  const getUserDailyStmt = db.prepare(`
    SELECT message_count FROM guild_user_daily WHERE guild_id = ? AND day_ist = ? AND user_id = ?
  `);

  const getUserWeeklyStmt = db.prepare(`
    SELECT COALESCE(SUM(message_count), 0) AS weekly_messages
    FROM guild_user_daily
    WHERE guild_id = ? AND user_id = ? AND day_ist >= ? AND day_ist <= ?
  `);

  const getUserDailyRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_user_daily
    WHERE guild_id = ? AND day_ist = ?
      AND (message_count > ? OR (message_count = ? AND user_id < ?))
  `);

  const countTotalUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_user_totals WHERE guild_id = ?
  `);

  const listTotalPageStmt = db.prepare(`
    SELECT user_id AS userId, total_messages AS count
    FROM guild_user_totals
    WHERE guild_id = ?
    ORDER BY total_messages DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  const countDailyUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_user_daily WHERE guild_id = ? AND day_ist = ?
  `);

  const listDailyPageStmt = db.prepare(`
    SELECT user_id AS userId, message_count AS count
    FROM guild_user_daily
    WHERE guild_id = ? AND day_ist = ?
    ORDER BY message_count DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  function rememberMessageId(messageId) {
    if (!messageId) return true;
    const key = String(messageId);
    if (recentMessageIds.has(key)) return false;
    if (recentMessageIds.size >= MAX_DEDUP_IDS) {
      const oldest = recentMessageIds.values().next().value;
      if (oldest !== undefined) recentMessageIds.delete(oldest);
    }
    recentMessageIds.add(key);
    return true;
  }

  return Object.freeze({
    recordMessage({ guildId, userId, messageId = null, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      if (!rememberMessageId(messageId)) return false;

      const dayKey = getIstDayKey(timestampMs);
      const isoNow = new Date(timestampMs).toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        upsertTotalStmt.run(gId, uId, isoNow);
        upsertDailyStmt.run(gId, dayKey, uId, isoNow);
        db.exec('COMMIT;');
        return true;
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    },

    getUserStats({ guildId, userId, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      const dayKey = getIstDayKey(timestampMs);
      const weekStartKey = getIstWeekStartKey(timestampMs);

      const totalRow = getUserTotalStmt.get(gId, uId);
      const totalMessages = totalRow ? Number(totalRow.total_messages) : 0;
      const totalRank = totalRow
        ? Number(getUserTotalRankStmt.get(gId, totalMessages, totalMessages, uId).rank)
        : null;

      const dailyRow = getUserDailyStmt.get(gId, dayKey, uId);
      const dailyMessages = dailyRow ? Number(dailyRow.message_count) : 0;
      const dailyRank = dailyRow
        ? Number(getUserDailyRankStmt.get(gId, dayKey, dailyMessages, dailyMessages, uId).rank)
        : null;

      const weeklyRow = getUserWeeklyStmt.get(gId, uId, weekStartKey, dayKey);
      const weeklyMessages = weeklyRow ? Number(weeklyRow.weekly_messages) : 0;

      return {
        guildId: gId,
        userId: uId,
        dayKey,
        weekStartKey,
        totalMessages,
        totalRank,
        weeklyMessages,
        dailyMessages,
        dailyRank,
        hasRecord: totalMessages > 0 || dailyMessages > 0,
      };
    },

    getLeaderboardPage({ guildId, mode = 'm', page = 1, pageSize = 10, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      if (!VALID_MODES.has(mode)) {
        throw new Error(`Invalid leaderboard mode: ${String(mode)}`);
      }
      const safePageSize = clampInt(pageSize, 1, 25, 10);
      const dayKey = getIstDayKey(timestampMs);

      const totalEntries =
        mode === 'm'
          ? Number(countTotalUsersStmt.get(gId).cnt)
          : Number(countDailyUsersStmt.get(gId, dayKey).cnt);

      const totalPages = Math.max(1, Math.ceil(totalEntries / safePageSize));
      const safePage = clampInt(page, 1, totalPages, 1);
      const offset = (safePage - 1) * safePageSize;

      const rows =
        mode === 'm'
          ? listTotalPageStmt.all(gId, safePageSize, offset)
          : listDailyPageStmt.all(gId, dayKey, safePageSize, offset);

      const entries = rows.map((row, index) => ({
        rank: offset + index + 1,
        userId: row.userId,
        count: Number(row.count),
      }));

      return {
        guildId: gId,
        mode,
        dayKey,
        timestampMs,
        page: safePage,
        pageSize: safePageSize,
        totalEntries,
        totalPages,
        entries,
      };
    },
  });
}
