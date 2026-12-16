import pingCommand from './ping.js';
import { createMessageCommand } from './m.js';
import { createVcCommand } from './vc.js';
import { createLeaderboardCommand } from './lb.js';
import { createChannelLockCommands } from './channelLock.js';

export function createCommands(deps = {}, legacyVcStore = null) {
  const isDirectStore = deps && typeof deps.getUserStats === 'function';
  const statsStore = isDirectStore ? deps : deps?.statsStore ?? null;
  const vcStore = isDirectStore ? legacyVcStore : deps?.vcStore ?? null;
  const logger = isDirectStore ? null : deps?.logger ?? null;

  const list = [pingCommand];
  if (statsStore) list.push(createMessageCommand(statsStore));
  if (vcStore) list.push(createVcCommand(vcStore));
  if (statsStore || vcStore) list.push(createLeaderboardCommand({ statsStore, vcStore }));
  list.push(...createChannelLockCommands({ logger }));
  return list;
}

export const allCommands = [pingCommand];
