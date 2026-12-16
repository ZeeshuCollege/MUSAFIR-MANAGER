import { getIstDayKey, getIstWeekStartKey, getMsUntilNextIstMidnight } from '../utils/istTime.js';
import { SNOWFLAKE_RE, assertSnowflake, clampInt } from '../utils/validation.js';

const VALID_VC_MODES = new Set(['vc', 'dvc']);
const MAX_IST_SPLIT_CHUNKS = 366;

/**
 * Splits a continuous [startMs, endMs] voice interval into daily IST buckets (UTC+05:30).
 * @param {number} startMs
 * @param {number} endMs
 * @returns {Array<{dayKey: string, durationMs: number}>}
 */
export function splitIntervalByIstDay(startMs, endMs) {
  const start = Number(startMs);
  const end = Number(endMs);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];

  const chunks = [];
  let cursor = start;
  let guard = 0;

  while (cursor < end && guard < MAX_IST_SPLIT_CHUNKS) {
    guard += 1;
    const dayKey = getIstDayKey(cursor);
    const msLeft = getMsUntilNextIstMidnight(cursor);
    const chunkEnd = Math.min(end, cursor + msLeft);
    const durationMs = chunkEnd - cursor;
    if (durationMs <= 0) break;
    chunks.push({ dayKey, durationMs });
    cursor = chunkEnd;
  }

  return chunks;
}

function extractVoiceFlags(state) {
  const afkChannelId = state?.guild?.afkChannelId;
  return {
    isMuted: state?.selfMute || state?.serverMute ? 1 : 0,
    isDeafened: state?.selfDeaf || state?.serverDeaf ? 1 : 0,
    isAfk: afkChannelId && state?.channelId === afkChannelId ? 1 : 0,
    isStreaming: state?.streaming ? 1 : 0,
    isVideo: state?.selfVideo ? 1 : 0,
  };
}

function mapAggregateRow(row, rank) {
  if (!row) {
    return {
      vcMs: 0,
      unmutedMs: 0,
      muteMs: 0,
      deafMs: 0,
      afkMs: 0,
      streamMs: 0,
      videoMs: 0,
      sessions: 0,
      rank: null,
    };
  }
  const vcMs = Number(row.vc_ms ?? 0);
  const muteMs = Number(row.mute_ms ?? 0);
  const deafMs = Number(row.deaf_ms ?? 0);
  const afkMs = Number(row.afk_ms ?? 0);
  return {
    vcMs,
    unmutedMs: Math.max(0, vcMs - muteMs - afkMs),
    muteMs,
    deafMs,
    afkMs,
    streamMs: Number(row.stream_ms ?? 0),
    videoMs: Number(row.video_ms ?? 0),
    sessions: Number(row.sessions ?? 0),
    rank,
  };
}

/**
 * Parameterized, guild-scoped SQLite store for voice activity (total & daily IST).
 * Tracks active VC segments across mute/deafen/stream/cam transitions cleanly and discards
 * stale unclosed sessions after ungraceful downtime so offline time never accrues.
 * ASVS V4.1 / V12.1: prepared statements only with strict guild_id scoping.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{nowFn?: () => number}} [options]
 */
export function createVcStore(db, { nowFn = () => Date.now() } = {}) {
  const getActiveStmt = db.prepare(`
    SELECT guild_id, user_id, channel_id, segment_start_ms, is_muted, is_deafened, is_afk, is_streaming, is_video
    FROM guild_vc_active_sessions
    WHERE guild_id = ? AND user_id = ?
  `);

  const listGuildActiveStmt = db.prepare(`
    SELECT guild_id, user_id, channel_id, segment_start_ms, is_muted, is_deafened, is_afk, is_streaming, is_video
    FROM guild_vc_active_sessions
    WHERE guild_id = ?
  `);

  const listAllActiveStmt = db.prepare(`
    SELECT guild_id, user_id, channel_id, segment_start_ms, is_muted, is_deafened, is_afk, is_streaming, is_video
    FROM guild_vc_active_sessions
  `);

  const upsertActiveStmt = db.prepare(`
    INSERT INTO guild_vc_active_sessions (
      guild_id, user_id, channel_id, segment_start_ms,
      is_muted, is_deafened, is_afk, is_streaming, is_video, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, user_id)
    DO UPDATE SET
      channel_id = excluded.channel_id,
      segment_start_ms = excluded.segment_start_ms,
      is_muted = excluded.is_muted,
      is_deafened = excluded.is_deafened,
      is_afk = excluded.is_afk,
      is_streaming = excluded.is_streaming,
      is_video = excluded.is_video,
      updated_at = excluded.updated_at
  `);

  const updateActiveStartStmt = db.prepare(`
    UPDATE guild_vc_active_sessions
    SET segment_start_ms = ?, updated_at = ?
    WHERE guild_id = ? AND user_id = ?
  `);

  const deleteActiveStmt = db.prepare(`
    DELETE FROM guild_vc_active_sessions WHERE guild_id = ? AND user_id = ?
  `);

  const clearAllActiveStmt = db.prepare(`DELETE FROM guild_vc_active_sessions`);

  const upsertVcTotalStmt = db.prepare(`
    INSERT INTO guild_vc_totals (
      guild_id, user_id, vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, user_id)
    DO UPDATE SET
      vc_ms = vc_ms + excluded.vc_ms,
      mute_ms = mute_ms + excluded.mute_ms,
      deaf_ms = deaf_ms + excluded.deaf_ms,
      afk_ms = afk_ms + excluded.afk_ms,
      stream_ms = stream_ms + excluded.stream_ms,
      video_ms = video_ms + excluded.video_ms,
      sessions = sessions + excluded.sessions,
      updated_at = excluded.updated_at
  `);

  const upsertVcDailyStmt = db.prepare(`
    INSERT INTO guild_vc_daily (
      guild_id, day_ist, user_id, vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, day_ist, user_id)
    DO UPDATE SET
      vc_ms = vc_ms + excluded.vc_ms,
      mute_ms = mute_ms + excluded.mute_ms,
      deaf_ms = deaf_ms + excluded.deaf_ms,
      afk_ms = afk_ms + excluded.afk_ms,
      stream_ms = stream_ms + excluded.stream_ms,
      video_ms = video_ms + excluded.video_ms,
      sessions = sessions + excluded.sessions,
      updated_at = excluded.updated_at
  `);

  const getUserTotalStmt = db.prepare(`
    SELECT vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions
    FROM guild_vc_totals
    WHERE guild_id = ? AND user_id = ?
  `);

  const getUserTotalRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_vc_totals
    WHERE guild_id = ?
      AND (vc_ms > ? OR (vc_ms = ? AND user_id < ?))
  `);

  const getUserDailyStmt = db.prepare(`
    SELECT vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions
    FROM guild_vc_daily
    WHERE guild_id = ? AND day_ist = ? AND user_id = ?
  `);

  const getUserWeeklyStmt = db.prepare(`
    SELECT
      COALESCE(SUM(vc_ms), 0) AS vc_ms,
      COALESCE(SUM(mute_ms), 0) AS mute_ms,
      COALESCE(SUM(deaf_ms), 0) AS deaf_ms,
      COALESCE(SUM(afk_ms), 0) AS afk_ms,
      COALESCE(SUM(stream_ms), 0) AS stream_ms,
      COALESCE(SUM(video_ms), 0) AS video_ms,
      COALESCE(SUM(sessions), 0) AS sessions
    FROM guild_vc_daily
    WHERE guild_id = ? AND user_id = ? AND day_ist >= ? AND day_ist <= ?
  `);

  const getUserDailyRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_vc_daily
    WHERE guild_id = ? AND day_ist = ?
      AND (vc_ms > ? OR (vc_ms = ? AND user_id < ?))
  `);

  const countTotalUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_vc_totals WHERE guild_id = ? AND vc_ms > 0
  `);

  const listTotalPageStmt = db.prepare(`
    SELECT user_id AS userId, vc_ms AS count
    FROM guild_vc_totals
    WHERE guild_id = ? AND vc_ms > 0
    ORDER BY vc_ms DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  const countDailyUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_vc_daily WHERE guild_id = ? AND day_ist = ? AND vc_ms > 0
  `);

  const listDailyPageStmt = db.prepare(`
    SELECT user_id AS userId, vc_ms AS count
    FROM guild_vc_daily
    WHERE guild_id = ? AND day_ist = ? AND vc_ms > 0
    ORDER BY vc_ms DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  function runInTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  function applySegmentDelta(row, endMs, isoNow) {
    const dt = Number(endMs) - Number(row.segment_start_ms);
    if (!Number.isFinite(dt) || dt <= 0) return;

    const muteTotal = !row.is_afk && row.is_muted ? dt : 0;
    const deafTotal = !row.is_afk && row.is_deafened ? dt : 0;
    const afkTotal = row.is_afk ? dt : 0;
    const streamTotal = !row.is_afk && row.is_streaming ? dt : 0;
    const videoTotal = !row.is_afk && row.is_video ? dt : 0;

    upsertVcTotalStmt.run(
      row.guild_id,
      row.user_id,
      dt,
      muteTotal,
      deafTotal,
      afkTotal,
      streamTotal,
      videoTotal,
      0,
      isoNow
    );

    const chunks = splitIntervalByIstDay(row.segment_start_ms, endMs);
    for (const chunk of chunks) {
      const cMs = chunk.durationMs;
      upsertVcDailyStmt.run(
        row.guild_id,
        chunk.dayKey,
        row.user_id,
        cMs,
        !row.is_afk && row.is_muted ? cMs : 0,
        !row.is_afk && row.is_deafened ? cMs : 0,
        row.is_afk ? cMs : 0,
        !row.is_afk && row.is_streaming ? cMs : 0,
        !row.is_afk && row.is_video ? cMs : 0,
        0,
        isoNow
      );
    }
  }

  function flushRows(rows, nowMs, closeSessions) {
    if (rows.length === 0) return;
    const isoNow = new Date(nowMs).toISOString();
    runInTransaction(() => {
      for (const row of rows) {
        if (nowMs > Number(row.segment_start_ms)) {
          applySegmentDelta(row, nowMs, isoNow);
          if (!closeSessions) {
            updateActiveStartStmt.run(nowMs, isoNow, row.guild_id, row.user_id);
          }
        }
        if (closeSessions) {
          deleteActiveStmt.run(row.guild_id, row.user_id);
        }
      }
    });
  }

  return Object.freeze({
    handleVoiceStateUpdate(oldState, newState) {
      const state = newState ?? oldState;
      const rawGuildId = state?.guild?.id;
      const rawUserId = state?.id ?? state?.member?.id ?? state?.member?.user?.id;
      if (!rawGuildId || !rawUserId) return false;
      const isBot = Boolean(
        newState?.member?.user?.bot ||
          oldState?.member?.user?.bot ||
          state?.guild?.members?.cache?.get?.(rawUserId)?.user?.bot
      );
      if (isBot) return false;

      const guildId = assertSnowflake(rawGuildId, 'guildId');
      const userId = assertSnowflake(rawUserId, 'userId');
      const newChannelId = newState?.channelId ? assertSnowflake(newState.channelId, 'channelId') : null;
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();

      runInTransaction(() => {
        const existing = getActiveStmt.get(guildId, userId);
        if (existing) {
          applySegmentDelta(existing, nowMs, isoNow);
        }

        if (newChannelId) {
          const flags = extractVoiceFlags(newState);
          upsertActiveStmt.run(
            guildId,
            userId,
            newChannelId,
            nowMs,
            flags.isMuted,
            flags.isDeafened,
            flags.isAfk,
            flags.isStreaming,
            flags.isVideo,
            isoNow
          );

          if (!existing) {
            upsertVcTotalStmt.run(guildId, userId, 0, 0, 0, 0, 0, 0, 1, isoNow);
            upsertVcDailyStmt.run(guildId, getIstDayKey(nowMs), userId, 0, 0, 0, 0, 0, 0, 1, isoNow);
          }
        } else if (existing) {
          deleteActiveStmt.run(guildId, userId);
        }
      });

      return true;
    },

    flushGuildActiveSessions(guildId, nowMs = nowFn()) {
      const gId = assertSnowflake(guildId, 'guildId');
      flushRows(listGuildActiveStmt.all(gId), nowMs, false);
    },

    flushAllActive({ closeSessions = false, nowMs = nowFn() } = {}) {
      flushRows(listAllActiveStmt.all(), nowMs, closeSessions);
    },

    /**
     * Discards stale unclosed sessions from unexpected shutdowns and seeds currently
     * connected non-bot members at `nowMs` so offline downtime never creates fake VC credit.
     */
    reconcileReadyGuilds(guilds, nowMs = nowFn()) {
      const isoNow = new Date(nowMs).toISOString();
      const dayKey = getIstDayKey(nowMs);
      runInTransaction(() => {
        clearAllActiveStmt.run();
        for (const guild of guilds ?? []) {
          const gId = guild?.id ? String(guild.id) : null;
          if (!gId || !SNOWFLAKE_RE.test(gId)) continue;
          const voiceStates = guild?.voiceStates?.cache?.values?.() ?? [];
          for (const vs of voiceStates) {
            if (!vs?.channelId || vs?.member?.user?.bot) continue;
            const uId = vs.id ?? vs.member?.id ?? vs.member?.user?.id;
            if (!uId || !SNOWFLAKE_RE.test(String(uId))) continue;
            const flags = extractVoiceFlags(vs);
            upsertActiveStmt.run(
              gId,
              String(uId),
              String(vs.channelId),
              nowMs,
              flags.isMuted,
              flags.isDeafened,
              flags.isAfk,
              flags.isStreaming,
              flags.isVideo,
              isoNow
            );
            const existingTotal = getUserTotalStmt.get(gId, String(uId));
            if (!existingTotal) {
              upsertVcTotalStmt.run(gId, String(uId), 0, 0, 0, 0, 0, 0, 1, isoNow);
              upsertVcDailyStmt.run(gId, dayKey, String(uId), 0, 0, 0, 0, 0, 0, 1, isoNow);
            }
          }
        }
      });
    },

    getUserVcStats({ guildId, userId, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      flushRows(listGuildActiveStmt.all(gId), timestampMs, false);

      const dayKey = getIstDayKey(timestampMs);
      const weekStartKey = getIstWeekStartKey(timestampMs);
      const totalRow = getUserTotalStmt.get(gId, uId);
      const totalRank =
        totalRow && Number(totalRow.vc_ms) > 0
          ? Number(getUserTotalRankStmt.get(gId, Number(totalRow.vc_ms), Number(totalRow.vc_ms), uId).rank)
          : null;

      const dailyRow = getUserDailyStmt.get(gId, dayKey, uId);
      const dailyRank =
        dailyRow && Number(dailyRow.vc_ms) > 0
          ? Number(getUserDailyRankStmt.get(gId, dayKey, Number(dailyRow.vc_ms), Number(dailyRow.vc_ms), uId).rank)
          : null;

      const weeklyRow = getUserWeeklyStmt.get(gId, uId, weekStartKey, dayKey);

      const active = getActiveStmt.get(gId, uId);
      const total = mapAggregateRow(totalRow, totalRank);
      const daily = mapAggregateRow(dailyRow, dailyRank);
      const weekly = mapAggregateRow(weeklyRow, null);

      return {
        guildId: gId,
        userId: uId,
        dayKey,
        weekStartKey,
        timestampMs,
        isActive: Boolean(active),
        activeChannelId: active ? active.channel_id : null,
        total,
        daily,
        weekly,
        hasRecord: total.vcMs > 0 || total.sessions > 0 || Boolean(active),
      };
    },

    getLeaderboardPage({ guildId, mode = 'vc', page = 1, pageSize = 10, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      if (!VALID_VC_MODES.has(mode)) {
        throw new Error(`Invalid voice leaderboard mode: ${String(mode)}`);
      }
      flushRows(listGuildActiveStmt.all(gId), timestampMs, false);

      const safePageSize = clampInt(pageSize, 1, 25, 10);
      const dayKey = getIstDayKey(timestampMs);

      const totalEntries =
        mode === 'vc'
          ? Number(countTotalUsersStmt.get(gId).cnt)
          : Number(countDailyUsersStmt.get(gId, dayKey).cnt);

      const totalPages = Math.max(1, Math.ceil(totalEntries / safePageSize));
      const safePage = clampInt(page, 1, totalPages, 1);
      const offset = (safePage - 1) * safePageSize;

      const rows =
        mode === 'vc'
          ? listTotalPageStmt.all(gId, safePageSize, offset)
          : listDailyPageStmt.all(gId, dayKey, safePageSize, offset);

      return {
        guildId: gId,
        mode,
        dayKey,
        timestampMs,
        page: safePage,
        pageSize: safePageSize,
        totalEntries,
        totalPages,
        entries: rows.map((row, index) => ({
          rank: offset + index + 1,
          userId: row.userId,
          count: Number(row.count),
        })),
      };
    },
  });
}
