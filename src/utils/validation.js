export const SNOWFLAKE_RE = /^\d{17,20}$/;

/**
 * Validates that an identifier is a Discord Snowflake (17-20 digits) before SQL/API use.
 * ASVS V2.2: strict canonical boundary validation against SQLi and type confusion.
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
export function assertSnowflake(value, fieldName) {
  const normalized = String(value ?? '');
  if (!SNOWFLAKE_RE.test(normalized)) {
    throw new Error(`Invalid Snowflake identifier for ${fieldName}`);
  }
  return normalized;
}

/**
 * Parses and clamps an integer within [min, max], returning fallback when invalid.
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
export function clampInt(value, min, max, fallback) {
  const num = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}
