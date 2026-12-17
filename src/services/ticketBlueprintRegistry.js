import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { sanitizeSecretText } from '../utils/logger.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_TICKET_BLUEPRINT_DIR = path.join(PROJECT_ROOT, 'assets', 'ticket-blueprint');
export const DEFAULT_LEGACY_BLUEPRINTS_ROOT = path.join(PROJECT_ROOT, 'assets', 'ticket-blueprints');

export const TICKET_IMAGE_FILENAME = 'ticket_blueprint.png';
export const TICKET_DETAILS_FILENAME = 'details.json';

export const BLUEPRINT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ELEMENT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const CUSTOM_EVENT_SOURCE_RE = /^event\.custom\.([a-zA-Z0-9_-]{1,48})$/;
const SAFE_BASENAME_RE = /^[A-Za-z0-9._-]{1,128}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const FONT_FAMILY_RE = /^[A-Za-z0-9 _,-]{1,64}$/;
const FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00)$/;
const VALID_ALIGNS = new Set(['left', 'center', 'right']);
const VALID_BASELINES = new Set(['top', 'middle', 'bottom']);
const VALID_DATE_FORMATS = new Set(['ist_datetime', 'ist_date_upper', 'ist_date_short']);
const VALID_AVATAR_SHAPES = new Set(['circle', 'square', 'rounded']);
const VALID_CROP_FITS = new Set(['cover', 'contain']);
const VALID_FIT_MODES = new Set(['shrink-to-fit', 'clip', 'none']);
const VALID_CROP_POSITIONS = new Set([
  'centre',
  'center',
  'top',
  'bottom',
  'left',
  'right',
  'north',
  'south',
  'east',
  'west',
  'attention',
  'entropy',
]);

export const VALID_CLASSIFICATIONS = new Set([
  'BAKED',
  'EVENT_DYNAMIC',
  'USER_DYNAMIC',
  'MANUAL_DYNAMIC',
]);

export const USER_DYNAMIC_SOURCES = new Set([
  'user.username',
  'user.displayName',
  'user.id',
  'ticket.number',
  'ticket.claimDate',
]);

export const EVENT_DYNAMIC_SOURCES = new Set([
  'event.title',
  'event.subtitle',
  'event.hostName',
  'event.date',
  'event.displayDate',
  'event.time',
  'event.displayTime',
  'event.inviteLink',
  'event.prizePool',
  'event.quote',
  'event.description',
]);

const LEGACY_USER_DYNAMIC_SOURCES = new Set([
  ...USER_DYNAMIC_SOURCES,
  'username',
  'displayName',
  'userId',
  'ticketNumber',
  'claimDate',
  'discord.username',
  'discord.displayName',
  'discord.userId',
  'ticket.claimedAtDisplay',
]);

const LEGACY_EVENT_DYNAMIC_SOURCES = new Set([
  ...EVENT_DYNAMIC_SOURCES,
  'eventId',
  'lotteryId',
  'guildName',
  'vcChannel',
  'hostName',
  'blueprintId',
  'title',
  'displayDate',
  'displayTime',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_JSON_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_TEXT_ELEMENTS = 40;
const MAX_PLACEMENTS_PER_ELEMENT = 10;

function hasForbiddenKeys(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], depth + 1)) return true;
  }
  return false;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeCleanString(value, maxLen = 256) {
  return sanitizeSecretText(String(value ?? '')).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function checkPct(value, label, errors, { min = 0, max = 100, exclusiveMin = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`"${label}" must be a finite number.`);
    return null;
  }
  if (exclusiveMin ? value <= min : value < min) {
    errors.push(`"${label}" must be ${exclusiveMin ? '>' : '>='} ${min}.`);
    return null;
  }
  if (value > max) {
    errors.push(`"${label}" (${value}) exceeds upper boundary ${max}%.`);
    return null;
  }
  return value;
}

function extractBox(raw, label, errors, { scaleFactor = 1 } = {}) {
  const src = isPlainObject(raw?.box) ? raw.box : raw;
  const rawX = typeof src?.x === 'number' ? src.x * scaleFactor : src?.x;
  const rawY = typeof src?.y === 'number' ? src.y * scaleFactor : src?.y;
  const rawW = typeof src?.width === 'number' ? src.width * scaleFactor : src?.width;
  const rawH = typeof src?.height === 'number' ? src.height * scaleFactor : src?.height;

  const x = checkPct(rawX, `${label}.x`, errors);
  const y = checkPct(rawY, `${label}.y`, errors);
  const width = checkPct(rawW, `${label}.width`, errors, { min: 0, max: 100, exclusiveMin: true });
  const height = checkPct(rawH, `${label}.height`, errors, { min: 0, max: 100, exclusiveMin: true });

  if (x !== null && width !== null && x + width > 100.05) {
    errors.push(`"${label}" x + width (${(x + width).toFixed(2)}%) exceeds 100% image boundary.`);
  }
  if (y !== null && height !== null && y + height > 100.05) {
    errors.push(`"${label}" y + height (${(y + height).toFixed(2)}%) exceeds 100% image boundary.`);
  }
  return { x, y, width, height };
}

function boxesOverlap(a, b, eps = 0.01) {
  if (
    a.x === null ||
    a.y === null ||
    a.width === null ||
    a.height === null ||
    b.x === null ||
    b.y === null ||
    b.width === null ||
    b.height === null
  ) {
    return false;
  }
  return (
    a.x < b.x + b.width - eps &&
    a.x + a.width > b.x + eps &&
    a.y < b.y + b.height - eps &&
    a.y + a.height > b.y + eps
  );
}

function resolveContainedRealPath(rootRealPath, targetPath) {
  const resolved = path.resolve(targetPath);
  const rootWithSep = rootRealPath.endsWith(path.sep) ? rootRealPath : `${rootRealPath}${path.sep}`;
  if (resolved !== rootRealPath && !resolved.startsWith(rootWithSep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) return null;
  const realTarget = fs.realpathSync(resolved);
  if (realTarget !== rootRealPath && !realTarget.startsWith(rootWithSep)) {
    return null;
  }
  return realTarget;
}

function validateDynamicPlacement(raw, defaults, label, errors, { scaleFactor = 1 } = {}) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const fontNested = isPlainObject(raw.font) ? raw.font : isPlainObject(defaults?.font) ? defaults.font : {};
  const merged = { ...defaults, ...fontNested, ...raw };
  const box = extractBox(merged, label, errors, { scaleFactor });

  const fontFamily = typeof (merged.fontFamily ?? merged.family) === 'string'
    ? String(merged.fontFamily ?? merged.family).trim()
    : '';
  if (!FONT_FAMILY_RE.test(fontFamily)) {
    errors.push(`"${label}.fontFamily" must match allowed font name characters.`);
  }

  const rawSizePct = merged.fontSizePct;
  const rawSizePx = merged.fontSize ?? merged.sizePx;
  const hasPct = rawSizePct !== undefined;
  const hasPx = rawSizePx !== undefined;
  if (!hasPct && !hasPx) {
    errors.push(`"${label}" must specify "fontSizePct" or "fontSize".`);
  }

  let fontSizePct = null;
  let fontSizePx = null;
  if (hasPct) {
    if (typeof rawSizePct !== 'number' || !Number.isFinite(rawSizePct) || rawSizePct < 0.5 || rawSizePct > 40) {
      errors.push(`"${label}.fontSizePct" must be between 0.5 and 40.`);
    } else {
      fontSizePct = rawSizePct;
    }
  }
  if (hasPx) {
    if (typeof rawSizePx !== 'number' || !Number.isFinite(rawSizePx) || rawSizePx < 6 || rawSizePx > 400) {
      errors.push(`"${label}.fontSize" must be between 6 and 400 px.`);
    } else {
      fontSizePx = rawSizePx;
    }
  }

  const color = typeof merged.color === 'string' ? merged.color.trim() : '';
  if (!HEX_COLOR_RE.test(color)) {
    errors.push(`"${label}.color" must be a hex color (#RRGGBB or #RRGGBBAA).`);
  }

  const align = typeof merged.align === 'string' ? merged.align.trim().toLowerCase() : '';
  if (!VALID_ALIGNS.has(align)) {
    errors.push(`"${label}.align" must be one of: left, center, right.`);
  }

  const rawBaseline = merged.baseline ?? merged.verticalAlign ?? 'middle';
  const baseline = String(rawBaseline).trim().toLowerCase();
  if (!VALID_BASELINES.has(baseline)) {
    errors.push(`"${label}.baseline" must be one of: top, middle, bottom.`);
  }

  const rawWeight = merged.fontWeight ?? merged.weight ?? '';
  const fontWeight = String(rawWeight).trim().toLowerCase();
  if (!FONT_WEIGHT_RE.test(fontWeight)) {
    errors.push(`"${label}.fontWeight" must be normal, bold, or 100..900.`);
  }

  let letterSpacing = 0;
  const rawSpacing = merged.letterSpacing ?? merged.letterSpacingPx;
  if (rawSpacing !== undefined) {
    if (typeof rawSpacing !== 'number' || !Number.isFinite(rawSpacing) || rawSpacing < -10 || rawSpacing > 50) {
      errors.push(`"${label}.letterSpacing" must be between -10 and 50.`);
    } else {
      letterSpacing = rawSpacing;
    }
  }

  let rotateDeg = 0;
  const rawRot = merged.rotateDeg ?? merged.rotationDegrees;
  if (rawRot !== undefined) {
    if (typeof rawRot !== 'number' || !Number.isFinite(rawRot) || rawRot < -360 || rawRot > 360) {
      errors.push(`"${label}.rotateDeg" must be between -360 and 360 degrees.`);
    } else {
      rotateDeg = rawRot;
    }
  }

  let padLength = merged.preserveLeadingZeros ? 4 : 0;
  if (merged.padLength !== undefined) {
    if (!Number.isInteger(merged.padLength) || merged.padLength < 0 || merged.padLength > 10) {
      errors.push(`"${label}.padLength" must be an integer between 0 and 10.`);
    } else {
      padLength = merged.padLength;
    }
  }

  let fitText = null;
  if (merged.fitText !== undefined && merged.fitText !== null) {
    const normalizedFit = String(merged.fitText).trim().toLowerCase();
    if (!VALID_FIT_MODES.has(normalizedFit)) {
      errors.push(`"${label}.fitText" must be shrink-to-fit, clip, or none.`);
    } else {
      fitText = normalizedFit;
    }
  }

  const defaultDateFormat = scaleFactor === 100 ? 'ist_date_upper' : 'ist_datetime';
  const dateFormat = merged.dateFormat !== undefined ? String(merged.dateFormat).trim() : defaultDateFormat;
  if (!VALID_DATE_FORMATS.has(dateFormat)) {
    errors.push(`"${label}.dateFormat" must be ist_datetime, ist_date_upper, or ist_date_short.`);
  }

  return {
    ...box,
    fontFamily,
    fontSizePct,
    fontSizePx,
    fontWeight,
    letterSpacing,
    color,
    align,
    baseline,
    rotateDeg,
    fitText,
    prefix: merged.prefix !== undefined ? String(merged.prefix).slice(0, 24) : '',
    suffix: merged.suffix !== undefined ? String(merged.suffix).slice(0, 24) : '',
    padLength,
    uppercase: Boolean(merged.uppercase),
    dateFormat,
    placeholderText:
      typeof merged.placeholderText === 'string' && merged.placeholderText.trim()
        ? merged.placeholderText.trim().slice(0, 64)
        : null,
  };
}

function validateAvatarPlacement(raw, label, errors, { scaleFactor = 1 } = {}) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const box = extractBox(raw, label, errors, { scaleFactor });

  const shape = typeof raw.shape === 'string' ? raw.shape.trim().toLowerCase() : '';
  if (!VALID_AVATAR_SHAPES.has(shape)) {
    errors.push(`"${label}.shape" must be one of: circle, square, rounded.`);
  }

  let borderRadiusPct = 15;
  if (raw.borderRadiusPct !== undefined) {
    if (
      typeof raw.borderRadiusPct !== 'number' ||
      !Number.isFinite(raw.borderRadiusPct) ||
      raw.borderRadiusPct < 0 ||
      raw.borderRadiusPct > 50
    ) {
      errors.push(`"${label}.borderRadiusPct" must be between 0 and 50.`);
    } else {
      borderRadiusPct = raw.borderRadiusPct;
    }
  }

  const cropObj = isPlainObject(raw.crop) ? raw.crop : {};
  const rawFit = raw.cropFit ?? cropObj.fit ?? raw.fit;
  const cropFit = typeof rawFit === 'string' ? rawFit.trim().toLowerCase() : '';
  if (!VALID_CROP_FITS.has(cropFit)) {
    errors.push(`"${label}.crop.fit" must be cover or contain.`);
  }

  const rawPos = raw.cropPosition ?? cropObj.position ?? 'centre';
  const normalizedPos = String(rawPos).trim().toLowerCase();
  const cropPosition = normalizedPos === 'center' ? 'centre' : normalizedPos;
  if (!VALID_CROP_POSITIONS.has(normalizedPos)) {
    errors.push(`"${label}.crop.position" is not a supported crop gravity.`);
  }

  let border = null;
  if (raw.border !== undefined && raw.border !== null) {
    if (!isPlainObject(raw.border)) {
      errors.push(`"${label}.border" must be an object.`);
    } else {
      const widthPx = raw.border.widthPx ?? 0;
      const borderColor = String(raw.border.color ?? '#000000').trim();
      if (typeof widthPx !== 'number' || !Number.isFinite(widthPx) || widthPx < 0 || widthPx > 32) {
        errors.push(`"${label}.border.widthPx" must be between 0 and 32.`);
      }
      if (!HEX_COLOR_RE.test(borderColor)) {
        errors.push(`"${label}.border.color" must be a valid hex color.`);
      }
      if (widthPx > 0) {
        border = { color: borderColor, widthPx };
      }
    }
  }

  return {
    ...box,
    shape,
    borderRadiusPct,
    crop: {
      fit: cropFit,
      position: cropPosition,
    },
    border,
    preserveWreath: Boolean(raw.preserveWreath ?? raw.preserveSurroundingArtwork),
  };
}

function validateAndNormalizeEventConfig(rawEvent, errors) {
  if (!isPlainObject(rawEvent)) {
    errors.push('Missing required "event" object inside `details.json`.');
    return null;
  }

  const normalized = {};
  const scalarFields = [
    'title',
    'subtitle',
    'hostName',
    'date',
    'displayDate',
    'time',
    'displayTime',
    'inviteLink',
    'prizePool',
    'quote',
    'description',
  ];

  for (const field of scalarFields) {
    const rawVal = rawEvent[field];
    if (rawVal === undefined || rawVal === null) continue;
    if (typeof rawVal !== 'string') {
      errors.push(`"event.${field}" must be a string.`);
      continue;
    }
    normalized[field] = sanitizeCleanString(rawVal, 256);
  }

  if (normalized.date && !normalized.displayDate) normalized.displayDate = normalized.date;
  if (normalized.displayDate && !normalized.date) normalized.date = normalized.displayDate;
  if (normalized.time && !normalized.displayTime) normalized.displayTime = normalized.time;
  if (normalized.displayTime && !normalized.time) normalized.time = normalized.displayTime;

  const customFields = {};
  if (rawEvent.customFields !== undefined && rawEvent.customFields !== null) {
    if (!isPlainObject(rawEvent.customFields)) {
      errors.push('"event.customFields" must be a plain object.');
    } else {
      for (const [k, v] of Object.entries(rawEvent.customFields)) {
        if (!/^[a-zA-Z0-9_-]{1,48}$/.test(k)) {
          errors.push(`"event.customFields.${k}" contains invalid key characters.`);
          continue;
        }
        if (typeof v !== 'string') {
          errors.push(`"event.customFields.${k}" must be a string.`);
          continue;
        }
        customFields[k] = sanitizeCleanString(v, 256);
      }
    }
  }
  normalized.customFields = Object.freeze(customFields);

  return Object.freeze(normalized);
}

function resolveEventFieldValue(eventConfig, source) {
  if (!eventConfig) return '';
  if (source === 'event.date' || source === 'event.displayDate') {
    return eventConfig.date ?? eventConfig.displayDate ?? '';
  }
  if (source === 'event.time' || source === 'event.displayTime') {
    return eventConfig.time ?? eventConfig.displayTime ?? '';
  }
  if (source.startsWith('event.custom.')) {
    const key = source.slice('event.custom.'.length);
    return eventConfig.customFields?.[key] ?? '';
  }
  if (source.startsWith('event.')) {
    const key = source.slice('event.'.length);
    return eventConfig[key] ?? '';
  }
  return eventConfig[source] ?? '';
}

function isSupportedV2EventSource(source) {
  return EVENT_DYNAMIC_SOURCES.has(source) || CUSTOM_EVENT_SOURCE_RE.test(source);
}

/**
 * Inspects dynamic text bounding boxes inside `imageBuffer` across ANY background theme
 * (light parchment, dark obsidian, colored gradients, subtle grain) to detect uncleaned
 * printed placeholder text or high-contrast glyph artifacts so runtime patch cleanup isn't needed.
 */
async function verifyCleanDynamicAreas(imageBuffer, dynamicElements, errors) {
  if (dynamicElements.length === 0) return;

  const { data, info } = await sharp(imageBuffer, { limitInputPixels: MAX_IMAGE_PIXELS })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const W = info.width;
  const H = info.height;
  const lumAt = (x, y) => {
    const o = (y * W + x) * 4;
    return (data[o] + data[o + 1] + data[o + 2]) / 3;
  };

  for (const el of dynamicElements) {
    if (el.classification === 'BAKED') continue;
    for (let pIdx = 0; pIdx < el.placements.length; pIdx++) {
      const p = el.placements[pIdx];
      const x0 = Math.max(0, Math.round((p.x / 100) * W) + 2);
      const y0 = Math.max(0, Math.round((p.y / 100) * H) + 2);
      const x1 = Math.min(W, Math.round(((p.x + p.width) / 100) * W) - 2);
      const y1 = Math.min(H, Math.round(((p.y + p.height) / 100) * H) - 2);
      const bw = x1 - x0;
      const bh = y1 - y0;
      if (bw < 12 || bh < 12) continue;

      // Measure dominant per-row luminance (median) so smooth gradients produce ~0 residual
      const rowMedians = new Float32Array(bh);
      for (let ry = 0; ry < bh; ry++) {
        const vals = [];
        for (let rx = 0; rx < bw; rx += 2) {
          vals.push(lumAt(x0 + rx, y0 + ry));
        }
        vals.sort((a, b) => a - b);
        rowMedians[ry] = vals[Math.floor(vals.length * 0.5)] ?? 0;
      }

      // 8-connected high-contrast crisp glyph-like blobs (|lum - localRowMed| >= 58)
      const visited = new Uint8Array(bw * bh);
      const glyphComps = [];
      let totalInk = 0;
      for (let ry = 0; ry < bh; ry++) {
        const baseL = rowMedians[ry];
        for (let rx = 0; rx < bw; rx++) {
          const bIdx = ry * bw + rx;
          if (visited[bIdx] || Math.abs(lumAt(x0 + rx, y0 + ry) - baseL) < 58) continue;

          const q = [[rx, ry]];
          visited[bIdx] = 1;
          let count = 0;
          let minX = rx;
          let maxX = rx;
          let minY = ry;
          let maxY = ry;

          while (q.length > 0) {
            const [cx, cy] = q.pop();
            count++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = cx + dx;
                const ny = cy + dy;
                if (nx < 0 || nx >= bw || ny < 0 || ny >= bh) continue;
                const nIdx = ny * bw + nx;
                if (!visited[nIdx] && Math.abs(lumAt(x0 + nx, y0 + ny) - rowMedians[ny]) >= 58) {
                  visited[nIdx] = 1;
                  q.push([nx, ny]);
                }
              }
            }
          }

          const spanX = maxX - minX + 1;
          const spanY = maxY - minY + 1;
          if (
            count >= 12 &&
            count <= 2500 &&
            spanX >= 3 &&
            spanY >= 6 &&
            spanX < bw * 0.85
          ) {
            glyphComps.push(count);
            totalInk += count;
          }
        }
      }

      if (glyphComps.length >= 4 && totalInk >= Math.max(80, Math.round(bw * bh * 0.012))) {
        errors.push(
          `Dynamic field "${el.id}" placement [${pIdx}] appears to contain uncleaned printed text or stray ink glyphs inside \`ticket_blueprint.png\` (${glyphComps.length} high-contrast components). Provide clean artwork with empty dynamic regions.`
        );
      }
    }
  }
}

/**
 * Parses and strictly validates the refactored single-blueprint configuration (`details.json`)
 * together with its master PNG buffer (`ticket_blueprint.png`), both for live loads and immutable DB snapshots.
 */
export async function validateDetailsAndImageBuffer({
  imageBuffer,
  detailsJson,
  imageFilename = TICKET_IMAGE_FILENAME,
  imagePath = null,
  allowLegacyCleanup = false,
  verifyCleanAreas = true,
}) {
  const errors = [];

  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    return { ok: false, errors: [`Missing or empty PNG image (${TICKET_IMAGE_FILENAME}).`] };
  }
  if (imageBuffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, errors: [`Image exceeds ${MAX_IMAGE_BYTES} bytes.`] };
  }
  if (typeof detailsJson !== 'string' || Buffer.byteLength(detailsJson, 'utf8') === 0) {
    return { ok: false, errors: [`Missing or empty ${TICKET_DETAILS_FILENAME}.`] };
  }
  if (Buffer.byteLength(detailsJson, 'utf8') > MAX_JSON_BYTES) {
    return { ok: false, errors: [`"${TICKET_DETAILS_FILENAME}" exceeds ${MAX_JSON_BYTES} byte limit.`] };
  }

  let parsed;
  try {
    parsed = JSON.parse(detailsJson);
  } catch (err) {
    return { ok: false, errors: [`Invalid JSON in "${TICKET_DETAILS_FILENAME}": ${err.message}`] };
  }

  if (!isPlainObject(parsed) || hasForbiddenKeys(parsed)) {
    return {
      ok: false,
      errors: [`"${TICKET_DETAILS_FILENAME}" must be a plain JSON object without forbidden prototype keys.`],
    };
  }

  if (parsed.schemaVersion !== 2) {
    errors.push(`"schemaVersion" must be 2 in "${TICKET_DETAILS_FILENAME}".`);
  }

  let realWidth = null;
  let realHeight = null;
  try {
    const meta = await sharp(imageBuffer, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    if (meta.format !== 'png') {
      errors.push(`"${imageFilename}" must be a valid PNG image (detected: ${meta.format ?? 'unknown'}).`);
    }
    if (!meta.width || !meta.height) {
      errors.push(`"${imageFilename}" has unreadable pixel dimensions.`);
    } else {
      realWidth = meta.width;
      realHeight = meta.height;
    }
  } catch (imgErr) {
    errors.push(`"${imageFilename}" could not be decoded by Sharp: ${imgErr.message}`);
  }

  const imageCfg = parsed.image;
  if (!isPlainObject(imageCfg)) {
    errors.push('Missing required "image" configuration block in `details.json`.');
  } else {
    const declaredFile = String(imageCfg.filename ?? '').trim();
    if (declaredFile !== TICKET_IMAGE_FILENAME) {
      errors.push(`"image.filename" must be "${TICKET_IMAGE_FILENAME}".`);
    }
    const fmt = String(imageCfg.format ?? '').trim().toLowerCase();
    if (fmt !== 'png') {
      errors.push('"image.format" must be "png".');
    }

    const cfgW = imageCfg.width;
    const cfgH = imageCfg.height;
    if (!Number.isInteger(cfgW) || cfgW < 1 || cfgW > 10000 || !Number.isInteger(cfgH) || cfgH < 1 || cfgH > 10000) {
      errors.push('"image.width" and "image.height" must be integers between 1 and 10000.');
    } else if (realWidth !== null && realHeight !== null && (cfgW !== realWidth || cfgH !== realHeight)) {
      errors.push(
        `Configured dimensions (${cfgW}x${cfgH}) do not match actual PNG dimensions (${realWidth}x${realHeight}).`
      );
    }

    const coord = imageCfg.coordinateSystem;
    if (
      !isPlainObject(coord) ||
      coord.unit !== 'percent' ||
      coord.origin !== 'top-left' ||
      !Array.isArray(coord.range) ||
      coord.range[0] !== 0 ||
      coord.range[1] !== 100
    ) {
      errors.push('"image.coordinateSystem" must specify unit="percent", origin="top-left", range=[0, 100].');
    }

    if (!isPlainObject(imageCfg.preservation) || imageCfg.preservation.preserveOriginalArtwork !== true) {
      errors.push('"image.preservation.preserveOriginalArtwork" must be explicitly enabled (`true`).');
    }
  }

  const eventConfig = validateAndNormalizeEventConfig(parsed.event, errors);

  let avatars = [];
  if (parsed.avatar === undefined || parsed.avatar === null) {
    errors.push('Missing required "avatar" configuration.');
  } else {
    const rawAvatars = Array.isArray(parsed.avatar) ? parsed.avatar : [parsed.avatar];
    if (rawAvatars.length === 0 || rawAvatars.length > 5) {
      errors.push('"avatar" must contain 1 to 5 placements.');
    } else {
      avatars = rawAvatars.map((av, i) => validateAvatarPlacement(av, `avatar[${i}]`, errors)).filter(Boolean);
    }
  }

  let placeholderCleanup = {
    enabled: false,
    method: 'none',
    failIfUnidentified: false,
  };
  if (parsed.placeholderCleanup !== undefined) {
    if (!isPlainObject(parsed.placeholderCleanup)) {
      errors.push('"placeholderCleanup" must be an object.');
    } else {
      const enabled = parsed.placeholderCleanup.enabled === true;
      const method = enabled
        ? String(parsed.placeholderCleanup.method ?? 'background-aware-local-cleanup').trim()
        : String(parsed.placeholderCleanup.method ?? 'none').trim();
      if (enabled && !allowLegacyCleanup) {
        errors.push(
          '"placeholderCleanup.enabled" must be false for clean two-file blueprints; clean placeholders directly in `ticket_blueprint.png` so no destructive runtime pixel patches run.'
        );
      } else if (enabled && method !== 'background-aware-local-cleanup') {
        errors.push('"placeholderCleanup.method" must be "background-aware-local-cleanup".');
      } else if (!enabled && method !== 'none' && method !== '' && method !== 'background-aware-local-cleanup') {
        errors.push('"placeholderCleanup.method" must be "none" when disabled.');
      }
      placeholderCleanup = {
        enabled,
        method: enabled ? method : 'none',
        failIfUnidentified: parsed.placeholderCleanup.failIfUnidentified !== false,
      };
    }
  }

  const bakedElements = [];
  const dynamicElements = [];
  const seenIds = new Set();

  if (!Array.isArray(parsed.textElements) || parsed.textElements.length === 0) {
    errors.push('Missing required non-empty "textElements" inventory declaring every visible text element.');
  } else if (parsed.textElements.length > MAX_TEXT_ELEMENTS) {
    errors.push(`"textElements" exceeds maximum ${MAX_TEXT_ELEMENTS} entries.`);
  } else {
    for (let i = 0; i < parsed.textElements.length; i++) {
      const rawEl = parsed.textElements[i];
      const ctx = `textElements[${i}]`;
      if (!isPlainObject(rawEl)) {
        errors.push(`"${ctx}" must be an object.`);
        continue;
      }

      const elId = typeof rawEl.id === 'string' ? rawEl.id.trim() : '';
      if (!ELEMENT_ID_RE.test(elId)) {
        errors.push(`"${ctx}.id" must match [a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}.`);
        continue;
      }
      if (seenIds.has(elId)) {
        errors.push(`Duplicate text element id "${elId}".`);
        continue;
      }
      seenIds.add(elId);

      const label = typeof rawEl.label === 'string' ? sanitizeCleanString(rawEl.label, 160) : '';
      if (!label) {
        errors.push(`"${ctx}.label" must describe the text element.`);
      }

      const classification = typeof rawEl.classification === 'string' ? rawEl.classification.trim() : '';
      if (!VALID_CLASSIFICATIONS.has(classification)) {
        errors.push(
          `"${ctx}.classification" ("${classification}") must be one of: BAKED, EVENT_DYNAMIC, USER_DYNAMIC, MANUAL_DYNAMIC.`
        );
        continue;
      }

      if (classification === 'BAKED') {
        const box = extractBox(rawEl, `${ctx}(${elId})`, errors);
        bakedElements.push({
          id: elId,
          label,
          classification: 'BAKED',
          box,
        });
        continue;
      }

      let source = null;
      let manualText = null;
      if (classification === 'USER_DYNAMIC') {
        source = typeof rawEl.source === 'string' ? rawEl.source.trim() : '';
        if (!USER_DYNAMIC_SOURCES.has(source)) {
          errors.push(`"${ctx}.source" ("${source}") is not a supported USER_DYNAMIC source.`);
        }
      } else if (classification === 'EVENT_DYNAMIC') {
        source = typeof rawEl.source === 'string' ? rawEl.source.trim() : '';
        if (!isSupportedV2EventSource(source)) {
          errors.push(`"${ctx}.source" ("${source}") is not a supported EVENT_DYNAMIC source.`);
        } else if (eventConfig) {
          const configuredVal = resolveEventFieldValue(eventConfig, source);
          if (!configuredVal || configuredVal.length === 0) {
            errors.push(`"${ctx}" requires non-empty "${source}" configured in \`details.json\` \`event\`.`);
          }
        }
      } else if (classification === 'MANUAL_DYNAMIC') {
        const rawManual = rawEl.text ?? rawEl.value;
        manualText = typeof rawManual === 'string' ? sanitizeCleanString(rawManual, 256) : '';
        if (!manualText) {
          errors.push(`"${ctx}" (MANUAL_DYNAMIC) requires explicit configured "text".`);
        }
      }

      const placementDefaults = {
        fontFamily: rawEl.fontFamily,
        fontSizePct: rawEl.fontSizePct,
        fontSize: rawEl.fontSize,
        fontWeight: rawEl.fontWeight,
        letterSpacing: rawEl.letterSpacing,
        color: rawEl.color,
        align: rawEl.align,
        baseline: rawEl.baseline,
        rotateDeg: rawEl.rotateDeg,
        fitText: rawEl.fitText,
        prefix: rawEl.prefix,
        suffix: rawEl.suffix,
        padLength: rawEl.padLength,
        uppercase: rawEl.uppercase,
        dateFormat: rawEl.dateFormat,
        placeholderText: rawEl.placeholderText,
      };

      const rawPlacements = rawEl.placements !== undefined ? rawEl.placements : [rawEl];
      if (
        !Array.isArray(rawPlacements) ||
        rawPlacements.length === 0 ||
        rawPlacements.length > MAX_PLACEMENTS_PER_ELEMENT
      ) {
        errors.push(`"${ctx}.placements" must contain 1 to ${MAX_PLACEMENTS_PER_ELEMENT} entries.`);
        continue;
      }

      const validatedPlacements = rawPlacements
        .map((p, pIdx) => validateDynamicPlacement(p, placementDefaults, `${ctx}(${elId})[${pIdx}]`, errors))
        .filter(Boolean);

      if (!allowLegacyCleanup && validatedPlacements.some((p) => Boolean(p.placeholderText))) {
        errors.push(
          `Dynamic element "${elId}" defines "placeholderText" inside a clean two-file blueprint. Clean placeholders out of \`ticket_blueprint.png\` and omit "placeholderText".`
        );
      }

      dynamicElements.push({
        id: elId,
        label,
        classification,
        source,
        text: manualText,
        fallbackValue: '',
        placements: validatedPlacements,
      });
    }
  }

  // Enforce BAKED non-overlap across all avatars and dynamic placements
  for (const baked of bakedElements) {
    if (!baked.box) continue;
    for (let i = 0; i < avatars.length; i++) {
      if (boxesOverlap(avatars[i], baked.box)) {
        errors.push(`Avatar placement [${i}] overlaps BAKED static artwork element "${baked.id}".`);
      }
    }
    for (const dyn of dynamicElements) {
      for (let pIdx = 0; pIdx < dyn.placements.length; pIdx++) {
        if (boxesOverlap(dyn.placements[pIdx], baked.box)) {
          errors.push(
            `Dynamic element "${dyn.id}" placement [${pIdx}] overlaps BAKED static artwork element "${baked.id}".`
          );
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  if (verifyCleanAreas && !allowLegacyCleanup) {
    await verifyCleanDynamicAreas(imageBuffer, dynamicElements, errors);
    if (errors.length > 0) {
      return { ok: false, errors };
    }
  }

  const imageSha256 = crypto.createHash('sha256').update(imageBuffer).digest('hex');
  const detailsSha256 = crypto.createHash('sha256').update(detailsJson, 'utf8').digest('hex');

  return {
    ok: true,
    imageBuffer,
    detailsJson,
    imageSha256,
    detailsSha256,
    blueprint: Object.freeze({
      id: 'active-ticket-blueprint',
      schemaVersion: 2,
      imageFilename,
      imagePath,
      dimensions: Object.freeze({ width: realWidth, height: realHeight }),
      event: eventConfig,
      avatar: avatars,
      bakedElements,
      dynamicElements,
      placeholderCleanup,
    }),
  };
}

/**
 * Validates an immutable SQLite snapshot record in memory, checking SHA-256 digests and schema integrity.
 */
export async function validateBlueprintSnapshot(snapshot) {
  if (!snapshot || !Buffer.isBuffer(snapshot.imagePng) || typeof snapshot.detailsJson !== 'string') {
    return { ok: false, errors: ['Ticket blueprint snapshot is missing or incomplete.'] };
  }

  const actualImgSha = crypto.createHash('sha256').update(snapshot.imagePng).digest('hex');
  const actualDetailsSha = crypto.createHash('sha256').update(snapshot.detailsJson, 'utf8').digest('hex');
  if (snapshot.imageSha256 && snapshot.imageSha256 !== actualImgSha) {
    return { ok: false, errors: ['Ticket blueprint snapshot PNG integrity check (SHA-256) failed.'] };
  }
  if (snapshot.detailsSha256 && snapshot.detailsSha256 !== actualDetailsSha) {
    return { ok: false, errors: ['Ticket blueprint snapshot JSON integrity check (SHA-256) failed.'] };
  }

  return validateDetailsAndImageBuffer({
    imageBuffer: snapshot.imagePng,
    detailsJson: snapshot.detailsJson,
    imageFilename: TICKET_IMAGE_FILENAME,
    allowLegacyCleanup: true,
    verifyCleanAreas: false,
  });
}

/**
 * Legacy read-only parser preserved strictly for pre-migration historical lotteries lacking a snapshot row.
 * Never used for new lotteries or fallback substitution.
 */
async function loadLegacyBlueprintDirectory(dirRealPath, requestedId) {
  const errors = [];
  const jsonRealPath = resolveContainedRealPath(dirRealPath, path.join(dirRealPath, 'blueprint.json'));
  if (!jsonRealPath || !fs.statSync(jsonRealPath).isFile()) {
    return { ok: false, blueprintId: requestedId, errors: [`Missing legacy "blueprint.json" for "${requestedId}".`] };
  }
  const rawJson = fs.readFileSync(jsonRealPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, blueprintId: requestedId, errors: [`Invalid legacy JSON: ${err.message}`] };
  }
  if (!isPlainObject(parsed) || hasForbiddenKeys(parsed)) {
    return { ok: false, blueprintId: requestedId, errors: ['Legacy blueprint JSON rejected by security checks.'] };
  }

  const isSchemaV1 = parsed.schemaVersion === 1 || isPlainObject(parsed.dynamicFields);
  const imageFilename = String(parsed.imageFilename ?? parsed.image ?? '').trim();
  if (!SAFE_BASENAME_RE.test(imageFilename) || !imageFilename.toLowerCase().endsWith('.png')) {
    return { ok: false, blueprintId: requestedId, errors: ['Invalid legacy image filename.'] };
  }
  const imageRealPath = resolveContainedRealPath(dirRealPath, path.join(dirRealPath, imageFilename));
  if (!imageRealPath || !fs.statSync(imageRealPath).isFile()) {
    return { ok: false, blueprintId: requestedId, errors: [`Missing legacy artwork "${imageFilename}".`] };
  }

  const imageBuffer = fs.readFileSync(imageRealPath);
  const meta = await sharp(imageBuffer, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
  const realWidth = meta.width;
  const realHeight = meta.height;

  const scaleFactor = isSchemaV1 && parsed.coordinateSystem?.range === '0..1' ? 100 : 1;
  const avatars = [];
  const dynamicElements = [];
  const bakedElements = [];

  if (isSchemaV1 && isPlainObject(parsed.dynamicFields)) {
    for (const [key, rawField] of Object.entries(parsed.dynamicFields)) {
      if (!isPlainObject(rawField)) continue;
      const src = String(rawField.source ?? '').trim();
      if (key === 'userAvatar' || key === 'avatar' || src === 'discord.userAvatar') {
        const av = validateAvatarPlacement(rawField, `dynamicFields.${key}`, errors, { scaleFactor });
        if (av) avatars.push(av);
        continue;
      }
      const cls = LEGACY_EVENT_DYNAMIC_SOURCES.has(src)
        ? 'EVENT_DYNAMIC'
        : LEGACY_USER_DYNAMIC_SOURCES.has(src)
          ? 'USER_DYNAMIC'
          : null;
      if (!cls) continue;
      const isHostBox = src === 'event.hostName' && !parsed.staticText?.some((s) => /hosted by/i.test(String(s.value)));
      const p = validateDynamicPlacement(
        rawField,
        isHostBox && !rawField.prefix ? { prefix: 'HOSTED BY: ' } : {},
        `dynamicFields.${key}`,
        errors,
        { scaleFactor }
      );
      if (p) {
        dynamicElements.push({
          id: key,
          label: key,
          classification: cls,
          source: src,
          text: null,
          fallbackValue: '',
          placements: [p],
        });
      }
    }
  } else {
    const rawAvatars = Array.isArray(parsed.avatar) ? parsed.avatar : parsed.avatar ? [parsed.avatar] : [];
    for (let i = 0; i < rawAvatars.length; i++) {
      const av = validateAvatarPlacement(rawAvatars[i], `avatar[${i}]`, errors);
      if (av) avatars.push(av);
    }
    for (const rawEl of parsed.textElements ?? []) {
      if (!isPlainObject(rawEl)) continue;
      if (rawEl.classification === 'BAKED') {
        bakedElements.push({ id: String(rawEl.id ?? 'baked'), label: String(rawEl.label ?? ''), classification: 'BAKED', box: extractBox(rawEl, 'baked', errors) });
        continue;
      }
      const rawPlacements = rawEl.placements ?? [rawEl];
      const placements = rawPlacements.map((p, idx) => validateDynamicPlacement(p, rawEl, `${rawEl.id}[${idx}]`, errors)).filter(Boolean);
      dynamicElements.push({
        id: String(rawEl.id ?? 'el'),
        label: String(rawEl.label ?? ''),
        classification: rawEl.classification,
        source: rawEl.source ?? null,
        text: rawEl.text ?? null,
        fallbackValue: rawEl.fallbackValue ?? '',
        placements,
      });
    }
  }

  if (errors.length > 0 || avatars.length === 0) {
    return { ok: false, blueprintId: requestedId, errors: errors.length ? errors : ['Legacy blueprint incomplete.'] };
  }

  return {
    ok: true,
    imageBuffer,
    blueprint: Object.freeze({
      id: requestedId,
      schemaVersion: isSchemaV1 ? 1 : 0,
      imageFilename,
      imagePath: imageRealPath,
      dimensions: Object.freeze({ width: realWidth, height: realHeight }),
      event: null,
      avatar: avatars,
      bakedElements,
      dynamicElements,
      placeholderCleanup: parsed.placeholderCleanup
        ? {
            enabled: true,
            method: String(parsed.placeholderCleanup.method ?? 'background-aware-local-cleanup'),
            failIfUnidentified: false,
          }
        : { enabled: false, method: 'none', failIfUnidentified: false },
    }),
  };
}

/**
 * Single-blueprint loader reading ONLY:
 * - `assets/ticket-blueprint/ticket_blueprint.png`
 * - `assets/ticket-blueprint/details.json`
 * Preserves optional legacy read-only loading strictly when resolving pre-migration lotteries lacking DB snapshots.
 */
export function createTicketBlueprintLoader({
  blueprintDir = DEFAULT_TICKET_BLUEPRINT_DIR,
  legacyBlueprintsRoot = DEFAULT_LEGACY_BLUEPRINTS_ROOT,
} = {}) {
  const resolvedDir = path.resolve(blueprintDir);
  const resolvedLegacyRoot = legacyBlueprintsRoot ? path.resolve(legacyBlueprintsRoot) : null;

  async function loadAndValidate() {
    if (!fs.existsSync(resolvedDir)) {
      return {
        ok: false,
        errors: [
          `Blueprint folder \`assets/ticket-blueprint/\` does not exist. Add \`${TICKET_IMAGE_FILENAME}\` and \`${TICKET_DETAILS_FILENAME}\`.`,
        ],
      };
    }

    const dirStat = fs.lstatSync(resolvedDir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
      return {
        ok: false,
        errors: ['`assets/ticket-blueprint/` must be a real directory (not a symlink or file).'],
      };
    }
    const dirRealPath = fs.realpathSync(resolvedDir);

    const detailsCandidate = path.join(dirRealPath, TICKET_DETAILS_FILENAME);
    const detailsRealPath = resolveContainedRealPath(dirRealPath, detailsCandidate);
    if (!detailsRealPath || !fs.lstatSync(detailsRealPath).isFile() || fs.lstatSync(detailsRealPath).isSymbolicLink()) {
      return {
        ok: false,
        errors: [`Missing required configuration file \`assets/ticket-blueprint/${TICKET_DETAILS_FILENAME}\`.`],
      };
    }

    const detailsStat = fs.statSync(detailsRealPath);
    if (detailsStat.size > MAX_JSON_BYTES) {
      return {
        ok: false,
        errors: [`"${TICKET_DETAILS_FILENAME}" exceeds ${MAX_JSON_BYTES} byte limit.`],
      };
    }

    const imageCandidate = path.join(dirRealPath, TICKET_IMAGE_FILENAME);
    const imageRealPath = resolveContainedRealPath(dirRealPath, imageCandidate);
    if (!imageRealPath || !fs.lstatSync(imageRealPath).isFile() || fs.lstatSync(imageRealPath).isSymbolicLink()) {
      return {
        ok: false,
        errors: [`Missing required master image \`assets/ticket-blueprint/${TICKET_IMAGE_FILENAME}\`.`],
      };
    }

    const imageStat = fs.statSync(imageRealPath);
    if (imageStat.size > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        errors: [`"${TICKET_IMAGE_FILENAME}" exceeds ${MAX_IMAGE_BYTES} bytes.`],
      };
    }

    const detailsJson = fs.readFileSync(detailsRealPath, 'utf8');
    const imageBuffer = fs.readFileSync(imageRealPath);

    return validateDetailsAndImageBuffer({
      imageBuffer,
      detailsJson,
      imageFilename: TICKET_IMAGE_FILENAME,
      imagePath: imageRealPath,
    });
  }

  async function validateLegacyBlueprint(rawBlueprintId) {
    const bpId = String(rawBlueprintId ?? '').trim();
    if (!resolvedLegacyRoot || !BLUEPRINT_ID_RE.test(bpId) || !fs.existsSync(resolvedLegacyRoot)) {
      return {
        ok: false,
        errors: [`Legacy blueprint "${bpId}" for this historical lottery is no longer available on disk.`],
      };
    }
    const rootStat = fs.lstatSync(resolvedLegacyRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      return { ok: false, errors: ['Legacy blueprint directory is invalid.'] };
    }
    const rootReal = fs.realpathSync(resolvedLegacyRoot);

    const directDir = resolveContainedRealPath(rootReal, path.join(rootReal, bpId));
    if (directDir && fs.statSync(directDir).isDirectory()) {
      return loadLegacyBlueprintDirectory(directDir, bpId);
    }

    for (const entry of fs.readdirSync(rootReal, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const subDir = resolveContainedRealPath(rootReal, path.join(rootReal, entry.name));
      if (!subDir) continue;
      const jsonPath = resolveContainedRealPath(subDir, path.join(subDir, 'blueprint.json'));
      if (!jsonPath) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        if (String(parsed.blueprintId ?? parsed.id ?? '').trim() === bpId) {
          return loadLegacyBlueprintDirectory(subDir, bpId);
        }
      } catch {
        // Ignore broken legacy directories unrelated to requested ID
      }
    }

    return {
      ok: false,
      errors: [`Recorded legacy blueprint "${bpId}" was not found and will NOT fall back to the new global ticket.`],
    };
  }

  return Object.freeze({
    blueprintDir: resolvedDir,
    legacyBlueprintsRoot: resolvedLegacyRoot,
    loadAndValidate,
    validateSnapshot: validateBlueprintSnapshot,
    validateLegacyBlueprint,
  });
}

// Re-export under previous factory name alias for minimal churn if referenced in utilities
export const createBlueprintRegistry = createTicketBlueprintLoader;
