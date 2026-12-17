const IST_OFFSET_MS = 330 * 60_000; // UTC+05:30 (fixed year-round)
const DAY_MS = 24 * 3600_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toIstShiftedDate(timestampMs = Date.now()) {
  const ms = typeof timestampMs === 'number' && Number.isFinite(timestampMs) ? timestampMs : Date.now();
  return new Date(ms + IST_OFFSET_MS);
}

/**
 * Returns YYYY-MM-DD in IST (Asia/Kolkata, UTC+05:30).
 * @param {number} [timestampMs]
 * @returns {string}
 */
export function getIstDayKey(timestampMs = Date.now()) {
  return toIstShiftedDate(timestampMs).toISOString().slice(0, 10);
}

/**
 * Returns the Monday YYYY-MM-DD key of the current IST calendar week (Mon-Sun).
 * @param {number} [timestampMs]
 * @returns {string}
 */
export function getIstWeekStartKey(timestampMs = Date.now()) {
  const shifted = toIstShiftedDate(timestampMs);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  return new Date(shifted.getTime() - daysSinceMonday * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Formats an IST YYYY-MM-DD key as 'DD Mon YYYY'.
 * @param {string} dayKey
 * @returns {string}
 */
export function formatIstDayLabel(dayKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey ?? ''));
  if (!match) return String(dayKey ?? '');
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = String(Number(match[3]));
  const monthName = MONTHS[monthIdx] ?? match[2];
  return `${day} ${monthName} ${year}`;
}

/**
 * Formats current time as 'HH:MM IST'.
 * @param {number} [timestampMs]
 * @returns {string}
 */
export function formatIstClock(timestampMs = Date.now()) {
  const d = toIstShiftedDate(timestampMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} IST`;
}

/**
 * Formats an epoch timestamp as 'Mon DD, YYYY at HH:MM AM/PM' in IST.
 * @param {number} [timestampMs]
 * @returns {string}
 */
export function formatIstDateTime(timestampMs = Date.now()) {
  const d = toIstShiftedDate(timestampMs);
  const month = MONTHS[d.getUTCMonth()] ?? 'Jan';
  const day = String(d.getUTCDate()).padStart(2, '0');
  const year = d.getUTCFullYear();
  const h24 = d.getUTCHours();
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = String(h24 % 12 === 0 ? 12 : h24 % 12).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${month} ${day}, ${year} at ${h12}:${mm} ${period}`;
}

/**
 * Formats an epoch timestamp as 'DD Mon YYYY' in IST.
 * @param {number} [timestampMs]
 * @returns {string}
 */
export function formatIstDateShort(timestampMs = Date.now()) {
  const d = toIstShiftedDate(timestampMs);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS[d.getUTCMonth()] ?? 'Jan';
  return `${dd} ${mon} ${d.getUTCFullYear()}`;
}

/**
 * Formats an epoch timestamp as 'DD MON YYYY' in IST.
 * @param {number} [timestampMs]
 * @returns {string}
 */
export function formatIstDateUpper(timestampMs = Date.now()) {
  return formatIstDateShort(timestampMs).toUpperCase();
}

/**
 * Formats current time as 'HH:MM AM/PM IST'.
 * @param {number} [timestampMs]
 * @returns {string}
 */
export function formatIstTime12h(timestampMs = Date.now()) {
  const d = toIstShiftedDate(timestampMs);
  const h24 = d.getUTCHours();
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = String(h24 % 12 === 0 ? 12 : h24 % 12).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${h12}:${mm} ${period} IST`;
}

/**
 * Computes milliseconds remaining until next 00:00:00 IST.
 * @param {number} [timestampMs]
 * @returns {number}
 */
export function getMsUntilNextIstMidnight(timestampMs = Date.now()) {
  const d = toIstShiftedDate(timestampMs);
  const elapsedTodayMs =
    d.getUTCHours() * 3600_000 +
    d.getUTCMinutes() * 60_000 +
    d.getUTCSeconds() * 1000 +
    d.getUTCMilliseconds();
  return DAY_MS - elapsedTodayMs;
}

/**
 * Formats milliseconds into compact 'Xh Ym' duration text.
 * @param {number} durationMs
 * @returns {string}
 */
export function formatResetCountdown(durationMs) {
  const totalMinutes = Math.max(1, Math.ceil((Number(durationMs) || 0) / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}
