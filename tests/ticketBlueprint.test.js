import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PermissionFlagsBits } from 'discord.js';

import { createBlueprintRegistry } from '../src/services/ticketBlueprintRegistry.js';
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
const USER_2 = '666666666666666666';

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

async function createSolidPngBuffer(width, height, color = { r: 24, g: 18, b: 36, alpha: 1 }) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: color,
    },
  })
    .png()
    .toBuffer();
}

async function writeBlueprintFixture(rootDir, id, { width = 960, height = 320, bgBuffer = null, config }) {
  const dir = path.join(rootDir, id);
  fs.mkdirSync(dir, { recursive: true });
  const imgBuf = bgBuffer ?? (await createSolidPngBuffer(width, height));
  const imageName = config.imageFilename ?? config.image ?? 'background.png';
  fs.writeFileSync(path.join(dir, imageName), imgBuf);
  fs.writeFileSync(path.join(dir, 'blueprint.json'), JSON.stringify(config, null, 2), 'utf8');
  return { dir, imgBuf, imgHash: sha256(imgBuf) };
}

function makeLayoutABlueprint(id = 'birthday-racing') {
  return {
    id,
    imageFilename: 'background.png',
    dimensions: { width: 960, height: 320 },
    avatar: {
      x: 5,
      y: 12,
      width: 12,
      height: 36,
      shape: 'circle',
      crop: { fit: 'cover', position: 'centre' },
    },
    username: {
      x: 11,
      y: 58,
      fontFamily: 'Arial, sans-serif',
      fontSizePct: 5.5,
      fontWeight: 'bold',
      color: '#FFFFFF',
      align: 'center',
      maxWidthPct: 18,
      uppercase: true,
    },
    ticketNumber: [
      {
        x: 11,
        y: 72,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 6,
        fontWeight: 'bold',
        color: '#F5E6EC',
        align: 'center',
        prefix: 'NO. ',
        padLength: 4,
      },
      {
        x: 64,
        y: 80,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 4.5,
        fontWeight: 'bold',
        color: '#B56597',
        align: 'center',
        prefix: 'TICKET #',
        padLength: 4,
      },
    ],
    claimDate: {
      x: 11,
      y: 86,
      fontFamily: 'Arial, sans-serif',
      fontSizePct: 3.5,
      color: '#C7C9D1',
      align: 'center',
      dateFormat: 'ist_date_upper',
    },
    additionalFields: [
      {
        key: 'eventTag',
        defaultValue: 'MUSAFIR EVENT',
        x: 64,
        y: 90,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 3.5,
        color: '#FFFFFF',
        align: 'center',
      },
    ],
  };
}

function makeLayoutBBlueprint(id = 'strangerz-raffle') {
  return {
    id,
    imageFilename: 'background.png',
    dimensions: { width: 800, height: 800 },
    avatar: {
      x: 72,
      y: 10,
      width: 20,
      height: 20,
      shape: 'rounded',
      borderRadiusPct: 18,
      crop: { fit: 'cover', position: 'attention' },
    },
    username: {
      x: 82,
      y: 36,
      fontFamily: 'Arial, sans-serif',
      fontSizePct: 4,
      color: '#FFD700',
      align: 'center',
    },
    ticketNumber: {
      x: 82,
      y: 44,
      fontFamily: 'Arial, sans-serif',
      fontSizePct: 4.5,
      color: '#FFFFFF',
      align: 'center',
      prefix: '#',
    },
    claimDate: {
      x: 8,
      y: 92,
      fontFamily: 'Arial, sans-serif',
      fontSizePct: 3,
      color: '#CCCCCC',
      align: 'left',
      dateFormat: 'ist_datetime',
    },
  };
}

test('blueprintRegistry validates layouts, discovers directories, and blocks traversal/invalid bounds', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp-val-'));
  try {
    await writeBlueprintFixture(tmpRoot, 'birthday-racing', {
      width: 960,
      height: 320,
      config: makeLayoutABlueprint('birthday-racing'),
    });
    await writeBlueprintFixture(tmpRoot, 'strangerz-raffle', {
      width: 800,
      height: 800,
      config: makeLayoutBBlueprint('strangerz-raffle'),
    });

    // Out-of-bounds avatar (x + width = 105 > 100)
    const badBounds = makeLayoutBBlueprint('bad-bounds');
    badBounds.avatar.x = 85;
    badBounds.avatar.width = 20;
    await writeBlueprintFixture(tmpRoot, 'bad-bounds', { width: 800, height: 800, config: badBounds });

    // Mismatched dimensions vs real PNG
    const badDims = makeLayoutABlueprint('bad-dims');
    badDims.dimensions = { width: 1200, height: 400 };
    await writeBlueprintFixture(tmpRoot, 'bad-dims', { width: 960, height: 320, config: badDims });

    // Missing image file
    const missingImgDir = path.join(tmpRoot, 'missing-img');
    fs.mkdirSync(missingImgDir);
    fs.writeFileSync(path.join(missingImgDir, 'blueprint.json'), JSON.stringify(makeLayoutABlueprint('missing-img')));

    const registry = createBlueprintRegistry({ blueprintsRoot: tmpRoot });

    const validA = await registry.validateBlueprint('birthday-racing');
    assert.equal(validA.ok, true);
    assert.equal(validA.blueprint.ticketNumber.length, 2);

    const validB = await registry.validateBlueprint('strangerz-raffle');
    assert.equal(validB.ok, true);
    assert.equal(validB.blueprint.avatar[0].shape, 'rounded');

    // Never silently falls back on missing or invalid blueprint
    const missingRes = await registry.validateBlueprint('does-not-exist');
    assert.equal(missingRes.ok, false);

    const traversalRes = await registry.validateBlueprint('../.env');
    assert.equal(traversalRes.ok, false);

    const boundsRes = await registry.validateBlueprint('bad-bounds');
    assert.equal(boundsRes.ok, false);
    assert.ok(boundsRes.errors.some((e) => /100|boundary|exceeds/i.test(e)));

    const dimsRes = await registry.validateBlueprint('bad-dims');
    assert.equal(dimsRes.ok, false);
    assert.ok(dimsRes.errors.some((e) => /dimension/i.test(e)));

    const missingImgRes = await registry.validateBlueprint('missing-img');
    assert.equal(missingImgRes.ok, false);
    assert.ok(missingImgRes.errors.some((e) => /image|file/i.test(e)));

    const all = await registry.listBlueprints();
    assert.equal(all.length, 5);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ticketRenderer preserves background dimensions & outside artwork, clips avatars, and escapes SVG injection', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp-render-'));
  try {
    // Distinct corner color background to prove non-overlay pixels are preserved intact
    const fixtureA = await writeBlueprintFixture(tmpRoot, 'birthday-racing', {
      width: 960,
      height: 320,
      bgBuffer: await createSolidPngBuffer(960, 320, { r: 21, g: 37, b: 53, alpha: 1 }),
      config: makeLayoutABlueprint('birthday-racing'),
    });
    const registry = createBlueprintRegistry({ blueprintsRoot: tmpRoot });
    const { blueprint } = await registry.validateBlueprint('birthday-racing');

    // Create tiny real PNG avatar buffer returned only for Discord CDN URLs
    const avatarPng = await createSolidPngBuffer(128, 128, { r: 240, g: 120, b: 80, alpha: 1 });
    let fetchCalls = 0;
    const mockFetch = async () => {
      fetchCalls += 1;
      return new Response(avatarPng, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    };

    const rendered = await renderTicketFromBlueprint({
      blueprint,
      user: {
        id: USER_1,
        username: '<script>Zeeshu & "Pro"</script>',
        avatarURL: `https://cdn.discordapp.com/avatars/${USER_1}/a1.png`,
      },
      ticketNumber: 103,
      claimedAtMs: Date.UTC(2026, 11, 16, 12, 21, 0),
      extraValues: { eventTag: 'BIRTHDAY RACING' },
      fetchImpl: mockFetch,
    });

    assert.equal(fetchCalls, 1);
    assert.equal(rendered.width, 960);
    assert.equal(rendered.height, 320);

    // Output PNG must keep exact same dimensions as background.png
    const outMeta = await sharp(rendered.buffer).metadata();
    assert.equal(outMeta.format, 'png');
    assert.equal(outMeta.width, 960);
    assert.equal(outMeta.height, 320);

    // Background image on disk was NEVER modified
    assert.equal(sha256(fs.readFileSync(path.join(fixtureA.dir, 'background.png'))), fixtureA.imgHash);

    // Top-left corner pixel (0, 0) outside any overlay remains identical RGBA (21, 37, 53, 255)
    const { data: rawPixel } = await sharp(rendered.buffer)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.deepEqual([...rawPixel], [21, 37, 53, 255]);

    // SSRF guard: non-Discord CDN URL must NOT trigger fetchImpl and falls back gracefully
    let blockedFetchCalled = false;
    const ssrfRes = await renderTicketFromBlueprint({
      blueprint,
      user: {
        id: USER_2,
        username: 'SafeUser',
        avatarURL: 'http://169.254.169.254/latest/meta-data/',
      },
      ticketNumber: 104,
      claimedAtMs: Date.UTC(2026, 11, 16, 12, 21, 0),
      fetchImpl: async () => {
        blockedFetchCalled = true;
        throw new Error('Must not fetch non-Discord CDN URLs');
      },
    });
    assert.equal(blockedFetchCalled, false);
    assert.equal(ssrfRes.width, 960);
    assert.equal(ssrfRes.height, 320);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('blueprint commands (,start <id>, ,blueprint list/validate/preview/set, ,claim) enforce validation and preserve ticket numbers', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp-cmd-'));
  const db = openDatabase(':memory:');
  try {
    await writeBlueprintFixture(tmpRoot, 'birthday-racing', {
      width: 960,
      height: 320,
      config: makeLayoutABlueprint('birthday-racing'),
    });
    await writeBlueprintFixture(tmpRoot, 'strangerz-raffle', {
      width: 800,
      height: 800,
      config: makeLayoutBBlueprint('strangerz-raffle'),
    });

    const blueprintRegistry = createBlueprintRegistry({ blueprintsRoot: tmpRoot });
    const lotteryStore = createLotteryStore(db);
    const pendingConfirms = new Map();
    const logger = createLogger({ level: 'error', write: () => {} });
    const avatarPng = await createSolidPngBuffer(64, 64, { r: 181, g: 101, b: 151, alpha: 1 });
    const renderOptions = {
      fetchImpl: async () =>
        new Response(avatarPng, { status: 200, headers: { 'content-type': 'image/png' } }),
    };

    const commands = [
      ...createLotteryCommands({ lotteryStore, pendingConfirms, logger, blueprintRegistry, renderOptions }),
      createBlueprintCommand({ blueprintRegistry, lotteryStore, logger, renderOptions }),
    ];
    const registry = createCommandRegistry(commands);
    const EVENT_MOD_2 = '444444444444444445';
    const GOD_USER_2 = '1353329176920330310';
    const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER, GOD_USER_2]), registry, logger });
    const handleConfirm = createLotteryConfirmHandler({ lotteryStore, pendingConfirms, godIds: new Set([GOD_USER]), logger });

    const fakeGuild = {
      id: GUILD_1,
      name: 'Musafir Server',
      members: {
        cache: new Map([
          [
            USER_1,
            {
              id: USER_1,
              user: { id: USER_1, bot: false, username: `user-${USER_1}`, send: async (p) => { const l = dmsByUser.get(USER_1) ?? []; l.push(p); dmsByUser.set(USER_1, l); return { id: 'dm-r' }; } },
              displayName: `Display-${USER_1}`,
              displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${USER_1}/av.png`,
            },
          ],
        ]),
      },
    };
    const lotChannel = { id: LOT_CHANNEL, guildId: GUILD_1 };
    const dmsByUser = new Map();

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
          username: `user-${actorId}`,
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
          displayName: `Display-${actorId}`,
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

    // List & preview blueprint before starting lottery
    const listRes = await runMsg('b1', ',blueprint list');
    assert.equal(listRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
    assert.match(listRes.embeds[0].toJSON().description, /birthday-racing/);
    assert.match(listRes.embeds[0].toJSON().description, /strangerz-raffle/);

    const prevRes = await runMsg('b2', ',blueprint preview strangerz-raffle', GOD_USER, false);
    assert.equal(prevRes.files.length, 1);
    const prevMeta = await sharp(prevRes.files[0].attachment).metadata();
    assert.equal(prevMeta.width, 800);
    assert.equal(prevMeta.height, 800);

    // Starting with non-existent blueprint MUST fail closed (no silent fallback)
    const badStart = await runMsg('b3', ',start missing-bp');
    assert.equal(badStart.embeds[0].toJSON().color, COLORS.ROSE_ERROR);

    // Starting with valid blueprint assigns it to the lottery
    const startPrompt = await runMsg('b4', ',start birthday-racing', GOD_USER, false);
    const yesId = startPrompt.components[0].toJSON().components[0].custom_id;
    const startUpdates = [];
    await handleConfirm({
      isButton: () => true,
      customId: yesId,
      guildId: GUILD_1,
      user: { id: GOD_USER },
      member: { id: GOD_USER, permissions: makePermSet([]) },
      update: async (p) => startUpdates.push(p),
    });
    assert.match(startUpdates[0].embeds[0].toJSON().description, /birthday-racing/);

    // Member claims -> receives PNG rendered at 960x320 from birthday-racing
    await runMsg('b5', ',claim', USER_1, false);
    const dm1 = dmsByUser.get(USER_1)[0];
    assert.match(dm1.content, /Ticket ID: #1/);
    assert.equal(dm1.files.length, 1);
    const dm1Meta = await sharp(dm1.files[0].attachment).metadata();
    assert.equal(dm1Meta.width, 960);
    assert.equal(dm1Meta.height, 320);

    // Switching blueprint via ,blueprint set and regenerating via ,blueprint reissue preserves original ticket #1
    const setRes = await runMsg('b6', ',blueprint set strangerz-raffle', EVENT_MOD_2, true);
    assert.equal(setRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
    assert.equal(lotteryStore.getActiveLottery(GUILD_1).blueprintId, 'strangerz-raffle');

    const reissueRes = await runMsg('b6b', `bp reissue <@${USER_1}>`, GOD_USER_2, false);
    assert.equal(reissueRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
    assert.match(reissueRes.embeds[0].toJSON().description, /#1/);
    const dm1Reissued = dmsByUser.get(USER_1).at(-1);
    assert.match(dm1Reissued.content, /Ticket ID: #1/);
    const reissuedMeta = await sharp(dm1Reissued.files[0].attachment).metadata();
    assert.equal(reissuedMeta.width, 800);
    assert.equal(reissuedMeta.height, 800);

    // Delete assigned blueprint files -> ,claim by USER_2 MUST fail closed without falling back
    fs.rmSync(path.join(tmpRoot, 'strangerz-raffle'), { recursive: true, force: true });
    const failClaim = await runMsg('b7', ',claim', USER_2, false);
    assert.equal(failClaim.embeds[0].toJSON().color, COLORS.ROSE_ERROR);
    assert.equal(lotteryStore.getActiveLottery(GUILD_1).ticketCount, 1);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
