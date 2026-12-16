const UNIT_MS = Object.freeze({
  s: 1000,
  m: 60_000,
  h: 3600_000,
  d: 86_400_000,
  w: 7 * 86_400_000,
});

export const MIN_GIVEAWAY_DURATION_MS = 1000;
export const MAX_GIVEAWAY_DURATION_MS = 30 * 86_400_000;

/**
 * Parses compact duration tokens such as '1s', '10m', '1h', '1d', '1h30m' in linear O(n) time
 * without nested regex quantifiers (anti-ReDoS) and enforces [1s, 30d] bounds.
 * @param {unknown} raw
 * @returns {number | null}
 */
export function parseDurationMs(raw) {
  const input = String(raw ?? '').trim().toLowerCase();
  if (!input || input.length > 32) return null;

  let index = 0;
  let totalMs = 0;

  while (index < input.length) {
    const numStart = index;
    while (index < input.length && input[index] >= '0' && input[index] <= '9') {
      index += 1;
    }
    if (index === numStart || index >= input.length) return null;

    const unitChar = input[index];
    const unitMs = UNIT_MS[unitChar];
    if (!unitMs) return null;
    index += 1;

    const amount = Number.parseInt(input.slice(numStart, index - 1), 10);
    if (!Number.isSafeInteger(amount) || amount <= 0) return null;

    totalMs += amount * unitMs;
    if (!Number.isSafeInteger(totalMs) || totalMs > MAX_GIVEAWAY_DURATION_MS) return null;
  }

  return totalMs >= MIN_GIVEAWAY_DURATION_MS ? totalMs : null;
}
