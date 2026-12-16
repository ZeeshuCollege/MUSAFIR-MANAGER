import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_DB_PATH = path.join(PROJECT_ROOT, 'data', 'musafir.sqlite');
const DEFAULT_LOG_FILE = path.join(PROJECT_ROOT, 'logs', 'bot.log');
const SNOWFLAKE_RE = /^\d{17,20}$/;
// Discord bot token structure: base64url.base64url.hmac-segment (no whitespace)
const DISCORD_TOKEN_RE = /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/;
const LOG_LEVELS = new Set(['error', 'warn', 'info', 'debug']);

function resolvePathUnderRoot(rawPath, defaultPath, envName, { allowMemory = false } = {}) {
  const candidate = stripOuterQuotes(rawPath);
  if (!candidate) return defaultPath;
  if (allowMemory && candidate === ':memory:') return ':memory:';
  // ASVS V5.3 / CWE-22: constrain configurable file paths inside workspace project root
  const resolved = path.resolve(PROJECT_ROOT, candidate);
  if (resolved !== PROJECT_ROOT && !resolved.startsWith(PROJECT_ROOT + path.sep)) {
    throw new Error(`Invalid ${envName}: must stay within workspace directory`);
  }
  return resolved;
}

function stripOuterQuotes(raw) {
  const trimmed = String(raw ?? '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Parses and validates comma-separated Discord Snowflake IDs.
 * ASVS V2.2 / V12.1: strict canonicalization and format allowlist.
 * @param {string | undefined} rawGodIds
 * @returns {Set<string>}
 */
function parseGodIds(rawGodIds) {
  if (!rawGodIds || String(rawGodIds).trim() === '') {
    return new Set();
  }
  const ids = new Set();
  for (const part of String(rawGodIds).split(',')) {
    const id = stripOuterQuotes(part);
    if (!id) continue;
    if (!SNOWFLAKE_RE.test(id)) {
      throw new Error('Invalid Snowflake ID in GOD_IDS configuration');
    }
    ids.add(id);
  }
  return ids;
}

/**
 * Loads .env into process.env silently and returns a validated frozen config.
 * @param {Record<string, string | undefined>} [env]
 * @returns {Readonly<{discordToken: string, godIds: Set<string>, prefix: string, logLevel: string}>}
 */
export function loadConfig(env) {
  if (!env) {
    dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });
    env = process.env;
  }

  const discordToken = stripOuterQuotes(env.DISCORD_TOKEN);
  if (!discordToken) {
    throw new Error('DISCORD_TOKEN must be set in the environment');
  }
  // ASVS V6.3 / V10: reject invalid tokens without echoing raw secret material
  if (!DISCORD_TOKEN_RE.test(discordToken)) {
    throw new Error('Invalid DISCORD_TOKEN format in configuration');
  }

  const godIds = parseGodIds(env.GOD_IDS);
  const logLevelCandidate = stripOuterQuotes(env.LOG_LEVEL || 'info').toLowerCase();
  const logLevel = LOG_LEVELS.has(logLevelCandidate) ? logLevelCandidate : 'info';
  const dbPath = resolvePathUnderRoot(env.DB_PATH, DEFAULT_DB_PATH, 'DB_PATH', { allowMemory: true });
  const logFilePath = resolvePathUnderRoot(env.LOG_FILE, DEFAULT_LOG_FILE, 'LOG_FILE');

  return Object.freeze({
    discordToken,
    godIds,
    prefix: ',',
    logLevel,
    dbPath,
    logFilePath,
  });
}
