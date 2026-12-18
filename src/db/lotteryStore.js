import crypto from 'node:crypto';
import { assertSnowflake, boundedCacheSet, clampInt, sha256Hex } from '../utils/validation.js';
import { drawCsprngWinners } from './giveawayStore.js';

export const MAX_LOTTERY_POSITION = 50;
export const MAX_REMINDER_RECIPIENTS = 500;

/**
 * Formats integer positions as English ordinals (1 -> 1st, 2 -> 2nd, 11 -> 11th).
 * @param {number} n
 * @returns {string}
 */
export function formatOrdinal(n) {
  const num = Number(n);
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

function mapLotteryRow(row, ticketCount = 0, winnerCount = 0) {
  if (!row) return null;
  let eventMeta = null;
  if (row.event_meta_json) {
    try {
      eventMeta = JSON.parse(row.event_meta_json);
    } catch {
      eventMeta = null;
    }
  }
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    vcChannelId: row.vc_channel_id ?? null,
    blueprintId: row.blueprint_id ?? null,
    eventMeta,
    hostId: row.host_id,
    status: row.status,
    startedAtMs: Number(row.started_at_ms),
    endedAtMs: row.ended_at_ms !== null && row.ended_at_ms !== undefined ? Number(row.ended_at_ms) : null,
    ticketCount: Number(ticketCount),
    winnerCount: Number(winnerCount),
  };
}

function mapTicketRow(row) {
  if (!row) return null;
  return {
    lotteryId: row.lottery_id,
    userId: row.user_id,
    ticketNumber: Number(row.ticket_number),
    deliveryMethod: row.delivery_method,
    threadId: row.thread_id ?? null,
    claimedAtMs: Number(row.claimed_at_ms),
  };
}

function mapWinnerRow(row) {
  if (!row) return null;
  return {
    lotteryId: row.lottery_id,
    position: Number(row.position),
    userId: row.user_id,
    ticketNumber: Number(row.ticket_number),
    rerollCount: Number(row.reroll_count ?? 0),
    drawnAtMs: Number(row.drawn_at_ms),
  };
}

/**
 * Parameterized, guild-scoped SQLite store for Lottery lifecycle, unique sequential tickets,
 * CSPRNG positional draws & rerolls, and atomic rollback on failed ticket delivery.
 */
export function createLotteryStore(db, { nowFn = () => Date.now() } = {}) {
  const getActiveStmt = db.prepare(`SELECT * FROM guild_lotteries WHERE guild_id = ? AND status = 'active'`);
  const getLatestStmt = db.prepare(`
    SELECT * FROM guild_lotteries WHERE guild_id = ? ORDER BY started_at_ms DESC LIMIT 1
  `);
  const insertLotteryStmt = db.prepare(`
    INSERT INTO guild_lotteries (id, guild_id, channel_id, vc_channel_id, blueprint_id, event_meta_json, host_id, status, started_at_ms, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `);
  const updateLotteryBlueprintStmt = db.prepare(`
    UPDATE guild_lotteries SET blueprint_id = ?, updated_at = ? WHERE id = ? AND guild_id = ?
  `);
  const updateLotteryEventMetaStmt = db.prepare(`
    UPDATE guild_lotteries SET event_meta_json = ?, updated_at = ? WHERE id = ? AND guild_id = ?
  `);
  const insertSnapshotStmt = db.prepare(`
    INSERT INTO guild_lottery_ticket_blueprints (
      lottery_id, image_png, details_json, image_sha256, details_sha256, created_at_ms
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const getSnapshotStmt = db.prepare(`
    SELECT lottery_id, image_png, details_json, image_sha256, details_sha256, created_at_ms
    FROM guild_lottery_ticket_blueprints
    WHERE lottery_id = ?
  `);
  const getSnapshotForGuildStmt = db.prepare(`
    SELECT s.lottery_id, s.image_png, s.details_json, s.image_sha256, s.details_sha256, s.created_at_ms
    FROM guild_lottery_ticket_blueprints s
    JOIN guild_lotteries l ON l.id = s.lottery_id
    WHERE s.lottery_id = ? AND l.guild_id = ?
  `);
  const getLatestUserTicketInGuildStmt = db.prepare(`
    SELECT t.*
    FROM guild_lottery_tickets t
    JOIN guild_lotteries l ON l.id = t.lottery_id
    WHERE l.guild_id = ? AND t.user_id = ?
    ORDER BY l.started_at_ms DESC
    LIMIT 1
  `);
  const getLotteryByIdInGuildStmt = db.prepare(`
    SELECT * FROM guild_lotteries WHERE id = ? AND guild_id = ?
  `);
  const getVcSettingStmt = db.prepare(`SELECT vc_channel_id FROM guild_lottery_settings WHERE guild_id = ?`);
  const upsertVcSettingStmt = db.prepare(`
    INSERT INTO guild_lottery_settings (guild_id, vc_channel_id, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (guild_id)
    DO UPDATE SET vc_channel_id = excluded.vc_channel_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `);
  const deleteVcSettingStmt = db.prepare(`DELETE FROM guild_lottery_settings WHERE guild_id = ?`);
  const updateLotteryVcStmt = db.prepare(`
    UPDATE guild_lotteries SET vc_channel_id = ?, updated_at = ? WHERE id = ? AND guild_id = ?
  `);
  const listRecipientsStmt = db.prepare(`
    SELECT DISTINCT user_id FROM guild_lottery_tickets WHERE lottery_id = ? ORDER BY ticket_number ASC LIMIT ?
  `);
  const endLotteryStmt = db.prepare(`
    UPDATE guild_lotteries SET status = 'ended', ended_at_ms = ?, updated_at = ?
    WHERE id = ? AND guild_id = ? AND status = 'active'
  `);

  const countTicketsStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM guild_lottery_tickets WHERE lottery_id = ?`);
  const getTicketByUserStmt = db.prepare(`
    SELECT * FROM guild_lottery_tickets WHERE lottery_id = ? AND user_id = ?
  `);
  const nextTicketNumStmt = db.prepare(`
    SELECT COALESCE(MAX(ticket_number), 0) + 1 AS next_num FROM guild_lottery_tickets WHERE lottery_id = ?
  `);
  const insertTicketStmt = db.prepare(`
    INSERT INTO guild_lottery_tickets (lottery_id, user_id, ticket_number, delivery_method, claimed_at_ms)
    VALUES (?, ?, ?, 'pending', ?)
  `);
  const markDeliveredStmt = db.prepare(`
    UPDATE guild_lottery_tickets SET delivery_method = ?, thread_id = ?
    WHERE lottery_id = ? AND user_id = ?
  `);
  const deleteTicketStmt = db.prepare(`
    DELETE FROM guild_lottery_tickets WHERE lottery_id = ? AND user_id = ?
  `);

  const listEligibleTicketsStmt = db.prepare(`
    SELECT t.user_id, t.ticket_number
    FROM guild_lottery_tickets t
    WHERE t.lottery_id = ?
      AND NOT EXISTS (
        SELECT 1 FROM guild_lottery_winners w WHERE w.lottery_id = t.lottery_id AND w.user_id = t.user_id
      )
    ORDER BY t.ticket_number ASC
  `);
  const countWinnersStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM guild_lottery_winners WHERE lottery_id = ?`);
  const getWinnerByPosStmt = db.prepare(`
    SELECT * FROM guild_lottery_winners WHERE lottery_id = ? AND position = ?
  `);
  const listWinnersStmt = db.prepare(`
    SELECT * FROM guild_lottery_winners WHERE lottery_id = ? ORDER BY position ASC
  `);
  const insertWinnerStmt = db.prepare(`
    INSERT INTO guild_lottery_winners (lottery_id, position, user_id, ticket_number, reroll_count, drawn_at_ms)
    VALUES (?, ?, ?, ?, 0, ?)
  `);
  const updateWinnerStmt = db.prepare(`
    UPDATE guild_lottery_winners
    SET user_id = ?, ticket_number = ?, reroll_count = reroll_count + 1, drawn_at_ms = ?
    WHERE lottery_id = ? AND position = ?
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

  const snapshotCache = new Map();

  return Object.freeze({
    getActiveLottery(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const row = getActiveStmt.get(gId);
      if (!row) return null;
      return mapLotteryRow(row, countTicketsStmt.get(row.id).cnt, countWinnersStmt.get(row.id).cnt);
    },

    getLatestLottery(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const row = getLatestStmt.get(gId);
      if (!row) return null;
      return mapLotteryRow(row, countTicketsStmt.get(row.id).cnt, countWinnersStmt.get(row.id).cnt);
    },

    startLottery({ guildId, channelId, hostId, snapshot = null, blueprintId = null, eventMeta = null }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const cId = assertSnowflake(channelId, 'channelId');
      const hId = assertSnowflake(hostId, 'hostId');
      const safeBlueprintId = blueprintId ? String(blueprintId).trim() : null;
      const metaJson = eventMeta ? JSON.stringify(eventMeta) : null;
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();
      const lotteryId = crypto.randomUUID();

      let preparedSnapshot = null;
      if (snapshot !== null && snapshot !== undefined) {
        const imgBuf = Buffer.isBuffer(snapshot.imagePng)
          ? snapshot.imagePng
          : snapshot.imagePng instanceof Uint8Array
            ? Buffer.from(snapshot.imagePng)
            : null;
        if (!imgBuf || imgBuf.length === 0) {
          throw new Error('Blueprint snapshot requires a non-empty PNG Buffer.');
        }
        if (typeof snapshot.detailsJson !== 'string' || snapshot.detailsJson.length === 0) {
          throw new Error('Blueprint snapshot requires a non-empty detailsJson string.');
        }
        const computedImgHash = sha256Hex(imgBuf);
        const computedDetailsHash = sha256Hex(snapshot.detailsJson, 'utf8');
        if (snapshot.imageSha256 && snapshot.imageSha256 !== computedImgHash) {
          throw new Error('Blueprint snapshot image SHA-256 verification failed.');
        }
        if (snapshot.detailsSha256 && snapshot.detailsSha256 !== computedDetailsHash) {
          throw new Error('Blueprint snapshot details SHA-256 verification failed.');
        }
        preparedSnapshot = {
          imagePng: imgBuf,
          detailsJson: snapshot.detailsJson,
          imageSha256: computedImgHash,
          detailsSha256: computedDetailsHash,
        };
      }

      return runInTransaction(() => {
        if (getActiveStmt.get(gId)) {
          return { ok: false, reason: 'already_active' };
        }
        // Every new lottery begins with no inherited VC requirement
        insertLotteryStmt.run(lotteryId, gId, cId, null, safeBlueprintId, metaJson, hId, nowMs, isoNow, isoNow);
        if (preparedSnapshot) {
          insertSnapshotStmt.run(
            lotteryId,
            preparedSnapshot.imagePng,
            preparedSnapshot.detailsJson,
            preparedSnapshot.imageSha256,
            preparedSnapshot.detailsSha256,
            nowMs
          );
        }
        deleteVcSettingStmt.run(gId);
        const created = getActiveStmt.get(gId);
        return {
          ok: true,
          lottery: mapLotteryRow(created, 0, 0),
          snapshotHashes: preparedSnapshot
            ? {
                imageSha256: preparedSnapshot.imageSha256,
                detailsSha256: preparedSnapshot.detailsSha256,
              }
            : null,
        };
      });
    },

    getLotteryBlueprintSnapshot(lotteryId, guildId = null) {
      const id = String(lotteryId ?? '').trim();
      if (!id) return null;
      const gId = guildId ? assertSnowflake(guildId, 'guildId') : null;
      const cacheKey = `${id}:${gId ?? '*'}`;
      const cached = snapshotCache.get(cacheKey);
      if (cached) return cached;

      const row = gId
        ? getSnapshotForGuildStmt.get(id, gId)
        : getSnapshotStmt.get(id);
      if (!row) return null;
      const entry = Object.freeze({
        lotteryId: row.lottery_id,
        imagePng: Buffer.from(row.image_png),
        detailsJson: row.details_json,
        imageSha256: row.image_sha256,
        detailsSha256: row.details_sha256,
        createdAtMs: Number(row.created_at_ms),
      });
      boundedCacheSet(snapshotCache, cacheKey, entry, 4);
      return entry;
    },

    setEventMetadata({ guildId, eventMeta }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const isoNow = new Date(nowFn()).toISOString();

      return runInTransaction(() => {
        const target = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
        if (!target) {
          return { ok: false, reason: 'no_lottery' };
        }
        let existing = {};
        if (target.event_meta_json) {
          try {
            existing = JSON.parse(target.event_meta_json) ?? {};
          } catch {
            existing = {};
          }
        }
        const merged = { ...existing, ...eventMeta };
        updateLotteryEventMetaStmt.run(JSON.stringify(merged), isoNow, target.id, gId);
        return { ok: true, guildId: gId, lotteryId: target.id, eventMeta: merged };
      });
    },

    setBlueprintId({ guildId, blueprintId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const safeBlueprintId = blueprintId ? String(blueprintId).trim() : null;
      const isoNow = new Date(nowFn()).toISOString();

      return runInTransaction(() => {
        const target = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
        if (!target) {
          return { ok: false, reason: 'no_lottery' };
        }
        updateLotteryBlueprintStmt.run(safeBlueprintId, isoNow, target.id, gId);
        return { ok: true, guildId: gId, lotteryId: target.id, blueprintId: safeBlueprintId };
      });
    },

    getUserTicket({ guildId, userId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      const latestLottery = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
      if (!latestLottery) return { ok: false, reason: 'no_lottery' };
      const ticket = getTicketByUserStmt.get(latestLottery.id, uId) ?? getLatestUserTicketInGuildStmt.get(gId, uId);
      if (!ticket) return { ok: false, reason: 'no_ticket' };
      const owningLottery = getLotteryByIdInGuildStmt.get(ticket.lottery_id, gId) ?? latestLottery;
      return {
        ok: true,
        lottery: mapLotteryRow(
          owningLottery,
          countTicketsStmt.get(owningLottery.id).cnt,
          countWinnersStmt.get(owningLottery.id).cnt
        ),
        ticket: mapTicketRow(ticket),
      };
    },

    setRequiredVcChannel({ guildId, channelId, actorId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const cId = assertSnowflake(channelId, 'channelId');
      const aId = assertSnowflake(actorId, 'actorId');
      const isoNow = new Date(nowFn()).toISOString();

      return runInTransaction(() => {
        const target = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
        if (!target) {
          return { ok: false, reason: 'no_lottery' };
        }
        upsertVcSettingStmt.run(gId, cId, aId, isoNow);
        updateLotteryVcStmt.run(cId, isoNow, target.id, gId);
        return { ok: true, guildId: gId, vcChannelId: cId, lotteryId: target.id };
      });
    },

    getRequiredVcChannel(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const latest = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
      return latest?.vc_channel_id ?? null;
    },

    listTicketRecipients(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const lottery = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
      if (!lottery) return { lottery: null, userIds: [], requiredVcChannelId: null };
      const requiredVcChannelId = lottery.vc_channel_id ?? null;
      const userIds = listRecipientsStmt
        .all(lottery.id, MAX_REMINDER_RECIPIENTS)
        .map((r) => r.user_id);
      return {
        lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, countWinnersStmt.get(lottery.id).cnt),
        userIds,
        requiredVcChannelId,
      };
    },

    endLottery({ guildId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();

      return runInTransaction(() => {
        const active = getActiveStmt.get(gId);
        if (!active) return { ok: false, reason: 'no_active_lottery' };

        const res = endLotteryStmt.run(nowMs, isoNow, active.id, gId);
        if (res.changes !== 1) return { ok: false, reason: 'no_active_lottery' };

        const ended = getLatestStmt.get(gId);
        return {
          ok: true,
          lottery: mapLotteryRow(ended, countTicketsStmt.get(ended.id).cnt, countWinnersStmt.get(ended.id).cnt),
        };
      });
    },

    claimTicket({ guildId, userId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      const nowMs = nowFn();

      return runInTransaction(() => {
        const active = getActiveStmt.get(gId);
        if (!active) return { ok: false, reason: 'no_active_lottery' };

        const existing = getTicketByUserStmt.get(active.id, uId);
        if (existing) {
          return {
            ok: true,
            alreadyClaimed: true,
            lottery: mapLotteryRow(active, countTicketsStmt.get(active.id).cnt, countWinnersStmt.get(active.id).cnt),
            ticket: mapTicketRow(existing),
          };
        }

        const nextNum = Number(nextTicketNumStmt.get(active.id).next_num);
        insertTicketStmt.run(active.id, uId, nextNum, nowMs);
        const created = getTicketByUserStmt.get(active.id, uId);
        return {
          ok: true,
          alreadyClaimed: false,
          lottery: mapLotteryRow(active, countTicketsStmt.get(active.id).cnt, countWinnersStmt.get(active.id).cnt),
          ticket: mapTicketRow(created),
        };
      });
    },

    markTicketDelivered({ lotteryId, userId, deliveryMethod, threadId = null }) {
      const uId = assertSnowflake(userId, 'userId');
      const method = deliveryMethod === 'dm' ? 'dm' : 'thread';
      const safeThreadId = threadId ? assertSnowflake(threadId, 'threadId') : null;
      markDeliveredStmt.run(method, safeThreadId, String(lotteryId), uId);
    },

    rollbackPendingTicket({ lotteryId, userId }) {
      const uId = assertSnowflake(userId, 'userId');
      deleteTicketStmt.run(String(lotteryId), uId);
    },

    drawPosition({ guildId, position }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const pos = clampInt(position, 1, MAX_LOTTERY_POSITION, 0);
      if (pos < 1) return { ok: false, reason: 'invalid_position' };
      const nowMs = nowFn();

      return runInTransaction(() => {
        const lottery = getLatestStmt.get(gId);
        if (!lottery) return { ok: false, reason: 'no_lottery' };

        const requiredVc = lottery.vc_channel_id ?? null;
        if (!requiredVc) return { ok: false, reason: 'vc_not_set' };

        const existingWinner = getWinnerByPosStmt.get(lottery.id, pos);
        if (existingWinner) {
          return { ok: false, reason: 'already_drawn', existingWinner: mapWinnerRow(existingWinner) };
        }

        const eligible = listEligibleTicketsStmt.all(lottery.id);
        if (eligible.length === 0) return { ok: false, reason: 'no_eligible_tickets' };

        const [pickedId] = drawCsprngWinners(eligible.map((r) => r.user_id), 1);
        const pickedTicket = eligible.find((r) => r.user_id === pickedId);
        insertWinnerStmt.run(lottery.id, pos, pickedId, Number(pickedTicket.ticket_number), nowMs);

        return {
          ok: true,
          requiredVcChannelId: requiredVc,
          lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, countWinnersStmt.get(lottery.id).cnt),
          winner: mapWinnerRow(getWinnerByPosStmt.get(lottery.id, pos)),
        };
      });
    },

    rerollPosition({ guildId, position }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const pos = clampInt(position, 1, MAX_LOTTERY_POSITION, 0);
      if (pos < 1) return { ok: false, reason: 'invalid_position' };
      const nowMs = nowFn();

      return runInTransaction(() => {
        const lottery = getLatestStmt.get(gId);
        if (!lottery) return { ok: false, reason: 'no_lottery' };

        const requiredVc = lottery.vc_channel_id ?? null;
        if (!requiredVc) return { ok: false, reason: 'vc_not_set' };

        const prevWinner = getWinnerByPosStmt.get(lottery.id, pos);
        if (!prevWinner) return { ok: false, reason: 'not_drawn' };

        const eligible = listEligibleTicketsStmt.all(lottery.id);
        if (eligible.length === 0) return { ok: false, reason: 'no_eligible_tickets' };

        const [pickedId] = drawCsprngWinners(eligible.map((r) => r.user_id), 1);
        const pickedTicket = eligible.find((r) => r.user_id === pickedId);
        updateWinnerStmt.run(pickedId, Number(pickedTicket.ticket_number), nowMs, lottery.id, pos);

        return {
          ok: true,
          requiredVcChannelId: requiredVc,
          lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, countWinnersStmt.get(lottery.id).cnt),
          previousWinner: mapWinnerRow(prevWinner),
          winner: mapWinnerRow(getWinnerByPosStmt.get(lottery.id, pos)),
        };
      });
    },

    listWinners({ guildId, page = 1, pageSize = 10 }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const lottery = getLatestStmt.get(gId);
      if (!lottery) {
        return { lottery: null, winners: [], page: 1, totalPages: 1, totalEntries: 0 };
      }

      const allWinners = listWinnersStmt.all(lottery.id).map(mapWinnerRow);
      const safePageSize = clampInt(pageSize, 1, 25, 10);
      const totalEntries = allWinners.length;
      const totalPages = Math.max(1, Math.ceil(totalEntries / safePageSize));
      const safePage = clampInt(page, 1, totalPages, 1);
      const offset = (safePage - 1) * safePageSize;

      return {
        lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, totalEntries),
        winners: allWinners.slice(offset, offset + safePageSize),
        page: safePage,
        pageSize: safePageSize,
        totalEntries,
        totalPages,
      };
    },
  });
}
