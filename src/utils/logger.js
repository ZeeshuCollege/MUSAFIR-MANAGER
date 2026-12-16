import fs from 'node:fs';
import path from 'node:path';

const LEVEL_WEIGHT = Object.freeze({
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
});

const TOKEN_SHAPE_RE = /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}/g;
const CONTROL_CHARS_RE = /[\r\n\x00-\x1f\x7f]+/g;

/**
 * Strips control/newline characters and redacts secret tokens before logging or display.
 * @param {unknown} value
 * @param {string[]} [secrets]
 */
export function sanitizeSecretText(value, secrets = []) {
  let cleaned = String(value).replace(CONTROL_CHARS_RE, ' ');
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      cleaned = cleaned.split(secret).join('[REDACTED]');
    }
  }
  // ASVS V16.2 / V16.4: scrub token-shaped values and prevent CWE-117 log forging
  return cleaned.replace(TOKEN_SHAPE_RE, '[REDACTED]');
}

/**
 * Formats the single concise terminal banner emitted once the bot reaches ClientReady.
 * @param {{botTag: string, guildCount: number, prefix: string, commandNames: string[], godCount: number}} info
 */
export function formatActivationBanner({ botTag, guildCount, prefix, commandNames, godCount }) {
  const safeTag = sanitizeSecretText(botTag || 'unknown');
  const safePrefix = sanitizeSecretText(prefix || ',');
  const safeCommands = (commandNames ?? []).map((name) => sanitizeSecretText(name)).join(', ');
  const safeGuilds = Number.isFinite(Number(guildCount)) ? Number(guildCount) : 0;
  const safeGods = Number.isFinite(Number(godCount)) ? Number(godCount) : 0;
  return (
    `Bot Activated: ${safeTag}\n` +
    `Servers: ${safeGuilds} | Prefix: ${safePrefix} | Commands: ${safeCommands} | God IDs: ${safeGods}\n`
  );
}

function sanitizeValue(value, secrets, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeSecretText(value, secrets);
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  if (value instanceof Error) {
    return {
      name: sanitizeSecretText(value.name || 'Error', secrets),
      message: sanitizeSecretText(value.message || '', secrets),
      code: value.code ? sanitizeSecretText(String(value.code), secrets) : undefined,
    };
  }

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, secrets, seen));
  }

  if (typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'err' || k === 'error') {
        out.error = sanitizeValue(v, secrets, seen);
      } else {
        out[sanitizeSecretText(k, secrets)] = sanitizeValue(v, secrets, seen);
      }
    }
    return out;
  }

  return sanitizeSecretText(String(value), secrets);
}

/**
 * Creates a newline-safe structured JSON logger that scrubs secrets and CRLF control chars.
 * Routes logs to a private write function or append-only log file so terminal stays clean.
 * @param {{level?: string, secrets?: string[], write?: (line: string) => void, logFilePath?: string}} [options]
 */
export function createLogger(options = {}) {
  const minWeight = LEVEL_WEIGHT[options.level] ?? LEVEL_WEIGHT.info;
  const secrets = (options.secrets ?? []).filter(Boolean);

  let stream = null;
  let streamBroken = false;
  let write = () => {};

  if (typeof options.write === 'function') {
    write = options.write;
  } else if (options.logFilePath) {
    const resolvedPath = path.resolve(options.logFilePath);
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true, mode: 0o750 });
    stream = fs.createWriteStream(resolvedPath, { flags: 'a', encoding: 'utf8', mode: 0o600 });
    stream.on('error', () => {
      streamBroken = true;
    });
    write = (line) => {
      if (stream && !streamBroken && !stream.writableEnded) {
        stream.write(line);
      }
    };
  }

  function emit(level, payload) {
    if ((LEVEL_WEIGHT[level] ?? LEVEL_WEIGHT.info) > minWeight) return;
    const sanitized = sanitizeValue(payload, secrets);
    const record = {
      timestamp: new Date().toISOString(),
      level,
      ...(typeof sanitized === 'object' && sanitized !== null ? sanitized : { message: sanitized }),
    };
    write(`${JSON.stringify(record)}\n`);
  }

  function close() {
    if (!stream || streamBroken || stream.closed || stream.writableEnded) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        stream.removeListener('error', done);
        resolve();
      };
      stream.once('error', done);
      stream.end(done);
    });
  }

  return Object.freeze({
    error: (payload) => emit('error', payload),
    warn: (payload) => emit('warn', payload),
    info: (payload) => emit('info', payload),
    debug: (payload) => emit('debug', payload),
    close,
  });
}
