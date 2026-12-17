import fs from 'node:fs/promises';
import sharp from 'sharp';
import { formatIstDateTime } from '../utils/istTime.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { sanitizeDiscordCdnUrl } from '../utils/validation.js';

const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
const MAX_INPUT_PIXELS = 25_000_000;
const AVATAR_TIMEOUT_MS = 5000;
const IST_OFFSET_MS = 330 * 60 * 1000;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripControlChars(text) {
  return sanitizeSecretText(String(text ?? '')).replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

function formatClaimDateForPlacement(claimedAtMs, dateFormat) {
  if (dateFormat === 'ist_datetime') {
    return formatIstDateTime(claimedAtMs);
  }
  const shifted = new Date(Number(claimedAtMs) + IST_OFFSET_MS);
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mon = SHORT_MONTHS[shifted.getUTCMonth()];
  const yyyy = shifted.getUTCFullYear();
  if (dateFormat === 'ist_date_upper') {
    return `${dd} ${mon.toUpperCase()} ${yyyy}`;
  }
  return `${dd} ${mon} ${yyyy}`;
}

function formatPlacementValue(rawText, placement) {
  let clean = stripControlChars(rawText);
  if (placement.padLength > 0 && /^\d+$/.test(clean)) {
    clean = clean.padStart(placement.padLength, '0');
  }
  let combined = `${placement.prefix ?? ''}${clean}${placement.suffix ?? ''}`;
  if (placement.uppercase) {
    combined = combined.toUpperCase();
  }
  return combined.slice(0, 96);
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
    return Buffer.from(arrayBuffer);
  } catch {
    return null;
  }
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

  let maskShapeSvg;
  if (avatarPlacement.shape === 'circle') {
    const r = targetW / 2;
    maskShapeSvg = `<circle cx="${r}" cy="${r}" r="${r}" fill="#ffffff" />`;
  } else if (avatarPlacement.shape === 'rounded') {
    const radiusPx = Math.round((Math.min(targetW, targetH) * avatarPlacement.borderRadiusPct) / 100);
    maskShapeSvg = `<rect x="0" y="0" width="${targetW}" height="${targetH}" rx="${radiusPx}" ry="${radiusPx}" fill="#ffffff" />`;
  } else {
    maskShapeSvg = `<rect x="0" y="0" width="${targetW}" height="${targetH}" fill="#ffffff" />`;
  }

  const maskSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">${maskShapeSvg}</svg>`
  );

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
    const safeInitial = escapeXml(stripControlChars(initialChar || 'M').slice(0, 1).toUpperCase() || 'M');
    const fontPx = Math.max(12, Math.round(Math.min(targetW, targetH) * 0.45));
    baseLayer = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">` +
          `<rect width="${targetW}" height="${targetH}" fill="#261b2c" />` +
          `<text x="${targetW / 2}" y="${targetH / 2}" font-family="Arial, sans-serif" font-weight="bold" font-size="${fontPx}" fill="#f5e6ec" text-anchor="middle" dominant-baseline="central">${safeInitial}</text>` +
          `</svg>`
      )
    )
      .png()
      .toBuffer();
  }

  const clippedBuffer = await sharp(baseLayer)
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();

  return { input: clippedBuffer, left, top };
}

function resolveDynamicRawValue(element, placement, { user, ticketNumber, claimedAtMs, eventContext }) {
  if (element.classification === 'MANUAL_DYNAMIC') {
    return element.text ?? '';
  }

  if (element.classification === 'USER_DYNAMIC') {
    const userMap = {
      username: user?.username ?? user?.displayName ?? user?.id ?? 'Member',
      displayName: user?.displayName ?? user?.username ?? user?.id ?? 'Member',
      userId: String(user?.id ?? ''),
      ticketNumber: String(ticketNumber),
      claimDate: formatClaimDateForPlacement(claimedAtMs, placement.dateFormat),
    };
    return userMap[element.source] ?? '';
  }

  if (element.classification === 'EVENT_DYNAMIC') {
    const val = eventContext?.[element.source] ?? element.fallbackValue ?? '';
    return String(val);
  }

  return '';
}

function buildBoxClippedTextSvg(clipId, rawValue, placement, imgWidth, imgHeight) {
  const boxLeft = (placement.x / 100) * imgWidth;
  const boxTop = (placement.y / 100) * imgHeight;
  const boxW = (placement.width / 100) * imgWidth;
  const boxH = (placement.height / 100) * imgHeight;

  let textX = boxLeft;
  if (placement.align === 'center') textX = boxLeft + boxW / 2;
  else if (placement.align === 'right') textX = boxLeft + boxW;

  let textY = boxTop + boxH / 2;
  if (placement.baseline === 'top') textY = boxTop;
  else if (placement.baseline === 'bottom') textY = boxTop + boxH;

  const fontSize =
    placement.fontSizePct !== null
      ? Math.max(6, Math.round((placement.fontSizePct / 100) * imgHeight))
      : Math.round(placement.fontSizePx);

  const safeText = escapeXml(formatPlacementValue(rawValue, placement));
  const anchor = mapAlignToAnchor(placement.align);
  const baseline = mapBaseline(placement.baseline);
  const centerX = (boxLeft + boxW / 2).toFixed(2);
  const centerY = (boxTop + boxH / 2).toFixed(2);
  const transformAttr =
    placement.rotateDeg !== 0 ? ` transform="rotate(${placement.rotateDeg} ${centerX} ${centerY})"` : '';
  const letterSpacingAttr =
    placement.letterSpacing !== 0 ? ` letter-spacing="${placement.letterSpacing}"` : '';

  const clipDef =
    `<clipPath id="${clipId}">` +
    `<rect x="${boxLeft.toFixed(2)}" y="${boxTop.toFixed(2)}" width="${boxW.toFixed(2)}" height="${boxH.toFixed(2)}" />` +
    `</clipPath>`;

  const textNode =
    `<g clip-path="url(#${clipId})">` +
    `<text x="${textX.toFixed(2)}" y="${textY.toFixed(2)}"` +
    ` font-family="${escapeXml(placement.fontFamily)}"` +
    ` font-size="${fontSize}"` +
    ` font-weight="${escapeXml(placement.fontWeight)}"` +
    `${letterSpacingAttr}` +
    ` fill="${escapeXml(placement.color)}"` +
    ` text-anchor="${anchor}"` +
    ` dominant-baseline="${baseline}"` +
    `${transformAttr}>${safeText}</text>` +
    `</g>`;

  return { clipDef, textNode };
}

/**
 * Renders a personalized ticket PNG strictly over the explicitly permitted dynamic boxes
 * (`EVENT_DYNAMIC`, `USER_DYNAMIC`, `MANUAL_DYNAMIC`) and `avatar` slots, skipping all
 * `BAKED` regions and hard-clipping text inside its declared box boundaries.
 */
export async function renderTicketFromBlueprint({
  blueprint,
  user,
  ticketNumber,
  claimedAtMs = Date.now(),
  eventContext = {},
  fetchImpl = globalThis.fetch,
}) {
  const bgBuffer = await fs.readFile(blueprint.imagePath);
  const bgMeta = await sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  const imgWidth = bgMeta.width;
  const imgHeight = bgMeta.height;

  const avatarBuffer = await fetchSafeAvatarBuffer(user?.avatarURL, fetchImpl);
  const initialChar = stripControlChars(user?.username ?? user?.displayName ?? 'M');

  const compositeLayers = [];
  for (const av of blueprint.avatar) {
    compositeLayers.push(
      await renderClippedAvatarLayer({
        avatarPlacement: av,
        imgWidth,
        imgHeight,
        avatarBuffer,
        initialChar,
      })
    );
  }

  const clipDefs = [];
  const textGroups = [];
  let clipCounter = 0;

  for (const element of blueprint.dynamicElements) {
    if (element.classification === 'BAKED') continue;
    for (const placement of element.placements) {
      const rawValue = resolveDynamicRawValue(element, placement, {
        user,
        ticketNumber,
        claimedAtMs,
        eventContext,
      });
      if (String(rawValue).trim().length === 0) continue;

      const clipId = `bpclip_${clipCounter++}`;
      const { clipDef, textNode } = buildBoxClippedTextSvg(
        clipId,
        rawValue,
        placement,
        imgWidth,
        imgHeight
      );
      clipDefs.push(clipDef);
      textGroups.push(textNode);
    }
  }

  if (textGroups.length > 0) {
    const overlaySvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${imgWidth}" height="${imgHeight}" viewBox="0 0 ${imgWidth} ${imgHeight}">` +
        `<defs>${clipDefs.join('')}</defs>` +
        `${textGroups.join('')}` +
        `</svg>`
    );
    compositeLayers.push({ input: overlaySvg, left: 0, top: 0 });
  }

  const outBuffer = await sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .composite(compositeLayers)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();

  return {
    buffer: outBuffer,
    width: imgWidth,
    height: imgHeight,
    filename: 'lottery-ticket.png',
  };
}
