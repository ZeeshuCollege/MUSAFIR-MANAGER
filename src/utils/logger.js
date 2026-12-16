const LEVEL_WEIGHT = Object.freeze({
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
});

const TOKEN_SHAPE_RE = /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}/g;
const CONTROL_CHARS_RE = /[\r\n\x00-\x1f\x7f]+/g;

function sanitizeString(value, secrets) {
  let cleaned = String(value).replace(CONTROL_CHARS_RE, ' ');
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      cleaned = cleaned.split(secret).join('[REDACTED]');
    }
  }
  // ASVS V16.2 / V16.4: scrub token-shaped values and prevent CWE-117 log forging
  return cleaned.replace(TOKEN_SHAPE_RE, '[REDACTED]');
}

function sanitizeValue(value, secrets, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return sanitizeString(value, secrets);
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  if (value instanceof Error) {
    return {
      name: sanitizeString(value.name || 'Error', secrets),
      message: sanitizeString(value.message || '', secrets),
      code: value.code ? sanitizeString(String(value.code), secrets) : undefined,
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
        out[sanitizeString(k, secrets)] = sanitizeValue(v, secrets, seen);
      }
    }
    return out;
  }

  return sanitizeString(String(value), secrets);
}

/**
 * Creates a newline-safe structured JSON logger that scrubs secrets and CRLF control chars.
 * @param {{level?: string, secrets?: string[], write?: (line: string) => void}} [options]
 */
export function createLogger(options = {}) {
  const minWeight = LEVEL_WEIGHT[options.level] ?? LEVEL_WEIGHT.info;
  const secrets = (options.secrets ?? []).filter(Boolean);
  const write = options.write ?? ((line) => process.stdout.write(line));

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

  return Object.freeze({
    error: (payload) => emit('error', payload),
    warn: (payload) => emit('warn', payload),
    info: (payload) => emit('info', payload),
    debug: (payload) => emit('debug', payload),
  });
}
