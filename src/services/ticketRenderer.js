import fs from 'node:fs/promises';
import sharp from 'sharp';
import { formatIstDateShort, formatIstDateTime, formatIstDateUpper } from '../utils/istTime.js';
import { boundedCacheSet, cleanTextLine, sanitizeDiscordCdnUrl, sha256Hex } from '../utils/validation.js';

const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
const MAX_INPUT_PIXELS = 25_000_000;
const AVATAR_TIMEOUT_MS = 1500;
const AVATAR_CACHE_TTL_MS = 5 * 60_000;
const MAX_DISCORD_SAFE_BYTES = 7_500_000;
const cleanedBgCache = new Map();
const rawBgCache = new Map();
const textFitCache = new Map();
const avatarMaskCache = new Map();
const avatarFetchCache = new Map();

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatClaimDateForPlacement(claimedAtMs, dateFormat) {
  if (dateFormat === 'ist_datetime') return formatIstDateTime(claimedAtMs);
  if (dateFormat === 'ist_date_upper') return formatIstDateUpper(claimedAtMs);
  return formatIstDateShort(claimedAtMs);
}

function formatPlacementValue(rawText, placement) {
  let clean = cleanTextLine(rawText, 256);
  if (placement.padLength > 0 && /^\d+$/.test(clean)) {
    clean = clean.padStart(placement.padLength, '0');
  }
  const prefix = placement.prefix ?? '';
  const hasPrefixAlready = prefix && clean.toUpperCase().startsWith(prefix.toUpperCase());
  let combined = `${hasPrefixAlready ? '' : prefix}${clean}${placement.suffix ?? ''}`;
  if (placement.uppercase) {
    combined = combined.toUpperCase();
  }
  return combined.slice(0, 256);
}

function mapAlignToAnchor(align) {
  if (align === 'center') return 'middle';
  if (align === 'right') return 'end';
  return 'start';
}

function mapBaseline(baseline) {
  if (baseline === 'top') return 'text-before-edge';
  if (baseline === 'bottom') return 'text-after-edge';
  return 'central';
}

async function fetchSafeAvatarBuffer(rawAvatarUrl, fetchImpl) {
  const safeUrl = sanitizeDiscordCdnUrl(rawAvatarUrl);
  if (!safeUrl || typeof fetchImpl !== 'function') return null;

  const isGlobalFetch = fetchImpl === globalThis.fetch;
  if (isGlobalFetch) {
    const cached = avatarFetchCache.get(safeUrl);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.buffer;
    }
  }

  try {
    const response = await fetchImpl(safeUrl, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
    });
    if (!response || !response.ok) return null;
    const contentType = String(response.headers?.get?.('content-type') ?? '').toLowerCase();
    if (!contentType.startsWith('image/')) return null;

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_AVATAR_BYTES) {
      return null;
    }
    const buf = Buffer.from(arrayBuffer);
    if (isGlobalFetch) {
      boundedCacheSet(avatarFetchCache, safeUrl, { buffer: buf, expiresAt: Date.now() + AVATAR_CACHE_TTL_MS }, 128);
    }
    return buf;
  } catch {
    return null;
  }
}

async function getDecodedBackground(bgBuffer) {
  const bgHash = sha256Hex(bgBuffer);
  const cached = rawBgCache.get(bgHash);
  if (cached) return { bgHash, ...cached };

  const { data, info } = await sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Detect whether background is fully opaque so final output can omit redundant 4th alpha channel
  let isOpaque = true;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      isOpaque = false;
      break;
    }
  }

  const entry = {
    rawBuffer: data,
    width: info.width,
    height: info.height,
    channels: info.channels,
    isOpaque,
  };
  boundedCacheSet(rawBgCache, bgHash, entry, 4);
  return { bgHash, ...entry };
}

/**
 * Removes printed `{PLACEHOLDER}` ink components locally inside explicitly configured boxes while
 * protecting nearby static labels/dividers/frames and restoring textured parchment via
 * iterative neighborhood diffusion (onion-peel inpainting). Fails closed if a declared placeholder
 * cannot be identified in its region when `failIfUnidentified` is enabled.
 */
async function cleanPlaceholderGlyphsInMemory(
  bgBuffer,
  imgWidth,
  imgHeight,
  dynamicElements,
  { failIfUnidentified = true } = {}
) {
  const { data, info } = await sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixels = new Uint8Array(data);
  const w = info.width;
  const h = info.height;

  const lumAt = (x, y) => {
    const i = (y * w + x) * 4;
    return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
  };

  const cleanMask = new Uint8Array(w * h);
  const protectedMask = new Uint8Array(w * h);
  const unsafeRimMask = new Uint8Array(w * h);
  const placementOverrides = new Map();
  const unidentifiedErrors = [];
  const donorRequests = [];

  for (const el of dynamicElements) {
    for (const p of el.placements) {
      if (!p.placeholderText) continue;

      const x0 = Math.max(0, Math.round((p.x / 100) * imgWidth));
      const y0 = Math.max(0, Math.round((p.y / 100) * imgHeight));
      const boxW = Math.max(2, Math.round((p.width / 100) * imgWidth));
      const boxH = Math.max(2, Math.round((p.height / 100) * imgHeight));
      const x1 = Math.min(w, x0 + boxW);
      const y1 = Math.min(h, y0 + boxH);

      const pad = 16;
      const wx0 = Math.max(0, x0 - pad);
      const wy0 = Math.max(0, y0 - pad);
      const wx1 = Math.min(w, x1 + pad);
      const wy1 = Math.min(h, y1 + pad);
      const ww = wx1 - wx0;
      const wh = wy1 - wy0;

      // Measure bright local parchment baseline (upper quantile)
      const samples = [];
      for (let y = wy0; y < wy1; y += 2) {
        for (let x = wx0; x < wx1; x += 2) {
          samples.push(lumAt(x, y));
        }
      }
      samples.sort((a, b) => a - b);
      const parchmentLum = samples[Math.floor(samples.length * 0.72)] ?? 242;
      const inkThreshold = parchmentLum - 20;

      // Build 8-connected ink components inside padded window
      const visited = new Uint8Array(ww * wh);
      const comps = [];
      for (let y = wy0; y < wy1; y++) {
        for (let x = wx0; x < wx1; x++) {
          const widx = (y - wy0) * ww + (x - wx0);
          if (visited[widx] || lumAt(x, y) >= inkThreshold) continue;
          const q = [[x, y]];
          visited[widx] = 1;
          const compPixels = [];
          let minX = x;
          let maxX = x;
          let minY = y;
          let maxY = y;
          let inBox = 0;

          while (q.length > 0) {
            const [cx, cy] = q.pop();
            compPixels.push([cx, cy]);
            if (cx >= x0 && cx < x1 && cy >= y0 && cy < y1) inBox++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = cx + dx;
                const ny = cy + dy;
                if (nx < wx0 || nx >= wx1 || ny < wy0 || ny >= wy1) continue;
                const nidx = (ny - wy0) * ww + (nx - wx0);
                if (!visited[nidx] && lumAt(nx, ny) < inkThreshold) {
                  visited[nidx] = 1;
                  q.push([nx, ny]);
                }
              }
            }
          }

          comps.push({
            pixels: compPixels,
            minX,
            maxX,
            minY,
            maxY,
            spanX: maxX - minX + 1,
            spanY: maxY - minY + 1,
            fracInBox: inBox / compPixels.length,
            centerX: (minX + maxX) / 2,
            centerY: (minY + maxY) / 2,
          });
        }
      }

      // Filter components: reject wide frame lines, ornaments outside box, and unrelated edge art
      const candidateComps = comps.filter(
        (c) =>
          c.fracInBox >= 0.28 &&
          c.spanX <= boxW + 18 &&
          c.spanY <= boxH + 18 &&
          c.pixels.some(([cx, cy]) => cx >= x0 && cx < x1 && cy >= y0 && cy < y1)
      );

      // Keep dominant inline band when an adjacent static label sits nearby
      let keptComps = candidateComps;
      const isRotatedVertical = Math.abs(p.rotateDeg % 180) === 90;
      if (!isRotatedVertical && candidateComps.length > 2) {
        const sortedY = [...candidateComps].sort((a, b) => a.centerY - b.centerY);
        const bands = [[sortedY[0]]];
        for (let i = 1; i < sortedY.length; i++) {
          const prevBand = bands[bands.length - 1];
          const avgY = prevBand.reduce((s, c) => s + c.centerY, 0) / prevBand.length;
          if (Math.abs(sortedY[i].centerY - avgY) <= Math.max(16, boxH * 0.42)) {
            prevBand.push(sortedY[i]);
          } else {
            bands.push([sortedY[i]]);
          }
        }
        if (bands.length > 1) {
          bands.sort((a, b) => {
            const scoreA = a.reduce((s, c) => s + c.pixels.length * c.fracInBox, 0);
            const scoreB = b.reduce((s, c) => s + c.pixels.length * c.fracInBox, 0);
            return scoreB - scoreA;
          });
          keptComps = bands[0];
        }
      }

      // Separate tiny leading static punctuation fragments on left-aligned inline fields
      if (!isRotatedVertical && p.align === 'left' && keptComps.length > 3) {
        const sortedX = [...keptComps].sort((a, b) => a.minX - b.minX);
        const splitIdx = sortedX.findIndex((c, idx) => idx > 0 && c.minX - sortedX[idx - 1].maxX > 12);
        if (splitIdx > 0 && splitIdx <= 2) {
          keptComps = sortedX.slice(splitIdx);
        }
      }

      // Rescue low baseline underscores/descenders (e.g. `_`) inside the kept horizontal span
      if (!isRotatedVertical && keptComps.length > 0) {
        const kMinX = Math.min(...keptComps.map((c) => c.minX));
        const kMaxX = Math.max(...keptComps.map((c) => c.maxX));
        const kMinY = Math.min(...keptComps.map((c) => c.minY));
        const kMaxY = Math.max(...keptComps.map((c) => c.maxY));
        const keptSetBefore = new Set(keptComps);

        for (const c of comps) {
          if (keptSetBefore.has(c)) continue;
          if (
            c.spanX <= boxW &&
            c.spanY <= 22 &&
            c.pixels.length <= 1200 &&
            c.minX >= kMinX - 4 &&
            c.maxX <= kMaxX + 4 &&
            c.minY >= kMinY - 4 &&
            c.maxY <= kMaxY + 14
          ) {
            keptComps.push(c);
          }
        }
      }

      if (keptComps.length === 0) {
        if (failIfUnidentified) {
          unidentifiedErrors.push(
            `Placeholder "${p.placeholderText}" for element "${el.id}" could not be safely identified inside region (${p.x}%, ${p.y}%, ${p.width}%, ${p.height}%).`
          );
        }
        continue;
      }

      const keptSet = new Set(keptComps);
      for (const c of comps) {
        if (!keptSet.has(c)) {
          for (const [cx, cy] of c.pixels) {
            protectedMask[cy * w + cx] = 1;
          }
        }
      }

      let cleanedMinX = Infinity;
      let cleanedMaxX = -Infinity;
      let cleanedMinY = Infinity;
      let cleanedMaxY = -Infinity;

      // Mark kept placeholder pixels + 4px anti-alias halo (never touching protectedMask)
      for (const c of keptComps) {
        for (const [cx, cy] of c.pixels) {
          cleanedMinX = Math.min(cleanedMinX, cx);
          cleanedMaxX = Math.max(cleanedMaxX, cx);
          cleanedMinY = Math.min(cleanedMinY, cy);
          cleanedMaxY = Math.max(cleanedMaxY, cy);
          for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -4; dx <= 4; dx++) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
              const nidx = ny * w + nx;
              if (!protectedMask[nidx]) {
                cleanMask[nidx] = 1;
              }
            }
          }
          for (let dy = -10; dy <= 10; dy++) {
            for (let dx = -10; dx <= 10; dx++) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                unsafeRimMask[ny * w + nx] = 1;
              }
            }
          }
        }
      }

      donorRequests.push({ x0, y0, x1, y1, bgLum: parchmentLum });

      if (Number.isFinite(cleanedMinX) && !isRotatedVertical && p.align === 'left') {
        placementOverrides.set(p, {
          leftPx: Math.max(x0, cleanedMinX),
          centerYPx: (cleanedMinY + cleanedMaxY) / 2,
          rightPx: Math.max(x1, cleanedMaxX + 12),
        });
      }
    }
  }

  if (unidentifiedErrors.length > 0) {
    throw new Error(unidentifiedErrors.join(' '));
  }

  // Synthesize cleaned placeholder pixels strictly from verified clean local background donors
  // outside halo rims (prevents pale edge-rim smear across cleaned glyph shapes)
  const origSnapshot = new Uint8Array(pixels);
  for (const req of donorRequests) {
    const donors = [];
    const pad = 44;
    const dx0 = Math.max(4, req.x0 - pad);
    const dy0 = Math.max(4, req.y0 - pad);
    const dx1 = Math.min(w - 4, req.x1 + pad);
    const dy1 = Math.min(h - 4, req.y1 + pad);
    for (let y = dy0; y < dy1; y += 2) {
      for (let x = dx0; x < dx1; x += 2) {
        const idx = y * w + x;
        if (cleanMask[idx] || protectedMask[idx] || unsafeRimMask[idx]) continue;
        const l = lumAt(x, y);
        if (l >= req.bgLum - 16 && l <= req.bgLum + 10) {
          const o = idx * 4;
          donors.push({ x, y, r: origSnapshot[o], g: origSnapshot[o + 1], b: origSnapshot[o + 2] });
        }
      }
    }
    if (donors.length === 0) continue;

    for (let y = Math.max(0, req.y0 - 8); y < Math.min(h, req.y1 + 8); y++) {
      for (let x = Math.max(0, req.x0 - 8); x < Math.min(w, req.x1 + 8); x++) {
        const tidx = y * w + x;
        if (!cleanMask[tidx]) continue;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let wSum = 0;
        const stride = Math.max(1, Math.floor(donors.length / 160));
        for (let k = 0; k < donors.length; k += stride) {
          const d = donors[k];
          const ddx = x - d.x;
          const ddy = y - d.y;
          const dist2 = ddx * ddx + ddy * ddy + 25;
          if (dist2 > 140 * 140) continue;
          const wt = 1 / dist2;
          sumR += d.r * wt;
          sumG += d.g * wt;
          sumB += d.b * wt;
          wSum += wt;
        }
        const baseR = wSum > 0 ? sumR / wSum : donors[0].r;
        const baseG = wSum > 0 ? sumG / wSum : donors[0].g;
        const baseB = wSum > 0 ? sumB / wSum : donors[0].b;
        const donorPick = donors[Math.abs((x * 73856093) ^ (y * 19349663)) % donors.length];
        const grainR = Math.max(-4, Math.min(4, donorPick.r - baseR));
        const grainG = Math.max(-4, Math.min(4, donorPick.g - baseG));
        const grainB = Math.max(-4, Math.min(4, donorPick.b - baseB));
        const pOff = tidx * 4;
        pixels[pOff] = Math.min(255, Math.max(0, Math.round(baseR + grainR * 0.6)));
        pixels[pOff + 1] = Math.min(255, Math.max(0, Math.round(baseG + grainG * 0.6)));
        pixels[pOff + 2] = Math.min(255, Math.max(0, Math.round(baseB + grainB * 0.6)));
        cleanMask[tidx] = 0;
      }
    }
  }

  const cleanedBuffer = await sharp(pixels, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();

  return { cleanedBuffer, placementOverrides };
}

function getCachedAvatarCompositeSteps({ targetW, targetH, shape, borderRadiusPct, border }) {
  const key = `${targetW}x${targetH}:${shape}:${borderRadiusPct}:${border?.color ?? ''}:${border?.widthPx ?? 0}`;
  let steps = avatarMaskCache.get(key);
  if (steps) return steps;

  let maskShapeSvg;
  let borderShapeSvg = '';
  const inset = border ? border.widthPx / 2 : 0;

  if (shape === 'circle') {
    const r = targetW / 2;
    maskShapeSvg = `<circle cx="${r}" cy="${r}" r="${r}" fill="#ffffff" />`;
    if (border) {
      borderShapeSvg = `<circle cx="${r}" cy="${r}" r="${Math.max(1, r - inset)}" fill="none" stroke="${escapeXml(border.color)}" stroke-width="${border.widthPx}" />`;
    }
  } else if (shape === 'rounded') {
    const radiusPx = Math.round((Math.min(targetW, targetH) * borderRadiusPct) / 100);
    maskShapeSvg = `<rect x="0" y="0" width="${targetW}" height="${targetH}" rx="${radiusPx}" ry="${radiusPx}" fill="#ffffff" />`;
    if (border) {
      borderShapeSvg = `<rect x="${inset}" y="${inset}" width="${Math.max(1, targetW - border.widthPx)}" height="${Math.max(1, targetH - border.widthPx)}" rx="${radiusPx}" ry="${radiusPx}" fill="none" stroke="${escapeXml(border.color)}" stroke-width="${border.widthPx}" />`;
    }
  } else {
    maskShapeSvg = `<rect x="0" y="0" width="${targetW}" height="${targetH}" fill="#ffffff" />`;
    if (border) {
      borderShapeSvg = `<rect x="${inset}" y="${inset}" width="${Math.max(1, targetW - border.widthPx)}" height="${Math.max(1, targetH - border.widthPx)}" fill="none" stroke="${escapeXml(border.color)}" stroke-width="${border.widthPx}" />`;
    }
  }

  steps = [
    {
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">${maskShapeSvg}</svg>`),
      blend: 'dest-in',
    },
  ];
  if (borderShapeSvg) {
    steps.push({
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">${borderShapeSvg}</svg>`),
      blend: 'over',
    });
  }
  boundedCacheSet(avatarMaskCache, key, steps, 24);
  return steps;
}

async function renderClippedAvatarLayer({ avatarPlacement, imgWidth, imgHeight, avatarBuffer, initialChar }) {
  const rawLeft = Math.round((avatarPlacement.x / 100) * imgWidth);
  const rawTop = Math.round((avatarPlacement.y / 100) * imgHeight);
  const rawW = Math.max(2, Math.round((avatarPlacement.width / 100) * imgWidth));
  const rawH = Math.max(2, Math.round((avatarPlacement.height / 100) * imgHeight));

  let targetW = Math.min(rawW, Math.max(2, imgWidth - rawLeft));
  let targetH = Math.min(rawH, Math.max(2, imgHeight - rawTop));
  let left = rawLeft;
  let top = rawTop;

  if (avatarPlacement.shape === 'circle') {
    const diameter = Math.min(targetW, targetH);
    left += Math.floor((targetW - diameter) / 2);
    top += Math.floor((targetH - diameter) / 2);
    targetW = diameter;
    targetH = diameter;
  }

  const compositeSteps = getCachedAvatarCompositeSteps({
    targetW,
    targetH,
    shape: avatarPlacement.shape,
    borderRadiusPct: avatarPlacement.borderRadiusPct,
    border: avatarPlacement.border,
  });

  let baseLayer;
  if (avatarBuffer) {
    baseLayer = await sharp(avatarBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .resize(targetW, targetH, {
        fit: avatarPlacement.crop.fit,
        position: avatarPlacement.crop.position,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .toBuffer();
  } else {
    const safeInitial = escapeXml(cleanTextLine(initialChar || 'M', 1).toUpperCase() || 'M');
    const fontPx = Math.max(12, Math.round(Math.min(targetW, targetH) * 0.45));
    baseLayer = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">` +
        `<rect width="${targetW}" height="${targetH}" fill="#40583B" />` +
        `<text x="${targetW / 2}" y="${targetH / 2}" font-family="Arial, sans-serif" font-weight="bold" font-size="${fontPx}" fill="#fcf5da" text-anchor="middle" dominant-baseline="central">${safeInitial}</text>` +
        `</svg>`
    );
  }

  const { data, info } = await sharp(baseLayer)
    .composite(compositeSteps)
    .raw()
    .toBuffer({ resolveWithObject: true });

  return { input: data, raw: { width: info.width, height: info.height, channels: info.channels }, left, top };
}

function resolveDynamicRawValue(element, placement, { blueprint, user, ticketNumber, claimedAtMs, eventContext }) {
  if (element.classification === 'MANUAL_DYNAMIC') {
    return element.text ?? '';
  }

  if (element.classification === 'USER_DYNAMIC') {
    const userMap = {
      'user.username': user?.username ?? user?.displayName ?? user?.id ?? 'Member',
      'user.displayName': user?.displayName ?? user?.username ?? user?.id ?? 'Member',
      'user.id': String(user?.id ?? ''),
      'ticket.number': String(ticketNumber),
      'ticket.claimDate': formatClaimDateForPlacement(claimedAtMs, placement.dateFormat),
      // Legacy aliases (for historical pre-migration tickets only)
      username: user?.username ?? user?.displayName ?? user?.id ?? 'Member',
      'discord.username': user?.username ?? user?.displayName ?? user?.id ?? 'Member',
      displayName: user?.displayName ?? user?.username ?? user?.id ?? 'Member',
      'discord.displayName': user?.displayName ?? user?.username ?? user?.id ?? 'Member',
      userId: String(user?.id ?? ''),
      'discord.userId': String(user?.id ?? ''),
      ticketNumber: String(ticketNumber),
      claimDate: formatClaimDateForPlacement(claimedAtMs, placement.dateFormat),
      'ticket.claimedAtDisplay': formatClaimDateForPlacement(claimedAtMs, placement.dateFormat),
    };
    return userMap[element.source] ?? '';
  }

  if (element.classification === 'EVENT_DYNAMIC') {
    const src = element.source ?? '';
    // Primary source of truth: immutable details.json `event` object (no automatic Discord guild/date fallback!)
    if (blueprint?.event) {
      if (src === 'event.date' || src === 'event.displayDate') {
        return blueprint.event.date ?? blueprint.event.displayDate ?? '';
      }
      if (src === 'event.time' || src === 'event.displayTime') {
        return blueprint.event.time ?? blueprint.event.displayTime ?? '';
      }
      if (src.startsWith('event.custom.')) {
        const key = src.slice('event.custom.'.length);
        return blueprint.event.customFields?.[key] ?? '';
      }
      if (src.startsWith('event.')) {
        const key = src.slice('event.'.length);
        return blueprint.event[key] ?? '';
      }
    }

    // Legacy eventContext support strictly for pre-migration historical lotteries lacking `blueprint.event`
    const shortKey = src.startsWith('event.') ? src.slice(6) : src;
    const val = eventContext?.[src] ?? eventContext?.[shortKey] ?? element.fallbackValue ?? '';
    return String(val);
  }

  return '';
}

async function fitTextSize({ safeText, placement, initialFontSize, availFlowPx, availCrossPx }) {
  if (placement.fitText !== 'shrink-to-fit' || !safeText) {
    return initialFontSize;
  }

  const cacheKey = `${safeText}\0${placement.fontFamily}\0${placement.fontWeight}\0${initialFontSize}\0${placement.letterSpacing}\0${Math.round(availFlowPx)}\0${Math.round(availCrossPx)}`;
  const cached = textFitCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let fontSize = Math.min(initialFontSize, Math.max(6, Math.floor(availCrossPx)));
  const probeW = Math.max(600, Math.round(availFlowPx * 4));
  const probeH = Math.max(200, Math.round(fontSize * 2.4));
  const letterSpacingAttr =
    placement.letterSpacing !== 0 ? ` letter-spacing="${placement.letterSpacing}"` : '';

  const probeSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${probeW}" height="${probeH}">` +
      `<text x="20" y="${probeH / 2}"` +
      ` font-family="${escapeXml(placement.fontFamily)}"` +
      ` font-size="${fontSize}"` +
      ` font-weight="${escapeXml(placement.fontWeight)}"` +
      `${letterSpacingAttr}` +
      ` fill="#000000" text-anchor="start" dominant-baseline="central">${safeText}</text>` +
      `</svg>`
  );

  try {
    const trimmed = await sharp(probeSvg).trim().toBuffer({ resolveWithObject: true });
    const measuredW = trimmed.info.width;
    const measuredH = trimmed.info.height;
    if (measuredW > availFlowPx || measuredH > availCrossPx) {
      const ratio = Math.min(availFlowPx / measuredW, availCrossPx / measuredH) * 0.96;
      fontSize = Math.max(6, Math.floor(fontSize * ratio));
    }
  } catch {
    const estWidth = safeText.length * fontSize * 0.62;
    if (estWidth > availFlowPx) {
      fontSize = Math.max(6, Math.floor((fontSize * availFlowPx) / estWidth));
    }
  }

  boundedCacheSet(textFitCache, cacheKey, fontSize, 512);
  return fontSize;
}

async function buildTextOverlayItem(clipId, rawValue, placement, overrideBox, imgWidth, imgHeight) {
  const boxLeft = overrideBox?.leftPx ?? (placement.x / 100) * imgWidth;
  const boxTop = (placement.y / 100) * imgHeight;
  const boxRight = overrideBox?.rightPx ?? boxLeft + (placement.width / 100) * imgWidth;
  const boxW = Math.max(4, boxRight - boxLeft);
  const boxH = Math.max(4, (placement.height / 100) * imgHeight);

  const isRotatedVertical = Math.abs(placement.rotateDeg % 180) === 90;
  const availFlowPx = (isRotatedVertical ? boxH : boxW) * 0.94;
  const availCrossPx = (isRotatedVertical ? boxW : boxH) * 0.90;

  const initialFontSize =
    placement.fontSizePct !== null
      ? Math.max(6, Math.round((placement.fontSizePct / 100) * imgHeight))
      : Math.round(placement.fontSizePx);

  const safeText = escapeXml(formatPlacementValue(rawValue, placement));
  const fontSize = await fitTextSize({
    safeText,
    placement,
    initialFontSize,
    availFlowPx,
    availCrossPx,
  });

  let textX = boxLeft;
  if (placement.align === 'center') textX = boxLeft + boxW / 2;
  else if (placement.align === 'right') textX = boxLeft + boxW;

  let textY = overrideBox?.centerYPx ?? boxTop + boxH / 2;
  if (!overrideBox?.centerYPx) {
    if (placement.baseline === 'top') textY = boxTop;
    else if (placement.baseline === 'bottom') textY = boxTop + boxH;
  }

  const anchor = mapAlignToAnchor(placement.align);
  const baseline = mapBaseline(placement.baseline);
  const rotCx = (boxLeft + boxW / 2).toFixed(2);
  const rotCy = textY.toFixed(2);
  const transformAttr =
    placement.rotateDeg !== 0 ? ` transform="rotate(${placement.rotateDeg} ${rotCx} ${rotCy})"` : '';
  const letterSpacingAttr =
    placement.letterSpacing !== 0 ? ` letter-spacing="${placement.letterSpacing}"` : '';

  const textEl =
    `<text x="${textX.toFixed(2)}" y="${textY.toFixed(2)}"` +
    ` font-family="${escapeXml(placement.fontFamily)}"` +
    ` font-size="${fontSize}"` +
    ` font-weight="${escapeXml(placement.fontWeight)}"` +
    `${letterSpacingAttr}` +
    ` fill="${escapeXml(placement.color)}"` +
    ` text-anchor="${anchor}"` +
    ` dominant-baseline="${baseline}"` +
    `${transformAttr}>${safeText}</text>`;

  if (placement.fitText === 'none') {
    return { clipDef: '', textNode: textEl };
  }

  const clipDef =
    `<clipPath id="${clipId}">` +
    `<rect x="${boxLeft.toFixed(2)}" y="${boxTop.toFixed(2)}" width="${boxW.toFixed(2)}" height="${boxH.toFixed(2)}" />` +
    `</clipPath>`;

  return {
    clipDef,
    textNode: `<g clip-path="url(#${clipId})">${textEl}</g>`,
  };
}

/**
 * Renders a personalized ticket PNG over an untouched PNG buffer (`imageBuffer` or disk fallback),
 * preserving exact dimensions & aspect ratio, running background-aware placeholder cleanup
 * when enabled, auto-fitting text cleanly, and compositing clipped avatar + SVG overlays.
 */
export async function renderTicketFromBlueprint({
  blueprint,
  imageBuffer = null,
  user,
  ticketNumber,
  claimedAtMs = Date.now(),
  eventContext = {},
  fetchImpl = globalThis.fetch,
}) {
  let bgBuffer = Buffer.isBuffer(imageBuffer)
    ? imageBuffer
    : await fs.readFile(blueprint.imagePath);

  const [decodedBg, avatarBuffer] = await Promise.all([
    getDecodedBackground(bgBuffer),
    fetchSafeAvatarBuffer(user?.avatarURL, fetchImpl),
  ]);

  const imgWidth = decodedBg.width;
  const imgHeight = decodedBg.height;
  if (imgWidth !== blueprint.dimensions.width || imgHeight !== blueprint.dimensions.height) {
    throw new Error(
      `Blueprint image dimensions (${imgWidth}x${imgHeight}) do not match configured dimensions (${blueprint.dimensions.width}x${blueprint.dimensions.height}).`
    );
  }

  let placementOverrides = new Map();
  let useDecodedRaw = true;
  const hasAnyPlaceholder = blueprint.dynamicElements.some((el) =>
    el.placements.some((p) => Boolean(p.placeholderText))
  );
  if (
    hasAnyPlaceholder &&
    blueprint.placeholderCleanup?.enabled === true &&
    blueprint.placeholderCleanup?.method === 'background-aware-local-cleanup'
  ) {
    const boxesHash = sha256Hex(
      JSON.stringify(
        blueprint.dynamicElements.map((el) =>
          el.placements.map((p) => [p.x, p.y, p.width, p.height, p.placeholderText ?? '', p.align, p.rotateDeg])
        )
      )
    ).slice(0, 16);
    const cacheKey = `${blueprint.id}:${decodedBg.bgHash}:${boxesHash}:${blueprint.placeholderCleanup.failIfUnidentified !== false}`;
    let cached = cleanedBgCache.get(cacheKey);
    if (!cached) {
      cached = await cleanPlaceholderGlyphsInMemory(
        bgBuffer,
        imgWidth,
        imgHeight,
        blueprint.dynamicElements,
        { failIfUnidentified: blueprint.placeholderCleanup?.failIfUnidentified !== false }
      );
      boundedCacheSet(cleanedBgCache, cacheKey, cached, 8);
    }
    bgBuffer = cached.cleanedBuffer;
    placementOverrides = cached.placementOverrides;
    useDecodedRaw = false;
  }

  const initialChar = cleanTextLine(user?.username ?? user?.displayName ?? 'M', 8);
  const pendingTextItems = [];
  let clipCounter = 0;

  for (const element of blueprint.dynamicElements) {
    if (element.classification === 'BAKED') continue;
    for (const placement of element.placements) {
      const rawValue = resolveDynamicRawValue(element, placement, {
        blueprint,
        user,
        ticketNumber,
        claimedAtMs,
        eventContext,
      });
      if (String(rawValue).trim().length === 0) continue;
      pendingTextItems.push(
        buildTextOverlayItem(
          `bpclip_${clipCounter++}`,
          rawValue,
          placement,
          placementOverrides.get(placement) ?? null,
          imgWidth,
          imgHeight
        )
      );
    }
  }

  const [avatarLayers, textOverlays] = await Promise.all([
    Promise.all(
      blueprint.avatar.map((av) =>
        renderClippedAvatarLayer({
          avatarPlacement: av,
          imgWidth,
          imgHeight,
          avatarBuffer,
          initialChar,
        })
      )
    ),
    Promise.all(pendingTextItems),
  ]);

  const compositeLayers = [...avatarLayers];
  if (textOverlays.length > 0) {
    const clipDefs = [];
    const textNodes = [];
    for (const item of textOverlays) {
      if (item.clipDef) clipDefs.push(item.clipDef);
      textNodes.push(item.textNode);
    }
    const defsBlock = clipDefs.length > 0 ? `<defs>${clipDefs.join('')}</defs>` : '';
    const overlaySvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${imgWidth}" height="${imgHeight}" viewBox="0 0 ${imgWidth} ${imgHeight}">` +
        `${defsBlock}${textNodes.join('')}` +
        `</svg>`
    );
    compositeLayers.push({ input: overlaySvg, left: 0, top: 0 });
  }

  const buildBaseSharp = () => {
    const base = useDecodedRaw
      ? sharp(decodedBg.rawBuffer, {
          raw: { width: imgWidth, height: imgHeight, channels: decodedBg.channels },
        })
      : sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS });
    const composited = base.composite(compositeLayers);
    return decodedBg.isOpaque ? composited.removeAlpha() : composited;
  };

  let outBuffer = await buildBaseSharp()
    .png({ compressionLevel: 5, adaptiveFiltering: true })
    .toBuffer();
  if (outBuffer.length > MAX_DISCORD_SAFE_BYTES) {
    outBuffer = await buildBaseSharp()
      .png({ compressionLevel: 7, adaptiveFiltering: true })
      .toBuffer();
  }

  return {
    buffer: outBuffer,
    width: imgWidth,
    height: imgHeight,
    filename: 'lottery-ticket.png',
  };
}
