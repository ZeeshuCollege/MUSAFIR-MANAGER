import pingCommand from './ping.js';
import { createMessageCommand } from './m.js';
import { createVcCommand } from './vc.js';
import { createLeaderboardCommand } from './lb.js';
import { createChannelLockCommands } from './channelLock.js';
import { createGiveawayCommands } from './giveaway.js';
import { createLotteryCommands } from './lottery.js';
import { createBlueprintCommand } from './blueprint.js';
import { createTicketBlueprintLoader } from '../services/ticketBlueprintRegistry.js';

export function createCommands(deps = {}, legacyVcStore = null) {
  const isDirectStore = deps && typeof deps.getUserStats === 'function';
  const statsStore = isDirectStore ? deps : deps?.statsStore ?? null;
  const vcStore = isDirectStore ? legacyVcStore : deps?.vcStore ?? null;
  const giveawayStore = isDirectStore ? null : deps?.giveawayStore ?? null;
  const lotteryStore = isDirectStore ? null : deps?.lotteryStore ?? null;
  const blueprintLoader = isDirectStore
    ? null
    : deps?.blueprintLoader ?? deps?.blueprintRegistry ?? createTicketBlueprintLoader();
  const pendingConfirms = isDirectStore ? null : deps?.pendingConfirms ?? undefined;
  const logger = isDirectStore ? null : deps?.logger ?? null;

  const list = [pingCommand];
  if (statsStore) list.push(createMessageCommand(statsStore));
  if (vcStore) list.push(createVcCommand(vcStore, lotteryStore));
  if (statsStore || vcStore) list.push(createLeaderboardCommand({ statsStore, vcStore }));
  list.push(...createChannelLockCommands({ logger }));
  if (giveawayStore) list.push(...createGiveawayCommands({ giveawayStore, logger }));
  if (lotteryStore) {
    list.push(...createLotteryCommands({ lotteryStore, pendingConfirms, blueprintLoader, logger }));
    list.push(createBlueprintCommand({ blueprintLoader, lotteryStore, logger }));
  }
  return list;
}

export const allCommands = [pingCommand];
