import crypto from 'node:crypto';
import { assertSnowflake, clampInt, sanitizeDiscordCdnUrl } from '../utils/validation.js';

const GIVEAWAY_ID_RE = /^[a-f0-9-]{8,64}$/i;

function assertGiveawayId(value) {
  const s = String(value ?? '').trim();
  if (!GIVEAWAY_ID_RE.test(s)) {
    throw new Error('Invalid giveaway identifier');
  }
  return s;
}

function safeParseJsonArray(raw) {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapGiveawayRow(row, entryCount = 0) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    hostId: row.host_id,
    prize: row.prize,
    bannerUrl: row.banner_url ?? null,
    winnerCount: Number(row.winner_count),
    endsAtMs: Number(row.ends_at_ms),
    endedAtMs: row.ended_at_ms !== null && row.ended_at_ms !== undefined ? Number(row.ended_at_ms) : null,
    status: row.status,
    winners: safeParseJsonArray(row.winners_json),
    rerollCount: Number(row.reroll_count ?? 0),
    entryCount: Number(entryCount),
  };
}

/**
 * Selects up to `count` distinct winners uniformly using CSPRNG Fisher-Yates shuffle.
 * AGENTS.md Domain #10: strictly uses crypto.randomInt (never Math.random).
 * @param {string[]} eligibleIds
 * @param {number} count
 * @returns {string[]}
 */
export function drawCsprngWinners(eligibleIds, count) {
  const pool = [...new Set((eligibleIds ?? []).map(String))];
  const target = Math.min(pool.length, Math.max(0, Number(count) || 0));
  for (let i = 0; i < target; i++) {
    const swapIdx = crypto.randomInt(i, pool.length);
    [pool[i], pool[swapIdx]] = [pool[swapIdx], pool[i]];
  }
  return pool.slice(0, target);
}

/**
 * Parameterized, guild-scoped SQLite store for giveaways with atomic state transitions
 * and unique entry constraints against double-draw (TOCTOU) and duplicate entry tampering.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{nowFn?: () => number}} [options]
 */
export function createGiveawayStore(db, { nowFn = () => Date.now() } = {}) {
  const insertGiveawayStmt = db.prepare(`
    INSERT INTO guild_giveaways (
      id, guild_id, channel_id, message_id, host_id, prize, banner_url,
      winner_count, ends_at_ms, status, winners_json, reroll_count, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '[]', 0, ?, ?)
  `);

  const getByIdStmt = db.prepare(`SELECT * FROM guild_giveaways WHERE id = ?`);
  const getByMsgStmt = db.prepare(`SELECT * FROM guild_giveaways WHERE guild_id = ? AND message_id = ?`);
  const listDueStmt = db.prepare(`
    SELECT * FROM guild_giveaways WHERE status = 'active' AND ends_at_ms <= ? ORDER BY ends_at_ms ASC LIMIT 25
  `);

  const countEntriesStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM guild_giveaway_entries WHERE giveaway_id = ?`);
  const listEntrantsStmt = db.prepare(`SELECT user_id FROM guild_giveaway_entries WHERE giveaway_id = ? ORDER BY entered_at_ms ASC`);
  const insertEntryStmt = db.prepare(`
    INSERT OR IGNORE INTO guild_giveaway_entries (giveaway_id, user_id, entered_at_ms) VALUES (?, ?, ?)
  `);
  const deleteEntryStmt = db.prepare(`
    DELETE FROM guild_giveaway_entries WHERE giveaway_id = ? AND user_id = ?
  `);

  const finalizeStmt = db.prepare(`
    UPDATE guild_giveaways
    SET status = 'ended', ended_at_ms = ?, winners_json = ?, updated_at = ?
    WHERE id = ? AND status = 'active'
  `);

  const updateRerollStmt = db.prepare(`
    UPDATE guild_giveaways
    SET winners_json = ?, reroll_count = reroll_count + 1, updated_at = ?
    WHERE id = ? AND status = 'ended'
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

  function mutateActiveEntry(giveawayId, guildId, userId, action) {
    const gwId = assertGiveawayId(giveawayId);
    const gId = assertSnowflake(guildId, 'guildId');
    const uId = assertSnowflake(userId, 'userId');
    const nowMs = nowFn();

    return runInTransaction(() => {
      const row = getByIdStmt.get(gwId);
      if (!row || row.guild_id !== gId) {
        return { ok: false, reason: 'not_found' };
      }
      if (row.status !== 'active' || nowMs >= Number(row.ends_at_ms)) {
        return { ok: false, reason: 'ended' };
      }

      const res =
        action === 'add'
          ? insertEntryStmt.run(gwId, uId, nowMs)
          : deleteEntryStmt.run(gwId, uId);
      const entryCount = Number(countEntriesStmt.get(gwId).cnt);
      return action === 'add'
        ? { ok: true, added: res.changes === 1, entryCount }
        : { ok: true, removed: res.changes === 1, entryCount };
    });
  }

  return Object.freeze({
    createGiveaway({ id, guildId, channelId, messageId, hostId, prize, bannerUrl = null, winnerCount, endsAtMs }) {
      const gwId = assertGiveawayId(id || crypto.randomUUID());
      const gId = assertSnowflake(guildId, 'guildId');
      const cId = assertSnowflake(channelId, 'channelId');
      const mId = assertSnowflake(messageId, 'messageId');
      const hId = assertSnowflake(hostId, 'hostId');
      const safePrize = String(prize ?? '').trim().slice(0, 256);
      if (!safePrize) throw new Error('Giveaway prize must not be empty');
      const safeBannerUrl = sanitizeDiscordCdnUrl(bannerUrl);
      const safeWinners = clampInt(winnerCount, 1, 50, 1);
      const safeEndsAt = Number(endsAtMs);
      if (!Number.isSafeInteger(safeEndsAt) || safeEndsAt <= 0) {
        throw new Error('Invalid giveaway end timestamp');
      }

      const isoNow = new Date(nowFn()).toISOString();
      runInTransaction(() => {
        insertGiveawayStmt.run(
          gwId,
          gId,
          cId,
          mId,
          hId,
          safePrize,
          safeBannerUrl,
          safeWinners,
          safeEndsAt,
          isoNow,
          isoNow
        );
      });

      return mapGiveawayRow(getByIdStmt.get(gwId), 0);
    },

    getGiveawayById(giveawayId) {
      const gwId = assertGiveawayId(giveawayId);
      const row = getByIdStmt.get(gwId);
      if (!row) return null;
      const entryCount = Number(countEntriesStmt.get(gwId).cnt);
      return mapGiveawayRow(row, entryCount);
    },

    getGiveawayByMessage({ guildId, messageId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const mId = assertSnowflake(messageId, 'messageId');
      const row = getByMsgStmt.get(gId, mId);
      if (!row) return null;
      const entryCount = Number(countEntriesStmt.get(row.id).cnt);
      return mapGiveawayRow(row, entryCount);
    },

    addEntry({ giveawayId, guildId, userId }) {
      return mutateActiveEntry(giveawayId, guildId, userId, 'add');
    },

    removeEntry({ giveawayId, guildId, userId }) {
      return mutateActiveEntry(giveawayId, guildId, userId, 'remove');
    },

    listDueGiveaways(nowMs = nowFn()) {
      return listDueStmt.all(Number(nowMs)).map((row) =>
        mapGiveawayRow(row, Number(countEntriesStmt.get(row.id).cnt))
      );
    },

    finalizeGiveaway(giveawayId, nowMs = nowFn()) {
      const gwId = assertGiveawayId(giveawayId);
      const isoNow = new Date(nowMs).toISOString();

      return runInTransaction(() => {
        const row = getByIdStmt.get(gwId);
        if (!row) return { ok: false, reason: 'not_found' };
        if (row.status !== 'active') return { ok: false, reason: 'already_ended' };

        const entrants = listEntrantsStmt.all(gwId).map((r) => r.user_id);
        const winners = drawCsprngWinners(entrants, Number(row.winner_count));

        // Conditional WHERE status = 'active' guarantees single finalization even under concurrent calls
        const updateRes = finalizeStmt.run(nowMs, JSON.stringify(winners), isoNow, gwId);
        if (updateRes.changes !== 1) {
          return { ok: false, reason: 'already_ended' };
        }

        const updated = getByIdStmt.get(gwId);
        return {
          ok: true,
          giveaway: mapGiveawayRow(updated, entrants.length),
          winners,
        };
      });
    },

    rerollGiveaway({ guildId, messageId, count = 1 }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const mId = assertSnowflake(messageId, 'messageId');
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();

      return runInTransaction(() => {
        const row = getByMsgStmt.get(gId, mId);
        if (!row) return { ok: false, reason: 'not_found' };
        if (row.status !== 'ended') return { ok: false, reason: 'still_active' };

        const entrants = listEntrantsStmt.all(row.id).map((r) => r.user_id);
        if (entrants.length === 0) return { ok: false, reason: 'no_entries' };

        const prevWinnerSet = new Set(safeParseJsonArray(row.winners_json));
        const desiredCount = clampInt(count, 1, Number(row.winner_count), 1);

        // Prefer eligible entrants who did not just win; fall back to full pool when needed
        const freshPool = entrants.filter((id) => !prevWinnerSet.has(id));
        let winners = drawCsprngWinners(freshPool, desiredCount);
        if (winners.length < desiredCount && entrants.length > winners.length) {
          const remaining = entrants.filter((id) => !winners.includes(id));
          winners = [...winners, ...drawCsprngWinners(remaining, desiredCount - winners.length)];
        }

        updateRerollStmt.run(JSON.stringify(winners), isoNow, row.id);
        const updated = getByIdStmt.get(row.id);

        return {
          ok: true,
          giveaway: mapGiveawayRow(updated, entrants.length),
          winners,
        };
      });
    },
  });
}
