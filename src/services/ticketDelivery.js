import { DEFAULT_TRIAL_TICKET_PATH, buildLotteryTicketPayload } from '../ui/lotteryView.js';
import { renderTicketFromBlueprint } from './ticketRenderer.js';
import { createBlueprintRegistry } from './ticketBlueprintRegistry.js';

/**
 * Resolves user display metadata and Discord CDN avatar URL safely for ticket rendering.
 */
export function extractTicketUserProfile({ author, member }) {
  const username =
    member?.displayName ?? author?.globalName ?? author?.username ?? author?.id ?? 'Member';
  const avatarURL =
    member?.displayAvatarURL?.({ extension: 'png', size: 256 }) ??
    author?.displayAvatarURL?.({ extension: 'png', size: 256 }) ??
    null;
  return {
    id: author?.id ?? member?.id ?? '',
    username,
    displayName: member?.displayName ?? username,
    avatarURL,
  };
}

/**
 * Resolves guild, lottery, and configured event metadata for dynamic ticket fields.
 */
export function buildEventContext({
  guild = null,
  lottery = null,
  blueprintId = null,
  fallbackHostName = null,
} = {}) {
  const vcChannelId = lottery?.vcChannelId ?? null;
  const cachedVc = vcChannelId ? guild?.channels?.cache?.get?.(vcChannelId) : null;
  const hostId = lottery?.hostId ?? null;
  const hostMember = hostId ? guild?.members?.cache?.get?.(hostId) : null;
  const meta = lottery?.eventMeta ?? {};

  const resolvedHost =
    meta.hostName ??
    fallbackHostName ??
    hostMember?.displayName ??
    hostMember?.user?.username ??
    '';

  const title = meta.title ?? '';
  const displayDate = meta.displayDate ?? '';
  const displayTime = meta.displayTime ?? '';

  return {
    eventId: lottery?.id ?? 'preview-event',
    lotteryId: lottery?.id ?? 'preview-event',
    guildName: guild?.name ?? 'MUSAFIR',
    vcChannel: cachedVc?.name ?? (vcChannelId ? `VC-${vcChannelId.slice(-4)}` : 'TBA'),
    hostName: resolvedHost,
    blueprintId: lottery?.blueprintId ?? blueprintId ?? '',
    title,
    displayDate,
    displayTime,
    'event.hostName': resolvedHost,
    'event.title': title,
    'event.displayDate': displayDate,
    'event.displayTime': displayTime,
  };
}

/**
 * Builds the Discord ticket message + PNG attachment for a registration/preview.
 * Strictly validates assigned blueprint and required event sources; fails closed without fallback.
 */
export async function buildRenderedTicketDelivery({
  blueprintId = null,
  blueprintRegistry = createBlueprintRegistry(),
  user,
  ticketNumber,
  claimedAtMs = Date.now(),
  eventContext = {},
  renderOptions = {},
}) {
  const username = user?.username ?? user?.displayName ?? user?.id ?? 'Member';

  if (!blueprintId) {
    return {
      ok: true,
      rendered: null,
      payload: buildLotteryTicketPayload({
        ticketNumber,
        username,
        claimedAtMs,
        ticketImagePath: DEFAULT_TRIAL_TICKET_PATH,
      }),
    };
  }

  const validation = await blueprintRegistry.validateBlueprint(blueprintId);
  if (!validation.ok) {
    return {
      ok: false,
      blueprintId,
      errors: validation.errors,
    };
  }

  const bp = validation.blueprint;
  if (bp.rejectIfAnyRequiredSourceMissing && bp.requiredEventSources?.length > 0) {
    const missing = bp.requiredEventSources.filter((src) => {
      const shortKey = src.startsWith('event.') ? src.slice(6) : src;
      const val = eventContext?.[src] ?? eventContext?.[shortKey] ?? '';
      return String(val).trim().length === 0;
    });
    if (missing.length > 0) {
      return {
        ok: false,
        blueprintId,
        errors: [
          `Missing required event field(s): ${missing.join(', ')}. Configure them with \`blueprint event <title> | <date> | <time> | <host>\`.`,
        ],
      };
    }
  }

  const rendered = await renderTicketFromBlueprint({
    blueprint: bp,
    user,
    ticketNumber,
    claimedAtMs,
    eventContext,
    ...renderOptions,
  });

  return {
    ok: true,
    rendered,
    payload: buildLotteryTicketPayload({
      ticketNumber,
      username,
      claimedAtMs,
      ticketImageBuffer: rendered.buffer,
      ticketImagePath: null,
    }),
  };
}
