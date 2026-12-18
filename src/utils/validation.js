import crypto from 'node:crypto';
import { sanitizeSecretText } from './logger.js';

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

const DISCORD_CDN_URL_RE = /^https:\/\/cdn\.discordapp\.com\/[A-Za-z0-9/_.-]+(?:\?[A-Za-z0-9_=&-]+)?$/;

/**
 * Allows only official Discord CDN HTTPS image URLs to prevent SSRF or spoofed links in embeds.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function sanitizeDiscordCdnUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return null;
  return DISCORD_CDN_URL_RE.test(trimmed) ? trimmed : null;
}

/**
 * Sanitizes secrets and control chars for safe plain text and SVG rendering.
 * @param {unknown} value
 * @param {number} [maxLen=256]
 * @returns {string}
 */
export function cleanTextLine(value, maxLen = 256) {
  return sanitizeSecretText(String(value ?? ''))
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Computes lowercase SHA-256 hex digest for buffers or UTF-8 strings.
 * @param {Buffer | Uint8Array | string} data
 * @param {BufferEncoding} [encoding]
 * @returns {string}
 */
export function sha256Hex(data, encoding) {
  return encoding ? crypto.createHash('sha256').update(data, encoding).digest('hex') : crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Inserts into a bounded Map evicting oldest entries once maxSize is reached.
 * @template K, V
 * @param {Map<K, V>} cache
 * @param {K} key
 * @param {V} value
 * @param {number} maxSize
 */
export function boundedCacheSet(cache, key, value, maxSize) {
  if (cache.has(key)) cache.delete(key);
  while (cache.size >= maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(key, value);
}
