import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_BLUEPRINTS_ROOT = path.join(PROJECT_ROOT, 'assets', 'ticket-blueprints');

export const BLUEPRINT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_BASENAME_RE = /^[A-Za-z0-9._-]{1,128}$/;
const ALLOWED_IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const FONT_FAMILY_RE = /^[A-Za-z0-9 _,-]{1,64}$/;
const FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00)$/;
const FIELD_KEY_RE = /^[A-Za-z0-9_-]{1,32}$/;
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
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_JSON_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_PLACEMENTS_PER_FIELD = 10;
const MAX_ADDITIONAL_FIELDS = 20;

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

function normalizePlacementArray(raw, fieldLabel, errors, maxCount = MAX_PLACEMENTS_PER_FIELD) {
  if (raw === undefined || raw === null) {
    errors.push(`Missing required field "${fieldLabel}".`);
    return [];
  }
  const list = Array.isArray(raw) ? raw : [raw];
  if (list.length === 0) {
    errors.push(`Field "${fieldLabel}" must have at least 1 placement.`);
    return [];
  }
  if (list.length > maxCount) {
    errors.push(`Field "${fieldLabel}" exceeds maximum ${maxCount} placements.`);
    return [];
  }
  for (let i = 0; i < list.length; i++) {
    if (!isPlainObject(list[i])) {
      errors.push(`Placement "${fieldLabel}[${i}]" must be an object.`);
    }
  }
  return list;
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

function validateTextPlacement(raw, label, errors) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const x = checkPct(raw.x, `${label}.x`, errors);
  const y = checkPct(raw.y, `${label}.y`, errors);

  const fontFamily = typeof raw.fontFamily === 'string' ? raw.fontFamily.trim() : '';
  if (!FONT_FAMILY_RE.test(fontFamily)) {
    errors.push(`"${label}.fontFamily" must match allowed font name characters.`);
  }

  const hasPct = raw.fontSizePct !== undefined;
  const hasPx = raw.fontSize !== undefined;
  if (!hasPct && !hasPx) {
    errors.push(`"${label}" must specify "fontSizePct" (preferred) or "fontSize".`);
  }
  let fontSizePct = null;
  let fontSizePx = null;
  if (hasPct) {
    if (typeof raw.fontSizePct !== 'number' || !Number.isFinite(raw.fontSizePct) || raw.fontSizePct < 0.5 || raw.fontSizePct > 40) {
      errors.push(`"${label}.fontSizePct" must be between 0.5 and 40.`);
    } else {
      fontSizePct = raw.fontSizePct;
    }
  }
  if (hasPx) {
    if (typeof raw.fontSize !== 'number' || !Number.isFinite(raw.fontSize) || raw.fontSize < 6 || raw.fontSize > 400) {
      errors.push(`"${label}.fontSize" must be between 6 and 400 px.`);
    } else {
      fontSizePx = raw.fontSize;
    }
  }

  const color = typeof raw.color === 'string' ? raw.color.trim() : '';
  if (!HEX_COLOR_RE.test(color)) {
    errors.push(`"${label}.color" must be a hex color (#RRGGBB or #RRGGBBAA).`);
  }

  const align = typeof raw.align === 'string' ? raw.align.trim().toLowerCase() : '';
  if (!VALID_ALIGNS.has(align)) {
    errors.push(`"${label}.align" must be one of: left, center, right.`);
  }

  const baseline = raw.baseline !== undefined ? String(raw.baseline).trim().toLowerCase() : 'middle';
  if (!VALID_BASELINES.has(baseline)) {
    errors.push(`"${label}.baseline" must be one of: top, middle, bottom.`);
  }

  const fontWeight = raw.fontWeight !== undefined ? String(raw.fontWeight).trim().toLowerCase() : 'bold';
  if (!FONT_WEIGHT_RE.test(fontWeight)) {
    errors.push(`"${label}.fontWeight" must be normal, bold, or 100..900.`);
  }

  let letterSpacing = 0;
  if (raw.letterSpacing !== undefined) {
    if (typeof raw.letterSpacing !== 'number' || !Number.isFinite(raw.letterSpacing) || raw.letterSpacing < -10 || raw.letterSpacing > 50) {
      errors.push(`"${label}.letterSpacing" must be between -10 and 50.`);
    } else {
      letterSpacing = raw.letterSpacing;
    }
  }

  let rotateDeg = 0;
  if (raw.rotateDeg !== undefined) {
    if (typeof raw.rotateDeg !== 'number' || !Number.isFinite(raw.rotateDeg) || raw.rotateDeg < -45 || raw.rotateDeg > 45) {
      errors.push(`"${label}.rotateDeg" must be between -45 and 45 degrees.`);
    } else {
      rotateDeg = raw.rotateDeg;
    }
  }

  let maxWidthPct = null;
  if (raw.maxWidthPct !== undefined) {
    maxWidthPct = checkPct(raw.maxWidthPct, `${label}.maxWidthPct`, errors, { min: 0, max: 100, exclusiveMin: true });
    if (x !== null && maxWidthPct !== null && VALID_ALIGNS.has(align)) {
      if (align === 'left' && x + maxWidthPct > 100.01) {
        errors.push(`"${label}" left-aligned box exceeds 100% right boundary.`);
      } else if (align === 'center' && (x - maxWidthPct / 2 < -0.01 || x + maxWidthPct / 2 > 100.01)) {
        errors.push(`"${label}" center-aligned box exceeds 0..100% horizontal boundaries.`);
      } else if (align === 'right' && x - maxWidthPct < -0.01) {
        errors.push(`"${label}" right-aligned box exceeds 0% left boundary.`);
      }
    }
  }

  let padLength = 0;
  if (raw.padLength !== undefined) {
    if (!Number.isInteger(raw.padLength) || raw.padLength < 0 || raw.padLength > 10) {
      errors.push(`"${label}.padLength" must be an integer between 0 and 10.`);
    } else {
      padLength = raw.padLength;
    }
  }

  const dateFormat = raw.dateFormat !== undefined ? String(raw.dateFormat).trim() : 'ist_datetime';
  if (!VALID_DATE_FORMATS.has(dateFormat)) {
    errors.push(`"${label}.dateFormat" must be ist_datetime, ist_date_upper, or ist_date_short.`);
  }

  const prefix = raw.prefix !== undefined ? String(raw.prefix).slice(0, 24) : '';
  const suffix = raw.suffix !== undefined ? String(raw.suffix).slice(0, 24) : '';
  const uppercase = Boolean(raw.uppercase);

  return {
    x,
    y,
    fontFamily,
    fontSizePct,
    fontSizePx,
    fontWeight,
    letterSpacing,
    color,
    align,
    baseline,
    maxWidthPct,
    rotateDeg,
    prefix,
    suffix,
    padLength,
    uppercase,
    dateFormat,
  };
}

function validateAvatarPlacement(raw, label, errors) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const x = checkPct(raw.x, `${label}.x`, errors);
  const y = checkPct(raw.y, `${label}.y`, errors);
  const width = checkPct(raw.width, `${label}.width`, errors, { min: 0, max: 100, exclusiveMin: true });
  const height = checkPct(raw.height, `${label}.height`, errors, { min: 0, max: 100, exclusiveMin: true });

  if (x !== null && width !== null && x + width > 100.01) {
    errors.push(`"${label}" x + width (${x + width}%) exceeds 100% image boundary.`);
  }
  if (y !== null && height !== null && y + height > 100.01) {
    errors.push(`"${label}" y + height (${y + height}%) exceeds 100% image boundary.`);
  }

  const shape = typeof raw.shape === 'string' ? raw.shape.trim().toLowerCase() : '';
  if (!VALID_AVATAR_SHAPES.has(shape)) {
    errors.push(`"${label}.shape" must be one of: circle, square, rounded.`);
  }

  let borderRadiusPct = 15;
  if (raw.borderRadiusPct !== undefined) {
    if (typeof raw.borderRadiusPct !== 'number' || !Number.isFinite(raw.borderRadiusPct) || raw.borderRadiusPct < 0 || raw.borderRadiusPct > 50) {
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
    x,
    y,
    width,
    height,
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
 * Discovers, security-checks, and schema-validates ticket blueprints under `blueprintsRoot`.
 * Never falls back silently to another blueprint on missing or invalid configurations.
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
    if (errors.length === 0 || (SAFE_BASENAME_RE.test(imageFilename) && ALLOWED_IMG_EXTS.has(ext))) {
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

    const avatarList = normalizePlacementArray(parsed.avatar, 'avatar', errors, 5);
    const usernameList = normalizePlacementArray(parsed.username, 'username', errors);
    const ticketNumberList = normalizePlacementArray(parsed.ticketNumber, 'ticketNumber', errors);
    const claimDateList = normalizePlacementArray(parsed.claimDate, 'claimDate', errors);

    const avatars = avatarList.map((raw, i) => validateAvatarPlacement(raw, `avatar[${i}]`, errors)).filter(Boolean);
    const usernames = usernameList.map((raw, i) => validateTextPlacement(raw, `username[${i}]`, errors)).filter(Boolean);
    const ticketNumbers = ticketNumberList
      .map((raw, i) => validateTextPlacement(raw, `ticketNumber[${i}]`, errors))
      .filter(Boolean);
    const claimDates = claimDateList
      .map((raw, i) => validateTextPlacement(raw, `claimDate[${i}]`, errors))
      .filter(Boolean);

    const additionalFields = [];
    if (parsed.additionalFields !== undefined) {
      const entries = Array.isArray(parsed.additionalFields)
        ? parsed.additionalFields
        : isPlainObject(parsed.additionalFields)
          ? Object.entries(parsed.additionalFields).map(([key, val]) => ({ key, ...(isPlainObject(val) ? val : {}) }))
          : null;

      if (!entries) {
        errors.push('"additionalFields" must be an array or object map.');
      } else if (entries.length > MAX_ADDITIONAL_FIELDS) {
        errors.push(`"additionalFields" exceeds maximum ${MAX_ADDITIONAL_FIELDS} fields.`);
      } else {
        for (let i = 0; i < entries.length; i++) {
          const item = entries[i];
          const key = typeof item?.key === 'string' ? item.key.trim() : '';
          if (!FIELD_KEY_RE.test(key)) {
            errors.push(`"additionalFields[${i}].key" must match [A-Za-z0-9_-]{1,32}.`);
            continue;
          }
          const rawPlacements = item.placements ?? item;
          const pList = normalizePlacementArray(rawPlacements, `additionalFields.${key}`, errors, 5);
          const validatedPlacements = pList
            .map((p, idx) => validateTextPlacement(p, `additionalFields.${key}[${idx}]`, errors))
            .filter(Boolean);
          additionalFields.push({
            key,
            defaultValue: item.defaultValue !== undefined ? String(item.defaultValue).slice(0, 128) : '',
            placements: validatedPlacements,
          });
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
        username: usernames,
        ticketNumber: ticketNumbers,
        claimDate: claimDates,
        additionalFields,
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
