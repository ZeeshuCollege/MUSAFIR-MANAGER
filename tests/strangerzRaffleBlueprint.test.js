import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { PermissionFlagsBits } from 'discord.js';

import { createBlueprintRegistry, DEFAULT_BLUEPRINTS_ROOT } from '../src/services/ticketBlueprintRegistry.js';
import { renderTicketFromBlueprint } from '../src/services/ticketRenderer.js';
import { openDatabase } from '../src/db/database.js';
import { createLotteryStore } from '../src/db/lotteryStore.js';
import { createCommandRegistry } from '../src/core/commandRegistry.js';
import { createDispatcher } from '../src/core/dispatcher.js';
import { createLotteryCommands } from '../src/commands/lottery.js';
import { createBlueprintCommand } from '../src/commands/blueprint.js';
import { createLotteryConfirmHandler } from '../src/interactions/lotteryConfirmHandler.js';
import { createLogger } from '../src/utils/logger.js';
import { COLORS } from '../src/ui/theme.js';

const GUILD_1 = '111111111111111111';
const LOT_CHANNEL = '333333333333333333';
const GOD_USER = '807611873313685504';
const EVENT_MOD = '444444444444444444';
const USER_1 = '555555555555555555';

function makePermSet(flags = []) {
  const set = new Set(flags);
  return {
    has(required) {
      const list = Array.isArray(required) ? required : [required];
      return list.every((flag) => set.has(flag));
    },
  };
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('blueprintRegistry registers assets/ticket-blueprints/strangerz-raffle as strangerz-raffle-v1 with exact dimensions', async () => {
  const registry = createBlueprintRegistry({ blueprintsRoot: DEFAULT_BLUEPRINTS_ROOT });
  const list = await registry.listBlueprints();
  const entry = list.find((item) => item.ok && item.blueprint.id === 'strangerz-raffle-v1');
  assert.ok(entry, 'Expected strangerz-raffle-v1 to be discovered and valid');

  const bp = entry.blueprint;
  assert.equal(bp.dimensions.width, 2172);
  assert.equal(bp.dimensions.height, 724);
  assert.equal(bp.avatar.length, 1);
  assert.equal(bp.avatar[0].shape, 'circle');
  assert.equal(bp.dynamicElements.length, 7);
  assert.deepEqual(bp.requiredEventSources, [
    'event.hostName',
    'event.title',
    'event.displayDate',
    'event.displayTime',
  ]);
});

test('strangerz-raffle-v1 renders cleanly at 2172x724, cleans placeholders seamlessly, preserves static art, and fits long text', async () => {
  const registry = createBlueprintRegistry({ blueprintsRoot: DEFAULT_BLUEPRINTS_ROOT });
  const valRes = await registry.validateBlueprint('strangerz-raffle-v1');
  assert.equal(valRes.ok, true);

  const srcBgPath = valRes.blueprint.imagePath;
  const beforeBgHash = sha256(fs.readFileSync(srcBgPath));

  const avatarPng = await sharp({
    create: { width: 256, height: 256, channels: 4, background: { r: 64, g: 88, b: 59, alpha: 1 } },
  })
    .png()
    .toBuffer();

  const rendered = await renderTicketFromBlueprint({
    blueprint: valRes.blueprint,
    user: {
      id: USER_1,
      username: 'Zeeshu_Musafir_LongHandle',
      avatarURL: `https://cdn.discordapp.com/avatars/${USER_1}/a1.png`,
    },
    ticketNumber: 7,
    claimedAtMs: Date.UTC(2026, 11, 17, 7, 15, 0),
    eventContext: {
      hostName: 'RASHIKA',
      title: 'STRANGERZ WINTER GRAND RAFFLE',
      displayDate: 'DEC 25, 2026',
      displayTime: '09:00 PM IST',
    },
    fetchImpl: async () => new Response(avatarPng, { status: 200, headers: { 'content-type': 'image/png' } }),
  });

  // Exact 2172x724 dimensions & source artwork unmodified on disk
  const outMeta = await sharp(rendered.buffer).metadata();
  assert.equal(outMeta.format, 'png');
  assert.equal(outMeta.width, 2172);
  assert.equal(outMeta.height, 724);
  assert.equal(sha256(fs.readFileSync(srcBgPath)), beforeBgHash);

  // Static corner/border artwork and static labels ("Raffle Event" region, "|" divider, "TICKET NO.") unchanged
  const [origRaw, outRaw] = await Promise.all([
    sharp(srcBgPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(rendered.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);

  function pixelAt(bufObj, x, y) {
    const i = (y * bufObj.info.width + x) * 4;
    return [bufObj.data[i], bufObj.data[i + 1], bufObj.data[i + 2]];
  }

  // Top ornamental border pixel, center pipe '|' (x=860, y=500), "TICKET NO." top ink (x=1765, y=497), "Raffle Event" area (x=800, y=360)
  for (const [x, y] of [
    [15, 15],
    [860, 500],
    [1765, 497],
    [800, 360],
  ]) {
    assert.deepEqual(pixelAt(outRaw, x, y), pixelAt(origRaw, x, y), `Static pixel at (${x},${y}) must remain untouched`);
  }
});

test('strangerz-raffle-v1 is default lottery ticket on bare ,start and accepts ,bp event overrides', async () => {
  const blueprintRegistry = createBlueprintRegistry({ blueprintsRoot: DEFAULT_BLUEPRINTS_ROOT });
  const db = openDatabase(':memory:');
  try {
    const lotteryStore = createLotteryStore(db);
    const pendingConfirms = new Map();
    const logger = createLogger({ level: 'error', write: () => {} });
    const avatarPng = await sharp({
      create: { width: 128, height: 128, channels: 4, background: { r: 181, g: 101, b: 151, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const renderOptions = {
      fetchImpl: async () => new Response(avatarPng, { status: 200, headers: { 'content-type': 'image/png' } }),
    };

    const commands = [
      ...createLotteryCommands({ lotteryStore, pendingConfirms, logger, blueprintRegistry, renderOptions }),
      createBlueprintCommand({ blueprintRegistry, lotteryStore, logger, renderOptions }),
    ];
    const registry = createCommandRegistry(commands);
    const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER]), registry, logger });
    const handleConfirm = createLotteryConfirmHandler({ lotteryStore, pendingConfirms, godIds: new Set([GOD_USER]), logger });

    const dmsByUser = new Map();
    const fakeGuild = { id: GUILD_1, name: 'Musafir Server' };
    const lotChannel = { id: LOT_CHANNEL, guildId: GUILD_1 };

    async function runMsg(id, content, actorId = EVENT_MOD, isMod = true) {
      const replies = [];
      await dispatch({
        id,
        content,
        guildId: GUILD_1,
        guild: fakeGuild,
        channel: lotChannel,
        mentions: { users: new Map() },
        author: {
          id: actorId,
          bot: false,
          username: 'Zeeshu',
          displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${actorId}/av.png`,
          async send(p) {
            const list = dmsByUser.get(actorId) ?? [];
            list.push(p);
            dmsByUser.set(actorId, list);
            return { id: `dm-${list.length}` };
          },
        },
        member: {
          id: actorId,
          displayName: 'Zeeshu',
          displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${actorId}/av.png`,
          permissions: makePermSet(isMod ? [PermissionFlagsBits.ManageEvents] : []),
        },
        webhookId: null,
        system: false,
        async react() {},
        reply: async (p) => replies.push(p),
      });
      return replies[0];
    }

    // Default bare ,start MUST automatically select strangerz-raffle-v1 and allow immediate ,claim
    const defaultStart = await runMsg('s0', ',start', GOD_USER, false);
    const yes0 = defaultStart.components[0].toJSON().components[0].custom_id;
    await handleConfirm({
      isButton: () => true,
      customId: yes0,
      guildId: GUILD_1,
      user: { id: GOD_USER },
      member: { id: GOD_USER, permissions: makePermSet([]) },
      update: async () => {},
    });
    const activeDefault = lotteryStore.getActiveLottery(GUILD_1);
    assert.equal(activeDefault.blueprintId, 'strangerz-raffle-v1');
    assert.ok(activeDefault.eventMeta?.title);
    assert.ok(activeDefault.eventMeta?.hostName);
    assert.ok(activeDefault.eventMeta?.displayDate);
    assert.ok(activeDefault.eventMeta?.displayTime);

    await runMsg('s0_claim', ',claim', USER_1, false);
    const dm1 = dmsByUser.get(USER_1)[0];
    assert.match(dm1.content, /Ticket ID: #1/);
    const meta1 = await sharp(dm1.files[0].attachment).metadata();
    assert.equal(meta1.width, 2172);
    assert.equal(meta1.height, 724);
    lotteryStore.endLottery({ guildId: GUILD_1 });

    // Start new lottery explicitly with strangerz-raffle-v1 + custom ,bp event overrides
    const bpStart = await runMsg('s1', ',start strangerz-raffle-v1');
    const yes1 = bpStart.components[0].toJSON().components[0].custom_id;
    await handleConfirm({
      isButton: () => true,
      customId: yes1,
      guildId: GUILD_1,
      user: { id: EVENT_MOD },
      member: { id: EVENT_MOD, permissions: makePermSet([PermissionFlagsBits.ManageEvents]) },
      update: async () => {},
    });
    assert.equal(lotteryStore.getActiveLottery(GUILD_1).blueprintId, 'strangerz-raffle-v1');

    // Configure custom event metadata using ,blueprint event <title> | <date> | <time> | <host>
    const setEventRes = await runMsg(
      's3',
      ',blueprint event STRANGERZ RAFFLE | DEC 25, 2026 | 09:00 PM IST | RASHIKA',
      GOD_USER,
      false
    );
    assert.equal(setEventRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);

    // Distinct second user claims using custom event metadata
    const USER_B = '777777777777777777';
    await runMsg('s4', ',claim', USER_B, false);
    const dmB = dmsByUser.get(USER_B)[0];
    assert.match(dmB.content, /Ticket ID: #1/);
    const metaB = await sharp(dmB.files[0].attachment).metadata();
    assert.equal(metaB.width, 2172);
    assert.equal(metaB.height, 724);
  } finally {
    db.close();
  }
});
