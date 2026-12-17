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
 * Resolves guild & lottery metadata for `EVENT_DYNAMIC` ticket fields without leaking tokens.
 */
export function buildEventContext({ guild = null, lottery = null, blueprintId = null } = {}) {
  const vcChannelId = lottery?.vcChannelId ?? null;
  const cachedVc = vcChannelId ? guild?.channels?.cache?.get?.(vcChannelId) : null;
  const hostId = lottery?.hostId ?? null;
  const hostMember = hostId ? guild?.members?.cache?.get?.(hostId) : null;

  return {
    eventId: lottery?.id ?? 'preview-event',
    lotteryId: lottery?.id ?? 'preview-event',
    guildName: guild?.name ?? 'MUSAFIR',
    vcChannel: cachedVc?.name ?? (vcChannelId ? `VC-${vcChannelId.slice(-4)}` : 'TBA'),
    hostName: hostMember?.displayName ?? hostMember?.user?.username ?? 'Host',
    blueprintId: lottery?.blueprintId ?? blueprintId ?? '',
  };
}

/**
 * Builds the Discord ticket message + PNG attachment for a registration/preview.
 * When `blueprintId` is assigned, strictly validates and renders that exact blueprint;
 * never falls back silently to another event's blueprint or trial artwork.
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

  const rendered = await renderTicketFromBlueprint({
    blueprint: validation.blueprint,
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
