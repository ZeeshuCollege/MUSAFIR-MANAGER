import {
  buildGiveawayMessagePayload,
  buildWinnerAnnouncementPayload,
} from '../ui/giveawayView.js';

/**
 * SQLite-backed giveaway scheduler that finalizes due giveaways atomically without
 * Node 32-bit setTimeout overflow bugs and survives bot restarts cleanly.
 */
export function createGiveawayScheduler({
  giveawayStore,
  client,
  logger = null,
  nowFn = () => Date.now(),
  pollIntervalMs = 1000,
}) {
  let timer = null;
  let ticking = false;

  async function publishOutcome(giveaway, winners) {
    try {
      const cachedChannel = client?.channels?.cache?.get?.(giveaway.channelId);
      const channel =
        cachedChannel ?? (await client?.channels?.fetch?.(giveaway.channelId).catch(() => null));
      if (!channel) return;

      const msg = await channel.messages?.fetch?.(giveaway.messageId).catch(() => null);
      if (msg) {
        if (typeof msg.edit === 'function') {
          await msg.edit(buildGiveawayMessagePayload(giveaway)).catch(() => {});
        }
        if (typeof msg.reply === 'function') {
          await msg.reply(buildWinnerAnnouncementPayload({ giveaway, winners })).catch(() => {});
          return;
        }
      }

      if (typeof channel.send === 'function') {
        await channel.send(buildWinnerAnnouncementPayload({ giveaway, winners })).catch(() => {});
      }
    } catch (err) {
      logger?.error({
        event: 'giveaway_announce_failed',
        guildId: giveaway.guildId,
        giveawayId: giveaway.id,
        err,
      });
    }
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const nowMs = nowFn();
      const due = giveawayStore.listDueGiveaways(nowMs);
      for (const gw of due) {
        const finalized = giveawayStore.finalizeGiveaway(gw.id, nowMs);
        if (!finalized.ok) continue;

        logger?.info({
          event: 'giveaway_ended',
          guildId: finalized.giveaway.guildId,
          giveawayId: finalized.giveaway.id,
          winnerCount: finalized.winners.length,
          entryCount: finalized.giveaway.entryCount,
        });

        await publishOutcome(finalized.giveaway, finalized.winners);
      }
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (timer) return;
    void tick();
    timer = setInterval(() => {
      void tick();
    }, pollIntervalMs);
    timer.unref?.();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return Object.freeze({ start, stop, tick });
}
