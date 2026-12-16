import pingCommand from './ping.js';
import { createMessageCommand } from './m.js';
import { createVcCommand } from './vc.js';
import { createLeaderboardCommand } from './lb.js';
import { createChannelLockCommands } from './channelLock.js';
import { createGiveawayCommands } from './giveaway.js';

export function createCommands(deps = {}, legacyVcStore = null) {
  const isDirectStore = deps && typeof deps.getUserStats === 'function';
  const statsStore = isDirectStore ? deps : deps?.statsStore ?? null;
  const vcStore = isDirectStore ? legacyVcStore : deps?.vcStore ?? null;
  const giveawayStore = isDirectStore ? null : deps?.giveawayStore ?? null;
  const logger = isDirectStore ? null : deps?.logger ?? null;

  const list = [pingCommand];
  if (statsStore) list.push(createMessageCommand(statsStore));
  if (vcStore) list.push(createVcCommand(vcStore));
  if (statsStore || vcStore) list.push(createLeaderboardCommand({ statsStore, vcStore }));
  list.push(...createChannelLockCommands({ logger }));
  if (giveawayStore) list.push(...createGiveawayCommands({ giveawayStore, logger }));
  return list;
}

export const allCommands = [pingCommand];
