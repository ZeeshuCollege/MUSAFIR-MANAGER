import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import sharp from 'sharp';
import { PermissionFlagsBits } from 'discord.js';

import {
  createTicketBlueprintLoader,
  DEFAULT_TICKET_BLUEPRINT_DIR,
} from '../src/services/ticketBlueprintRegistry.js';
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

test('global two-file ticket blueprint (ticket_blueprint.png + details.json) validates with 0..100% schema v2 and exact dimensions', async () => {
  const loader = createTicketBlueprintLoader({ blueprintDir: DEFAULT_TICKET_BLUEPRINT_DIR });
  const res = await loader.loadAndValidate();
  assert.equal(res.ok, true, `Validation errors: ${(res.errors ?? []).join('; ')}`);

  const bp = res.blueprint;
  assert.equal(bp.schemaVersion, 2);
  assert.equal(bp.dimensions.width, 2172);
  assert.equal(bp.dimensions.height, 724);
  assert.equal(bp.avatar.length, 1);
  assert.equal(bp.avatar[0].shape, 'circle');
  assert.equal(bp.bakedElements.length, 4);
  assert.equal(bp.dynamicElements.length, 7);
  assert.equal(bp.event.title, 'STRANGERZ RAFFLE');
  assert.equal(bp.event.hostName, 'RASHIKA');
  assert.equal(bp.event.date, 'DEC 25, 2026');
  assert.equal(bp.event.time, '09:00 PM IST');
});

test('global ticket_blueprint.png renders cleanly at 2172x724 with zero white patches and zero pixels altered outside overlay boxes', async () => {
  const loader = createTicketBlueprintLoader({ blueprintDir: DEFAULT_TICKET_BLUEPRINT_DIR });
  const valRes = await loader.loadAndValidate();
  assert.equal(valRes.ok, true);
  assert.equal(valRes.blueprint.placeholderCleanup.enabled, false);

  const srcBgPath = valRes.blueprint.imagePath;
  const beforeBgHash = sha256(fs.readFileSync(srcBgPath));

  const avatarPng = await sharp({
    create: { width: 256, height: 256, channels: 4, background: { r: 64, g: 88, b: 59, alpha: 1 } },
  })
    .png()
    .toBuffer();

  const t0 = performance.now();
  const rendered = await renderTicketFromBlueprint({
    blueprint: valRes.blueprint,
    imageBuffer: valRes.imageBuffer,
    user: {
      id: USER_1,
      username: 'Zeeshu_Musafir_LongHandle',
      displayName: 'Zeeshu',
      avatarURL: `https://cdn.discordapp.com/avatars/${USER_1}/a1.png`,
    },
    ticketNumber: 7,
    claimedAtMs: Date.UTC(2026, 11, 17, 7, 15, 0),
    fetchImpl: async () => new Response(avatarPng, { status: 200, headers: { 'content-type': 'image/png' } }),
  });
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 1500, `Expected ticket generation < 1500ms, got ${elapsedMs.toFixed(1)}ms`);

  const outMeta = await sharp(rendered.buffer).metadata();
  assert.equal(outMeta.format, 'png');
  assert.equal(outMeta.width, 2172);
  assert.equal(outMeta.height, 724);
  assert.equal(sha256(fs.readFileSync(srcBgPath)), beforeBgHash);

  const [origRaw, outRaw] = await Promise.all([
    sharp(srcBgPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(rendered.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  ]);

  const W = origRaw.info.width;
  const H = origRaw.info.height;
  const avatarBox = {
    x0: Math.floor((valRes.blueprint.avatar[0].x / 100) * W) - 2,
    y0: Math.floor((valRes.blueprint.avatar[0].y / 100) * H) - 2,
    x1: Math.ceil(((valRes.blueprint.avatar[0].x + valRes.blueprint.avatar[0].width) / 100) * W) + 2,
    y1: Math.ceil(((valRes.blueprint.avatar[0].y + valRes.blueprint.avatar[0].height) / 100) * H) + 2,
  };
  const allowedBoxes = [
    avatarBox,
    ...valRes.blueprint.dynamicElements.flatMap((el) =>
      el.placements.map((p) => ({
        x0: Math.floor((p.x / 100) * W) - 8,
        y0: Math.floor((p.y / 100) * H) - 8,
        x1: Math.ceil(((p.x + p.width) / 100) * W) + 8,
        y1: Math.ceil(((p.y + p.height) / 100) * H) + 8,
      }))
    ),
  ];

  let outsideChanged = 0;
  let brighterTextHaloPixels = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const diff =
        Math.abs(origRaw.data[i] - outRaw.data[i]) +
        Math.abs(origRaw.data[i + 1] - outRaw.data[i + 1]) +
        Math.abs(origRaw.data[i + 2] - outRaw.data[i + 2]);
      if (diff === 0) continue;

      const inAllowed = allowedBoxes.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
      if (!inAllowed) {
        outsideChanged++;
      } else {
        const inAvatar = x >= avatarBox.x0 && x <= avatarBox.x1 && y >= avatarBox.y0 && y <= avatarBox.y1;
        if (!inAvatar) {
          const origLum = (origRaw.data[i] + origRaw.data[i + 1] + origRaw.data[i + 2]) / 3;
          const outLum = (outRaw.data[i] + outRaw.data[i + 1] + outRaw.data[i + 2]) / 3;
          if (outLum > origLum + 2) brighterTextHaloPixels++;
        }
      }
    }
  }

  assert.equal(outsideChanged, 0, 'Every pixel outside overlay masks must match ticket_blueprint.png byte-for-byte');
  assert.equal(brighterTextHaloPixels, 0, 'No pale/white cleanup halo pixels may appear inside dynamic text regions');
});

test('bare ,start captures details.json event values without Discord server/clock fallback and delivers personalized ticket on ,claim', async () => {
  const blueprintLoader = createTicketBlueprintLoader({ blueprintDir: DEFAULT_TICKET_BLUEPRINT_DIR });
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
      ...createLotteryCommands({ lotteryStore, pendingConfirms, logger, blueprintLoader, renderOptions }),
      createBlueprintCommand({ blueprintLoader, lotteryStore, logger, renderOptions }),
    ];
    const registry = createCommandRegistry(commands);
    const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER]), registry, logger });
    const handleConfirm = createLotteryConfirmHandler({
      lotteryStore,
      pendingConfirms,
      godIds: new Set([GOD_USER]),
      blueprintLoader,
      logger,
    });

    const dmsByUser = new Map();
    const fakeGuild = { id: GUILD_1, name: 'UNRELATED DISCORD GUILD NAME' };
    const lotChannel = { id: LOT_CHANNEL, guildId: GUILD_1 };

    async function runMsg(id, content, actorId = USER_1, isMod = false) {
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

    const valCmd = await runMsg('v0', ',bp validate', GOD_USER, true);
    assert.equal(valCmd.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
    assert.match(valCmd.embeds[0].toJSON().description, /STRANGERZ RAFFLE/);

    const defaultStart = await runMsg('s0', ',start', GOD_USER, true);
    const yes0 = defaultStart.components[0].toJSON().components[0].custom_id;
    await handleConfirm({
      isButton: () => true,
      customId: yes0,
      guildId: GUILD_1,
      user: { id: GOD_USER },
      member: { id: GOD_USER, permissions: makePermSet([]) },
      update: async () => {},
    });

    const active = lotteryStore.getActiveLottery(GUILD_1);
    const snap = lotteryStore.getLotteryBlueprintSnapshot(active.id, GUILD_1);
    assert.ok(snap);
    const snapJson = JSON.parse(snap.detailsJson);
    assert.equal(snapJson.event.title, 'STRANGERZ RAFFLE');
    assert.equal(snapJson.event.hostName, 'RASHIKA');
    assert.equal(snapJson.event.date, 'DEC 25, 2026');

    await runMsg('c0', ',claim', USER_1, false);
    const dm1 = dmsByUser.get(USER_1)[0];
    assert.match(dm1.content, /Ticket ID: #1/);
    const meta1 = await sharp(dm1.files[0].attachment).metadata();
    assert.equal(meta1.width, 2172);
    assert.equal(meta1.height, 724);
  } finally {
    db.close();
  }
});
