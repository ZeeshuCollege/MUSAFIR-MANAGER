import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_BLUEPRINTS_ROOT = path.join(PROJECT_ROOT, 'assets', 'ticket-blueprints');

export const BLUEPRINT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ELEMENT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_BASENAME_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ALLOWED_IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const FONT_FAMILY_RE = /^[A-Za-z0-9 _,-]{1,64}$/;
const FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00)$/;
const VALID_ALIGNS = new Set(['left', 'center', 'right']);
const VALID_BASELINES = new Set(['top', 'middle', 'bottom']);
const VALID_DATE_FORMATS = new Set(['ist_datetime', 'ist_date_upper', 'ist_date_short']);
const VALID_AVATAR_SHAPES = new Set(['circle', 'square', 'rounded']);
const VALID_CROP_FITS = new Set(['cover', 'contain']);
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
  'username',
  'displayName',
  'userId',
  'ticketNumber',
  'claimDate',
]);
export const EVENT_DYNAMIC_SOURCES = new Set([
  'eventId',
  'lotteryId',
  'guildName',
  'vcChannel',
  'hostName',
  'blueprintId',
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

function extractBox(raw, label, errors) {
  const src = isPlainObject(raw?.box) ? raw.box : raw;
  const x = checkPct(src?.x, `${label}.x`, errors);
  const y = checkPct(src?.y, `${label}.y`, errors);
  const width = checkPct(src?.width, `${label}.width`, errors, { min: 0, max: 100, exclusiveMin: true });
  const height = checkPct(src?.height, `${label}.height`, errors, { min: 0, max: 100, exclusiveMin: true });

  if (x !== null && width !== null && x + width > 100.01) {
    errors.push(`"${label}" x + width (${x + width}%) exceeds 100% image boundary.`);
  }
  if (y !== null && height !== null && y + height > 100.01) {
    errors.push(`"${label}" y + height (${y + height}%) exceeds 100% image boundary.`);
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

function validateDynamicPlacement(raw, defaults, label, errors) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const merged = { ...defaults, ...raw };
  const box = extractBox(merged, label, errors);

  const fontFamily = typeof merged.fontFamily === 'string' ? merged.fontFamily.trim() : '';
  if (!FONT_FAMILY_RE.test(fontFamily)) {
    errors.push(`"${label}.fontFamily" must match allowed font name characters.`);
  }

  const hasPct = merged.fontSizePct !== undefined;
  const hasPx = merged.fontSize !== undefined;
  if (!hasPct && !hasPx) {
    errors.push(`"${label}" must specify "fontSizePct" (preferred) or "fontSize".`);
  }

  let fontSizePct = null;
  let fontSizePx = null;
  if (hasPct) {
    if (
      typeof merged.fontSizePct !== 'number' ||
      !Number.isFinite(merged.fontSizePct) ||
      merged.fontSizePct < 0.5 ||
      merged.fontSizePct > 40
    ) {
      errors.push(`"${label}.fontSizePct" must be between 0.5 and 40.`);
    } else {
      fontSizePct = merged.fontSizePct;
    }
  }
  if (hasPx) {
    if (
      typeof merged.fontSize !== 'number' ||
      !Number.isFinite(merged.fontSize) ||
      merged.fontSize < 6 ||
      merged.fontSize > 400
    ) {
      errors.push(`"${label}.fontSize" must be between 6 and 400 px.`);
    } else {
      fontSizePx = merged.fontSize;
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

  const baseline = merged.baseline !== undefined ? String(merged.baseline).trim().toLowerCase() : 'middle';
  if (!VALID_BASELINES.has(baseline)) {
    errors.push(`"${label}.baseline" must be one of: top, middle, bottom.`);
  }

  const fontWeight = merged.fontWeight !== undefined ? String(merged.fontWeight).trim().toLowerCase() : '';
  if (!FONT_WEIGHT_RE.test(fontWeight)) {
    errors.push(`"${label}.fontWeight" must be normal, bold, or 100..900.`);
  }

  let letterSpacing = 0;
  if (merged.letterSpacing !== undefined) {
    if (
      typeof merged.letterSpacing !== 'number' ||
      !Number.isFinite(merged.letterSpacing) ||
      merged.letterSpacing < -10 ||
      merged.letterSpacing > 50
    ) {
      errors.push(`"${label}.letterSpacing" must be between -10 and 50.`);
    } else {
      letterSpacing = merged.letterSpacing;
    }
  }

  let rotateDeg = 0;
  if (merged.rotateDeg !== undefined) {
    if (
      typeof merged.rotateDeg !== 'number' ||
      !Number.isFinite(merged.rotateDeg) ||
      merged.rotateDeg < -45 ||
      merged.rotateDeg > 45
    ) {
      errors.push(`"${label}.rotateDeg" must be between -45 and 45 degrees.`);
    } else {
      rotateDeg = merged.rotateDeg;
    }
  }

  let padLength = 0;
  if (merged.padLength !== undefined) {
    if (!Number.isInteger(merged.padLength) || merged.padLength < 0 || merged.padLength > 10) {
      errors.push(`"${label}.padLength" must be an integer between 0 and 10.`);
    } else {
      padLength = merged.padLength;
    }
  }

  const dateFormat = merged.dateFormat !== undefined ? String(merged.dateFormat).trim() : 'ist_datetime';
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
    prefix: merged.prefix !== undefined ? String(merged.prefix).slice(0, 24) : '',
    suffix: merged.suffix !== undefined ? String(merged.suffix).slice(0, 24) : '',
    padLength,
    uppercase: Boolean(merged.uppercase),
    dateFormat,
  };
}

function validateAvatarPlacement(raw, label, errors) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const box = extractBox(raw, label, errors);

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
  const rawFit = raw.cropFit ?? cropObj.fit;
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

  return {
    ...box,
    shape,
    borderRadiusPct,
    crop: {
      fit: cropFit,
      position: cropPosition,
    },
  };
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

/**
 * Discovers, security-checks, and validates per-image ticket blueprints including complete
 * text inventory, BAKED/EVENT_DYNAMIC/USER_DYNAMIC/MANUAL_DYNAMIC classifications,
 * non-overlapping bounding boxes, typography, and avatar geometry.
 */
export function createBlueprintRegistry({ blueprintsRoot = DEFAULT_BLUEPRINTS_ROOT } = {}) {
  const resolvedRoot = path.resolve(blueprintsRoot);

  function getRealRoot() {
    if (!fs.existsSync(resolvedRoot)) return null;
    const stat = fs.lstatSync(resolvedRoot);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    return fs.realpathSync(resolvedRoot);
  }

  async function validateBlueprint(rawId) {
    const blueprintId = String(rawId ?? '').trim();
    const errors = [];

    if (!BLUEPRINT_ID_RE.test(blueprintId)) {
      return {
        ok: false,
        blueprintId,
        errors: ['Invalid blueprint ID. Use 1–64 lowercase letters, digits, hyphens, or underscores.'],
      };
    }

    const rootRealPath = getRealRoot();
    if (!rootRealPath) {
      return {
        ok: false,
        blueprintId,
        errors: ['Blueprints directory does not exist (`assets/ticket-blueprints/`).'],
      };
    }

    const candidateDir = path.join(rootRealPath, blueprintId);
    const dirRealPath = resolveContainedRealPath(rootRealPath, candidateDir);
    if (!dirRealPath || !fs.statSync(dirRealPath).isDirectory()) {
      return {
        ok: false,
        blueprintId,
        errors: [`Blueprint folder "${blueprintId}" was not found inside ticket-blueprints.`],
      };
    }

    const jsonCandidate = path.join(dirRealPath, 'blueprint.json');
    const jsonRealPath = resolveContainedRealPath(dirRealPath, jsonCandidate);
    if (!jsonRealPath || !fs.statSync(jsonRealPath).isFile()) {
      return {
        ok: false,
        blueprintId,
        errors: [`Missing "blueprint.json" inside blueprint "${blueprintId}".`],
      };
    }

    const jsonStat = fs.statSync(jsonRealPath);
    if (jsonStat.size > MAX_JSON_BYTES) {
      return {
        ok: false,
        blueprintId,
        errors: [`"blueprint.json" exceeds ${MAX_JSON_BYTES} byte limit.`],
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(jsonRealPath, 'utf8'));
    } catch (err) {
      return {
        ok: false,
        blueprintId,
        errors: [`Invalid JSON in "blueprint.json": ${err.message}`],
      };
    }

    if (!isPlainObject(parsed) || hasForbiddenKeys(parsed)) {
      return {
        ok: false,
        blueprintId,
        errors: ['"blueprint.json" must be a plain JSON object without forbidden prototype keys.'],
      };
    }

    if (String(parsed.id ?? '').trim() !== blueprintId) {
      errors.push(`Blueprint "id" ("${String(parsed.id ?? '')}") must match folder name "${blueprintId}".`);
    }

    const imageFilename = String(parsed.imageFilename ?? parsed.image ?? '').trim();
    const ext = path.extname(imageFilename).toLowerCase();
    if (!SAFE_BASENAME_RE.test(imageFilename) || !ALLOWED_IMG_EXTS.has(ext)) {
      errors.push('"imageFilename" must be a safe local filename ending in .png, .jpg, .jpeg, or .webp.');
    }

    let imageRealPath = null;
    let realWidth = null;
    let realHeight = null;
    if (SAFE_BASENAME_RE.test(imageFilename) && ALLOWED_IMG_EXTS.has(ext)) {
      imageRealPath = resolveContainedRealPath(dirRealPath, path.join(dirRealPath, imageFilename));
      if (!imageRealPath || !fs.statSync(imageRealPath).isFile()) {
        errors.push(`Missing background image file "${imageFilename}".`);
      } else {
        const imgStat = fs.statSync(imageRealPath);
        if (imgStat.size > MAX_IMAGE_BYTES) {
          errors.push(`Background image exceeds ${MAX_IMAGE_BYTES} bytes.`);
        } else {
          try {
            const meta = await sharp(imageRealPath, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
            if (!meta.width || !meta.height) {
              errors.push('Background image has unreadable pixel dimensions.');
            } else {
              realWidth = meta.width;
              realHeight = meta.height;
            }
          } catch (imgErr) {
            errors.push(`Background image could not be decoded by Sharp: ${imgErr.message}`);
          }
        }
      }
    }

    if (!isPlainObject(parsed.dimensions)) {
      errors.push('Missing required "dimensions" object (`{ width, height }`).');
    } else {
      const cfgW = parsed.dimensions.width;
      const cfgH = parsed.dimensions.height;
      if (!Number.isInteger(cfgW) || cfgW < 1 || cfgW > 10000 || !Number.isInteger(cfgH) || cfgH < 1 || cfgH > 10000) {
        errors.push('"dimensions.width" and "dimensions.height" must be integers between 1 and 10000.');
      } else if (realWidth !== null && realHeight !== null && (cfgW !== realWidth || cfgH !== realHeight)) {
        errors.push(
          `Configured dimensions (${cfgW}x${cfgH}) do not match actual image dimensions (${realWidth}x${realHeight}).`
        );
      }
    }

    // Validate avatar placement(s)
    let avatars = [];
    if (parsed.avatar === undefined || parsed.avatar === null) {
      errors.push('Missing required field "avatar".');
    } else {
      const rawAvatars = Array.isArray(parsed.avatar) ? parsed.avatar : [parsed.avatar];
      if (rawAvatars.length === 0 || rawAvatars.length > 5) {
        errors.push('"avatar" must contain 1 to 5 placements.');
      } else {
        avatars = rawAvatars.map((av, i) => validateAvatarPlacement(av, `avatar[${i}]`, errors)).filter(Boolean);
      }
    }

    // Validate explicit classified textElements inventory
    const rawElements = parsed.textElements;
    const bakedElements = [];
    const dynamicElements = [];
    const seenElementIds = new Set();

    if (!Array.isArray(rawElements) || rawElements.length === 0) {
      errors.push('Missing required non-empty "textElements" inventory declaring every visible text element.');
    } else if (rawElements.length > MAX_TEXT_ELEMENTS) {
      errors.push(`"textElements" exceeds maximum ${MAX_TEXT_ELEMENTS} entries.`);
    } else {
      for (let i = 0; i < rawElements.length; i++) {
        const rawEl = rawElements[i];
        const ctx = `textElements[${i}]`;
        if (!isPlainObject(rawEl)) {
          errors.push(`"${ctx}" must be an object.`);
          continue;
        }

        const elId = typeof rawEl.id === 'string' ? rawEl.id.trim() : '';
        if (!ELEMENT_ID_RE.test(elId)) {
          errors.push(`"${ctx}.id" must match [a-z0-9][a-z0-9_-]{0,63}.`);
          continue;
        }
        if (seenElementIds.has(elId)) {
          errors.push(`Duplicate text element id "${elId}".`);
          continue;
        }
        seenElementIds.add(elId);

        const label = typeof rawEl.label === 'string' ? rawEl.label.trim().slice(0, 160) : '';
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

        // Dynamic classifications (EVENT_DYNAMIC, USER_DYNAMIC, MANUAL_DYNAMIC)
        let source = null;
        let manualText = null;
        if (classification === 'USER_DYNAMIC') {
          source = typeof rawEl.source === 'string' ? rawEl.source.trim() : '';
          if (!USER_DYNAMIC_SOURCES.has(source)) {
            errors.push(
              `"${ctx}.source" for USER_DYNAMIC must be one of: ${[...USER_DYNAMIC_SOURCES].join(', ')}.`
            );
          }
        } else if (classification === 'EVENT_DYNAMIC') {
          source = typeof rawEl.source === 'string' ? rawEl.source.trim() : '';
          if (!EVENT_DYNAMIC_SOURCES.has(source)) {
            errors.push(
              `"${ctx}.source" for EVENT_DYNAMIC must be one of: ${[...EVENT_DYNAMIC_SOURCES].join(', ')}.`
            );
          }
        } else if (classification === 'MANUAL_DYNAMIC') {
          const rawManual = rawEl.text ?? rawEl.value;
          manualText = typeof rawManual === 'string' ? rawManual.trim() : '';
          if (!manualText || manualText.length > 128) {
            errors.push(`"${ctx}" (MANUAL_DYNAMIC) requires explicit admin-configured "text" (1..128 chars).`);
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
          prefix: rawEl.prefix,
          suffix: rawEl.suffix,
          padLength: rawEl.padLength,
          uppercase: rawEl.uppercase,
          dateFormat: rawEl.dateFormat,
        };

        const rawPlacements = rawEl.placements !== undefined ? rawEl.placements : [rawEl];
        if (!Array.isArray(rawPlacements) || rawPlacements.length === 0 || rawPlacements.length > MAX_PLACEMENTS_PER_ELEMENT) {
          errors.push(`"${ctx}.placements" must contain 1 to ${MAX_PLACEMENTS_PER_ELEMENT} entries.`);
          continue;
        }

        const validatedPlacements = rawPlacements
          .map((p, pIdx) => validateDynamicPlacement(p, placementDefaults, `${ctx}(${elId})[${pIdx}]`, errors))
          .filter(Boolean);

        dynamicElements.push({
          id: elId,
          label,
          classification,
          source,
          text: manualText,
          fallbackValue: rawEl.fallbackValue !== undefined ? String(rawEl.fallbackValue).slice(0, 128) : '',
          placements: validatedPlacements,
        });
      }
    }

    // Strict non-overlap verification: dynamic overlays & avatars MUST NEVER intersect BAKED artwork
    for (const baked of bakedElements) {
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
      return { ok: false, blueprintId, errors };
    }

    return {
      ok: true,
      blueprint: Object.freeze({
        id: blueprintId,
        dirPath: dirRealPath,
        imageFilename,
        imagePath: imageRealPath,
        dimensions: Object.freeze({ width: realWidth, height: realHeight }),
        avatar: avatars,
        bakedElements,
        dynamicElements,
      }),
    };
  }

  async function listBlueprints() {
    const rootRealPath = getRealRoot();
    if (!rootRealPath) return [];
    const entries = fs.readdirSync(rootRealPath, { withFileTypes: true });
    const results = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.')) continue;
      results.push(await validateBlueprint(entry.name));
    }
    return results.sort((a, b) => {
      const idA = a.ok ? a.blueprint.id : a.blueprintId;
      const idB = b.ok ? b.blueprint.id : b.blueprintId;
      return idA.localeCompare(idB);
    });
  }

  return Object.freeze({
    blueprintsRoot: resolvedRoot,
    validateBlueprint,
    listBlueprints,
  });
}
