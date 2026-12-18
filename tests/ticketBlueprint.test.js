import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PermissionFlagsBits } from 'discord.js';

import {
  createTicketBlueprintLoader,
  DEFAULT_TICKET_BLUEPRINT_DIR,
  validateBlueprintSnapshot,
  validateDetailsAndImageBuffer,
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
const EVENT_MOD = '444444444444444444';
const USER_1 = '555555555555555555';
const USER_2 = '666666666666666666';
const USER_3 = '777777777777777777';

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
    create: { width, height, channels: 4, background: color },
  })
    .png()
    .toBuffer();
}

function makeDetailsV2({
  width = 960,
  height = 320,
  event = {},
  avatar = {},
  textElements = null,
  placeholderCleanup = { enabled: false, method: 'none' },
} = {}) {
  return {
    schemaVersion: 2,
    image: {
      filename: 'ticket_blueprint.png',
      width,
      height,
      format: 'png',
      coordinateSystem: { unit: 'percent', origin: 'top-left', range: [0, 100] },
      preservation: {
        preserveOriginalArtwork: true,
        preserveAspectRatio: true,
        neverOverwriteSourceImage: true,
        staticArtworkMustNotBeRedrawn: true,
        renderOutputFormat: 'png',
      },
    },
    event: {
      title: 'WINTER GRAND PRIX',
      subtitle: 'Championship Raffle',
      hostName: 'RASHIKA',
      date: 'DEC 25, 2026',
      time: '09:00 PM IST',
      inviteLink: 'discord.gg/musafir',
      prizePool: '2500 INR',
      quote: 'Race Clean, Win Big',
      description: 'Official Seasonal Draw',
      customFields: { tier: 'VIP PASS' },
      ...event,
    },
    avatar: {
      x: 5,
      y: 10,
      width: 12,
      height: 36,
      shape: 'circle',
      crop: { fit: 'cover', position: 'centre' },
      ...avatar,
    },
    placeholderCleanup,
    textElements: textElements ?? [
      {
        id: 'baked_main_title',
        label: 'Static artwork badge',
        classification: 'BAKED',
        x: 34,
        y: 10,
        width: 58,
        height: 20,
      },
      {
        id: 'event_title_txt',
        label: 'Configured event title',
        classification: 'EVENT_DYNAMIC',
        source: 'event.title',
        x: 34,
        y: 34,
        width: 58,
        height: 16,
        fontFamily: 'Arial, sans-serif',
        fontSize: 36,
        fontWeight: 'bold',
        color: '#FFFFFF',
        align: 'center',
        baseline: 'middle',
        fitText: 'shrink-to-fit',
      },
      {
        id: 'event_custom_tier',
        label: 'Custom tier badge from details.json',
        classification: 'EVENT_DYNAMIC',
        source: 'event.custom.tier',
        x: 34,
        y: 52,
        width: 58,
        height: 12,
        fontFamily: 'Arial, sans-serif',
        fontSize: 22,
        fontWeight: 'bold',
        color: '#F5E6EC',
        align: 'center',
        baseline: 'middle',
      },
      {
        id: 'stub_username',
        label: 'Discord username',
        classification: 'USER_DYNAMIC',
        source: 'user.username',
        x: 2,
        y: 50,
        width: 18,
        height: 12,
        fontFamily: 'Arial, sans-serif',
        fontSizePct: 5.5,
        fontWeight: 'bold',
        color: '#FFFFFF',
        align: 'center',
        baseline: 'middle',
        uppercase: true,
        fitText: 'shrink-to-fit',
      },
      {
        id: 'ticket_num_repeated',
        label: 'Ticket number repeated in stub and main card',
        classification: 'USER_DYNAMIC',
        source: 'ticket.number',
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
            y: 68,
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
        label: 'Ticket claim date',
        classification: 'USER_DYNAMIC',
        source: 'ticket.claimDate',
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
        id: 'manual_invite_line',
        label: 'Manual admin line',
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

async function writeBlueprintFiles(dir, { width = 960, height = 320, bgBuffer = null, detailsObj } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const imgBuf = bgBuffer ?? (await createSolidPngBuffer(width, height));
  fs.writeFileSync(path.join(dir, 'ticket_blueprint.png'), imgBuf);
  if (detailsObj !== undefined) {
    fs.writeFileSync(
      path.join(dir, 'details.json'),
      typeof detailsObj === 'string' ? detailsObj : JSON.stringify(detailsObj, null, 2),
      'utf8'
    );
  }
  return { imgBuf, imgHash: sha256(imgBuf) };
}

test('two-file loader validates ticket_blueprint.png + details.json and fails closed on every error class', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp2-val-'));
  try {
    // 1. Valid two-file setup
    const okDir = path.join(root, 'ok');
    await writeBlueprintFiles(okDir, { width: 960, height: 320, detailsObj: makeDetailsV2() });
    const okRes = await createTicketBlueprintLoader({ blueprintDir: okDir }).loadAndValidate();
    assert.equal(okRes.ok, true);
    assert.equal(okRes.blueprint.schemaVersion, 2);
    assert.equal(okRes.blueprint.dimensions.width, 960);
    assert.equal(okRes.blueprint.dimensions.height, 320);
    assert.equal(okRes.blueprint.event.title, 'WINTER GRAND PRIX');
    assert.equal(okRes.blueprint.event.customFields.tier, 'VIP PASS');
    assert.ok(okRes.imageSha256);
    assert.ok(okRes.detailsSha256);

    // 2. Missing PNG
    const noPngDir = path.join(root, 'no-png');
    fs.mkdirSync(noPngDir, { recursive: true });
    fs.writeFileSync(path.join(noPngDir, 'details.json'), JSON.stringify(makeDetailsV2()), 'utf8');
    const noPngRes = await createTicketBlueprintLoader({ blueprintDir: noPngDir }).loadAndValidate();
    assert.equal(noPngRes.ok, false);
    assert.ok(noPngRes.errors.some((e) => /ticket_blueprint\.png/i.test(e)));

    // 3. Missing details.json
    const noJsonDir = path.join(root, 'no-json');
    fs.mkdirSync(noJsonDir, { recursive: true });
    fs.writeFileSync(path.join(noJsonDir, 'ticket_blueprint.png'), await createSolidPngBuffer(960, 320));
    const noJsonRes = await createTicketBlueprintLoader({ blueprintDir: noJsonDir }).loadAndValidate();
    assert.equal(noJsonRes.ok, false);
    assert.ok(noJsonRes.errors.some((e) => /details\.json/i.test(e)));

    // 4a. Invalid JSON syntax
    const badJsonDir = path.join(root, 'bad-json');
    await writeBlueprintFiles(badJsonDir, { detailsObj: '{broken: json' });
    assert.equal((await createTicketBlueprintLoader({ blueprintDir: badJsonDir }).loadAndValidate()).ok, false);

    // 4b. Forbidden prototype keys
    const protoDir = path.join(root, 'proto-json');
    await writeBlueprintFiles(protoDir, {
      detailsObj: '{"__proto__": {"polluted": true}, "schemaVersion": 2}',
    });
    assert.equal((await createTicketBlueprintLoader({ blueprintDir: protoDir }).loadAndValidate()).ok, false);

    // 5. Dimension mismatch
    const dimDir = path.join(root, 'dim-mismatch');
    await writeBlueprintFiles(dimDir, { width: 800, height: 600, detailsObj: makeDetailsV2({ width: 960, height: 320 }) });
    const dimRes = await createTicketBlueprintLoader({ blueprintDir: dimDir }).loadAndValidate();
    assert.equal(dimRes.ok, false);
    assert.ok(dimRes.errors.some((e) => /dimensions/i.test(e)));

    // 6. Invalid coordinates (overflow > 100%, or non-percent coordinateSystem)
    const boundsDir = path.join(root, 'bad-bounds');
    await writeBlueprintFiles(boundsDir, {
      detailsObj: makeDetailsV2({ avatar: { x: 85, y: 10, width: 20, height: 20 } }),
    });
    assert.equal((await createTicketBlueprintLoader({ blueprintDir: boundsDir }).loadAndValidate()).ok, false);

    const fracDir = path.join(root, 'fraction-coords');
    const fracCfg = makeDetailsV2();
    fracCfg.image.coordinateSystem = { unit: 'normalized', origin: 'top-left', range: [0, 1] };
    await writeBlueprintFiles(fracDir, { detailsObj: fracCfg });
    assert.equal((await createTicketBlueprintLoader({ blueprintDir: fracDir }).loadAndValidate()).ok, false);

    // 7. Unsupported dynamic source + missing required event field in details.json
    const badSrcDir = path.join(root, 'bad-src');
    const badSrcCfg = makeDetailsV2();
    badSrcCfg.textElements[3].source = 'user.passwordHash';
    await writeBlueprintFiles(badSrcDir, { detailsObj: badSrcCfg });
    assert.equal((await createTicketBlueprintLoader({ blueprintDir: badSrcDir }).loadAndValidate()).ok, false);

    const missingEvtValDir = path.join(root, 'missing-evt-val');
    await writeBlueprintFiles(missingEvtValDir, {
      detailsObj: makeDetailsV2({ event: { title: '' } }),
    });
    assert.equal((await createTicketBlueprintLoader({ blueprintDir: missingEvtValDir }).loadAndValidate()).ok, false);

    // 8. BAKED artwork overlap detection
    const overlapDir = path.join(root, 'baked-overlap');
    const overlapCfg = makeDetailsV2();
    overlapCfg.textElements[3].x = 40;
    overlapCfg.textElements[3].y = 12;
    overlapCfg.textElements[3].width = 20;
    overlapCfg.textElements[3].height = 10;
    await writeBlueprintFiles(overlapDir, { detailsObj: overlapCfg });
    const overlapRes = await createTicketBlueprintLoader({ blueprintDir: overlapDir }).loadAndValidate();
    assert.equal(overlapRes.ok, false);
    assert.ok(overlapRes.errors.some((e) => /overlap|BAKED/i.test(e)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ticketRenderer enforces BAKED preservation, fails closed on unidentified placeholders, and distinguishes users/tickets/dates', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp2-render-'));
  try {
    // Render against a solid dark canvas without placeholderText first -> checks BAKED, distinct outputs, SSRF, avatar crop/border
    const dir = path.join(root, 'solid');
    const cfg = makeDetailsV2({
      avatar: { shape: 'rounded', borderRadiusPct: 16, border: { color: '#B56597', widthPx: 3 } },
    });
    const { imgHash } = await writeBlueprintFiles(dir, {
      width: 960,
      height: 320,
      bgBuffer: await createSolidPngBuffer(960, 320, { r: 21, g: 37, b: 53, alpha: 1 }),
      detailsObj: cfg,
    });
    const loaded = await createTicketBlueprintLoader({ blueprintDir: dir }).loadAndValidate();
    assert.equal(loaded.ok, true);

    const avatarA = await createSolidPngBuffer(128, 128, { r: 240, g: 120, b: 80, alpha: 1 });
    const avatarB = await createSolidPngBuffer(128, 128, { r: 80, g: 200, b: 140, alpha: 1 });

    const r1 = await renderTicketFromBlueprint({
      blueprint: loaded.blueprint,
      imageBuffer: loaded.imageBuffer,
      user: {
        id: USER_1,
        username: 'Zeeshu_<script>XSS</script>',
        displayName: 'Zeeshu Display',
        avatarURL: `https://cdn.discordapp.com/avatars/${USER_1}/a.png`,
      },
      ticketNumber: 1,
      claimedAtMs: Date.UTC(2026, 11, 16, 10, 0, 0),
      fetchImpl: async () => new Response(avatarA, { status: 200, headers: { 'content-type': 'image/png' } }),
    });

    const r2 = await renderTicketFromBlueprint({
      blueprint: loaded.blueprint,
      imageBuffer: loaded.imageBuffer,
      user: {
        id: USER_2,
        username: 'AnotherMember',
        displayName: 'Another Display',
        avatarURL: `https://cdn.discordapp.com/avatars/${USER_2}/b.png`,
      },
      ticketNumber: 2,
      claimedAtMs: Date.UTC(2026, 11, 17, 15, 30, 0),
      fetchImpl: async () => new Response(avatarB, { status: 200, headers: { 'content-type': 'image/png' } }),
    });

    assert.equal(r1.width, 960);
    assert.equal(r1.height, 320);
    assert.notEqual(sha256(r1.buffer), sha256(r2.buffer));
    // Disk PNG stays untouched byte-for-byte
    assert.equal(sha256(fs.readFileSync(path.join(dir, 'ticket_blueprint.png'))), imgHash);

    // BAKED pixel at x=40%, y=15% (384, 48) stays untouched
    const { data: bakedPixel } = await sharp(r1.buffer)
      .extract({ left: 384, top: 48, width: 1, height: 1 })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.deepEqual([...bakedPixel], [21, 37, 53, 255]);

    // SSRF guard rejects non-Discord URL without invoking fetchImpl
    let fetched = false;
    await renderTicketFromBlueprint({
      blueprint: loaded.blueprint,
      imageBuffer: loaded.imageBuffer,
      user: { id: USER_3, username: 'Safe', avatarURL: 'http://127.0.0.1:8080/internal' },
      ticketNumber: 3,
      claimedAtMs: Date.UTC(2026, 11, 16, 10, 0, 0),
      fetchImpl: async () => {
        fetched = true;
        throw new Error('SSRF fetch attempted');
      },
    });
    assert.equal(fetched, false);

    // 9a. Schema v2 two-file loader rejects destructive runtime cleanup flags & placeholderText
    const runtimeCleanupDir = path.join(root, 'runtime-cleanup-rejected');
    const rcCfg = makeDetailsV2({ placeholderCleanup: { enabled: true, method: 'background-aware-local-cleanup' } });
    await writeBlueprintFiles(runtimeCleanupDir, { detailsObj: rcCfg });
    const rcRes = await createTicketBlueprintLoader({ blueprintDir: runtimeCleanupDir }).loadAndValidate();
    assert.equal(rcRes.ok, false);
    assert.ok(rcRes.errors.some((e) => /placeholderCleanup\.enabled/i.test(e)));

    const phTextDir = path.join(root, 'placeholder-text-rejected');
    const phTextCfg = makeDetailsV2();
    phTextCfg.textElements[1].placeholderText = '{EVENT_TITLE}';
    await writeBlueprintFiles(phTextDir, { detailsObj: phTextCfg });
    assert.equal((await createTicketBlueprintLoader({ blueprintDir: phTextDir }).loadAndValidate()).ok, false);

    // 9b. Cleanliness pre-flight rejects artwork containing printed placeholder glyphs inside dynamic areas
    const dirtyPng = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="320">` +
          `<rect width="960" height="320" fill="#fbf3dc"/>` +
          `<text x="580" y="135" font-family="serif" font-size="42" font-weight="bold" fill="#2d3b22" text-anchor="middle">{EVENT_TITLE}</text>` +
          `</svg>`
      )
    )
      .png()
      .toBuffer();
    const dirtyDir = path.join(root, 'dirty-artwork');
    await writeBlueprintFiles(dirtyDir, { width: 960, height: 320, bgBuffer: dirtyPng, detailsObj: makeDetailsV2() });
    const dirtyRes = await createTicketBlueprintLoader({ blueprintDir: dirtyDir }).loadAndValidate();
    assert.equal(dirtyRes.ok, false);
    assert.ok(dirtyRes.errors.some((e) => /uncleaned printed text/i.test(e)));

    // 9c. Legacy snapshot cleanup still fails closed when placeholderText is configured on a blank box
    const phCfg = makeDetailsV2({
      placeholderCleanup: { enabled: true, method: 'background-aware-local-cleanup', failIfUnidentified: true },
    });
    phCfg.textElements[1].placeholderText = '{NONEXISTENT_PLACEHOLDER}';
    const legacyBlankPng = await createSolidPngBuffer(960, 320, { r: 245, g: 240, b: 225, alpha: 1 });
    const phLoaded = await validateDetailsAndImageBuffer({
      imageBuffer: legacyBlankPng,
      detailsJson: JSON.stringify(phCfg),
      allowLegacyCleanup: true,
      verifyCleanAreas: false,
    });
    assert.equal(phLoaded.ok, true);
    await assert.rejects(
      () =>
        renderTicketFromBlueprint({
          blueprint: phLoaded.blueprint,
          imageBuffer: phLoaded.imageBuffer,
          user: { id: USER_1, username: 'Alpha' },
          ticketNumber: 1,
        }),
      /could not be safely identified/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('multi-theme renderer pixel invariance: dark gradient, textured emerald, short/long names, transparent avatars produce ZERO white patches', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp2-pixels-'));
  try {
    // Design 1: Deep obsidian-to-indigo gradient (non-cream dark background) with gold/white text
    const darkGradientPng = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="320">` +
          `<defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">` +
          `<stop offset="0%" stop-color="#0e1120"/><stop offset="100%" stop-color="#28163a"/>` +
          `</linearGradient></defs>` +
          `<rect width="960" height="320" fill="url(#bg)"/>` +
          `<rect x="16" y="16" width="928" height="288" fill="none" stroke="#ffd700" stroke-width="3"/>` +
          `</svg>`
      )
    )
      .png()
      .toBuffer();

    const dirDark = path.join(root, 'dark-gradient');
    await writeBlueprintFiles(dirDark, {
      width: 960,
      height: 320,
      bgBuffer: darkGradientPng,
      detailsObj: makeDetailsV2({
        width: 960,
        height: 320,
        event: { title: 'MIDNIGHT NEBULA DRAW' },
        avatar: { shape: 'circle', crop: { fit: 'cover', position: 'centre' } },
      }),
    });

    const darkLoaded = await createTicketBlueprintLoader({ blueprintDir: dirDark }).loadAndValidate();
    assert.equal(darkLoaded.ok, true, `Dark gradient blueprint must validate: ${(darkLoaded.errors ?? []).join('; ')}`);

    // Avatar with transparent corners/alpha channel
    const transparentAvatarPng = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">` +
          `<circle cx="64" cy="64" r="46" fill="#d96b98"/>` +
          `</svg>`
      )
    )
      .png()
      .toBuffer();

    const cases = [
      { id: USER_1, username: 'Z', num: 1, ts: Date.UTC(2026, 11, 17, 10, 0, 0) },
      { id: USER_2, username: 'Ultra_Long_Musafir_Participant_2026_Finalist', num: 9042, ts: Date.UTC(2026, 11, 25, 18, 0, 0) },
    ];

    const origRaw = await sharp(darkLoaded.imageBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const W = origRaw.info.width;
    const H = origRaw.info.height;

    const allowedBoxes = [
      ...darkLoaded.blueprint.avatar,
      ...darkLoaded.blueprint.dynamicElements.flatMap((e) => e.placements),
    ].map((b) => ({
      x0: Math.floor((b.x / 100) * W) - 8,
      y0: Math.floor((b.y / 100) * H) - 8,
      x1: Math.ceil(((b.x + b.width) / 100) * W) + 8,
      y1: Math.ceil(((b.y + b.height) / 100) * H) + 8,
    }));

    const outHashes = [];
    for (const c of cases) {
      const rendered = await renderTicketFromBlueprint({
        blueprint: darkLoaded.blueprint,
        imageBuffer: darkLoaded.imageBuffer,
        user: {
          id: c.id,
          username: c.username,
          displayName: c.username,
          avatarURL: `https://cdn.discordapp.com/avatars/${c.id}/av.png`,
        },
        ticketNumber: c.num,
        claimedAtMs: c.ts,
        fetchImpl: async () =>
          new Response(transparentAvatarPng, { status: 200, headers: { 'content-type': 'image/png' } }),
      });

      assert.equal(rendered.width, 960);
      assert.equal(rendered.height, 320);
      outHashes.push(sha256(rendered.buffer));

      const outRaw = await sharp(rendered.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let outsideDiffs = 0;
      let cornerWhiteMatteDiffs = 0;

      // Pixel at avatar corner (outside circle inside bounding square: e.g. x=5%+2px, y=10%+2px) MUST match original dark bg (no white matte!)
      const avCornerX = Math.floor((darkLoaded.blueprint.avatar[0].x / 100) * W) + 2;
      const avCornerY = Math.floor((darkLoaded.blueprint.avatar[0].y / 100) * H) + 2;
      const avIdx = (avCornerY * W + avCornerX) * 4;
      if (
        Math.abs(origRaw.data[avIdx] - outRaw.data[avIdx]) > 1 ||
        Math.abs(origRaw.data[avIdx + 1] - outRaw.data[avIdx + 1]) > 1 ||
        Math.abs(origRaw.data[avIdx + 2] - outRaw.data[avIdx + 2]) > 1
      ) {
        cornerWhiteMatteDiffs++;
      }

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          const diff =
            Math.abs(origRaw.data[i] - outRaw.data[i]) +
            Math.abs(origRaw.data[i + 1] - outRaw.data[i + 1]) +
            Math.abs(origRaw.data[i + 2] - outRaw.data[i + 2]);
          if (diff === 0) continue;
          const inAllowed = allowedBoxes.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
          if (!inAllowed) outsideDiffs++;
        }
      }

      assert.equal(outsideDiffs, 0, `Unexpected pixels changed outside overlay regions for ${c.username}`);
      assert.equal(cornerWhiteMatteDiffs, 0, 'Circular transparent avatar edge introduced opaque matte pixels');
    }

    assert.notEqual(outHashes[0], outHashes[1]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('immutable SQLite snapshot persists across restarts, isolates active/old lotteries across file replacement, and supports historical reissue', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp2-snap-'));
  const bpDir = path.join(root, 'ticket-blueprint');
  const dbPath = path.join(root, 'data', 'musafir.sqlite');

  try {
    // Event A artwork: 960x320 dark blue background, "EVENT ALPHA"
    const bgA = await createSolidPngBuffer(960, 320, { r: 20, g: 30, b: 70, alpha: 1 });
    await writeBlueprintFiles(bpDir, {
      width: 960,
      height: 320,
      bgBuffer: bgA,
      detailsObj: makeDetailsV2({ width: 960, height: 320, event: { title: 'EVENT ALPHA' } }),
    });

    const avatarPng = await createSolidPngBuffer(64, 64, { r: 200, g: 120, b: 160, alpha: 1 });
    const renderOptions = {
      fetchImpl: async () => new Response(avatarPng, { status: 200, headers: { 'content-type': 'image/png' } }),
    };

    const logger = createLogger({ level: 'error', write: () => {} });
    const pendingConfirms = new Map();
    const dmsByUser = new Map();
    const createdThreads = [];
    const guildMemberRegistry = new Map();

    function buildRuntime(db, fixedNowMs) {
      const lotteryStore = createLotteryStore(db, { nowFn: () => fixedNowMs });
      const blueprintLoader = createTicketBlueprintLoader({ blueprintDir: bpDir });
      const commands = [
        ...createLotteryCommands({
          lotteryStore,
          pendingConfirms,
          blueprintLoader,
          renderOptions,
          logger,
          nowFn: () => fixedNowMs,
        }),
        createBlueprintCommand({
          blueprintLoader,
          lotteryStore,
          renderOptions,
          logger,
          nowFn: () => fixedNowMs,
        }),
      ];
      const registry = createCommandRegistry(commands);
      const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER]), registry, logger });
      const handleConfirm = createLotteryConfirmHandler({
        lotteryStore,
        pendingConfirms,
        godIds: new Set([GOD_USER]),
        blueprintLoader,
        logger,
        nowFn: () => fixedNowMs,
      });

      const lotChannel = {
        id: LOT_CHANNEL,
        guildId: GUILD_1,
        threads: {
          async create(opts) {
            const th = {
              id: `9990000000000000${createdThreads.length + 1}`,
              opts,
              _members: [],
              _msgs: [],
              members: {
                async add(uid) {
                  th._members.push(uid);
                },
              },
              async send(p) {
                th._msgs.push(p);
                return { id: 'th-msg' };
              },
            };
            createdThreads.push(th);
            return th;
          },
        },
      };

      const fakeGuild = {
        id: GUILD_1,
        name: 'Guild Never Overrides Details',
        channels: {
          cache: new Map([[LOT_CHANNEL, lotChannel]]),
          async fetch(id) {
            return this.cache.get(id) ?? null;
          },
        },
        members: {
          cache: guildMemberRegistry,
          async fetch(id) {
            return guildMemberRegistry.get(id) ?? null;
          },
        },
      };

      async function sendCmd(id, content, actorId = EVENT_MOD, isMod = true, dmOpen = true) {
        const replies = [];
        const userObj = {
          id: actorId,
          bot: false,
          username: `user_${actorId.slice(-4)}`,
          displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${actorId}/av.png`,
          async send(p) {
            if (!dmOpen) {
              const e = new Error('Closed DMs');
              e.code = 50007;
              throw e;
            }
            const list = dmsByUser.get(actorId) ?? [];
            list.push(p);
            dmsByUser.set(actorId, list);
            return { id: `dm-${list.length}` };
          },
        };
        guildMemberRegistry.set(actorId, {
          id: actorId,
          user: userObj,
          displayName: `Display_${actorId.slice(-4)}`,
          displayAvatarURL: () => `https://cdn.discordapp.com/avatars/${actorId}/av.png`,
          permissions: makePermSet(isMod ? [PermissionFlagsBits.ManageEvents] : []),
        });

        await dispatch({
          id,
          content,
          guildId: GUILD_1,
          guild: fakeGuild,
          channel: lotChannel,
          mentions: { users: new Map([[actorId, userObj]]) },
          author: userObj,
          member: guildMemberRegistry.get(actorId),
          webhookId: null,
          system: false,
          async react() {},
          reply: async (p) => replies.push(p),
        });
        return replies[0];
      }

      async function confirmYes(promptReply, actorId = EVENT_MOD, isMod = true) {
        const yesId = promptReply.components[0].toJSON().components[0].custom_id;
        const updates = [];
        await handleConfirm({
          isButton: () => true,
          customId: yesId,
          guildId: GUILD_1,
          user: { id: actorId },
          member: { id: actorId, permissions: makePermSet(isMod ? [PermissionFlagsBits.ManageEvents] : []) },
          update: async (p) => updates.push(p),
        });
        return updates[0];
      }

      return { lotteryStore, blueprintLoader, sendCmd, confirmYes };
    }

    // Phase 1: Validate, preview, verify removed legacy bp commands fail cleanly, start Lottery 1, claim concurrently
    let db = openDatabase(dbPath);
    let rt;
    try {
      rt = buildRuntime(db, Date.UTC(2026, 11, 17, 10, 0, 0));

      const valCmd = await rt.sendCmd('v1', ',bp validate', '444444444444444401', true);
      assert.equal(valCmd.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
      assert.match(valCmd.embeds[0].toJSON().description, /EVENT ALPHA/);

      const prevCmd = await rt.sendCmd('p1', ',bp preview', '444444444444444402', true);
      assert.equal(prevCmd.files.length, 1);
      const prevMeta = await sharp(prevCmd.files[0].attachment).metadata();
      assert.equal(prevMeta.width, 960);
      assert.equal(prevMeta.height, 320);

      // Removed legacy commands return explicit guidance/errors
      const legacyCmds = [',bp list', ',bp set foo', ',bp event X | Y | Z', ',start old-bp-id', ',bp validate old-id', ',bp preview old-id'];
      for (let idx = 0; idx < legacyCmds.length; idx++) {
        const legacyCmd = legacyCmds[idx];
        const legacyRes = await rt.sendCmd(`leg-${idx}`, legacyCmd, String(444444444444444410n + BigInt(idx)), true);
        assert.equal(legacyRes.embeds[0].toJSON().color, COLORS.ROSE_ERROR);
      }

      const start1Prompt = await rt.sendCmd('s1', ',start', '444444444444444420', true);
      const start1Done = await rt.confirmYes(start1Prompt, '444444444444444420', true);
      assert.match(start1Done.embeds[0].toJSON().title, /Lottery Started/i);
      const lot1 = rt.lotteryStore.getActiveLottery(GUILD_1);
      assert.ok(lot1);
      const snap1 = rt.lotteryStore.getLotteryBlueprintSnapshot(lot1.id, GUILD_1);
      assert.equal(snap1.imageSha256, sha256(bgA));

      // Simultaneous claims + PrivateThread fallback
      await Promise.all([
        rt.sendCmd('c1', ',claim', USER_1, false, true),
        rt.sendCmd('c2', ',claim', USER_2, false, false),
      ]);
      assert.equal(dmsByUser.get(USER_1).length, 1);
      assert.equal(createdThreads.length, 1);
      const user1OrigNum = Number(/Ticket ID: #(\d+)/.exec(dmsByUser.get(USER_1)[0].content)[1]);
      const user2OrigNum = Number(/Ticket ID: #(\d+)/.exec(createdThreads[0]._msgs[0].content)[1]);
      assert.notEqual(user1OrigNum, user2OrigNum);

      // Replace BOTH global files WHILE Lottery 1 is STILL ACTIVE with completely different dimensions (1200x400) & emerald color!
      const bgB = await createSolidPngBuffer(1200, 400, { r: 20, g: 110, b: 65, alpha: 1 });
      await writeBlueprintFiles(bpDir, {
        width: 1200,
        height: 400,
        bgBuffer: bgB,
        detailsObj: makeDetailsV2({ width: 1200, height: 400, event: { title: 'NEW YEAR EVENT BETA' } }),
      });

      // Simulate bot restart with file-backed SQLite DB!
      db.close();
      db = null;
      db = openDatabase(dbPath);
      rt = buildRuntime(db, Date.UTC(2026, 11, 18, 12, 0, 0));

      // Verify Lottery 1 snapshot persisted across restart and new participant in Lottery 1 STILL gets Event A (960x320)!
      await rt.sendCmd('c3', ',claim', USER_3, false, true);
      const u3Meta = await sharp(dmsByUser.get(USER_3)[0].files[0].attachment).metadata();
      assert.equal(u3Meta.width, 960);
      assert.equal(u3Meta.height, 320);

      // End Lottery 1, start Lottery 2 -> captures NEW 1200x400 Event B snapshot!
      const end1 = await rt.sendCmd('e1', ',end', '444444444444444421', true);
      await rt.confirmYes(end1, '444444444444444421', true);
      const start2 = await rt.sendCmd('s2', ',start', '444444444444444422', true);
      await rt.confirmYes(start2, '444444444444444422', true);

      // New participant USER_4 claims in Lottery 2 -> receives 1200x400 Event B ticket!
      const USER_4 = '777777777777777778';
      await rt.sendCmd('c4', ',claim', USER_4, false, true);
      const u4Lot2Meta = await sharp(dmsByUser.get(USER_4)[0].files[0].attachment).metadata();
      assert.equal(u4Lot2Meta.width, 1200);
      assert.equal(u4Lot2Meta.height, 400);

      // Reissue User 1 (who only claimed in Lottery 1!) -> preserves original Event A snapshot (960x320), original ticket #, original claim timestamp!
      const reissueRes = await rt.sendCmd('r1', `,bp reissue <@${USER_1}>`, GOD_USER, false, true);
      assert.equal(reissueRes.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
      const user1Reissued = dmsByUser.get(USER_1)[1];
      assert.match(user1Reissued.content, new RegExp(`Ticket ID: #${user1OrigNum}\\b`));
      assert.equal(
        user1Reissued.content.match(/Claimed: .+/)[0],
        dmsByUser.get(USER_1)[0].content.match(/Claimed: .+/)[0]
      );
      const reissuedMeta = await sharp(user1Reissued.files[0].attachment).metadata();
      assert.equal(reissuedMeta.width, 960);
      assert.equal(reissuedMeta.height, 320);

      // Delete global files and verify ,start & ,bp validate fail closed without fallback
      fs.rmSync(bpDir, { recursive: true, force: true });
      const end2 = await rt.sendCmd('e2', ',end', '444444444444444423', true);
      await rt.confirmYes(end2, '444444444444444423', true);
      const failStart = await rt.sendCmd('s3', ',start', '444444444444444424', true);
      assert.equal(failStart.embeds[0].toJSON().color, COLORS.ROSE_ERROR);
      const failVal = await rt.sendCmd('v2', ',bp validate', '444444444444444425', true);
      assert.equal(failVal.embeds[0].toJSON().color, COLORS.ROSE_ERROR);

      // Snapshot checksum tampering detection
      const snapCheck = await validateBlueprintSnapshot({
        ...snap1,
        detailsJson: '{"tampered": true}',
      });
      assert.equal(snapCheck.ok, false);
    } finally {
      try {
        db?.close?.();
      } catch {
        // ignore close errors
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('pre-migration historical lottery uses recorded legacy asset when present and fails closed without global substitution if missing', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'musafir-bp2-legacy-'));
  const db = openDatabase(':memory:');
  try {
    const bpDir = path.join(root, 'ticket-blueprint');
    const legacyRoot = path.join(root, 'ticket-blueprints');
    // Install global 1200x400 Event B
    await writeBlueprintFiles(bpDir, {
      width: 1200,
      height: 400,
      detailsObj: makeDetailsV2({ width: 1200, height: 400, event: { title: 'NEW GLOBAL' } }),
    });

    const lotteryStore = createLotteryStore(db);
    // Simulate a pre-migration DB lottery row with legacy blueprint_id='old-raffle' and NO snapshot row
    const legacyStart = lotteryStore.startLottery({
      guildId: GUILD_1,
      channelId: LOT_CHANNEL,
      hostId: GOD_USER,
      blueprintId: 'old-raffle',
      eventMeta: { title: 'LEGACY EVENT' },
    });
    lotteryStore.claimTicket({ guildId: GUILD_1, userId: USER_1 });
    lotteryStore.markTicketDelivered({
      lotteryId: legacyStart.lottery.id,
      userId: USER_1,
      deliveryMethod: 'dm',
    });

    const blueprintLoader = createTicketBlueprintLoader({ blueprintDir: bpDir, legacyBlueprintsRoot: legacyRoot });
    const logger = createLogger({ level: 'error', write: () => {} });
    const registry = createCommandRegistry([createBlueprintCommand({ blueprintLoader, lotteryStore, logger })]);
    const dispatch = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER]), registry, logger });

    const dms = [];
    async function runReissue(msgId, actorId) {
      const replies = [];
      await dispatch({
        id: msgId,
        content: `,bp reissue <@${USER_1}>`,
        guildId: GUILD_1,
        guild: {
          id: GUILD_1,
          name: 'Server',
          members: {
            cache: new Map([
              [
                USER_1,
                {
                  id: USER_1,
                  user: {
                    id: USER_1,
                    bot: false,
                    username: 'LegacyUser',
                    send: async (p) => dms.push(p),
                  },
                },
              ],
            ]),
          },
        },
        channel: { id: LOT_CHANNEL, guildId: GUILD_1 },
        author: { id: actorId, bot: false },
        member: { id: actorId, permissions: makePermSet([]) },
        webhookId: null,
        system: false,
        reply: async (p) => replies.push(p),
      });
      return replies[0];
    }

    // Legacy folder absent -> MUST fail closed and NEVER substitute global 1200x400 image!
    const missingLegacyReply = await runReissue('leg-r1', GOD_USER);
    assert.equal(missingLegacyReply.embeds[0].toJSON().color, COLORS.ROSE_ERROR);
    assert.equal(dms.length, 0);

    // Restore exact legacy blueprint folder at legacyRoot/old-raffle (640x240) -> reissue renders 640x240!
    const oldDir = path.join(legacyRoot, 'old-raffle');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, 'background.png'), await createSolidPngBuffer(640, 240));
    fs.writeFileSync(
      path.join(oldDir, 'blueprint.json'),
      JSON.stringify({
        id: 'old-raffle',
        imageFilename: 'background.png',
        dimensions: { width: 640, height: 240 },
        avatar: { x: 5, y: 10, width: 15, height: 40, shape: 'square', crop: { fit: 'cover', position: 'centre' } },
        textElements: [
          {
            id: 'u',
            label: 'username',
            classification: 'USER_DYNAMIC',
            source: 'username',
            x: 30,
            y: 40,
            width: 50,
            height: 20,
            fontFamily: 'Arial, sans-serif',
            fontSizePct: 8,
            fontWeight: 'bold',
            color: '#FFFFFF',
            align: 'center',
          },
        ],
      }),
      'utf8'
    );

    const GOD_USER_2 = '1353329176920330310';
    const registry2 = createCommandRegistry([createBlueprintCommand({ blueprintLoader, lotteryStore, logger })]);
    const dispatch2 = createDispatcher({ prefix: ',', godIds: new Set([GOD_USER, GOD_USER_2]), registry: registry2, logger });
    const replies2 = [];
    await dispatch2({
      id: 'leg-r2',
      content: `,bp reissue <@${USER_1}>`,
      guildId: GUILD_1,
      guild: {
        id: GUILD_1,
        name: 'Server',
        members: {
          cache: new Map([
            [
              USER_1,
              {
                id: USER_1,
                user: {
                  id: USER_1,
                  bot: false,
                  username: 'LegacyUser',
                  send: async (p) => dms.push(p),
                },
              },
            ],
          ]),
        },
      },
      channel: { id: LOT_CHANNEL, guildId: GUILD_1 },
      author: { id: GOD_USER_2, bot: false },
      member: { id: GOD_USER_2, permissions: makePermSet([]) },
      webhookId: null,
      system: false,
      reply: async (p) => replies2.push(p),
    });
    const okLegacyReply = replies2[0];
    assert.equal(okLegacyReply.embeds[0].toJSON().color, COLORS.ROSE_PURPLE);
    assert.equal(dms.length, 1);
    const legMeta = await sharp(dms[0].files[0].attachment).metadata();
    assert.equal(legMeta.width, 640);
    assert.equal(legMeta.height, 240);
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
