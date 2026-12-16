export const BOT_BRAND = 'Musafir Manager';

export const COLORS = Object.freeze({
  ROSE_PURPLE: 0xb56597,
  ROSE_ERROR: 0xc94a6a,
});

export function formatBadge(label) {
  return `\`${String(label).slice(0, 12)}\``;
}

export function formatMetricRow(badge, label, value, unit = '') {
  const unitSuffix = unit ? ` ${unit}` : '';
  return `${formatBadge(badge)} **${label}** - **${value}**${unitSuffix}`;
}

/**
 * Formats milliseconds into compact human-readable duration (e.g. '1h 1m 1s' or '0s').
 * @param {number} durationMs
 * @returns {string}
 */
export function formatDuration(durationMs) {
  const totalSeconds = Math.max(0, Math.floor((Number(durationMs) || 0) / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

export function formatUptime(uptimeMs) {
  return formatDuration(uptimeMs);
}

/**
 * Formats milliseconds into exact 'Xh Ym Zs' or 'Xh, Ym, Zs' total-hours notation.
 * @param {number} durationMs
 * @param {{comma?: boolean}} [options]
 * @returns {string}
 */
export function formatHms(durationMs, { comma = false } = {}) {
  const totalSeconds = Math.max(0, Math.floor((Number(durationMs) || 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const sep = comma ? ', ' : ' ';
  return `${hours}h${sep}${minutes}m${sep}${seconds}s`;
}
