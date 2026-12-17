import { buildLotteryTicketPayload } from '../ui/lotteryView.js';
import { renderTicketFromBlueprint } from './ticketRenderer.js';
import {
  createTicketBlueprintLoader,
  validateBlueprintSnapshot,
} from './ticketBlueprintRegistry.js';

/**
 * Resolves distinct Discord username, displayName, and CDN avatar URL for ticket rendering.
 */
export function extractTicketUserProfile({ author, member }) {
  const displayName =
    member?.displayName ?? author?.globalName ?? author?.username ?? author?.id ?? 'Member';
  const username =
    author?.username ?? author?.globalName ?? member?.displayName ?? author?.id ?? 'Member';
  const avatarURL =
    member?.displayAvatarURL?.({ extension: 'png', size: 256 }) ??
    author?.displayAvatarURL?.({ extension: 'png', size: 256 }) ??
    null;
  return {
    id: author?.id ?? member?.id ?? '',
    username,
    displayName,
    avatarURL,
  };
}

/**
 * Resolves legacy pre-migration event context strictly for historical lotteries that lack
 * an immutable snapshot row (`guild_lottery_ticket_blueprints`). Never used for schema v2 lotteries.
 */
export function buildLegacyEventContext({ guild = null, lottery = null } = {}) {
  const vcChannelId = lottery?.vcChannelId ?? null;
  const cachedVc = vcChannelId ? guild?.channels?.cache?.get?.(vcChannelId) : null;
  const hostId = lottery?.hostId ?? null;
  const hostMember = hostId ? guild?.members?.cache?.get?.(hostId) : null;
  const meta = lottery?.eventMeta ?? {};

  const resolvedHost =
    meta.hostName ?? hostMember?.displayName ?? hostMember?.user?.username ?? '';
  const title = meta.title ?? '';
  const displayDate = meta.displayDate ?? '';
  const displayTime = meta.displayTime ?? '';

  return {
    eventId: lottery?.id ?? 'legacy-event',
    lotteryId: lottery?.id ?? 'legacy-event',
    guildName: guild?.name ?? 'MUSAFIR',
    vcChannel: cachedVc?.name ?? (vcChannelId ? `VC-${vcChannelId.slice(-4)}` : 'TBA'),
    hostName: resolvedHost,
    blueprintId: lottery?.blueprintId ?? '',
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
 * Renders and builds a ticket DM/thread payload from a lottery's immutable SQLite blueprint snapshot
 * (or legacy recorded blueprint ONLY for pre-migration historical lotteries without a snapshot).
 * Fails closed without substituting generic or unrelated ticket images.
 */
export async function buildRenderedTicketDelivery({
  lottery,
  snapshot = null,
  blueprintLoader = createTicketBlueprintLoader(),
  guild = null,
  user,
  ticketNumber,
  claimedAtMs = Date.now(),
  renderOptions = {},
}) {
  let blueprint;
  let imageBuffer;
  let legacyEventContext = {};

  if (snapshot) {
    const snapVal = await validateBlueprintSnapshot(snapshot);
    if (!snapVal.ok) {
      return { ok: false, errors: snapVal.errors };
    }
    blueprint = snapVal.blueprint;
    imageBuffer = snapshot.imagePng;
  } else if (lottery?.blueprintId) {
    const legacyVal = await blueprintLoader.validateLegacyBlueprint(lottery.blueprintId);
    if (!legacyVal.ok) {
      return { ok: false, errors: legacyVal.errors };
    }
    blueprint = legacyVal.blueprint;
    imageBuffer = legacyVal.imageBuffer;
    legacyEventContext = buildLegacyEventContext({ guild, lottery });
  } else {
    return {
      ok: false,
      errors: [
        'No immutable ticket blueprint snapshot exists for this lottery. Never fall back to a generic ticket.',
      ],
    };
  }

  let rendered;
  try {
    rendered = await renderTicketFromBlueprint({
      blueprint,
      imageBuffer,
      user,
      ticketNumber,
      claimedAtMs,
      eventContext: legacyEventContext,
      ...renderOptions,
    });
  } catch (renderErr) {
    return {
      ok: false,
      errors: [renderErr?.message ?? 'Ticket rendering blocked due to blueprint or placeholder validation error.'],
    };
  }

  const labelUsername = user?.username ?? user?.displayName ?? user?.id ?? 'Member';
  return {
    ok: true,
    rendered,
    payload: buildLotteryTicketPayload({
      ticketNumber,
      username: labelUsername,
      claimedAtMs,
      ticketImageBuffer: rendered.buffer,
    }),
  };
}

// Keep alias export only for any helper importing buildEventContext name safely
export const buildEventContext = buildLegacyEventContext;
