import pingCommand from './ping.js';
import { createMessageCommand } from './m.js';
import { createLeaderboardCommand } from './lb.js';

export function createCommands(statsStore) {
  return [
    pingCommand,
    createMessageCommand(statsStore),
    createLeaderboardCommand(statsStore),
  ];
}

export const allCommands = [pingCommand];
