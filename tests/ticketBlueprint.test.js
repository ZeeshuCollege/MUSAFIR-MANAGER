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
      y: 10,
      width: 12,
      height: 36,
      shape: 'circle',
      crop: { fit: 'cover', position: 'centre' },
    },
    textElements: [
      {
        id: 'baked_main_title',
        label: 'Static title painted into uploaded ticket artwork',
        classification: 'BAKED',
        x: 34,
        y: 12,
        width: 58,
        height: 32,
      },
      {
        id: 'baked_prize_strip',
        label: 'Static vertical prize pool text on spine',
        classification: 'BAKED',
        x: 28,
        y: 10,
        width: 4,
        height: 80,
      },
      {
        id: 'stub_username',
        label: 'Claimer username on left ticket stub',
        classification: 'USER_DYNAMIC',
        source: 'username',
        x: 2,
        y: 50,
        width: 18,
        height: 12,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 5.5,
        fontWeight: 'bold',
        color: '#FFFFFF',
        align: 'center',
        uppercase: true,
      },
      {
        id: 'ticket_num_repeated',
        label: 'Ticket number repeated on left stub and main ticket footer',
        classification: 'USER_DYNAMIC',
        source: 'ticketNumber',
        placements: [
          {
            x: 2,
            y: 64,
            width: 18,
            height: 12,
            fontFamily: 'Arial, sans-serif',
            fontSizePct: 6,
            fontWeight: 'bold',
            color: '#F5E6EC',
            align: 'center',
            prefix: 'NO. ',
            padLength: 4,
          },
          {
            x: 38,
            y: 70,
            width: 50,
            height: 12,
            fontFamily: 'Arial, sans-serif',
            fontSizePct: 4.5,
            fontWeight: 'bold',
            color: '#B56597',
            align: 'center',
            prefix: 'TICKET #',
            padLength: 4,
          },
        ],
      },
      {
        id: 'stub_claim_date',
        label: 'Ticket claim date below stub number',
        classification: 'USER_DYNAMIC',
        source: 'claimDate',
        x: 2,
        y: 80,
        width: 18,
        height: 10,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 3.5,
        fontWeight: 'normal',
        color: '#C7C9D1',
        align: 'center',
        dateFormat: 'ist_date_upper',
      },
      {
        id: 'event_server_label',
        label: 'Guild name pulled dynamically from event record',
        classification: 'EVENT_DYNAMIC',
        source: 'guildName',
        x: 38,
        y: 52,
        width: 50,
        height: 10,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 4,
        fontWeight: 'bold',
        color: '#FFFFFF',
        align: 'center',
      },
      {
        id: 'manual_invite_line',
        label: 'Admin configured custom footer wording',
        classification: 'MANUAL_DYNAMIC',
        text: 'NON-TRANSFERABLE PASS',
        x: 38,
        y: 84,
        width: 50,
        height: 10,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 3.2,
        fontWeight: 'bold',
        color: '#E5DCE1',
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
    textElements: [
      {
        id: 'baked_poster_header',
        label: 'Baked poster header across top left',
        classification: 'BAKED',
        x: 5,
        y: 8,
        width: 60,
        height: 25,
      },
      {
        id: 'user_handle_right',
        label: 'Username below right-side rounded avatar',
        classification: 'USER_DYNAMIC',
        source: 'username',
        x: 68,
        y: 33,
        width: 28,
        height: 8,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 4,
        fontWeight: 'bold',
        color: '#FFD700',
        align: 'center',
      },
      {
        id: 'ticket_num_right',
        label: 'Ticket number under username',
        classification: 'USER_DYNAMIC',
        source: 'ticketNumber',
        x: 68,
        y: 42,
        width: 28,
        height: 8,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 4.5,
        fontWeight: 'bold',
        color: '#FFFFFF',
        align: 'center',
        prefix: '#',
      },
      {
        id: 'claim_date_bottom',
        label: 'Claim timestamp at bottom left',
        classification: 'USER_DYNAMIC',
        source: 'claimDate',
        x: 6,
        y: 86,
        width: 55,
        height: 8,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 3,
        fontWeight: 'normal',
        color: '#CCCCCC',
        align: 'left',
        dateFormat: 'ist_datetime',
      },
    ],
  };
}

test('blueprintRegistry validates classified text inventory and blocks traversal, bounds, and BAKED overlaps', async () => {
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

    // Missing textElements inventory -> MUST fail
    const noInv = {
      id: 'no-inventory',
      imageFilename: 'background.png',
      dimensions: { width: 800, height: 800 },
      avatar: { x: 72, y: 10, width: 20, height: 20, shape: 'square', crop: { fit: 'cover', position: 'centre' } },
    };
    await writeBlueprintFixture(tmpRoot, 'no-inventory', { width: 800, height: 800, config: noInv });

    // Invalid classification -> MUST fail
    const badClass = makeLayoutBBlueprint('bad-class');
    badClass.textElements[0].classification = 'GUESSED_OCR';
    await writeBlueprintFixture(tmpRoot, 'bad-class', { width: 800, height: 800, config: badClass });

    // Dynamic field overlapping BAKED static box -> MUST fail
    const bakedOverlap = makeLayoutBBlueprint('baked-overlap');
    bakedOverlap.textElements[1].x = 10;
    bakedOverlap.textElements[1].y = 10;
    bakedOverlap.textElements[1].width = 25;
    bakedOverlap.textElements[1].height = 10;
    await writeBlueprintFixture(tmpRoot, 'baked-overlap', { width: 800, height: 800, config: bakedOverlap });

    // MANUAL_DYNAMIC missing explicit text -> MUST fail
    const badManual = makeLayoutABlueprint('bad-manual');
    delete badManual.textElements.find((e) => e.id === 'manual_invite_line').text;
    await writeBlueprintFixture(tmpRoot, 'bad-manual', { width: 960, height: 320, config: badManual });

    // Editable element missing width/height -> MUST fail
    const missingBoxDims = makeLayoutBBlueprint('missing-box-dims');
    delete missingBoxDims.textElements[1].width;
    await writeBlueprintFixture(tmpRoot, 'missing-box-dims', { width: 800, height: 800, config: missingBoxDims });

    // Out-of-bounds avatar (x + width = 105 > 100) -> MUST fail
    const badBounds = makeLayoutBBlueprint('bad-bounds');
    badBounds.avatar.x = 85;
    badBounds.avatar.width = 20;
    await writeBlueprintFixture(tmpRoot, 'bad-bounds', { width: 800, height: 800, config: badBounds });

    const registry = createBlueprintRegistry({ blueprintsRoot: tmpRoot });

    const validA = await registry.validateBlueprint('birthday-racing');
    assert.equal(validA.ok, true);
    assert.equal(validA.blueprint.bakedElements.length, 2);
    assert.equal(validA.blueprint.dynamicElements.length, 5);

    const validB = await registry.validateBlueprint('strangerz-raffle');
    assert.equal(validB.ok, true);
    assert.equal(validB.blueprint.avatar[0].shape, 'rounded');

    assert.equal((await registry.validateBlueprint('no-inventory')).ok, false);
    assert.equal((await registry.validateBlueprint('bad-class')).ok, false);

    const overlapRes = await registry.validateBlueprint('baked-overlap');
    assert.equal(overlapRes.ok, false);
    assert.ok(overlapRes.errors.some((e) => /overlap|BAKED/i.test(e)));

    assert.equal((await registry.validateBlueprint('bad-manual')).ok, false);
    assert.equal((await registry.validateBlueprint('missing-box-dims')).ok, false);
    assert.equal((await registry.validateBlueprint('bad-bounds')).ok, false);
    assert.equal((await registry.validateBlueprint('../.env')).ok, false);

    const all = await registry.listBlueprints();
    assert.equal(all.length, 8);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ticketRenderer skips BAKED regions, clips overlays inside declared boxes, and escapes SVG injection', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp-render-'));
  try {
    const fixtureA = await writeBlueprintFixture(tmpRoot, 'birthday-racing', {
      width: 960,
      height: 320,
      bgBuffer: await createSolidPngBuffer(960, 320, { r: 21, g: 37, b: 53, alpha: 1 }),
      config: makeLayoutABlueprint('birthday-racing'),
    });
    const registry = createBlueprintRegistry({ blueprintsRoot: tmpRoot });
    const { blueprint } = await registry.validateBlueprint('birthday-racing');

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
        username: 'SUPER_LONG_<script>Zeeshu & "Pro"</script>_UNBOUNDED_TEXT_CHECK',
        avatarURL: `https://cdn.discordapp.com/avatars/${USER_1}/a1.png`,
      },
      ticketNumber: 103,
      claimedAtMs: Date.UTC(2026, 11, 16, 12, 21, 0),
      eventContext: { guildName: 'MUSAFIR COMMUNITY', lotteryId: 'lot-1' },
      fetchImpl: mockFetch,
    });

    assert.equal(fetchCalls, 1);
    assert.equal(rendered.width, 960);
    assert.equal(rendered.height, 320);

    // Output PNG preserves exact background dimensions and never modifies disk artwork
    const outMeta = await sharp(rendered.buffer).metadata();
    assert.equal(outMeta.width, 960);
    assert.equal(outMeta.height, 320);
    assert.equal(sha256(fs.readFileSync(path.join(fixtureA.dir, 'background.png'))), fixtureA.imgHash);

    // Pixels inside BAKED zone (e.g. inside baked_main_title x=40%, y=20% => px=384, py=64) MUST remain completely untouched!
    const { data: bakedPixel } = await sharp(rendered.buffer)
      .extract({ left: 384, top: 64, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.deepEqual([...bakedPixel], [21, 37, 53, 255]);

    // SSRF guard: non-Discord CDN URL rejected cleanly without calling fetchImpl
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
      eventContext: { guildName: 'MUSAFIR COMMUNITY' },
      fetchImpl: async () => {
        blockedFetchCalled = true;
        throw new Error('Must not fetch non-Discord CDN URLs');
      },
    });
    assert.equal(blockedFetchCalled, false);
    assert.equal(ssrfRes.width, 960);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('blueprint commands (,start <id>, ,blueprint list/validate/preview/set/reissue, ,claim) enforce validation and preserve ticket numbers', async () => {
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
    const GOD_USER_2 = '1353329176920330310';
    const EVENT_MOD_2 = '444444444444444445';
    const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER, GOD_USER_2]), registry, logger });
    const handleConfirm = createLotteryConfirmHandler({ lotteryStore, pendingConfirms, godIds: new Set([GOD_USER]), logger });

    const dmsByUser = new Map();
    const fakeGuild = {
      id: GUILD_1,
      name: 'Musafir Server',
      members: {
        cache: new Map([
          [
            USER_1,
            {
              id: USER_1,
              user: {
                id: USER_1,
                bot: false,
                username: `user-${USER_1}`,
                send: async (p) => {
                  const l = dmsByUser.get(USER_1) ?? [];
                  l.push(p);
                  dmsByUser.set(USER_1, l);
                  return { id: 'dm-r' };
                },
              },
              displayName: `Display-${USER_1}`,
              displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${USER_1}/av.png`,
            },
          ],
        ]),
      },
    };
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

    const listRes = await runMsg('b1', ',blueprint list');
    assert.equal(listRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
    assert.match(listRes.embeds[0].toJSON().description, /birthday-racing/);

    const prevRes = await runMsg('b2', ',blueprint preview strangerz-raffle', GOD_USER, false);
    assert.equal(prevRes.files.length, 1);
    const prevMeta = await sharp(prevRes.files[0].attachment).metadata();
    assert.equal(prevMeta.width, 800);
    assert.equal(prevMeta.height, 800);

    const badStart = await runMsg('b3', ',start missing-bp');
    assert.equal(badStart.embeds[0].toJSON().color, COLORS.ROSE_ERROR);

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

    await runMsg('b5', ',claim', USER_1, false);
    const dm1 = dmsByUser.get(USER_1)[0];
    assert.match(dm1.content, /Ticket ID: #1/);
    const dm1Meta = await sharp(dm1.files[0].attachment).metadata();
    assert.equal(dm1Meta.width, 960);
    assert.equal(dm1Meta.height, 320);

    const setRes = await runMsg('b6', ',blueprint set strangerz-raffle', EVENT_MOD_2, true);
    assert.equal(setRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);

    const reissueRes = await runMsg('b6b', `bp reissue <@${USER_1}>`, GOD_USER_2, false);
    assert.equal(reissueRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
    assert.match(reissueRes.embeds[0].toJSON().description, /#1/);
    const dm1Reissued = dmsByUser.get(USER_1).at(-1);
    assert.match(dm1Reissued.content, /Ticket ID: #1/);
    const reissuedMeta = await sharp(dm1Reissued.files[0].attachment).metadata();
    assert.equal(reissuedMeta.width, 800);
    assert.equal(reissuedMeta.height, 800);

    fs.rmSync(path.join(tmpRoot, 'strangerz-raffle'), { recursive: true, force: true });
    const failClaim = await runMsg('b7', ',claim', USER_2, false);
    assert.equal(failClaim.embeds[0].toJSON().color, COLORS.ROSE_ERROR);
    assert.equal(lotteryStore.getActiveLottery(GUILD_1).ticketCount, 1);
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
