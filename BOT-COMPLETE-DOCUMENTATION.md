# MUSAFIR EVENT MANAGER — Complete Architecture, Capabilities, Code & Technical Analysis

> **Project:** `musafir-event-manager` (`v0.1.0`)  
> **Runtime:** Node.js (`>=20.12.0`, ES Modules, built-in `node:sqlite`, `node:test`, `discord.js` `^14.28.1`, `dotenv` `^18.0.10`, `sharp`)  
> **Brand Palette:** Rose Purple (`0xb56597`) / Rose Error (`0xc94a6a`)  
> **Timezone Standard:** Asia/Kolkata — IST (`UTC+05:30`, fixed year-round, midnight rollover at `18:30:00 UTC`)  
> **Command Prefix:** `,` (with prefixless execution bypass strictly for `GOD_IDS`)

---

## Table of Contents

1. [Everything This Bot Can Do (Capabilities & Command Reference)](#1-everything-this-bot-can-do)
2. [System Architecture & Diagrams](#2-system-architecture--diagrams)
3. [Database Architecture & Persistence Model](#3-database-architecture--persistence-model)
4. [Ticket Blueprint & Sharp/SVG Rendering Pipeline](#4-ticket-blueprint--sharpsvg-rendering-pipeline)
5. [Detailed Technical & Security Analysis](#5-detailed-technical--security-analysis)
6. [Complete Unabridged Source Code](#6-complete-unabridged-source-code)

---

## 1. Everything This Bot Can Do

MUSAFIR EVENT MANAGER is a prefix-driven Discord Event & Community Management bot built for server event hosting, giveaways, voice/message engagement tracking, moderation, and custom image-based lottery ticketing.

### 1.1 Access Tiers & Trigger Rules

| Actor Tier | Trigger Rule | Authority |
|---|---|---|
| **Bots / Webhooks / System Messages** | Always dropped in [parser.js](src/core/parser.js), [bot.js](src/bot.js), [vcStore.js](src/db/vcStore.js), and [giveawayReactionHandler.js](src/events/giveawayReactionHandler.js) | Ignored by all commands, counters, voice telemetry, and giveaway entries |
| **Regular Guild Member** | Must use `,` prefix (e.g. `,ping`, `,claim`) | Can run public info commands (`ping`, `m`, `vc`, `lb`, `list`), participate in giveaways (`🎁` reaction), and claim lottery tickets (`,claim`) |
| **Server Moderator (`ManageChannels` / `ManageGuild` / `ManageEvents`)** | Must use `,` prefix | Can lock/unlock channels (`ManageChannels`), manage giveaways/lotteries/blueprints/VC-gates (`ManageGuild` or `ManageEvents`), plus public commands |
| **God User (`GOD_IDS` from `.env`)** | Can invoke registered commands **with `,` prefix OR without prefix** (`ping`, `lb m`, `draw 1`, `end`, etc.); unrecognized normal chat never triggers error replies | Server-side authorization bypass for guild commands (`command.execute`, channel locks, lotteries, blueprints, confirmation buttons) while still scoped cleanly to guilds & subject to per-user/per-command rate limits |

### 1.2 Complete Command Reference (16 Registered Prefix Commands + Interactions)

#### Core Utility & Telemetry

| Command | Aliases | Scope & Authz | Cooldown | Behavior | Source |
|---|---|---|---|---|---|
| `,ping` | `p` | Any channel, All users | `2s` | Sends a Rose Purple embed, measures roundtrip edit latency, live WebSocket heartbeat (`Syncing` if `< 0`), and formatted uptime (`Xd Yh Zm Ss`) | [ping.js](src/commands/ping.js) |
| `,m [@user\|id]` | `messages`, `msg` | Guild-only, All users | `2s` | Displays **All time**, **Weekly** (IST Mon–Sun), and **Today** (IST) message counts in the current server; excludes bots | [m.js](src/commands/m.js) |
| `,vc [@user\|id]` | `voice` | Guild-only, All users | `2s` | Flushes live voice sessions first, then renders All Time, Daily, and Weekly breakdowns (**Total**, **Unmuted**, **Muted**, **Deafened**, **AFK**) | [vc.js](src/commands/vc.js) |
| `,lb <m\|dm\|vc\|dvc>` | `leaderboard` | Guild-only, All users | `3s` | Renders paginated Rose Purple leaderboards (10 per page) with medals (`🥇`/`🥈`/`🥉`) and owner-locked Secondary pagination buttons (`<<`, `<`, `X`, `>`, `>>`) | [lb.js](src/commands/lb.js), [leaderboardView.js](src/ui/leaderboardView.js) |

#### Channel Moderation

| Command | Scope & Authz | Cooldown | Behavior | Source |
|---|---|---|---|---|
| `,lock [#channel\|id]` | Guild-only, `ManageChannels` (guild + target channel) or `GOD_IDS` | `2s` | Denies `@everyone` `SendMessages: false` on standard text/voice channels (rejects threads & foreign guilds; checks bot `ManageChannels` + `ManageRoles`) | [channelLock.js](src/commands/channelLock.js) |
| `,unlock [#channel\|id]` | Guild-only, `ManageChannels` (guild + target channel) or `GOD_IDS` | `2s` | Resets `@everyone` `SendMessages: null` (inherits category/role restrictions cleanly instead of forcing `true`) | [channelLock.js](src/commands/channelLock.js) |

#### Reaction Giveaways (`🎁`)

| Command / Event | Authz | Cooldown | Behavior | Source |
|---|---|---|---|---|
| `,gstart <duration> <winners> <prize>` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `3s` | Parses bounded duration (`1s`..`30d` e.g. `1h30m`), clamps winners (`1`..`50`), attaches guild banner CDN image if present, seeds `🎁` reaction, persists to SQLite, and schedules via polling worker (`1s` tick, no 32-bit `setTimeout` overflow) | [giveaway.js](src/commands/giveaway.js), [giveawayScheduler.js](src/services/giveawayScheduler.js) |
| `🎁` Reaction Add / Remove | Non-bot members (throttled 8/4s) | `4s` window | Atomically adds/removes one entry per user per active giveaway (`PRIMARY KEY (giveaway_id, user_id)`), ignoring late reactions after `ends_at_ms` | [giveawayReactionHandler.js](src/events/giveawayReactionHandler.js) |
| `,greroll [count]` *(must reply to giveaway message)* | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `3s` | Requires in-guild reply reference to an ended giveaway; picks fresh non-repeating winners via CSPRNG `crypto.randomInt`, linking back to original message | [giveaway.js](src/commands/giveaway.js), [giveawayStore.js](src/db/giveawayStore.js) |

#### Event Lottery System

| Command | Scope & Authz | Cooldown | Behavior | Source |
|---|---|---|---|---|
| `,start` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `3s` | Validates `assets/ticket-blueprint/ticket_blueprint.png` + `details.json` (`schemaVersion: 2`, dimensions, `0..100%` bounds, event fields, `BAKED` non-overlap), asks single-use actor-bound `Yes`/`No` confirmation, atomically captures immutable PNG BLOB + `details.json` + SHA-256 hashes in `guild_lottery_ticket_blueprints`, starts active lottery (`<= 1` active per guild), and **clears any prior VC requirement** | [lottery.js](src/commands/lottery.js), [lotteryConfirmHandler.js](src/interactions/lotteryConfirmHandler.js) |
| `,vc set <#voice-or-stage\|id>` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `2s` | Verifies target channel is a Voice or Stage channel inside the guild and binds it to the current lottery; rejects if no lottery exists yet | [vc.js](src/commands/vc.js), [lotteryStore.js](src/db/lotteryStore.js) |
| `,claim` | Guild-only, All users | `3s` | Allocates unique sequential ticket `#` atomically (`BEGIN IMMEDIATE`), pre-opens DM channel concurrently with snapshot validation & fast RGB PNG rendering, delivers via **DM** or **`PrivateThread` (`invitable: false`)**, reacts `✅` on first claim (duplicate claims do NOT react and instead reply-ping the user cleanly), and rolls back ticket row if both fail | [lottery.js](src/commands/lottery.js), [ticketDelivery.js](src/services/ticketDelivery.js) |
| `,reminder` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `5s` | **Blocked until `,vc set` is configured**; asks `Yes`/`No` confirmation first, then sends paced DM reminders (`100ms` spacing, max `500` recipients) with VC/Stage mention & `Join Stage / VC` button, reporting `Delivered` vs `Closed / Failed DMs` | [lottery.js](src/commands/lottery.js), [lotteryConfirmHandler.js](src/interactions/lotteryConfirmHandler.js) |
| `,draw <position>` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `2s` | **Blocked until `,vc set` is configured**; picks 1 unique unclaimed-win ticket using `crypto.randomInt`, evaluates live voice presence against the configured VC/Stage (`is in <#ch>` vs `is not in VC / Stage`), and renders winner embed + avatar thumbnail | [lottery.js](src/commands/lottery.js), [lotteryView.js](src/ui/lotteryView.js) |
| `,reroll <position>` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `2s` | **Blocked until `,vc set` is configured**; replaces an already-drawn position with an eligible remaining ticket holder via `crypto.randomInt`, showing previous & new winner + VC status | [lottery.js](src/commands/lottery.js) |
| `,list` | Guild-only, All users | `3s` | Lists all drawn winners ordered by position (`1st Place`, etc.) with Secondary pagination buttons (`lot-list` namespace) | [lottery.js](src/commands/lottery.js), [paginationHandler.js](src/interactions/paginationHandler.js) |
| `,end` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `3s` | Asks actor/perm-bound `Yes`/`No` confirmation, then transitions active lottery to `'ended'`, closing further `,claim` entries while preserving draws/list | [lottery.js](src/commands/lottery.js), [lotteryConfirmHandler.js](src/interactions/lotteryConfirmHandler.js) |

#### Two-File Ticket Blueprint Management (`blueprint`, alias `bp`)

| Command | Scope & Authz | Cooldown | Behavior | Source |
|---|---|---|---|---|
| `,bp validate` | Guild-only, `ManageGuild` or `ManageEvents` or `GOD_IDS` | `3s` | Validates `assets/ticket-blueprint/ticket_blueprint.png` and `details.json` (PNG metadata, `schemaVersion: 2`, `0..100%` bounds, event config, `BAKED` non-overlap, placeholder identification) | [blueprint.js](src/commands/blueprint.js), [ticketBlueprintRegistry.js](src/services/ticketBlueprintRegistry.js) |
| `,bp preview [@user]` | Same | `3s` | Renders a live PNG preview (`#103`) from `assets/ticket-blueprint/` using target or invoking user's username/avatar + manual `details.json` event config | [blueprint.js](src/commands/blueprint.js), [ticketRenderer.js](src/services/ticketRenderer.js) |
| `,bp reissue @user` | Same | `3s` | Regenerates a participant's ticket strictly from the immutable snapshot belonging to their lottery while **preserving original ticket number & claim timestamp** (DM or channel attachment) | [blueprint.js](src/commands/blueprint.js), [ticketDelivery.js](src/services/ticketDelivery.js) |

---

## 2. System Architecture & Diagrams

### 2.1 High-Level Component Topology

```mermaid
flowchart LR
  subgraph Discord["Discord Gateway & REST API"]
    GW["WebSocket Events\n(MessageCreate, InteractionCreate,\nVoiceStateUpdate, ReactionAdd/Remove)"]
    REST["Replies, DMs, PrivateThreads,\nPermission Overwrites, Embeds + PNGs"]
  end

  subgraph Boot["Bootstrap & Observability"]
    IDX["src/index.js\nConfig + Graceful Shutdown"]
    CFG["src/config/env.js\nToken Regex, Snowflakes, Path Containment"]
    LOG["src/utils/logger.js\nCRLF Scrub + Token Redaction -> logs/bot.log"]
  end

  subgraph Core["Routing & Guardrails (src/core)"]
    PRS["parser.js\nPrefix ',' & GOD_IDS Bypass"]
    REG["commandRegistry.js\nMap Registry (anti-prototype-pollution)"]
    DSP["dispatcher.js\nAuthz, RateLimiter, Cooldowns, Opaque Errors"]
  end

  subgraph Domain["Handlers & Services"]
    CMD["Commands (16)\nping, m, vc, lb, lock/unlock,\ngstart/greroll, lottery, blueprint"]
    INT["Interactions\npaginationHandler, lotteryConfirmHandler"]
    SVC["Services\ngiveawayScheduler,\nticketBlueprintRegistry, ticketRenderer, ticketDelivery"]
    EVT["Events\ngiveawayReactionHandler"]
  end

  subgraph Storage["Persistence & Assets"]
    DB["SQLite (node:sqlite WAL, STRICT)\nstatsStore, vcStore, giveawayStore,\nlotteryStore + immutable blueprint snapshots"]
    BP["assets/ticket-blueprint/\nticket_blueprint.png + details.json"]
  end

  IDX --> CFG --> LOG
  IDX --> DB
  IDX --> GW
  GW --> Core --> CMD --> REST
  GW --> INT --> REST
  GW --> EVT --> DB
  CMD --> DB
  INT --> DB
  SVC --> DB
  SVC --> BP
```

### 2.2 Lottery State Machine & Enforcement Gates

```mermaid
stateDiagram-v2
  [*] --> NoLottery
  NoLottery --> Active: ",start -> Yes\n(Captures PNG + details.json snapshot,\nresets vc_channel_id = NULL)"
  Active --> Active: ",claim (DM / PrivateThread + Snapshot PNG)\n,vc set <#channel>\n,bp validate / ,bp preview"
  Active --> Active: ",reminder -> Yes\n[Requires vc_channel_id != NULL]"
  Active --> Ended: ",end -> Yes"
  Active --> Active: ",draw <pos> / ,reroll <pos>\n[Requires vc_channel_id != NULL]"
  Ended --> Ended: ",vc set / ,draw / ,reroll / ,list / ,bp reissue"
  Ended --> Active: ",start -> Yes\n(Captures new snapshot, resets vc_channel_id = NULL)"
```

### 2.3 Gateway Intents & Partials

Configured in [src/bot.js](src/bot.js):
- **Intents:** `Guilds`, `GuildMessages`, `DirectMessages`, `MessageContent`, `GuildVoiceStates`, `GuildMessageReactions`
- **Partials:** `Partials.Channel`, `Partials.Message`, `Partials.Reaction` (essential so uncached giveaways before a bot restart still process `🎁` reaction events)
- **Global `allowedMentions`:** `{ parse: [], repliedUser: false }`

---

## 3. Database Architecture & Persistence Model

Opened in [src/db/database.js](src/db/database.js) using Node's built-in synchronous C++ binding `node:sqlite` (`DatabaseSync`) — zero third-party SQLite CJS addons.

- **Pragmas:** `foreign_keys = ON`, `busy_timeout = 5000`, `journal_mode = WAL`, `synchronous = NORMAL` (for file-backed DBs).
- **Schema Safety:** All 12 tables use SQLite **`STRICT`** typing with `CHECK` constraints, `UNIQUE` indexes, partial unique indexes (`WHERE status = 'active'`), `ON DELETE CASCADE`, and idempotent column migrations via `ensureColumns()`.
- **Concurrency:** All multi-step state mutations (`recordMessage`, VC transitions, `createGiveaway`/`finalizeGiveaway`/`rerollGiveaway`, `startLottery`/`claimTicket`/`drawPosition`/`rerollPosition`) execute inside explicit `BEGIN IMMEDIATE` ... `COMMIT` / `ROLLBACK` transactions so parallel Discord events never interleave reads and writes.

### Table Inventory

| Table | Primary Key / Constraints | Purpose |
|---|---|---|
| `guild_user_totals` | `PK (guild_id, user_id)` | All-time message counters per server |
| `guild_user_daily` | `PK (guild_id, day_ist, user_id)` | Daily IST (`YYYY-MM-DD`) message buckets (also aggregated Mon–Sun for Weekly stats) |
| `guild_vc_totals` | `PK (guild_id, user_id)` | Cumulative voice metrics (`vc_ms`, `mute_ms`, `deaf_ms`, `afk_ms`, `stream_ms`, `video_ms`, `sessions`) |
| `guild_vc_daily` | `PK (guild_id, day_ist, user_id)` | Daily IST voice buckets split across `18:30Z` boundaries by `splitIntervalByIstDay()` |
| `guild_vc_active_sessions` | `PK (guild_id, user_id)` | Live voice state segments; flushed on queries & shutdown, cleared on startup `reconcileReadyGuilds()` so downtime never accrues fake VC hours |
| `guild_giveaways` | `PK (id)`, `UNIQUE (guild_id, message_id)` | Persistent giveaways (`active`/`ended`, JSON winner list, `ends_at_ms`, guild CDN `banner_url`, `reroll_count`) |
| `guild_giveaway_entries` | `PK (giveaway_id, user_id)`, `FK CASCADE` | Enforces max 1 reaction entry per user per giveaway |
| `guild_lotteries` | `PK (id)`, partial `UNIQUE(guild_id) WHERE status='active'` | Tracks lottery lifecycle, host, `vc_channel_id`, and legacy pre-migration compatibility columns |
| `guild_lottery_ticket_blueprints` | `PK / FK (lottery_id)` | Immutable per-lottery snapshot (`image_png` BLOB, exact `details_json`, `image_sha256`, `details_sha256`, `created_at_ms`) captured atomically at `,start` |
| `guild_lottery_settings` | `PK (guild_id)` | Legacy/current guild VC setting cleared automatically on every new `startLottery()` |
| `guild_lottery_tickets` | `PK (lottery_id, user_id)`, `UNIQUE(lottery_id, ticket_number)` | Per-lottery sequential atomic ticket numbering + DM/`PrivateThread` delivery tracking |
| `guild_lottery_winners` | `PK (lottery_id, position)`, `UNIQUE(lottery_id, user_id)` | Guarantees 1 unique winning user per position and no duplicate wins across positions |

---

## 4. Ticket Blueprint & Sharp/SVG Rendering Pipeline

```mermaid
flowchart TD
  Start[",start / ,bp validate / ,bp preview"] --> Val["ticketBlueprintRegistry.loadAndValidate()\n- Read ONLY assets/ticket-blueprint/ticket_blueprint.png + details.json\n- Verify realpathSync containment, JSON size, zero forbidden keys\n- Sharp verify PNG dimensions & 0..100% coordinateSystem\n- Reject placeholderCleanup.enabled=true & placeholderText\n- verifyCleanDynamicAreas() checks zero printed glyphs inside boxes\n- Validate event config, avatar, dynamic sources, zero BAKED overlap"]
  Val -- Invalid / Dirty / Missing --> Fail["Fail Closed\nReject cleanly; ZERO generic or cross-blueprint fallback"]
  Val -- Valid --> Snap["On ,start -> Yes:\nPersist PNG BLOB + details.json + SHA-256 hashes\ninto guild_lottery_ticket_blueprints"]
  Snap --> Claim[",claim or ,bp reissue @user"]
  Claim --> CheckSnap{"Has SQLite snapshot?\nVerify SHA-256 + schema"}
  CheckSnap -- Yes --> RenderPath{"Legacy snapshot\nwith cleanup enabled?"}
  CheckSnap -- No --> Legacy{"Pre-migration legacy blueprintId?"}
  Legacy -- Yes & Present --> RenderPath
  Legacy -- Missing / None --> Fail
  RenderPath -- Clean v2 Default --> Avatar["Fetch Discord CDN Avatar\nHTTPS cdn.discordapp.com only, redirect: error, <= 4MB\nCover/contain resize + circle/rounded/square mask + optional border"]
  RenderPath -- Legacy Only --> Inpaint["Distant clean-donor local synthesis\n(zero rim smear; fails closed if unidentified)"] --> Avatar
  Avatar --> SVG["Build Transparent SVG Overlays\nshrink-to-fit [>=6px], hard <clipPath> box clamping,\nXML entity escaping, ZERO background rects"]
  SVG --> Comp["Sharp .composite([avatarLayers, svgBuffer])\n0 pixels modified outside overlay masks"]
  Comp --> Out["Lossless PNG Buffer -> Discord DM / PrivateThread"]
```

### Refactored Two-File Architecture & Clean Rendering Model

1. **Single Manually Maintained Configuration (`assets/ticket-blueprint/`):**
   - `ticket_blueprint.png`: Clean ticket PNG artwork with genuinely empty dynamic regions (never regenerated, stretched, or overwritten; zero runtime white-patch cleanup).
   - `details.json` (`schemaVersion: 2`, strictly **`0..100` normalized percentages** from top-left): Declares `image`, `event` (`title`, `subtitle`, `hostName`, `date`, `time`, `inviteLink`, `prizePool`, `quote`, `description`, `customFields`), `avatar` (`shape`, `crop`, optional `border`), `placeholderCleanup` (`enabled: false, method: "none"`), and classified `textElements[]` (`BAKED`, `EVENT_DYNAMIC`, `USER_DYNAMIC`, `MANUAL_DYNAMIC`) including repeated `placements`.
   - `verifyCleanDynamicAreas()` enforces theme-agnostic clean dynamic areas (works across cream parchment, dark gradients, colored cards) and rejects uncleaned placeholder glyphs upfront.
   - Discord guild name / current clock fallbacks are **disabled** for `schemaVersion: 2`: every `EVENT_DYNAMIC` value comes strictly from `details.json`'s `event` section.
2. **Immutable Archival Snapshots (`guild_lottery_ticket_blueprints`):**
   - Inserted inside the same `BEGIN IMMEDIATE` transaction as `guild_lotteries` upon confirming `,start`.
   - Replacing `ticket_blueprint.png` and `details.json` while a lottery is active or ended never alters existing lotteries' claims or reissues; new lotteries capture the newly updated files.
   - Pre-migration historical lotteries lacking a snapshot row use their recorded legacy blueprint ONLY when the exact legacy file still exists (`assets/ticket-blueprints/`), never substituting the new global ticket.

---

## 5. Detailed Technical & Security Analysis

### 5.1 Security Controls by Domain (ASVS v5 & `AGENTS.md`)

| Domain | Implemented Control & Code Evidence |
|---|---|
| **Configuration & Secrets** | [env.js](src/config/env.js) strips outer quotes, enforces Discord token structure regex without echoing input on failure, checks `GOD_IDS` Snowflakes, and uses `path.resolve` containment checks on `DB_PATH` & `LOG_FILE` (`CWE-22`). [.gitignore](.gitignore) excludes `.env`, `data/`, `logs/`, `*.sqlite*`, and `node_modules/`. |
| **Log Integrity & Redaction** | [logger.js](src/utils/logger.js) strips `\r\n` control chars (`CWE-117`), masks known secrets and token-shaped strings with `[REDACTED]`, writes JSON silently to `logs/bot.log` (`0o600`), and limits `stdout` to the concise `ClientReady` activation banner. |
| **Authorization & Anti-Escalation** | [dispatcher.js](src/core/dispatcher.js) enforces `godOnly`, `guildOnly`, `requiredPermissions`, and `anyPermissions` server-side. Command handlers re-check channel-level `ManageChannels` ([channelLock.js](src/commands/channelLock.js)), button owner + guild + TTL + live permissions ([lotteryConfirmHandler.js](src/interactions/lotteryConfirmHandler.js), [paginationHandler.js](src/interactions/paginationHandler.js)), and target guild membership. |
| **Prototype Pollution & Injection** | [commandRegistry.js](src/core/commandRegistry.js) stores commands in `Map` instances (`COMMAND_NAME_RE`) instead of plain `{}` lookups. All SQLite queries use bound `?` parameters cleanly. Dynamic SVG strings pass through `escapeXml()` and control-char stripping; font/color/align values pass strict allowlists. |
| **SSRF & Filesystem Traversal** | [validation.js](src/utils/validation.js) restricts CDN URLs to `^https://cdn\.discordapp\.com/...` (`<= 512` chars). [ticketRenderer.js](src/services/ticketRenderer.js) fetches avatars with `redirect: 'error'`, `AbortSignal.timeout(5000)`, MIME check `image/*`, `4 MB` max size, and Sharp `limitInputPixels`. [ticketBlueprintRegistry.js](src/services/ticketBlueprintRegistry.js) verifies `realpathSync` containment to defeat symlinks/`../` escapes. |
| **Giveaway & Lottery Fairness** | [giveawayStore.js](src/db/giveawayStore.js) & [lotteryStore.js](src/db/lotteryStore.js) draw exclusively with `crypto.randomInt`, allocate sequential ticket numbers inside `BEGIN IMMEDIATE`, bind `PK`/`UNIQUE` constraints against multi-entry & multi-position wins, roll back tickets when both DM and `PrivateThread` (`invitable: false`) fail, and consume confirmation tokens atomically before execution. |
| **Availability & DoS Resilience** | [rateLimiter.js](src/utils/rateLimiter.js) bounds map cardinality (`maxEntries: 5000`), applies per-user (`5 / 5s`) and per-command cooldowns, linear $O(n)$ duration parsing avoids ReDoS ([duration.js](src/utils/duration.js)), reminder DMs cap at `500` recipients with `100ms` pacing, and `cleanedBgCache` bounds memory to `8` cached PNG buffers. |

### 5.2 Engineering Strengths & Honest Remaining Risks

**Strengths:**
- **Dependency-Injection Friendly Composition:** Stores, timers (`nowFn`), delay functions, loggers, and `fetchImpl` are injectable across every layer (`createBot`, `createCommands`, `createLotteryCommands`, `renderTicketFromBlueprint`), enabling deterministic unit & negative security tests (`node:test`) without hitting live Discord APIs or mutating production DBs.
- **No Unhandled Timer Overflows:** `giveawayScheduler` polls SQLite every `1s` rather than calling Node's 32-bit `setTimeout` (`> 24.8 days` overflow bug), surviving restarts intact.
- **Fail-Closed Ticket Blueprints:** Missing or corrupted assigned blueprints reject cleanly instead of leaking fallback designs or crashing claims.

**Verified Limitations & Operational Considerations (Honest Assurance Standard):**
1. **No In-Process Log Rotation:** `logs/bot.log` is append-only (`fs.createWriteStream(..., { flags: 'a' })`). Under sustained high-traffic production workloads, configure external log rotation (`logrotate` / container driver).
2. **Discord CDN Availability & Closed DMs During Mass Reminders:** `reminder` skips members with closed DMs cleanly (reporting `Closed / Failed DMs` without creating `500` fallback threads), and avatar fetches timeout after `5s` falling back to an initial monogram inside the portrait slot.
3. **Host Fonts & Sharp Native Binaries:** SVG text rendering (`serif`, `sans-serif`, `cursive`) depends on host OS Pango/Fontconfig fonts (`Arial` / system fallback fonts on Windows vs Linux if deployed to a container — install `fontconfig` + serif/sans/cursive fonts in production Dockerfiles and verify with `,bp preview`).
4. **Uninstalled External Security CLIs:** Host shell lacks `semgrep`, `gitleaks`, `trufflehog`, `trivy`, `osv-scanner`, `docker`, and `decepticon` CLI binaries; current assurance comes from `npm test` (`50/50` passing across `18` test files), `npm audit --omit=dev` (`0` vulnerabilities), PowerShell `Select-String` SAST/secret sweeps, live Gateway startup smoke checks, and manual security review.

### 5.3 Test Suite Coverage Inventory (18 Test Suites / 50 Passing Cases)

| Test File | What It Verifies |
|---|---|
| [tests/bot.test.js](tests/bot.test.js) | Gateway intents/partials, bot exclusion, activation banner, quiet shutdown, real-time message & voice tracking |
| [tests/config.test.js](tests/config.test.js) | Valid `.env` parsing, token/Snowflake rejection without secret echo, `CWE-22` path traversal checks on `DB_PATH`/`LOG_FILE` |
| [tests/parser.test.js](tests/parser.test.js) | `,` prefix enforcement, `GOD_IDS` prefixless bypass, unknown chat suppression, bot/webhook/system/oversized rejection |
| [tests/commandRegistry.test.js](tests/commandRegistry.test.js) / [tests/dispatcher.test.js](tests/dispatcher.test.js) | Prototype-safe Map lookups, `godOnly`/`guildOnly`/permission authz, per-user rate limiters, opaque error correlation IDs |
| [tests/channelLock.test.js](tests/channelLock.test.js) | `ManageChannels` authz, cross-guild & thread rejection, bot perm checks, `SendMessages: null` inheritance preservation |
| [tests/statsStore.test.js](tests/statsStore.test.js) / [tests/statsCommands.test.js](tests/statsCommands.test.js) | Message dedup, IST daily/weekly rank queries, guild isolation, `,m`, `,lb m`, `,lb dm` |
| [tests/vcStore.test.js](tests/vcStore.test.js) / [tests/vcCommands.test.js](tests/vcCommands.test.js) | Active VC segment splitting across `18:30Z` IST midnight, mute/deaf/AFK breakdowns, crash orphan discard, `,vc`, `,lb vc`, `,lb dvc`, SQLite legacy column migration |
| [tests/giveaway.test.js](tests/giveaway.test.js) | Linear duration parsing `[1s..30d]`, duplicate `🎁` defense, CSPRNG finalization & `greroll` reply verification, restart persistence |
| [tests/lottery.test.js](tests/lottery.test.js) | Single active lottery constraint, `start`/`end`/`reminder` confirm replay/hijack checks, `vc set` Voice/Stage enforcement, blocked `reminder`/`draw` before `vc set`, VC reset across new lotteries, DM + `PrivateThread` fallback + rollback |
| [tests/ticketBlueprint.test.js](tests/ticketBlueprint.test.js) | Two-file loader validation, error classes, cleanliness pre-flight & `BAKED` overlap rejection, multi-theme pixel invariance (`0` white patches & `0` overflow across dark gradients/transparent avatars), snapshot DB persistence across restarts, active/old file replacement isolation, reissue preservation, legacy compatibility |
| [tests/strangerzRaffleBlueprint.test.js](tests/strangerzRaffleBlueprint.test.js) | Live `assets/ticket-blueprint/ticket_blueprint.png` + `details.json` validation (`2172×724`, `schemaVersion: 2`, `placeholderCleanup.enabled=false`), byte-for-byte pixel preservation outside overlay boxes & zero white halos, bare `,start` snapshot capture without server/clock fallback |
| [tests/istTime.test.js](tests/istTime.test.js), [tests/logger.test.js](tests/logger.test.js), [tests/pagination.test.js](tests/pagination.test.js), [tests/ping.test.js](tests/ping.test.js), [tests/ui.test.js](tests/ui.test.js) | IST boundary math, secret/CRLF log scrubbing, Secondary pagination ownership, cold-start `Syncing` ping, Rose Purple theme & safe mentions |

---

## 6. Complete Unabridged Source Code

Below is the exact verbatim source code of every configuration, blueprint definition, and `src/` module in the repository (`package.json`, `.env.example`, `.gitignore`, `assets/ticket-blueprint/README.md`, `assets/ticket-blueprint/details.json`, `assets/ticket-blueprints/README.md`, and all `38` files under `src/`).

### File Index (44 Files)

- **6.1 Configuration, Manifest & Ticket Blueprint Assets**: `package.json`, `.env.example`, `.gitignore`, `assets/ticket-blueprint/README.md`, `assets/ticket-blueprint/details.json`, `assets/ticket-blueprints/README.md`
- **6.2 Entry Point, Environment & Bot Lifecycle**: `src/index.js`, `src/bot.js`, `src/config/env.js`
- **6.3 Core Prefix Command Engine**: `src/core/parser.js`, `src/core/commandRegistry.js`, `src/core/dispatcher.js`
- **6.4 SQLite Database & Transactional Stores**: `src/db/database.js`, `src/db/statsStore.js`, `src/db/vcStore.js`, `src/db/giveawayStore.js`, `src/db/lotteryStore.js`
- **6.5 Ticket Blueprint Loader, Sharp/SVG Renderer, Delivery & Scheduler Services**: `src/services/ticketBlueprintRegistry.js`, `src/services/ticketRenderer.js`, `src/services/ticketDelivery.js`, `src/services/giveawayScheduler.js`
- **6.6 Gateway Events & Button Interaction Handlers**: `src/events/giveawayReactionHandler.js`, `src/interactions/lotteryConfirmHandler.js`, `src/interactions/paginationHandler.js`
- **6.7 Discord UI Theme & Embed Builders**: `src/ui/theme.js`, `src/ui/embedBuilder.js`, `src/ui/leaderboardView.js`, `src/ui/giveawayView.js`, `src/ui/lotteryView.js`
- **6.8 Prefix Commands**: `src/commands/index.js`, `src/commands/ping.js`, `src/commands/m.js`, `src/commands/vc.js`, `src/commands/lb.js`, `src/commands/channelLock.js`, `src/commands/giveaway.js`, `src/commands/lottery.js`, `src/commands/blueprint.js`
- **6.9 Security, Validation, Time & Logging Utilities**: `src/utils/duration.js`, `src/utils/istTime.js`, `src/utils/logger.js`, `src/utils/rateLimiter.js`, `src/utils/userResolver.js`, `src/utils/validation.js`

---

### 6.1 Configuration, Manifest & Ticket Blueprint Assets

#### `package.json`

```json
{
  "name": "musafir-event-manager",
  "version": "0.1.0",
  "description": "Discord Event Management Bot with prefix command engine and Rose Purple UI",
  "private": true,
  "type": "module",
  "main": "src/index.js",
  "engines": {
    "node": ">=20.12.0"
  },
  "scripts": {
    "start": "node src/index.js",
    "test": "node --test tests/*.test.js"
  },
  "dependencies": {
    "discord.js": "^14.28.1",
    "dotenv": "^18.0.10",
    "sharp": "^0.35.6"
  }
}
```

#### `.env.example`

```dotenv
# Copy this file to .env and fill in real values locally (never commit .env)
DISCORD_TOKEN=your_discord_bot_token_here
GOD_IDS=000000000000000000,000000000000000000
```

#### `.gitignore`

```gitignore
# Environment & Secrets (NEVER commit real credentials)
.env
.env.*
!.env.example
.envrc
*.pem
*.key
*.p12
*.pfx
*.jks
*.keystore
credentials.json
service-account*.json
secrets.json
secrets.yaml
secrets.yml
.npmrc
.pypirc

# Node.js Dependencies & Build Artifacts
node_modules/
dist/
build/
coverage/
.nyc_output/
*.tsbuildinfo

# Python Bytecode / Cache
__pycache__/
*.py[cod]

# Local Databases, Dumps, Backups & Logs
data/
*.sqlite
*.sqlite-wal
*.sqlite-shm
*.sqlite3
*.sqlite3-wal
*.sqlite3-shm
*.db
*.db-wal
*.db-shm
*.sql
*.dump
*.bak
logs/
*.log
npm-debug.log*
tmp/
temp/

# OS & Editor Artifacts (avoid leaking local env/launch configs)
.DS_Store
Thumbs.db
Desktop.ini
.vscode/launch.json
.idea/
*.swp
```

#### `assets/ticket-blueprint/README.md`

````markdown
# MUSAFIR MANAGER — Two-File Ticket Blueprint System

MUSAFIR MANAGER uses a simplified, single-blueprint setup consisting of **exactly two manually maintained files**:

```text
assets/ticket-blueprint/
  ticket_blueprint.png   # Original ChatGPT ticket artwork (never overwritten, stretched, or redesigned)
  details.json           # Complete versioned configuration (schemaVersion: 2, 0..100% coordinates)
```

For every new event, simply replace `ticket_blueprint.png` and update `details.json`.

---

## Complete `details.json` Schema (`schemaVersion: 2`)

All coordinates (`x`, `y`, `width`, `height`) MUST use **normalized percentages from `0` to `100`**, measured from the **top-left corner** of the image. Mixing `0..1` fractions is rejected during validation.

```json
{
  "schemaVersion": 2,
  "image": {
    "filename": "ticket_blueprint.png",
    "width": 2172,
    "height": 724,
    "format": "png",
    "coordinateSystem": {
      "unit": "percent",
      "origin": "top-left",
      "range": [0, 100]
    },
    "preservation": {
      "preserveOriginalArtwork": true,
      "preserveAspectRatio": true,
      "neverOverwriteSourceImage": true,
      "staticArtworkMustNotBeRedrawn": true,
      "renderOutputFormat": "png"
    }
  },
  "event": {
    "title": "STRANGERZ RAFFLE",
    "subtitle": "Raffle Event",
    "hostName": "RASHIKA",
    "date": "DEC 25, 2026",
    "time": "09:00 PM IST",
    "inviteLink": "discord.gg/musafir",
    "prizePool": "1000 INR",
    "quote": "Join • Participate • Win",
    "description": "Official Musafir Community Raffle Ticket",
    "customFields": {
      "tier": "VIP PASS"
    }
  },
  "avatar": {
    "x": 80.11,
    "y": 24.72,
    "width": 7.92,
    "height": 23.76,
    "shape": "circle",
    "crop": { "fit": "cover", "position": "centre" },
    "border": { "color": "#40583B", "widthPx": 0 },
    "preserveSurroundingArtwork": true
  },
  "placeholderCleanup": {
    "enabled": false,
    "method": "none"
  },
  "textElements": [
    {
      "id": "baked_subtitle",
      "label": "Raffle Event",
      "classification": "BAKED",
      "x": 25.83,
      "y": 43.92,
      "width": 26.2,
      "height": 8.15
    },
    {
      "id": "event_title",
      "label": "Main event title",
      "classification": "EVENT_DYNAMIC",
      "source": "event.title",
      "x": 14.5,
      "y": 24.5,
      "width": 47.5,
      "height": 19.0,
      "fontFamily": "serif",
      "fontSize": 112,
      "fontWeight": "700",
      "color": "#40583B",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 0,
      "rotateDeg": 0,
      "fitText": "shrink-to-fit"
    },
    {
      "id": "ticket_number",
      "label": "Sequential zero-padded ticket number",
      "classification": "USER_DYNAMIC",
      "source": "ticket.number",
      "placements": [
        {
          "x": 74.8,
          "y": 72.2,
          "width": 18.5,
          "height": 8.8,
          "fontFamily": "serif",
          "fontSize": 56,
          "fontWeight": "700",
          "color": "#40583B",
          "align": "center",
          "baseline": "middle",
          "padLength": 4,
          "fitText": "shrink-to-fit"
        }
      ]
    },
    {
      "id": "footer_note",
      "label": "Custom static-to-event note",
      "classification": "MANUAL_DYNAMIC",
      "text": "NON-TRANSFERABLE PASS",
      "x": 30,
      "y": 90,
      "width": 40,
      "height": 6,
      "fontFamily": "sans-serif",
      "fontSize": 22,
      "fontWeight": "600",
      "color": "#40583B",
      "align": "center",
      "baseline": "middle"
    }
  ]
}
```

### Text Classification Reference
1. **`BAKED`** — Static artwork/labels painted inside `ticket_blueprint.png`. Never touched by the renderer; any overlapping avatar or dynamic element causes validation failure.
2. **`EVENT_DYNAMIC`** — Resolved strictly from `details.json`'s `event` block (never overwritten by Discord guild name or clock fallbacks). Supported sources:
   `event.title`, `event.subtitle`, `event.hostName`, `event.date`, `event.displayDate`, `event.time`, `event.displayTime`, `event.inviteLink`, `event.prizePool`, `event.quote`, `event.description`, `event.custom.<key>`.
3. **`USER_DYNAMIC`** — Resolved dynamically from Discord & SQLite ticket records. Supported sources:
   `user.username`, `user.displayName`, `user.id`, `ticket.number`, `ticket.claimDate`.
4. **`MANUAL_DYNAMIC`** — Admin-configured custom string declared directly in `text`.

---

## Clean Artwork Rule (Zero Runtime Cleanup Patches)

1. **`ticket_blueprint.png` must have genuinely blank dynamic regions** containing only its own clean background texture/gradient (no printed `{PLACEHOLDER}` text).
2. **`placeholderCleanup.enabled` must stay `false`** (`"method": "none"`) for `schemaVersion: 2`, and dynamic fields must omit `"placeholderText"`.
3. During `,bp validate` and `,start`, the validator inspects every dynamic bounding box via Sharp (`verifyCleanDynamicAreas`) and rejects blueprints containing printed text or high-contrast ink artifacts.
4. At render time, every pixel outside the vector SVG `<text>` glyph strokes and clipped circular/rounded/square avatar boundaries stays bit-for-bit identical (`0` changed pixels, zero white/cloudy cleanup patches on any color theme).

## Event Workflow & Immutable SQLite Snapshots

1. **Prepare files:** Replace `assets/ticket-blueprint/ticket_blueprint.png` and edit `assets/ticket-blueprint/details.json`.
2. **Validate:** Run `,bp validate` to verify PNG decoding, exact dimensions, `details.json` schema, event values, zero `BAKED` overlaps, and local placeholder identification.
3. **Preview:** Run `,bp preview` or `,bp preview @user` to inspect a sample rendered ticket PNG.
4. **Start lottery:** Run `,start` and confirm **Yes**.
   - On confirmation, MUSAFIR MANAGER atomically captures the exact PNG bytes (`BLOB`), `details.json` text, and SHA-256 checksums into the SQLite `STRICT` table `guild_lottery_ticket_blueprints`.
5. **Safe file updates anytime:** You can replace `ticket_blueprint.png` and `details.json` for your next event even while the current lottery is active — every participant claim (`,claim`) and `,bp reissue @user` for an active or past lottery renders strictly from its own immutable SQLite snapshot.
````

#### `assets/ticket-blueprint/details.json`

```json
{
  "schemaVersion": 2,
  "image": {
    "filename": "ticket_blueprint.png",
    "width": 2172,
    "height": 724,
    "format": "png",
    "coordinateSystem": {
      "unit": "percent",
      "origin": "top-left",
      "range": [0, 100]
    },
    "preservation": {
      "preserveOriginalArtwork": true,
      "preserveAspectRatio": true,
      "neverOverwriteSourceImage": true,
      "staticArtworkMustNotBeRedrawn": true,
      "renderOutputFormat": "png"
    }
  },
  "event": {
    "title": "STRANGERZ RAFFLE",
    "subtitle": "Raffle Event",
    "hostName": "RASHIKA",
    "date": "DEC 25, 2026",
    "time": "09:00 PM IST",
    "inviteLink": "discord.gg/musafir",
    "prizePool": "1000 INR",
    "quote": "Join • Participate • Win",
    "description": "Official Musafir Community Raffle Ticket",
    "customFields": {}
  },
  "avatar": {
    "x": 80.11,
    "y": 24.72,
    "width": 7.92,
    "height": 23.76,
    "shape": "circle",
    "crop": {
      "fit": "cover",
      "position": "centre"
    },
    "border": {
      "color": "#40583B",
      "widthPx": 0
    },
    "preserveSurroundingArtwork": true
  },
  "placeholderCleanup": {
    "enabled": false,
    "method": "none"
  },
  "textElements": [
    {
      "id": "baked_subtitle",
      "label": "Raffle Event",
      "classification": "BAKED",
      "x": 25.83,
      "y": 43.92,
      "width": 26.2,
      "height": 8.15
    },
    {
      "id": "baked_tagline",
      "label": "JOIN • PARTICIPATE • WIN",
      "classification": "BAKED",
      "x": 19.98,
      "y": 52.9,
      "width": 37.06,
      "height": 7.18
    },
    {
      "id": "baked_ticket_no_label",
      "label": "TICKET NO.",
      "classification": "BAKED",
      "x": 76.98,
      "y": 68.23,
      "width": 13.03,
      "height": 3.87
    },
    {
      "id": "baked_claimed_on_label",
      "label": "CLAIMED ON:",
      "classification": "BAKED",
      "x": 73.71,
      "y": 82.18,
      "width": 7.5,
      "height": 4.83
    },
    {
      "id": "event_host_name",
      "label": "Vertical event host attribution on left border",
      "classification": "EVENT_DYNAMIC",
      "source": "event.hostName",
      "x": 4.7,
      "y": 15.0,
      "width": 4.5,
      "height": 68.0,
      "fontFamily": "sans-serif",
      "fontSize": 32,
      "fontWeight": "700",
      "color": "#40583B",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 2,
      "rotateDeg": 270,
      "fitText": "shrink-to-fit",
      "prefix": "HOSTED BY: ",
      "uppercase": true
    },
    {
      "id": "event_title",
      "label": "Main event title banner",
      "classification": "EVENT_DYNAMIC",
      "source": "event.title",
      "x": 14.5,
      "y": 24.5,
      "width": 47.5,
      "height": 19.0,
      "fontFamily": "serif",
      "fontSize": 112,
      "fontWeight": "700",
      "color": "#40583B",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 0,
      "rotateDeg": 0,
      "fitText": "shrink-to-fit"
    },
    {
      "id": "event_date",
      "label": "Event date column on main panel",
      "classification": "EVENT_DYNAMIC",
      "source": "event.date",
      "x": 22.2,
      "y": 65.5,
      "width": 15.8,
      "height": 7.5,
      "fontFamily": "sans-serif",
      "fontSize": 39,
      "fontWeight": "600",
      "color": "#526A4A",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 3,
      "rotateDeg": 0,
      "fitText": "shrink-to-fit"
    },
    {
      "id": "event_time",
      "label": "Event time column on main panel",
      "classification": "EVENT_DYNAMIC",
      "source": "event.time",
      "x": 39.7,
      "y": 65.5,
      "width": 19.0,
      "height": 7.5,
      "fontFamily": "sans-serif",
      "fontSize": 39,
      "fontWeight": "600",
      "color": "#526A4A",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 3,
      "rotateDeg": 0,
      "fitText": "shrink-to-fit"
    },
    {
      "id": "user_username",
      "label": "Participant Discord username under portrait wreath",
      "classification": "USER_DYNAMIC",
      "source": "user.username",
      "x": 76.1,
      "y": 54.5,
      "width": 15.6,
      "height": 9.0,
      "fontFamily": "cursive",
      "fontSize": 52,
      "fontWeight": "500",
      "color": "#526A4A",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 0,
      "rotateDeg": 0,
      "fitText": "shrink-to-fit"
    },
    {
      "id": "ticket_number",
      "label": "Sequential zero-padded ticket number on stub",
      "classification": "USER_DYNAMIC",
      "source": "ticket.number",
      "x": 74.8,
      "y": 72.2,
      "width": 18.5,
      "height": 8.8,
      "fontFamily": "serif",
      "fontSize": 56,
      "fontWeight": "700",
      "color": "#40583B",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 0,
      "rotateDeg": 0,
      "padLength": 4,
      "fitText": "shrink-to-fit"
    },
    {
      "id": "ticket_claim_date",
      "label": "Claim date timestamp next to CLAIMED ON:",
      "classification": "USER_DYNAMIC",
      "source": "ticket.claimDate",
      "x": 83.05,
      "y": 85.4,
      "width": 10.2,
      "height": 3.5,
      "fontFamily": "sans-serif",
      "fontSize": 21,
      "fontWeight": "600",
      "color": "#526A4A",
      "align": "left",
      "baseline": "middle",
      "letterSpacing": 1.5,
      "rotateDeg": 0,
      "dateFormat": "ist_date_upper",
      "fitText": "shrink-to-fit"
    }
  ]
}
```

#### `assets/ticket-blueprints/README.md`

```markdown
# Legacy Multi-Blueprint Archive (Deprecated for New Events)

> **Deprecated for new events:** MUSAFIR MANAGER now uses the simplified two-file ticket system in [`assets/ticket-blueprint/`](../ticket-blueprint/README.md):
> - `assets/ticket-blueprint/ticket_blueprint.png`
> - `assets/ticket-blueprint/details.json`

This folder (`assets/ticket-blueprints/`) is kept **read-only solely for pre-migration historical lottery records** created before `guild_lottery_ticket_blueprints` snapshots were introduced. New lotteries started via `,start` capture immutable snapshots directly from `assets/ticket-blueprint/` and never discover or select folders here.
```

---

### 6.2 Entry Point, Environment & Bot Lifecycle

#### `src/index.js`

```javascript
import { loadConfig } from './config/env.js';
import { createLogger, formatActivationBanner, sanitizeSecretText } from './utils/logger.js';
import { openDatabase } from './db/database.js';
import { createStatsStore } from './db/statsStore.js';
import { createVcStore } from './db/vcStore.js';
import { createGiveawayStore } from './db/giveawayStore.js';
import { createLotteryStore } from './db/lotteryStore.js';
import { createBot } from './bot.js';

function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    process.stderr.write(`Bot startup failed: ${sanitizeSecretText(err?.message || err)}\n`);
    process.exit(1);
  }

  const secrets = [config.discordToken];
  const logger = createLogger({
    level: config.logLevel,
    secrets,
    logFilePath: config.logFilePath,
  });

  const db = openDatabase(config.dbPath);
  const statsStore = createStatsStore(db);
  const vcStore = createVcStore(db);
  const giveawayStore = createGiveawayStore(db);
  const lotteryStore = createLotteryStore(db);
  const client = createBot({
    config,
    logger,
    statsStore,
    vcStore,
    giveawayStore,
    lotteryStore,
    onActivated: (info) => {
      process.stdout.write(formatActivationBanner(info));
    },
  });

  let closing = false;
  async function shutdown(signal) {
    if (closing) return;
    closing = true;
    client.markShuttingDown();
    try {
      vcStore.flushAllActive({ closeSessions: true });
    } catch (err) {
      logger.error({ event: 'vc_flush_error', err });
    }
    logger.info({ event: 'bot_shutdown', signal });
    try {
      await client.destroy();
    } catch (err) {
      logger.error({ event: 'shutdown_error', err });
    }
    try {
      db.close();
    } catch (err) {
      logger.error({ event: 'db_close_error', err });
    }
    await logger.close();
    process.exit(0);
  }

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ event: 'unhandled_rejection', err: reason instanceof Error ? reason : String(reason) });
  });

  client.login(config.discordToken).catch(async (err) => {
    logger.error({ event: 'login_failed', err });
    try {
      db.close();
    } catch {
      // ignore close failure on aborted boot
    }
    await logger.close();
    process.stderr.write(`Bot login failed: ${sanitizeSecretText(err?.message || err, secrets)}\n`);
    process.exit(1);
  });
}

main();
```

#### `src/bot.js`

```javascript
import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { allCommands, createCommands } from './commands/index.js';
import { createCommandRegistry } from './core/commandRegistry.js';
import { createDispatcher } from './core/dispatcher.js';
import { createPaginationHandler } from './interactions/paginationHandler.js';
import { createLotteryConfirmHandler } from './interactions/lotteryConfirmHandler.js';
import { createGiveawayReactionHandler } from './events/giveawayReactionHandler.js';
import { createGiveawayScheduler } from './services/giveawayScheduler.js';
import { createTicketBlueprintLoader } from './services/ticketBlueprintRegistry.js';

function isTrackableGuildMessage(message) {
  return Boolean(
    message &&
      message.guildId &&
      message.author &&
      !message.author.bot &&
      !message.webhookId &&
      !message.system
  );
}

/**
 * Instantiates and wires the Discord.js Client without immediately logging in (DI-friendly).
 */
export function createBot({
  config,
  logger,
  statsStore = null,
  vcStore = null,
  giveawayStore = null,
  lotteryStore = null,
  commands,
  onActivated = null,
}) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMessageReactions,
    ],
    partials: [Partials.Channel, Partials.Message, Partials.Reaction],
    allowedMentions: { parse: [], repliedUser: false },
  });

  const pendingConfirms = new Map();
  const blueprintLoader = lotteryStore ? createTicketBlueprintLoader() : null;
  const commandList =
    commands ??
    (statsStore || vcStore || giveawayStore || lotteryStore
      ? createCommands({
          statsStore,
          vcStore,
          giveawayStore,
          lotteryStore,
          blueprintLoader,
          pendingConfirms,
          logger,
        })
      : allCommands);
  const registry = createCommandRegistry(commandList);
  const dispatch = createDispatcher({
    prefix: config.prefix,
    godIds: config.godIds,
    registry,
    logger,
  });
  const handlePagination =
    statsStore || vcStore || lotteryStore
      ? createPaginationHandler({ statsStore, vcStore, lotteryStore, logger })
      : null;
  const handleLotteryConfirm = lotteryStore
    ? createLotteryConfirmHandler({
        lotteryStore,
        pendingConfirms,
        godIds: config.godIds,
        blueprintLoader,
        client,
        logger,
      })
    : null;
  const giveawayReactions = giveawayStore ? createGiveawayReactionHandler({ giveawayStore, logger }) : null;
  const giveawayScheduler = giveawayStore
    ? createGiveawayScheduler({ giveawayStore, client, logger })
    : null;
  let shuttingDown = false;
  client.markShuttingDown = () => {
    shuttingDown = true;
    giveawayScheduler?.stop();
  };

  client.once(Events.ClientReady, (readyClient) => {
    if (vcStore) {
      try {
        vcStore.reconcileReadyGuilds(readyClient.guilds?.cache?.values?.() ?? []);
      } catch (err) {
        logger.error({ event: 'vc_reconcile_failed', err });
      }
    }
    giveawayScheduler?.start();
    const commandNames = registry.list().map((cmd) => cmd.name);
    logger.info({
      event: 'bot_ready',
      botTag: readyClient.user.tag,
      guildCount: readyClient.guilds.cache.size,
      commandCount: commandNames.length,
      prefix: config.prefix,
      godCount: config.godIds.size,
    });
    if (typeof onActivated === 'function') {
      onActivated({
        botTag: readyClient.user.tag,
        guildCount: readyClient.guilds.cache.size,
        commandNames,
        prefix: config.prefix,
        godCount: config.godIds.size,
      });
    }
  });

  client.on(Events.MessageCreate, (message) => {
    if (shuttingDown) return;
    if (statsStore && isTrackableGuildMessage(message)) {
      try {
        statsStore.recordMessage({
          guildId: message.guildId,
          userId: message.author.id,
          messageId: message.id,
          timestampMs: message.createdTimestamp || Date.now(),
        });
      } catch (err) {
        logger.error({ event: 'stats_record_failed', guildId: message.guildId, err });
      }
    }
    void dispatch(message);
  });

  client.on(Events.InteractionCreate, (interaction) => {
    if (shuttingDown) return;
    const onError = (err) => {
      logger.error({
        event: 'interaction_error',
        guildId: interaction?.guildId ?? 'dm',
        userId: interaction?.user?.id ?? 'unknown',
        err,
      });
    };
    if (handlePagination) void handlePagination(interaction).catch(onError);
    if (handleLotteryConfirm) void handleLotteryConfirm(interaction).catch(onError);
  });

  client.on(Events.MessageReactionAdd, (reaction, user) => {
    if (shuttingDown || !giveawayReactions) return;
    void giveawayReactions.onReactionAdd(reaction, user).catch((err) => {
      logger.error({ event: 'giveaway_reaction_error', err });
    });
  });

  client.on(Events.MessageReactionRemove, (reaction, user) => {
    if (shuttingDown || !giveawayReactions) return;
    void giveawayReactions.onReactionRemove(reaction, user).catch((err) => {
      logger.error({ event: 'giveaway_reaction_error', err });
    });
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (shuttingDown || !vcStore) return;
    try {
      vcStore.handleVoiceStateUpdate(oldState, newState);
    } catch (err) {
      logger.error({
        event: 'vc_record_failed',
        guildId: (newState ?? oldState)?.guild?.id ?? 'unknown',
        err,
      });
    }
  });

  client.on(Events.ShardResume, (id, replayedEvents) => {
    if (shuttingDown) return;
    logger.info({ event: 'shard_resume', shardId: id, replayedEvents });
  });

  client.on(Events.ShardDisconnect, (_event, id) => {
    if (shuttingDown) return;
    logger.warn({ event: 'shard_disconnect', shardId: id });
  });

  client.on(Events.ShardReconnecting, (id) => {
    if (shuttingDown) return;
    logger.info({ event: 'shard_reconnecting', shardId: id });
  });

  client.on(Events.Error, (err) => {
    logger.error({ event: 'client_error', err });
  });

  client.on(Events.Warn, (warning) => {
    logger.warn({ event: 'client_warn', warning });
  });

  client.rest.on('rateLimited', (info) => {
    logger.warn({
      event: 'rest_rate_limited',
      route: info.route,
      retryAfterMs: info.retryAfter,
      global: info.global,
    });
  });

  return client;
}
```

#### `src/config/env.js`

```javascript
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
```

---

### 6.3 Core Prefix Command Engine

#### `src/core/parser.js`

```javascript
const MAX_MESSAGE_LENGTH = 2000;
const MAX_ARGS = 50;
const COMMAND_TOKEN_RE = /^[a-z0-9_-]{1,32}$/i;

function splitCommandLine(rawText) {
  const tokens = rawText.trim().split(/\s+/);
  const head = tokens[0] ?? '';
  if (!COMMAND_TOKEN_RE.test(head)) return null;
  return {
    token: head.toLowerCase(),
    args: tokens.slice(1, 1 + MAX_ARGS),
  };
}

/**
 * Parses incoming Discord messages for prefix commands (`,`) or GOD_IDS prefixless bypass.
 * ASVS V2.2 / V12.1: drops bots, webhooks, system messages, oversized text, and unsafe tokens.
 * @param {import('discord.js').Message} message
 * @param {{prefix: string, godIds: Set<string>, registry: ReturnType<import('./commandRegistry.js').createCommandRegistry>}} options
 */
export function parseMessageCommand(message, { prefix = ',', godIds, registry }) {
  if (!message || !message.author) return null;
  if (message.author.bot || message.webhookId || message.system) return null;
  if (typeof message.content !== 'string') return null;

  const content = message.content;
  if (content.length === 0 || content.length > MAX_MESSAGE_LENGTH) return null;

  const trimmed = content.trim();
  if (!trimmed) return null;

  const isGod = Boolean(godIds && typeof godIds.has === 'function' && godIds.has(message.author.id));

  if (trimmed.startsWith(prefix)) {
    const afterPrefix = trimmed.slice(prefix.length);
    if (!afterPrefix || /^\s/.test(afterPrefix)) return null;
    const parsed = splitCommandLine(afterPrefix);
    if (!parsed) return null;
    const command = registry.get(parsed.token);
    if (!command) return null;
    return {
      commandName: command.name,
      command,
      args: parsed.args,
      invokedBy: 'prefix',
      isGod,
    };
  }

  // Only verified GOD_IDS may invoke registered commands without the prefix
  if (!isGod) return null;

  const parsed = splitCommandLine(trimmed);
  if (!parsed) return null;
  const command = registry.get(parsed.token);
  if (!command) return null;

  return {
    commandName: command.name,
    command,
    args: parsed.args,
    invokedBy: 'god-bypass',
    isGod: true,
  };
}
```

#### `src/core/commandRegistry.js`

```javascript
const COMMAND_NAME_RE = /^[a-z0-9_-]{1,32}$/;

function assertValidToken(token, kind) {
  const normalized = String(token ?? '').trim().toLowerCase();
  if (!COMMAND_NAME_RE.test(normalized)) {
    throw new Error(`Invalid command ${kind}: must match /^[a-z0-9_-]{1,32}$/`);
  }
  return normalized;
}

/**
 * Stores commands and aliases in a prototype-safe Map registry (CWE-1321 resistant).
 * @param {Array<{name: string, aliases?: string[], description: string, guildOnly?: boolean, godOnly?: boolean, cooldownMs?: number, requiredPermissions?: bigint[], execute: Function}>} commandDefs
 */
export function createCommandRegistry(commandDefs = []) {
  const commands = new Map();
  const aliases = new Map();

  for (const def of commandDefs) {
    if (!def || typeof def.execute !== 'function') {
      throw new Error('Command definition must provide an execute function');
    }

    const name = assertValidToken(def.name, 'name');
    if (commands.has(name) || aliases.has(name)) {
      throw new Error(`Duplicate command identifier: ${name}`);
    }

    const normalizedAliases = [];
    for (const alias of def.aliases ?? []) {
      const normalizedAlias = assertValidToken(alias, 'alias');
      if (commands.has(normalizedAlias) || aliases.has(normalizedAlias)) {
        throw new Error(`Duplicate command alias: ${normalizedAlias}`);
      }
      aliases.set(normalizedAlias, name);
      normalizedAliases.push(normalizedAlias);
    }

    commands.set(
      name,
      Object.freeze({
        name,
        aliases: Object.freeze(normalizedAliases),
        description: String(def.description ?? ''),
        guildOnly: Boolean(def.guildOnly),
        godOnly: Boolean(def.godOnly),
        cooldownMs: Math.max(0, Number(def.cooldownMs ?? 2000)),
        requiredPermissions: Object.freeze([...(def.requiredPermissions ?? [])]),
        anyPermissions: Object.freeze([...(def.anyPermissions ?? [])]),
        execute: def.execute,
      })
    );
  }

  return Object.freeze({
    get(token) {
      const key = String(token ?? '').trim().toLowerCase();
      if (!COMMAND_NAME_RE.test(key)) return undefined;
      return commands.get(key) ?? commands.get(aliases.get(key));
    },
    has(token) {
      return Boolean(this.get(token));
    },
    list() {
      return [...commands.values()];
    },
  });
}
```

#### `src/core/dispatcher.js`

```javascript
import crypto from 'node:crypto';
import { RateLimiter } from '../utils/rateLimiter.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { parseMessageCommand } from './parser.js';

function createDenialPayload({ title, subtitle, line, prefix }) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        lines: line ? [line] : [],
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}

function getCooldownLimiter(commandLimiters, command) {
  if (command.cooldownMs <= 0) return null;
  let limiter = commandLimiters.get(command.name);
  if (!limiter) {
    limiter = new RateLimiter({
      windowMs: command.cooldownMs,
      maxRequests: 1,
      maxEntries: 5000,
    });
    commandLimiters.set(command.name, limiter);
  }
  return limiter;
}

function checkAuthorization(message, parsed) {
  const { command, isGod } = parsed;
  if (command.godOnly && !isGod) {
    return {
      allowed: false,
      reason: 'god_only',
      title: 'Access Denied',
      subtitle: 'You do not have permission to run this command.',
    };
  }
  if (command.guildOnly && !message.guildId) {
    return {
      allowed: false,
      reason: 'guild_only',
      title: 'Server Required',
      subtitle: 'This command can only be used inside a Discord server.',
    };
  }
  const hasRequired = command.requiredPermissions.length > 0;
  const hasAny = command.anyPermissions?.length > 0;
  if ((hasRequired || hasAny) && !isGod) {
    if (!message.guildId) {
      return {
        allowed: false,
        reason: 'guild_only_permission_check',
        title: 'Server Required',
        subtitle: 'This command requires server permissions.',
      };
    }
    const memberPerms = message.member?.permissions;
    const permOk =
      memberPerms &&
      typeof memberPerms.has === 'function' &&
      (!hasRequired || memberPerms.has(command.requiredPermissions)) &&
      (!hasAny || command.anyPermissions.some((perm) => memberPerms.has(perm)));
    if (!permOk) {
      return {
        allowed: false,
        reason: 'missing_permissions',
        title: 'Access Denied',
        subtitle: 'You do not have the required server permissions for this command.',
      };
    }
  }
  return { allowed: true };
}

/**
 * Builds the central prefix command dispatcher with authz, throttling, logging, and safe errors.
 */
export function createDispatcher({ prefix, godIds, registry, logger, rateLimiter }) {
  const userLimiter = rateLimiter ?? new RateLimiter({ windowMs: 5000, maxRequests: 5 });
  const commandLimiters = new Map();

  return async function dispatch(message) {
    const parsed = parseMessageCommand(message, { prefix, godIds, registry });
    if (!parsed) return;

    const correlationId = crypto.randomUUID();
    const userId = message.author.id;
    const guildId = message.guildId ?? 'dm';

    const authz = checkAuthorization(message, parsed);
    if (!authz.allowed) {
      logger.warn({
        event: 'command_denied',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
        reason: authz.reason,
      });
      await message.reply(
        createDenialPayload({ title: authz.title, subtitle: authz.subtitle, prefix })
      );
      return;
    }

    const globalLimit = userLimiter.consume(userId);
    const cmdLimiter = getCooldownLimiter(commandLimiters, parsed.command);
    const cmdLimit = cmdLimiter ? cmdLimiter.consume(userId) : { allowed: true, retryAfterMs: 0 };

    if (!globalLimit.allowed || !cmdLimit.allowed) {
      const waitSec = Math.max(
        1,
        Math.ceil(Math.max(globalLimit.retryAfterMs, cmdLimit.retryAfterMs) / 1000)
      );
      logger.warn({
        event: 'command_rate_limited',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
      });
      await message.reply(
        createDenialPayload({
          title: 'Slow Down',
          subtitle: `Please wait **${waitSec}s** before running another command.`,
          prefix,
        })
      );
      return;
    }

    try {
      await parsed.command.execute({
        message,
        args: parsed.args,
        prefix,
        isGod: parsed.isGod,
        invokedBy: parsed.invokedBy,
        correlationId,
      });
      logger.info({
        event: 'command_executed',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
        invokedBy: parsed.invokedBy,
      });
    } catch (err) {
      // ASVS V7 / V16.5: log internals server-side (redacted) and reply with opaque correlation ID only
      logger.error({
        event: 'command_error',
        correlationId,
        guildId,
        userId,
        command: parsed.commandName,
        err,
      });
      await message.reply(
        createDenialPayload({
          title: 'Command Failed',
          subtitle: 'Something went wrong while running that command.',
          line: `Reference: \`${correlationId.slice(0, 8)}\``,
          prefix,
        })
      ).catch(() => {});
    }
  };
}
```

---

### 6.4 SQLite Database & Transactional Stores

#### `src/db/database.js`

```javascript
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS guild_user_totals (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  total_messages INTEGER NOT NULL DEFAULT 0 CHECK (total_messages >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_totals_guild_rank
  ON guild_user_totals (guild_id, total_messages DESC, user_id ASC);

CREATE TABLE IF NOT EXISTS guild_user_daily (
  guild_id TEXT NOT NULL,
  day_ist TEXT NOT NULL,
  user_id TEXT NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0 CHECK (message_count >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, day_ist, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_daily_guild_day_rank
  ON guild_user_daily (guild_id, day_ist, message_count DESC, user_id ASC);

CREATE TABLE IF NOT EXISTS guild_vc_totals (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  vc_ms INTEGER NOT NULL DEFAULT 0 CHECK (vc_ms >= 0),
  mute_ms INTEGER NOT NULL DEFAULT 0 CHECK (mute_ms >= 0),
  deaf_ms INTEGER NOT NULL DEFAULT 0 CHECK (deaf_ms >= 0),
  afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0),
  stream_ms INTEGER NOT NULL DEFAULT 0 CHECK (stream_ms >= 0),
  video_ms INTEGER NOT NULL DEFAULT 0 CHECK (video_ms >= 0),
  sessions INTEGER NOT NULL DEFAULT 0 CHECK (sessions >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_vc_totals_rank
  ON guild_vc_totals (guild_id, vc_ms DESC, user_id ASC);

CREATE TABLE IF NOT EXISTS guild_vc_daily (
  guild_id TEXT NOT NULL,
  day_ist TEXT NOT NULL,
  user_id TEXT NOT NULL,
  vc_ms INTEGER NOT NULL DEFAULT 0 CHECK (vc_ms >= 0),
  mute_ms INTEGER NOT NULL DEFAULT 0 CHECK (mute_ms >= 0),
  deaf_ms INTEGER NOT NULL DEFAULT 0 CHECK (deaf_ms >= 0),
  afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0),
  stream_ms INTEGER NOT NULL DEFAULT 0 CHECK (stream_ms >= 0),
  video_ms INTEGER NOT NULL DEFAULT 0 CHECK (video_ms >= 0),
  sessions INTEGER NOT NULL DEFAULT 0 CHECK (sessions >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, day_ist, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_vc_daily_rank
  ON guild_vc_daily (guild_id, day_ist, vc_ms DESC, user_id ASC);

CREATE TABLE IF NOT EXISTS guild_vc_active_sessions (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  segment_start_ms INTEGER NOT NULL CHECK (segment_start_ms >= 0),
  is_muted INTEGER NOT NULL DEFAULT 0 CHECK (is_muted IN (0, 1)),
  is_deafened INTEGER NOT NULL DEFAULT 0 CHECK (is_deafened IN (0, 1)),
  is_afk INTEGER NOT NULL DEFAULT 0 CHECK (is_afk IN (0, 1)),
  is_streaming INTEGER NOT NULL DEFAULT 0 CHECK (is_streaming IN (0, 1)),
  is_video INTEGER NOT NULL DEFAULT 0 CHECK (is_video IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) STRICT;

CREATE TABLE IF NOT EXISTS guild_giveaways (
  id TEXT NOT NULL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  host_id TEXT NOT NULL,
  prize TEXT NOT NULL,
  banner_url TEXT,
  winner_count INTEGER NOT NULL CHECK (winner_count >= 1 AND winner_count <= 50),
  ends_at_ms INTEGER NOT NULL CHECK (ends_at_ms > 0),
  ended_at_ms INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  winners_json TEXT NOT NULL DEFAULT '[]',
  reroll_count INTEGER NOT NULL DEFAULT 0 CHECK (reroll_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_giveaways_guild_msg
  ON guild_giveaways (guild_id, message_id);

CREATE INDEX IF NOT EXISTS idx_giveaways_due
  ON guild_giveaways (status, ends_at_ms);

CREATE TABLE IF NOT EXISTS guild_giveaway_entries (
  giveaway_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  entered_at_ms INTEGER NOT NULL CHECK (entered_at_ms > 0),
  PRIMARY KEY (giveaway_id, user_id),
  FOREIGN KEY (giveaway_id) REFERENCES guild_giveaways (id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lotteries (
  id TEXT NOT NULL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  vc_channel_id TEXT,
  blueprint_id TEXT,
  event_meta_json TEXT,
  host_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  started_at_ms INTEGER NOT NULL CHECK (started_at_ms > 0),
  ended_at_ms INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lottery_settings (
  guild_id TEXT NOT NULL PRIMARY KEY,
  vc_channel_id TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_lottery_one_active
  ON guild_lotteries (guild_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_lottery_guild_latest
  ON guild_lotteries (guild_id, started_at_ms DESC);

CREATE TABLE IF NOT EXISTS guild_lottery_tickets (
  lottery_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  ticket_number INTEGER NOT NULL CHECK (ticket_number >= 1),
  delivery_method TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_method IN ('pending', 'dm', 'thread')),
  thread_id TEXT,
  claimed_at_ms INTEGER NOT NULL CHECK (claimed_at_ms > 0),
  PRIMARY KEY (lottery_id, user_id),
  UNIQUE (lottery_id, ticket_number),
  FOREIGN KEY (lottery_id) REFERENCES guild_lotteries (id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lottery_winners (
  lottery_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 1 AND position <= 50),
  user_id TEXT NOT NULL,
  ticket_number INTEGER NOT NULL CHECK (ticket_number >= 1),
  reroll_count INTEGER NOT NULL DEFAULT 0 CHECK (reroll_count >= 0),
  drawn_at_ms INTEGER NOT NULL CHECK (drawn_at_ms > 0),
  PRIMARY KEY (lottery_id, position),
  UNIQUE (lottery_id, user_id),
  FOREIGN KEY (lottery_id) REFERENCES guild_lotteries (id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS guild_lottery_ticket_blueprints (
  lottery_id TEXT NOT NULL PRIMARY KEY,
  image_png BLOB NOT NULL,
  details_json TEXT NOT NULL,
  image_sha256 TEXT NOT NULL,
  details_sha256 TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms > 0),
  FOREIGN KEY (lottery_id) REFERENCES guild_lotteries (id) ON DELETE CASCADE
) STRICT;
`;

function ensureColumns(db, tableName, columnDefs) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name));
  for (const [colName, colSql] of columnDefs) {
    if (!existing.has(colName)) {
      db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colSql};`);
    }
  }
}

/**
 * Opens and configures a hardened SQLite connection with WAL, busy timeout, foreign keys,
 * and STRICT schema tables for message telemetry.
 * ASVS V5.3 / sqlite-development: validates local path and configures connection PRAGMAs.
 * @param {string} dbPath
 * @returns {DatabaseSync}
 */
export function openDatabase(dbPath = ':memory:') {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(SCHEMA_SQL);
    ensureColumns(db, 'guild_vc_totals', [['afk_ms', 'afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0)']]);
    ensureColumns(db, 'guild_vc_daily', [['afk_ms', 'afk_ms INTEGER NOT NULL DEFAULT 0 CHECK (afk_ms >= 0)']]);
    ensureColumns(db, 'guild_vc_active_sessions', [
      ['is_afk', 'is_afk INTEGER NOT NULL DEFAULT 0 CHECK (is_afk IN (0, 1))'],
    ]);
    ensureColumns(db, 'guild_giveaways', [['banner_url', 'banner_url TEXT']]);
    ensureColumns(db, 'guild_lotteries', [
      ['vc_channel_id', 'vc_channel_id TEXT'],
      ['blueprint_id', 'blueprint_id TEXT'],
      ['event_meta_json', 'event_meta_json TEXT'],
    ]);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    db.close();
    throw err;
  }

  return db;
}
```

#### `src/db/statsStore.js`

```javascript
import { getIstDayKey, getIstWeekStartKey } from '../utils/istTime.js';
import { assertSnowflake, clampInt } from '../utils/validation.js';

const VALID_MODES = new Set(['m', 'dm']);
const MAX_DEDUP_IDS = 5000;

/**
 * Parameterized, guild-scoped SQLite store for all-time and daily (IST) message counts.
 * ASVS V4.1 / V12.1: prepared statements only and strict guild_id scoping on every query.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{nowFn?: () => number}} [options]
 */
export function createStatsStore(db, { nowFn = () => Date.now() } = {}) {
  const recentMessageIds = new Set();

  const upsertTotalStmt = db.prepare(`
    INSERT INTO guild_user_totals (guild_id, user_id, total_messages, updated_at)
    VALUES (?, ?, 1, ?)
    ON CONFLICT (guild_id, user_id)
    DO UPDATE SET total_messages = total_messages + 1, updated_at = excluded.updated_at
  `);

  const upsertDailyStmt = db.prepare(`
    INSERT INTO guild_user_daily (guild_id, day_ist, user_id, message_count, updated_at)
    VALUES (?, ?, ?, 1, ?)
    ON CONFLICT (guild_id, day_ist, user_id)
    DO UPDATE SET message_count = message_count + 1, updated_at = excluded.updated_at
  `);

  const getUserTotalStmt = db.prepare(`
    SELECT total_messages FROM guild_user_totals WHERE guild_id = ? AND user_id = ?
  `);

  const getUserTotalRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_user_totals
    WHERE guild_id = ?
      AND (total_messages > ? OR (total_messages = ? AND user_id < ?))
  `);

  const getUserDailyStmt = db.prepare(`
    SELECT message_count FROM guild_user_daily WHERE guild_id = ? AND day_ist = ? AND user_id = ?
  `);

  const getUserWeeklyStmt = db.prepare(`
    SELECT COALESCE(SUM(message_count), 0) AS weekly_messages
    FROM guild_user_daily
    WHERE guild_id = ? AND user_id = ? AND day_ist >= ? AND day_ist <= ?
  `);

  const getUserDailyRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_user_daily
    WHERE guild_id = ? AND day_ist = ?
      AND (message_count > ? OR (message_count = ? AND user_id < ?))
  `);

  const countTotalUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_user_totals WHERE guild_id = ?
  `);

  const listTotalPageStmt = db.prepare(`
    SELECT user_id AS userId, total_messages AS count
    FROM guild_user_totals
    WHERE guild_id = ?
    ORDER BY total_messages DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  const countDailyUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_user_daily WHERE guild_id = ? AND day_ist = ?
  `);

  const listDailyPageStmt = db.prepare(`
    SELECT user_id AS userId, message_count AS count
    FROM guild_user_daily
    WHERE guild_id = ? AND day_ist = ?
    ORDER BY message_count DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  function rememberMessageId(messageId) {
    if (!messageId) return true;
    const key = String(messageId);
    if (recentMessageIds.has(key)) return false;
    if (recentMessageIds.size >= MAX_DEDUP_IDS) {
      const oldest = recentMessageIds.values().next().value;
      if (oldest !== undefined) recentMessageIds.delete(oldest);
    }
    recentMessageIds.add(key);
    return true;
  }

  return Object.freeze({
    recordMessage({ guildId, userId, messageId = null, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      if (!rememberMessageId(messageId)) return false;

      const dayKey = getIstDayKey(timestampMs);
      const isoNow = new Date(timestampMs).toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        upsertTotalStmt.run(gId, uId, isoNow);
        upsertDailyStmt.run(gId, dayKey, uId, isoNow);
        db.exec('COMMIT;');
        return true;
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    },

    getUserStats({ guildId, userId, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      const dayKey = getIstDayKey(timestampMs);
      const weekStartKey = getIstWeekStartKey(timestampMs);

      const totalRow = getUserTotalStmt.get(gId, uId);
      const totalMessages = totalRow ? Number(totalRow.total_messages) : 0;
      const totalRank = totalRow
        ? Number(getUserTotalRankStmt.get(gId, totalMessages, totalMessages, uId).rank)
        : null;

      const dailyRow = getUserDailyStmt.get(gId, dayKey, uId);
      const dailyMessages = dailyRow ? Number(dailyRow.message_count) : 0;
      const dailyRank = dailyRow
        ? Number(getUserDailyRankStmt.get(gId, dayKey, dailyMessages, dailyMessages, uId).rank)
        : null;

      const weeklyRow = getUserWeeklyStmt.get(gId, uId, weekStartKey, dayKey);
      const weeklyMessages = weeklyRow ? Number(weeklyRow.weekly_messages) : 0;

      return {
        guildId: gId,
        userId: uId,
        dayKey,
        weekStartKey,
        totalMessages,
        totalRank,
        weeklyMessages,
        dailyMessages,
        dailyRank,
        hasRecord: totalMessages > 0 || dailyMessages > 0,
      };
    },

    getLeaderboardPage({ guildId, mode = 'm', page = 1, pageSize = 10, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      if (!VALID_MODES.has(mode)) {
        throw new Error(`Invalid leaderboard mode: ${String(mode)}`);
      }
      const safePageSize = clampInt(pageSize, 1, 25, 10);
      const dayKey = getIstDayKey(timestampMs);

      const totalEntries =
        mode === 'm'
          ? Number(countTotalUsersStmt.get(gId).cnt)
          : Number(countDailyUsersStmt.get(gId, dayKey).cnt);

      const totalPages = Math.max(1, Math.ceil(totalEntries / safePageSize));
      const safePage = clampInt(page, 1, totalPages, 1);
      const offset = (safePage - 1) * safePageSize;

      const rows =
        mode === 'm'
          ? listTotalPageStmt.all(gId, safePageSize, offset)
          : listDailyPageStmt.all(gId, dayKey, safePageSize, offset);

      const entries = rows.map((row, index) => ({
        rank: offset + index + 1,
        userId: row.userId,
        count: Number(row.count),
      }));

      return {
        guildId: gId,
        mode,
        dayKey,
        timestampMs,
        page: safePage,
        pageSize: safePageSize,
        totalEntries,
        totalPages,
        entries,
      };
    },
  });
}
```

#### `src/db/vcStore.js`

```javascript
import { getIstDayKey, getIstWeekStartKey, getMsUntilNextIstMidnight } from '../utils/istTime.js';
import { SNOWFLAKE_RE, assertSnowflake, clampInt } from '../utils/validation.js';

const VALID_VC_MODES = new Set(['vc', 'dvc']);
const MAX_IST_SPLIT_CHUNKS = 366;

/**
 * Splits a continuous [startMs, endMs] voice interval into daily IST buckets (UTC+05:30).
 * @param {number} startMs
 * @param {number} endMs
 * @returns {Array<{dayKey: string, durationMs: number}>}
 */
export function splitIntervalByIstDay(startMs, endMs) {
  const start = Number(startMs);
  const end = Number(endMs);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];

  const chunks = [];
  let cursor = start;
  let guard = 0;

  while (cursor < end && guard < MAX_IST_SPLIT_CHUNKS) {
    guard += 1;
    const dayKey = getIstDayKey(cursor);
    const msLeft = getMsUntilNextIstMidnight(cursor);
    const chunkEnd = Math.min(end, cursor + msLeft);
    const durationMs = chunkEnd - cursor;
    if (durationMs <= 0) break;
    chunks.push({ dayKey, durationMs });
    cursor = chunkEnd;
  }

  return chunks;
}

function extractVoiceFlags(state) {
  const afkChannelId = state?.guild?.afkChannelId;
  return {
    isMuted: state?.selfMute || state?.serverMute ? 1 : 0,
    isDeafened: state?.selfDeaf || state?.serverDeaf ? 1 : 0,
    isAfk: afkChannelId && state?.channelId === afkChannelId ? 1 : 0,
    isStreaming: state?.streaming ? 1 : 0,
    isVideo: state?.selfVideo ? 1 : 0,
  };
}

function mapAggregateRow(row, rank) {
  if (!row) {
    return {
      vcMs: 0,
      unmutedMs: 0,
      muteMs: 0,
      deafMs: 0,
      afkMs: 0,
      streamMs: 0,
      videoMs: 0,
      sessions: 0,
      rank: null,
    };
  }
  const vcMs = Number(row.vc_ms ?? 0);
  const muteMs = Number(row.mute_ms ?? 0);
  const deafMs = Number(row.deaf_ms ?? 0);
  const afkMs = Number(row.afk_ms ?? 0);
  return {
    vcMs,
    unmutedMs: Math.max(0, vcMs - muteMs - afkMs),
    muteMs,
    deafMs,
    afkMs,
    streamMs: Number(row.stream_ms ?? 0),
    videoMs: Number(row.video_ms ?? 0),
    sessions: Number(row.sessions ?? 0),
    rank,
  };
}

/**
 * Parameterized, guild-scoped SQLite store for voice activity (total & daily IST).
 * Tracks active VC segments across mute/deafen/stream/cam transitions cleanly and discards
 * stale unclosed sessions after ungraceful downtime so offline time never accrues.
 * ASVS V4.1 / V12.1: prepared statements only with strict guild_id scoping.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{nowFn?: () => number}} [options]
 */
export function createVcStore(db, { nowFn = () => Date.now() } = {}) {
  const getActiveStmt = db.prepare(`
    SELECT guild_id, user_id, channel_id, segment_start_ms, is_muted, is_deafened, is_afk, is_streaming, is_video
    FROM guild_vc_active_sessions
    WHERE guild_id = ? AND user_id = ?
  `);

  const listGuildActiveStmt = db.prepare(`
    SELECT guild_id, user_id, channel_id, segment_start_ms, is_muted, is_deafened, is_afk, is_streaming, is_video
    FROM guild_vc_active_sessions
    WHERE guild_id = ?
  `);

  const listAllActiveStmt = db.prepare(`
    SELECT guild_id, user_id, channel_id, segment_start_ms, is_muted, is_deafened, is_afk, is_streaming, is_video
    FROM guild_vc_active_sessions
  `);

  const upsertActiveStmt = db.prepare(`
    INSERT INTO guild_vc_active_sessions (
      guild_id, user_id, channel_id, segment_start_ms,
      is_muted, is_deafened, is_afk, is_streaming, is_video, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, user_id)
    DO UPDATE SET
      channel_id = excluded.channel_id,
      segment_start_ms = excluded.segment_start_ms,
      is_muted = excluded.is_muted,
      is_deafened = excluded.is_deafened,
      is_afk = excluded.is_afk,
      is_streaming = excluded.is_streaming,
      is_video = excluded.is_video,
      updated_at = excluded.updated_at
  `);

  const updateActiveStartStmt = db.prepare(`
    UPDATE guild_vc_active_sessions
    SET segment_start_ms = ?, updated_at = ?
    WHERE guild_id = ? AND user_id = ?
  `);

  const deleteActiveStmt = db.prepare(`
    DELETE FROM guild_vc_active_sessions WHERE guild_id = ? AND user_id = ?
  `);

  const clearAllActiveStmt = db.prepare(`DELETE FROM guild_vc_active_sessions`);

  const upsertVcTotalStmt = db.prepare(`
    INSERT INTO guild_vc_totals (
      guild_id, user_id, vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, user_id)
    DO UPDATE SET
      vc_ms = vc_ms + excluded.vc_ms,
      mute_ms = mute_ms + excluded.mute_ms,
      deaf_ms = deaf_ms + excluded.deaf_ms,
      afk_ms = afk_ms + excluded.afk_ms,
      stream_ms = stream_ms + excluded.stream_ms,
      video_ms = video_ms + excluded.video_ms,
      sessions = sessions + excluded.sessions,
      updated_at = excluded.updated_at
  `);

  const upsertVcDailyStmt = db.prepare(`
    INSERT INTO guild_vc_daily (
      guild_id, day_ist, user_id, vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, day_ist, user_id)
    DO UPDATE SET
      vc_ms = vc_ms + excluded.vc_ms,
      mute_ms = mute_ms + excluded.mute_ms,
      deaf_ms = deaf_ms + excluded.deaf_ms,
      afk_ms = afk_ms + excluded.afk_ms,
      stream_ms = stream_ms + excluded.stream_ms,
      video_ms = video_ms + excluded.video_ms,
      sessions = sessions + excluded.sessions,
      updated_at = excluded.updated_at
  `);

  const getUserTotalStmt = db.prepare(`
    SELECT vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions
    FROM guild_vc_totals
    WHERE guild_id = ? AND user_id = ?
  `);

  const getUserTotalRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_vc_totals
    WHERE guild_id = ?
      AND (vc_ms > ? OR (vc_ms = ? AND user_id < ?))
  `);

  const getUserDailyStmt = db.prepare(`
    SELECT vc_ms, mute_ms, deaf_ms, afk_ms, stream_ms, video_ms, sessions
    FROM guild_vc_daily
    WHERE guild_id = ? AND day_ist = ? AND user_id = ?
  `);

  const getUserWeeklyStmt = db.prepare(`
    SELECT
      COALESCE(SUM(vc_ms), 0) AS vc_ms,
      COALESCE(SUM(mute_ms), 0) AS mute_ms,
      COALESCE(SUM(deaf_ms), 0) AS deaf_ms,
      COALESCE(SUM(afk_ms), 0) AS afk_ms,
      COALESCE(SUM(stream_ms), 0) AS stream_ms,
      COALESCE(SUM(video_ms), 0) AS video_ms,
      COALESCE(SUM(sessions), 0) AS sessions
    FROM guild_vc_daily
    WHERE guild_id = ? AND user_id = ? AND day_ist >= ? AND day_ist <= ?
  `);

  const getUserDailyRankStmt = db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM guild_vc_daily
    WHERE guild_id = ? AND day_ist = ?
      AND (vc_ms > ? OR (vc_ms = ? AND user_id < ?))
  `);

  const countTotalUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_vc_totals WHERE guild_id = ? AND vc_ms > 0
  `);

  const listTotalPageStmt = db.prepare(`
    SELECT user_id AS userId, vc_ms AS count
    FROM guild_vc_totals
    WHERE guild_id = ? AND vc_ms > 0
    ORDER BY vc_ms DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  const countDailyUsersStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM guild_vc_daily WHERE guild_id = ? AND day_ist = ? AND vc_ms > 0
  `);

  const listDailyPageStmt = db.prepare(`
    SELECT user_id AS userId, vc_ms AS count
    FROM guild_vc_daily
    WHERE guild_id = ? AND day_ist = ? AND vc_ms > 0
    ORDER BY vc_ms DESC, user_id ASC
    LIMIT ? OFFSET ?
  `);

  function runInTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  function applySegmentDelta(row, endMs, isoNow) {
    const dt = Number(endMs) - Number(row.segment_start_ms);
    if (!Number.isFinite(dt) || dt <= 0) return;

    const muteTotal = !row.is_afk && row.is_muted ? dt : 0;
    const deafTotal = !row.is_afk && row.is_deafened ? dt : 0;
    const afkTotal = row.is_afk ? dt : 0;
    const streamTotal = !row.is_afk && row.is_streaming ? dt : 0;
    const videoTotal = !row.is_afk && row.is_video ? dt : 0;

    upsertVcTotalStmt.run(
      row.guild_id,
      row.user_id,
      dt,
      muteTotal,
      deafTotal,
      afkTotal,
      streamTotal,
      videoTotal,
      0,
      isoNow
    );

    const chunks = splitIntervalByIstDay(row.segment_start_ms, endMs);
    for (const chunk of chunks) {
      const cMs = chunk.durationMs;
      upsertVcDailyStmt.run(
        row.guild_id,
        chunk.dayKey,
        row.user_id,
        cMs,
        !row.is_afk && row.is_muted ? cMs : 0,
        !row.is_afk && row.is_deafened ? cMs : 0,
        row.is_afk ? cMs : 0,
        !row.is_afk && row.is_streaming ? cMs : 0,
        !row.is_afk && row.is_video ? cMs : 0,
        0,
        isoNow
      );
    }
  }

  function flushRows(rows, nowMs, closeSessions) {
    if (rows.length === 0) return;
    const isoNow = new Date(nowMs).toISOString();
    runInTransaction(() => {
      for (const row of rows) {
        if (nowMs > Number(row.segment_start_ms)) {
          applySegmentDelta(row, nowMs, isoNow);
          if (!closeSessions) {
            updateActiveStartStmt.run(nowMs, isoNow, row.guild_id, row.user_id);
          }
        }
        if (closeSessions) {
          deleteActiveStmt.run(row.guild_id, row.user_id);
        }
      }
    });
  }

  return Object.freeze({
    handleVoiceStateUpdate(oldState, newState) {
      const state = newState ?? oldState;
      const rawGuildId = state?.guild?.id;
      const rawUserId = state?.id ?? state?.member?.id ?? state?.member?.user?.id;
      if (!rawGuildId || !rawUserId) return false;
      const isBot = Boolean(
        newState?.member?.user?.bot ||
          oldState?.member?.user?.bot ||
          state?.guild?.members?.cache?.get?.(rawUserId)?.user?.bot
      );
      if (isBot) return false;

      const guildId = assertSnowflake(rawGuildId, 'guildId');
      const userId = assertSnowflake(rawUserId, 'userId');
      const newChannelId = newState?.channelId ? assertSnowflake(newState.channelId, 'channelId') : null;
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();

      runInTransaction(() => {
        const existing = getActiveStmt.get(guildId, userId);
        if (existing) {
          applySegmentDelta(existing, nowMs, isoNow);
        }

        if (newChannelId) {
          const flags = extractVoiceFlags(newState);
          upsertActiveStmt.run(
            guildId,
            userId,
            newChannelId,
            nowMs,
            flags.isMuted,
            flags.isDeafened,
            flags.isAfk,
            flags.isStreaming,
            flags.isVideo,
            isoNow
          );

          if (!existing) {
            upsertVcTotalStmt.run(guildId, userId, 0, 0, 0, 0, 0, 0, 1, isoNow);
            upsertVcDailyStmt.run(guildId, getIstDayKey(nowMs), userId, 0, 0, 0, 0, 0, 0, 1, isoNow);
          }
        } else if (existing) {
          deleteActiveStmt.run(guildId, userId);
        }
      });

      return true;
    },

    flushGuildActiveSessions(guildId, nowMs = nowFn()) {
      const gId = assertSnowflake(guildId, 'guildId');
      flushRows(listGuildActiveStmt.all(gId), nowMs, false);
    },

    flushAllActive({ closeSessions = false, nowMs = nowFn() } = {}) {
      flushRows(listAllActiveStmt.all(), nowMs, closeSessions);
    },

    /**
     * Discards stale unclosed sessions from unexpected shutdowns and seeds currently
     * connected non-bot members at `nowMs` so offline downtime never creates fake VC credit.
     */
    reconcileReadyGuilds(guilds, nowMs = nowFn()) {
      const isoNow = new Date(nowMs).toISOString();
      const dayKey = getIstDayKey(nowMs);
      runInTransaction(() => {
        clearAllActiveStmt.run();
        for (const guild of guilds ?? []) {
          const gId = guild?.id ? String(guild.id) : null;
          if (!gId || !SNOWFLAKE_RE.test(gId)) continue;
          const voiceStates = guild?.voiceStates?.cache?.values?.() ?? [];
          for (const vs of voiceStates) {
            if (!vs?.channelId || vs?.member?.user?.bot) continue;
            const uId = vs.id ?? vs.member?.id ?? vs.member?.user?.id;
            if (!uId || !SNOWFLAKE_RE.test(String(uId))) continue;
            const flags = extractVoiceFlags(vs);
            upsertActiveStmt.run(
              gId,
              String(uId),
              String(vs.channelId),
              nowMs,
              flags.isMuted,
              flags.isDeafened,
              flags.isAfk,
              flags.isStreaming,
              flags.isVideo,
              isoNow
            );
            const existingTotal = getUserTotalStmt.get(gId, String(uId));
            if (!existingTotal) {
              upsertVcTotalStmt.run(gId, String(uId), 0, 0, 0, 0, 0, 0, 1, isoNow);
              upsertVcDailyStmt.run(gId, dayKey, String(uId), 0, 0, 0, 0, 0, 0, 1, isoNow);
            }
          }
        }
      });
    },

    getUserVcStats({ guildId, userId, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      flushRows(listGuildActiveStmt.all(gId), timestampMs, false);

      const dayKey = getIstDayKey(timestampMs);
      const weekStartKey = getIstWeekStartKey(timestampMs);
      const totalRow = getUserTotalStmt.get(gId, uId);
      const totalRank =
        totalRow && Number(totalRow.vc_ms) > 0
          ? Number(getUserTotalRankStmt.get(gId, Number(totalRow.vc_ms), Number(totalRow.vc_ms), uId).rank)
          : null;

      const dailyRow = getUserDailyStmt.get(gId, dayKey, uId);
      const dailyRank =
        dailyRow && Number(dailyRow.vc_ms) > 0
          ? Number(getUserDailyRankStmt.get(gId, dayKey, Number(dailyRow.vc_ms), Number(dailyRow.vc_ms), uId).rank)
          : null;

      const weeklyRow = getUserWeeklyStmt.get(gId, uId, weekStartKey, dayKey);

      const active = getActiveStmt.get(gId, uId);
      const total = mapAggregateRow(totalRow, totalRank);
      const daily = mapAggregateRow(dailyRow, dailyRank);
      const weekly = mapAggregateRow(weeklyRow, null);

      return {
        guildId: gId,
        userId: uId,
        dayKey,
        weekStartKey,
        timestampMs,
        isActive: Boolean(active),
        activeChannelId: active ? active.channel_id : null,
        total,
        daily,
        weekly,
        hasRecord: total.vcMs > 0 || total.sessions > 0 || Boolean(active),
      };
    },

    getLeaderboardPage({ guildId, mode = 'vc', page = 1, pageSize = 10, timestampMs = nowFn() }) {
      const gId = assertSnowflake(guildId, 'guildId');
      if (!VALID_VC_MODES.has(mode)) {
        throw new Error(`Invalid voice leaderboard mode: ${String(mode)}`);
      }
      flushRows(listGuildActiveStmt.all(gId), timestampMs, false);

      const safePageSize = clampInt(pageSize, 1, 25, 10);
      const dayKey = getIstDayKey(timestampMs);

      const totalEntries =
        mode === 'vc'
          ? Number(countTotalUsersStmt.get(gId).cnt)
          : Number(countDailyUsersStmt.get(gId, dayKey).cnt);

      const totalPages = Math.max(1, Math.ceil(totalEntries / safePageSize));
      const safePage = clampInt(page, 1, totalPages, 1);
      const offset = (safePage - 1) * safePageSize;

      const rows =
        mode === 'vc'
          ? listTotalPageStmt.all(gId, safePageSize, offset)
          : listDailyPageStmt.all(gId, dayKey, safePageSize, offset);

      return {
        guildId: gId,
        mode,
        dayKey,
        timestampMs,
        page: safePage,
        pageSize: safePageSize,
        totalEntries,
        totalPages,
        entries: rows.map((row, index) => ({
          rank: offset + index + 1,
          userId: row.userId,
          count: Number(row.count),
        })),
      };
    },
  });
}
```

#### `src/db/giveawayStore.js`

```javascript
import crypto from 'node:crypto';
import { assertSnowflake, clampInt, sanitizeDiscordCdnUrl } from '../utils/validation.js';

const GIVEAWAY_ID_RE = /^[a-f0-9-]{8,64}$/i;

function assertGiveawayId(value) {
  const s = String(value ?? '').trim();
  if (!GIVEAWAY_ID_RE.test(s)) {
    throw new Error('Invalid giveaway identifier');
  }
  return s;
}

function safeParseJsonArray(raw) {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapGiveawayRow(row, entryCount = 0) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    hostId: row.host_id,
    prize: row.prize,
    bannerUrl: row.banner_url ?? null,
    winnerCount: Number(row.winner_count),
    endsAtMs: Number(row.ends_at_ms),
    endedAtMs: row.ended_at_ms !== null && row.ended_at_ms !== undefined ? Number(row.ended_at_ms) : null,
    status: row.status,
    winners: safeParseJsonArray(row.winners_json),
    rerollCount: Number(row.reroll_count ?? 0),
    entryCount: Number(entryCount),
  };
}

/**
 * Selects up to `count` distinct winners uniformly using CSPRNG Fisher-Yates shuffle.
 * AGENTS.md Domain #10: strictly uses crypto.randomInt (never Math.random).
 * @param {string[]} eligibleIds
 * @param {number} count
 * @returns {string[]}
 */
export function drawCsprngWinners(eligibleIds, count) {
  const pool = [...new Set((eligibleIds ?? []).map(String))];
  const target = Math.min(pool.length, Math.max(0, Number(count) || 0));
  for (let i = 0; i < target; i++) {
    const swapIdx = crypto.randomInt(i, pool.length);
    [pool[i], pool[swapIdx]] = [pool[swapIdx], pool[i]];
  }
  return pool.slice(0, target);
}

/**
 * Parameterized, guild-scoped SQLite store for giveaways with atomic state transitions
 * and unique entry constraints against double-draw (TOCTOU) and duplicate entry tampering.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{nowFn?: () => number}} [options]
 */
export function createGiveawayStore(db, { nowFn = () => Date.now() } = {}) {
  const insertGiveawayStmt = db.prepare(`
    INSERT INTO guild_giveaways (
      id, guild_id, channel_id, message_id, host_id, prize, banner_url,
      winner_count, ends_at_ms, status, winners_json, reroll_count, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '[]', 0, ?, ?)
  `);

  const getByIdStmt = db.prepare(`SELECT * FROM guild_giveaways WHERE id = ?`);
  const getByMsgStmt = db.prepare(`SELECT * FROM guild_giveaways WHERE guild_id = ? AND message_id = ?`);
  const listDueStmt = db.prepare(`
    SELECT * FROM guild_giveaways WHERE status = 'active' AND ends_at_ms <= ? ORDER BY ends_at_ms ASC LIMIT 25
  `);

  const countEntriesStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM guild_giveaway_entries WHERE giveaway_id = ?`);
  const listEntrantsStmt = db.prepare(`SELECT user_id FROM guild_giveaway_entries WHERE giveaway_id = ? ORDER BY entered_at_ms ASC`);
  const insertEntryStmt = db.prepare(`
    INSERT OR IGNORE INTO guild_giveaway_entries (giveaway_id, user_id, entered_at_ms) VALUES (?, ?, ?)
  `);
  const deleteEntryStmt = db.prepare(`
    DELETE FROM guild_giveaway_entries WHERE giveaway_id = ? AND user_id = ?
  `);

  const finalizeStmt = db.prepare(`
    UPDATE guild_giveaways
    SET status = 'ended', ended_at_ms = ?, winners_json = ?, updated_at = ?
    WHERE id = ? AND status = 'active'
  `);

  const updateRerollStmt = db.prepare(`
    UPDATE guild_giveaways
    SET winners_json = ?, reroll_count = reroll_count + 1, updated_at = ?
    WHERE id = ? AND status = 'ended'
  `);

  function runInTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  function mutateActiveEntry(giveawayId, guildId, userId, action) {
    const gwId = assertGiveawayId(giveawayId);
    const gId = assertSnowflake(guildId, 'guildId');
    const uId = assertSnowflake(userId, 'userId');
    const nowMs = nowFn();

    return runInTransaction(() => {
      const row = getByIdStmt.get(gwId);
      if (!row || row.guild_id !== gId) {
        return { ok: false, reason: 'not_found' };
      }
      if (row.status !== 'active' || nowMs >= Number(row.ends_at_ms)) {
        return { ok: false, reason: 'ended' };
      }

      const res =
        action === 'add'
          ? insertEntryStmt.run(gwId, uId, nowMs)
          : deleteEntryStmt.run(gwId, uId);
      const entryCount = Number(countEntriesStmt.get(gwId).cnt);
      return action === 'add'
        ? { ok: true, added: res.changes === 1, entryCount }
        : { ok: true, removed: res.changes === 1, entryCount };
    });
  }

  return Object.freeze({
    createGiveaway({ id, guildId, channelId, messageId, hostId, prize, bannerUrl = null, winnerCount, endsAtMs }) {
      const gwId = assertGiveawayId(id || crypto.randomUUID());
      const gId = assertSnowflake(guildId, 'guildId');
      const cId = assertSnowflake(channelId, 'channelId');
      const mId = assertSnowflake(messageId, 'messageId');
      const hId = assertSnowflake(hostId, 'hostId');
      const safePrize = String(prize ?? '').trim().slice(0, 256);
      if (!safePrize) throw new Error('Giveaway prize must not be empty');
      const safeBannerUrl = sanitizeDiscordCdnUrl(bannerUrl);
      const safeWinners = clampInt(winnerCount, 1, 50, 1);
      const safeEndsAt = Number(endsAtMs);
      if (!Number.isSafeInteger(safeEndsAt) || safeEndsAt <= 0) {
        throw new Error('Invalid giveaway end timestamp');
      }

      const isoNow = new Date(nowFn()).toISOString();
      runInTransaction(() => {
        insertGiveawayStmt.run(
          gwId,
          gId,
          cId,
          mId,
          hId,
          safePrize,
          safeBannerUrl,
          safeWinners,
          safeEndsAt,
          isoNow,
          isoNow
        );
      });

      return mapGiveawayRow(getByIdStmt.get(gwId), 0);
    },

    getGiveawayById(giveawayId) {
      const gwId = assertGiveawayId(giveawayId);
      const row = getByIdStmt.get(gwId);
      if (!row) return null;
      const entryCount = Number(countEntriesStmt.get(gwId).cnt);
      return mapGiveawayRow(row, entryCount);
    },

    getGiveawayByMessage({ guildId, messageId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const mId = assertSnowflake(messageId, 'messageId');
      const row = getByMsgStmt.get(gId, mId);
      if (!row) return null;
      const entryCount = Number(countEntriesStmt.get(row.id).cnt);
      return mapGiveawayRow(row, entryCount);
    },

    addEntry({ giveawayId, guildId, userId }) {
      return mutateActiveEntry(giveawayId, guildId, userId, 'add');
    },

    removeEntry({ giveawayId, guildId, userId }) {
      return mutateActiveEntry(giveawayId, guildId, userId, 'remove');
    },

    listDueGiveaways(nowMs = nowFn()) {
      return listDueStmt.all(Number(nowMs)).map((row) =>
        mapGiveawayRow(row, Number(countEntriesStmt.get(row.id).cnt))
      );
    },

    finalizeGiveaway(giveawayId, nowMs = nowFn()) {
      const gwId = assertGiveawayId(giveawayId);
      const isoNow = new Date(nowMs).toISOString();

      return runInTransaction(() => {
        const row = getByIdStmt.get(gwId);
        if (!row) return { ok: false, reason: 'not_found' };
        if (row.status !== 'active') return { ok: false, reason: 'already_ended' };

        const entrants = listEntrantsStmt.all(gwId).map((r) => r.user_id);
        const winners = drawCsprngWinners(entrants, Number(row.winner_count));

        // Conditional WHERE status = 'active' guarantees single finalization even under concurrent calls
        const updateRes = finalizeStmt.run(nowMs, JSON.stringify(winners), isoNow, gwId);
        if (updateRes.changes !== 1) {
          return { ok: false, reason: 'already_ended' };
        }

        const updated = getByIdStmt.get(gwId);
        return {
          ok: true,
          giveaway: mapGiveawayRow(updated, entrants.length),
          winners,
        };
      });
    },

    rerollGiveaway({ guildId, messageId, count = 1 }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const mId = assertSnowflake(messageId, 'messageId');
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();

      return runInTransaction(() => {
        const row = getByMsgStmt.get(gId, mId);
        if (!row) return { ok: false, reason: 'not_found' };
        if (row.status !== 'ended') return { ok: false, reason: 'still_active' };

        const entrants = listEntrantsStmt.all(row.id).map((r) => r.user_id);
        if (entrants.length === 0) return { ok: false, reason: 'no_entries' };

        const prevWinnerSet = new Set(safeParseJsonArray(row.winners_json));
        const desiredCount = clampInt(count, 1, Number(row.winner_count), 1);

        // Prefer eligible entrants who did not just win; fall back to full pool when needed
        const freshPool = entrants.filter((id) => !prevWinnerSet.has(id));
        let winners = drawCsprngWinners(freshPool, desiredCount);
        if (winners.length < desiredCount && entrants.length > winners.length) {
          const remaining = entrants.filter((id) => !winners.includes(id));
          winners = [...winners, ...drawCsprngWinners(remaining, desiredCount - winners.length)];
        }

        updateRerollStmt.run(JSON.stringify(winners), isoNow, row.id);
        const updated = getByIdStmt.get(row.id);

        return {
          ok: true,
          giveaway: mapGiveawayRow(updated, entrants.length),
          winners,
        };
      });
    },
  });
}
```

#### `src/db/lotteryStore.js`

```javascript
import crypto from 'node:crypto';
import { assertSnowflake, boundedCacheSet, clampInt, sha256Hex } from '../utils/validation.js';
import { drawCsprngWinners } from './giveawayStore.js';

export const MAX_LOTTERY_POSITION = 50;
export const MAX_REMINDER_RECIPIENTS = 500;

/**
 * Formats integer positions as English ordinals (1 -> 1st, 2 -> 2nd, 11 -> 11th).
 * @param {number} n
 * @returns {string}
 */
export function formatOrdinal(n) {
  const num = Number(n);
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

function mapLotteryRow(row, ticketCount = 0, winnerCount = 0) {
  if (!row) return null;
  let eventMeta = null;
  if (row.event_meta_json) {
    try {
      eventMeta = JSON.parse(row.event_meta_json);
    } catch {
      eventMeta = null;
    }
  }
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    vcChannelId: row.vc_channel_id ?? null,
    blueprintId: row.blueprint_id ?? null,
    eventMeta,
    hostId: row.host_id,
    status: row.status,
    startedAtMs: Number(row.started_at_ms),
    endedAtMs: row.ended_at_ms !== null && row.ended_at_ms !== undefined ? Number(row.ended_at_ms) : null,
    ticketCount: Number(ticketCount),
    winnerCount: Number(winnerCount),
  };
}

function mapTicketRow(row) {
  if (!row) return null;
  return {
    lotteryId: row.lottery_id,
    userId: row.user_id,
    ticketNumber: Number(row.ticket_number),
    deliveryMethod: row.delivery_method,
    threadId: row.thread_id ?? null,
    claimedAtMs: Number(row.claimed_at_ms),
  };
}

function mapWinnerRow(row) {
  if (!row) return null;
  return {
    lotteryId: row.lottery_id,
    position: Number(row.position),
    userId: row.user_id,
    ticketNumber: Number(row.ticket_number),
    rerollCount: Number(row.reroll_count ?? 0),
    drawnAtMs: Number(row.drawn_at_ms),
  };
}

/**
 * Parameterized, guild-scoped SQLite store for Lottery lifecycle, unique sequential tickets,
 * CSPRNG positional draws & rerolls, and atomic rollback on failed ticket delivery.
 */
export function createLotteryStore(db, { nowFn = () => Date.now() } = {}) {
  const getActiveStmt = db.prepare(`SELECT * FROM guild_lotteries WHERE guild_id = ? AND status = 'active'`);
  const getLatestStmt = db.prepare(`
    SELECT * FROM guild_lotteries WHERE guild_id = ? ORDER BY started_at_ms DESC LIMIT 1
  `);
  const insertLotteryStmt = db.prepare(`
    INSERT INTO guild_lotteries (id, guild_id, channel_id, vc_channel_id, blueprint_id, event_meta_json, host_id, status, started_at_ms, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `);
  const updateLotteryBlueprintStmt = db.prepare(`
    UPDATE guild_lotteries SET blueprint_id = ?, updated_at = ? WHERE id = ? AND guild_id = ?
  `);
  const updateLotteryEventMetaStmt = db.prepare(`
    UPDATE guild_lotteries SET event_meta_json = ?, updated_at = ? WHERE id = ? AND guild_id = ?
  `);
  const insertSnapshotStmt = db.prepare(`
    INSERT INTO guild_lottery_ticket_blueprints (
      lottery_id, image_png, details_json, image_sha256, details_sha256, created_at_ms
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const getSnapshotStmt = db.prepare(`
    SELECT lottery_id, image_png, details_json, image_sha256, details_sha256, created_at_ms
    FROM guild_lottery_ticket_blueprints
    WHERE lottery_id = ?
  `);
  const getSnapshotForGuildStmt = db.prepare(`
    SELECT s.lottery_id, s.image_png, s.details_json, s.image_sha256, s.details_sha256, s.created_at_ms
    FROM guild_lottery_ticket_blueprints s
    JOIN guild_lotteries l ON l.id = s.lottery_id
    WHERE s.lottery_id = ? AND l.guild_id = ?
  `);
  const getLatestUserTicketInGuildStmt = db.prepare(`
    SELECT t.*
    FROM guild_lottery_tickets t
    JOIN guild_lotteries l ON l.id = t.lottery_id
    WHERE l.guild_id = ? AND t.user_id = ?
    ORDER BY l.started_at_ms DESC
    LIMIT 1
  `);
  const getLotteryByIdInGuildStmt = db.prepare(`
    SELECT * FROM guild_lotteries WHERE id = ? AND guild_id = ?
  `);
  const getVcSettingStmt = db.prepare(`SELECT vc_channel_id FROM guild_lottery_settings WHERE guild_id = ?`);
  const upsertVcSettingStmt = db.prepare(`
    INSERT INTO guild_lottery_settings (guild_id, vc_channel_id, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (guild_id)
    DO UPDATE SET vc_channel_id = excluded.vc_channel_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `);
  const deleteVcSettingStmt = db.prepare(`DELETE FROM guild_lottery_settings WHERE guild_id = ?`);
  const updateLotteryVcStmt = db.prepare(`
    UPDATE guild_lotteries SET vc_channel_id = ?, updated_at = ? WHERE id = ? AND guild_id = ?
  `);
  const listRecipientsStmt = db.prepare(`
    SELECT DISTINCT user_id FROM guild_lottery_tickets WHERE lottery_id = ? ORDER BY ticket_number ASC LIMIT ?
  `);
  const endLotteryStmt = db.prepare(`
    UPDATE guild_lotteries SET status = 'ended', ended_at_ms = ?, updated_at = ?
    WHERE id = ? AND guild_id = ? AND status = 'active'
  `);

  const countTicketsStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM guild_lottery_tickets WHERE lottery_id = ?`);
  const getTicketByUserStmt = db.prepare(`
    SELECT * FROM guild_lottery_tickets WHERE lottery_id = ? AND user_id = ?
  `);
  const nextTicketNumStmt = db.prepare(`
    SELECT COALESCE(MAX(ticket_number), 0) + 1 AS next_num FROM guild_lottery_tickets WHERE lottery_id = ?
  `);
  const insertTicketStmt = db.prepare(`
    INSERT INTO guild_lottery_tickets (lottery_id, user_id, ticket_number, delivery_method, claimed_at_ms)
    VALUES (?, ?, ?, 'pending', ?)
  `);
  const markDeliveredStmt = db.prepare(`
    UPDATE guild_lottery_tickets SET delivery_method = ?, thread_id = ?
    WHERE lottery_id = ? AND user_id = ?
  `);
  const deleteTicketStmt = db.prepare(`
    DELETE FROM guild_lottery_tickets WHERE lottery_id = ? AND user_id = ?
  `);

  const listEligibleTicketsStmt = db.prepare(`
    SELECT t.user_id, t.ticket_number
    FROM guild_lottery_tickets t
    WHERE t.lottery_id = ?
      AND NOT EXISTS (
        SELECT 1 FROM guild_lottery_winners w WHERE w.lottery_id = t.lottery_id AND w.user_id = t.user_id
      )
    ORDER BY t.ticket_number ASC
  `);
  const countWinnersStmt = db.prepare(`SELECT COUNT(*) AS cnt FROM guild_lottery_winners WHERE lottery_id = ?`);
  const getWinnerByPosStmt = db.prepare(`
    SELECT * FROM guild_lottery_winners WHERE lottery_id = ? AND position = ?
  `);
  const listWinnersStmt = db.prepare(`
    SELECT * FROM guild_lottery_winners WHERE lottery_id = ? ORDER BY position ASC
  `);
  const insertWinnerStmt = db.prepare(`
    INSERT INTO guild_lottery_winners (lottery_id, position, user_id, ticket_number, reroll_count, drawn_at_ms)
    VALUES (?, ?, ?, ?, 0, ?)
  `);
  const updateWinnerStmt = db.prepare(`
    UPDATE guild_lottery_winners
    SET user_id = ?, ticket_number = ?, reroll_count = reroll_count + 1, drawn_at_ms = ?
    WHERE lottery_id = ? AND position = ?
  `);

  function runInTransaction(fn) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const snapshotCache = new Map();

  return Object.freeze({
    getActiveLottery(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const row = getActiveStmt.get(gId);
      if (!row) return null;
      return mapLotteryRow(row, countTicketsStmt.get(row.id).cnt, countWinnersStmt.get(row.id).cnt);
    },

    getLatestLottery(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const row = getLatestStmt.get(gId);
      if (!row) return null;
      return mapLotteryRow(row, countTicketsStmt.get(row.id).cnt, countWinnersStmt.get(row.id).cnt);
    },

    startLottery({ guildId, channelId, hostId, snapshot = null, blueprintId = null, eventMeta = null }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const cId = assertSnowflake(channelId, 'channelId');
      const hId = assertSnowflake(hostId, 'hostId');
      const safeBlueprintId = blueprintId ? String(blueprintId).trim() : null;
      const metaJson = eventMeta ? JSON.stringify(eventMeta) : null;
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();
      const lotteryId = crypto.randomUUID();

      let preparedSnapshot = null;
      if (snapshot !== null && snapshot !== undefined) {
        const imgBuf = Buffer.isBuffer(snapshot.imagePng)
          ? snapshot.imagePng
          : snapshot.imagePng instanceof Uint8Array
            ? Buffer.from(snapshot.imagePng)
            : null;
        if (!imgBuf || imgBuf.length === 0) {
          throw new Error('Blueprint snapshot requires a non-empty PNG Buffer.');
        }
        if (typeof snapshot.detailsJson !== 'string' || snapshot.detailsJson.length === 0) {
          throw new Error('Blueprint snapshot requires a non-empty detailsJson string.');
        }
        const computedImgHash = sha256Hex(imgBuf);
        const computedDetailsHash = sha256Hex(snapshot.detailsJson, 'utf8');
        if (snapshot.imageSha256 && snapshot.imageSha256 !== computedImgHash) {
          throw new Error('Blueprint snapshot image SHA-256 verification failed.');
        }
        if (snapshot.detailsSha256 && snapshot.detailsSha256 !== computedDetailsHash) {
          throw new Error('Blueprint snapshot details SHA-256 verification failed.');
        }
        preparedSnapshot = {
          imagePng: imgBuf,
          detailsJson: snapshot.detailsJson,
          imageSha256: computedImgHash,
          detailsSha256: computedDetailsHash,
        };
      }

      return runInTransaction(() => {
        if (getActiveStmt.get(gId)) {
          return { ok: false, reason: 'already_active' };
        }
        // Every new lottery begins with no inherited VC requirement
        insertLotteryStmt.run(lotteryId, gId, cId, null, safeBlueprintId, metaJson, hId, nowMs, isoNow, isoNow);
        if (preparedSnapshot) {
          insertSnapshotStmt.run(
            lotteryId,
            preparedSnapshot.imagePng,
            preparedSnapshot.detailsJson,
            preparedSnapshot.imageSha256,
            preparedSnapshot.detailsSha256,
            nowMs
          );
        }
        deleteVcSettingStmt.run(gId);
        const created = getActiveStmt.get(gId);
        return {
          ok: true,
          lottery: mapLotteryRow(created, 0, 0),
          snapshotHashes: preparedSnapshot
            ? {
                imageSha256: preparedSnapshot.imageSha256,
                detailsSha256: preparedSnapshot.detailsSha256,
              }
            : null,
        };
      });
    },

    getLotteryBlueprintSnapshot(lotteryId, guildId = null) {
      const id = String(lotteryId ?? '').trim();
      if (!id) return null;
      const gId = guildId ? assertSnowflake(guildId, 'guildId') : null;
      const cacheKey = `${id}:${gId ?? '*'}`;
      const cached = snapshotCache.get(cacheKey);
      if (cached) return cached;

      const row = gId
        ? getSnapshotForGuildStmt.get(id, gId)
        : getSnapshotStmt.get(id);
      if (!row) return null;
      const entry = Object.freeze({
        lotteryId: row.lottery_id,
        imagePng: Buffer.from(row.image_png),
        detailsJson: row.details_json,
        imageSha256: row.image_sha256,
        detailsSha256: row.details_sha256,
        createdAtMs: Number(row.created_at_ms),
      });
      boundedCacheSet(snapshotCache, cacheKey, entry, 4);
      return entry;
    },

    setEventMetadata({ guildId, eventMeta }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const isoNow = new Date(nowFn()).toISOString();

      return runInTransaction(() => {
        const target = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
        if (!target) {
          return { ok: false, reason: 'no_lottery' };
        }
        let existing = {};
        if (target.event_meta_json) {
          try {
            existing = JSON.parse(target.event_meta_json) ?? {};
          } catch {
            existing = {};
          }
        }
        const merged = { ...existing, ...eventMeta };
        updateLotteryEventMetaStmt.run(JSON.stringify(merged), isoNow, target.id, gId);
        return { ok: true, guildId: gId, lotteryId: target.id, eventMeta: merged };
      });
    },

    setBlueprintId({ guildId, blueprintId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const safeBlueprintId = blueprintId ? String(blueprintId).trim() : null;
      const isoNow = new Date(nowFn()).toISOString();

      return runInTransaction(() => {
        const target = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
        if (!target) {
          return { ok: false, reason: 'no_lottery' };
        }
        updateLotteryBlueprintStmt.run(safeBlueprintId, isoNow, target.id, gId);
        return { ok: true, guildId: gId, lotteryId: target.id, blueprintId: safeBlueprintId };
      });
    },

    getUserTicket({ guildId, userId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      const latestLottery = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
      if (!latestLottery) return { ok: false, reason: 'no_lottery' };
      const ticket = getTicketByUserStmt.get(latestLottery.id, uId) ?? getLatestUserTicketInGuildStmt.get(gId, uId);
      if (!ticket) return { ok: false, reason: 'no_ticket' };
      const owningLottery = getLotteryByIdInGuildStmt.get(ticket.lottery_id, gId) ?? latestLottery;
      return {
        ok: true,
        lottery: mapLotteryRow(
          owningLottery,
          countTicketsStmt.get(owningLottery.id).cnt,
          countWinnersStmt.get(owningLottery.id).cnt
        ),
        ticket: mapTicketRow(ticket),
      };
    },

    setRequiredVcChannel({ guildId, channelId, actorId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const cId = assertSnowflake(channelId, 'channelId');
      const aId = assertSnowflake(actorId, 'actorId');
      const isoNow = new Date(nowFn()).toISOString();

      return runInTransaction(() => {
        const target = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
        if (!target) {
          return { ok: false, reason: 'no_lottery' };
        }
        upsertVcSettingStmt.run(gId, cId, aId, isoNow);
        updateLotteryVcStmt.run(cId, isoNow, target.id, gId);
        return { ok: true, guildId: gId, vcChannelId: cId, lotteryId: target.id };
      });
    },

    getRequiredVcChannel(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const latest = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
      return latest?.vc_channel_id ?? null;
    },

    listTicketRecipients(guildId) {
      const gId = assertSnowflake(guildId, 'guildId');
      const lottery = getActiveStmt.get(gId) ?? getLatestStmt.get(gId);
      if (!lottery) return { lottery: null, userIds: [], requiredVcChannelId: null };
      const requiredVcChannelId = lottery.vc_channel_id ?? null;
      const userIds = listRecipientsStmt
        .all(lottery.id, MAX_REMINDER_RECIPIENTS)
        .map((r) => r.user_id);
      return {
        lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, countWinnersStmt.get(lottery.id).cnt),
        userIds,
        requiredVcChannelId,
      };
    },

    endLottery({ guildId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const nowMs = nowFn();
      const isoNow = new Date(nowMs).toISOString();

      return runInTransaction(() => {
        const active = getActiveStmt.get(gId);
        if (!active) return { ok: false, reason: 'no_active_lottery' };

        const res = endLotteryStmt.run(nowMs, isoNow, active.id, gId);
        if (res.changes !== 1) return { ok: false, reason: 'no_active_lottery' };

        const ended = getLatestStmt.get(gId);
        return {
          ok: true,
          lottery: mapLotteryRow(ended, countTicketsStmt.get(ended.id).cnt, countWinnersStmt.get(ended.id).cnt),
        };
      });
    },

    claimTicket({ guildId, userId }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const uId = assertSnowflake(userId, 'userId');
      const nowMs = nowFn();

      return runInTransaction(() => {
        const active = getActiveStmt.get(gId);
        if (!active) return { ok: false, reason: 'no_active_lottery' };

        const existing = getTicketByUserStmt.get(active.id, uId);
        if (existing) {
          return {
            ok: true,
            alreadyClaimed: true,
            lottery: mapLotteryRow(active, countTicketsStmt.get(active.id).cnt, countWinnersStmt.get(active.id).cnt),
            ticket: mapTicketRow(existing),
          };
        }

        const nextNum = Number(nextTicketNumStmt.get(active.id).next_num);
        insertTicketStmt.run(active.id, uId, nextNum, nowMs);
        const created = getTicketByUserStmt.get(active.id, uId);
        return {
          ok: true,
          alreadyClaimed: false,
          lottery: mapLotteryRow(active, countTicketsStmt.get(active.id).cnt, countWinnersStmt.get(active.id).cnt),
          ticket: mapTicketRow(created),
        };
      });
    },

    markTicketDelivered({ lotteryId, userId, deliveryMethod, threadId = null }) {
      const uId = assertSnowflake(userId, 'userId');
      const method = deliveryMethod === 'dm' ? 'dm' : 'thread';
      const safeThreadId = threadId ? assertSnowflake(threadId, 'threadId') : null;
      markDeliveredStmt.run(method, safeThreadId, String(lotteryId), uId);
    },

    rollbackPendingTicket({ lotteryId, userId }) {
      const uId = assertSnowflake(userId, 'userId');
      deleteTicketStmt.run(String(lotteryId), uId);
    },

    drawPosition({ guildId, position }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const pos = clampInt(position, 1, MAX_LOTTERY_POSITION, 0);
      if (pos < 1) return { ok: false, reason: 'invalid_position' };
      const nowMs = nowFn();

      return runInTransaction(() => {
        const lottery = getLatestStmt.get(gId);
        if (!lottery) return { ok: false, reason: 'no_lottery' };

        const requiredVc = lottery.vc_channel_id ?? null;
        if (!requiredVc) return { ok: false, reason: 'vc_not_set' };

        const existingWinner = getWinnerByPosStmt.get(lottery.id, pos);
        if (existingWinner) {
          return { ok: false, reason: 'already_drawn', existingWinner: mapWinnerRow(existingWinner) };
        }

        const eligible = listEligibleTicketsStmt.all(lottery.id);
        if (eligible.length === 0) return { ok: false, reason: 'no_eligible_tickets' };

        const [pickedId] = drawCsprngWinners(eligible.map((r) => r.user_id), 1);
        const pickedTicket = eligible.find((r) => r.user_id === pickedId);
        insertWinnerStmt.run(lottery.id, pos, pickedId, Number(pickedTicket.ticket_number), nowMs);

        return {
          ok: true,
          requiredVcChannelId: requiredVc,
          lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, countWinnersStmt.get(lottery.id).cnt),
          winner: mapWinnerRow(getWinnerByPosStmt.get(lottery.id, pos)),
        };
      });
    },

    rerollPosition({ guildId, position }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const pos = clampInt(position, 1, MAX_LOTTERY_POSITION, 0);
      if (pos < 1) return { ok: false, reason: 'invalid_position' };
      const nowMs = nowFn();

      return runInTransaction(() => {
        const lottery = getLatestStmt.get(gId);
        if (!lottery) return { ok: false, reason: 'no_lottery' };

        const requiredVc = lottery.vc_channel_id ?? null;
        if (!requiredVc) return { ok: false, reason: 'vc_not_set' };

        const prevWinner = getWinnerByPosStmt.get(lottery.id, pos);
        if (!prevWinner) return { ok: false, reason: 'not_drawn' };

        const eligible = listEligibleTicketsStmt.all(lottery.id);
        if (eligible.length === 0) return { ok: false, reason: 'no_eligible_tickets' };

        const [pickedId] = drawCsprngWinners(eligible.map((r) => r.user_id), 1);
        const pickedTicket = eligible.find((r) => r.user_id === pickedId);
        updateWinnerStmt.run(pickedId, Number(pickedTicket.ticket_number), nowMs, lottery.id, pos);

        return {
          ok: true,
          requiredVcChannelId: requiredVc,
          lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, countWinnersStmt.get(lottery.id).cnt),
          previousWinner: mapWinnerRow(prevWinner),
          winner: mapWinnerRow(getWinnerByPosStmt.get(lottery.id, pos)),
        };
      });
    },

    listWinners({ guildId, page = 1, pageSize = 10 }) {
      const gId = assertSnowflake(guildId, 'guildId');
      const lottery = getLatestStmt.get(gId);
      if (!lottery) {
        return { lottery: null, winners: [], page: 1, totalPages: 1, totalEntries: 0 };
      }

      const allWinners = listWinnersStmt.all(lottery.id).map(mapWinnerRow);
      const safePageSize = clampInt(pageSize, 1, 25, 10);
      const totalEntries = allWinners.length;
      const totalPages = Math.max(1, Math.ceil(totalEntries / safePageSize));
      const safePage = clampInt(page, 1, totalPages, 1);
      const offset = (safePage - 1) * safePageSize;

      return {
        lottery: mapLotteryRow(lottery, countTicketsStmt.get(lottery.id).cnt, totalEntries),
        winners: allWinners.slice(offset, offset + safePageSize),
        page: safePage,
        pageSize: safePageSize,
        totalEntries,
        totalPages,
      };
    },
  });
}
```

---

### 6.5 Ticket Blueprint Loader, Sharp/SVG Renderer, Delivery & Scheduler Services

#### `src/services/ticketBlueprintRegistry.js`

```javascript
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { boundedCacheSet, cleanTextLine, sha256Hex } from '../utils/validation.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULT_TICKET_BLUEPRINT_DIR = path.join(PROJECT_ROOT, 'assets', 'ticket-blueprint');
export const DEFAULT_LEGACY_BLUEPRINTS_ROOT = path.join(PROJECT_ROOT, 'assets', 'ticket-blueprints');

export const TICKET_IMAGE_FILENAME = 'ticket_blueprint.png';
export const TICKET_DETAILS_FILENAME = 'details.json';

export const BLUEPRINT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ELEMENT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const CUSTOM_EVENT_SOURCE_RE = /^event\.custom\.([a-zA-Z0-9_-]{1,48})$/;
const SAFE_BASENAME_RE = /^[A-Za-z0-9._-]{1,128}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const FONT_FAMILY_RE = /^[A-Za-z0-9 _,-]{1,64}$/;
const FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00)$/;
const VALID_ALIGNS = new Set(['left', 'center', 'right']);
const VALID_BASELINES = new Set(['top', 'middle', 'bottom']);
const VALID_DATE_FORMATS = new Set(['ist_datetime', 'ist_date_upper', 'ist_date_short']);
const VALID_AVATAR_SHAPES = new Set(['circle', 'square', 'rounded']);
const VALID_CROP_FITS = new Set(['cover', 'contain']);
const VALID_FIT_MODES = new Set(['shrink-to-fit', 'clip', 'none']);
const VALID_CROP_POSITIONS = new Set([
  'centre',
  'center',
  'top',
  'bottom',
  'left',
  'right',
  'north',
  'south',
  'east',
  'west',
  'attention',
  'entropy',
]);

export const VALID_CLASSIFICATIONS = new Set([
  'BAKED',
  'EVENT_DYNAMIC',
  'USER_DYNAMIC',
  'MANUAL_DYNAMIC',
]);

export const USER_DYNAMIC_SOURCES = new Set([
  'user.username',
  'user.displayName',
  'user.id',
  'ticket.number',
  'ticket.claimDate',
]);

export const EVENT_DYNAMIC_SOURCES = new Set([
  'event.title',
  'event.subtitle',
  'event.hostName',
  'event.date',
  'event.displayDate',
  'event.time',
  'event.displayTime',
  'event.inviteLink',
  'event.prizePool',
  'event.quote',
  'event.description',
]);

const LEGACY_USER_DYNAMIC_SOURCES = new Set([
  ...USER_DYNAMIC_SOURCES,
  'username',
  'displayName',
  'userId',
  'ticketNumber',
  'claimDate',
  'discord.username',
  'discord.displayName',
  'discord.userId',
  'ticket.claimedAtDisplay',
]);

const LEGACY_EVENT_DYNAMIC_SOURCES = new Set([
  ...EVENT_DYNAMIC_SOURCES,
  'eventId',
  'lotteryId',
  'guildName',
  'vcChannel',
  'hostName',
  'blueprintId',
  'title',
  'displayDate',
  'displayTime',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_JSON_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_TEXT_ELEMENTS = 40;
const MAX_PLACEMENTS_PER_ELEMENT = 10;
const MAX_SNAPSHOT_CACHE = 16;
const snapshotValidationCache = new Map();

function hasForbiddenKeys(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], depth + 1)) return true;
  }
  return false;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function checkPct(value, label, errors, { min = 0, max = 100, exclusiveMin = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`"${label}" must be a finite number.`);
    return null;
  }
  if (exclusiveMin ? value <= min : value < min) {
    errors.push(`"${label}" must be ${exclusiveMin ? '>' : '>='} ${min}.`);
    return null;
  }
  if (value > max) {
    errors.push(`"${label}" (${value}) exceeds upper boundary ${max}%.`);
    return null;
  }
  return value;
}

function extractBox(raw, label, errors, { scaleFactor = 1 } = {}) {
  const src = isPlainObject(raw?.box) ? raw.box : raw;
  const rawX = typeof src?.x === 'number' ? src.x * scaleFactor : src?.x;
  const rawY = typeof src?.y === 'number' ? src.y * scaleFactor : src?.y;
  const rawW = typeof src?.width === 'number' ? src.width * scaleFactor : src?.width;
  const rawH = typeof src?.height === 'number' ? src.height * scaleFactor : src?.height;

  const x = checkPct(rawX, `${label}.x`, errors);
  const y = checkPct(rawY, `${label}.y`, errors);
  const width = checkPct(rawW, `${label}.width`, errors, { min: 0, max: 100, exclusiveMin: true });
  const height = checkPct(rawH, `${label}.height`, errors, { min: 0, max: 100, exclusiveMin: true });

  if (x !== null && width !== null && x + width > 100.05) {
    errors.push(`"${label}" x + width (${(x + width).toFixed(2)}%) exceeds 100% image boundary.`);
  }
  if (y !== null && height !== null && y + height > 100.05) {
    errors.push(`"${label}" y + height (${(y + height).toFixed(2)}%) exceeds 100% image boundary.`);
  }
  return { x, y, width, height };
}

function boxesOverlap(a, b, eps = 0.01) {
  if (
    a.x === null ||
    a.y === null ||
    a.width === null ||
    a.height === null ||
    b.x === null ||
    b.y === null ||
    b.width === null ||
    b.height === null
  ) {
    return false;
  }
  return (
    a.x < b.x + b.width - eps &&
    a.x + a.width > b.x + eps &&
    a.y < b.y + b.height - eps &&
    a.y + a.height > b.y + eps
  );
}

function resolveContainedRealPath(rootRealPath, targetPath) {
  const resolved = path.resolve(targetPath);
  const rootWithSep = rootRealPath.endsWith(path.sep) ? rootRealPath : `${rootRealPath}${path.sep}`;
  if (resolved !== rootRealPath && !resolved.startsWith(rootWithSep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) return null;
  const realTarget = fs.realpathSync(resolved);
  if (realTarget !== rootRealPath && !realTarget.startsWith(rootWithSep)) {
    return null;
  }
  return realTarget;
}

function validateDynamicPlacement(raw, defaults, label, errors, { scaleFactor = 1 } = {}) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const fontNested = isPlainObject(raw.font) ? raw.font : isPlainObject(defaults?.font) ? defaults.font : {};
  const merged = { ...defaults, ...fontNested, ...raw };
  const box = extractBox(merged, label, errors, { scaleFactor });

  const fontFamily = typeof (merged.fontFamily ?? merged.family) === 'string'
    ? String(merged.fontFamily ?? merged.family).trim()
    : '';
  if (!FONT_FAMILY_RE.test(fontFamily)) {
    errors.push(`"${label}.fontFamily" must match allowed font name characters.`);
  }

  const rawSizePct = merged.fontSizePct;
  const rawSizePx = merged.fontSize ?? merged.sizePx;
  const hasPct = rawSizePct !== undefined;
  const hasPx = rawSizePx !== undefined;
  if (!hasPct && !hasPx) {
    errors.push(`"${label}" must specify "fontSizePct" or "fontSize".`);
  }

  let fontSizePct = null;
  let fontSizePx = null;
  if (hasPct) {
    if (typeof rawSizePct !== 'number' || !Number.isFinite(rawSizePct) || rawSizePct < 0.5 || rawSizePct > 40) {
      errors.push(`"${label}.fontSizePct" must be between 0.5 and 40.`);
    } else {
      fontSizePct = rawSizePct;
    }
  }
  if (hasPx) {
    if (typeof rawSizePx !== 'number' || !Number.isFinite(rawSizePx) || rawSizePx < 6 || rawSizePx > 400) {
      errors.push(`"${label}.fontSize" must be between 6 and 400 px.`);
    } else {
      fontSizePx = rawSizePx;
    }
  }

  const color = typeof merged.color === 'string' ? merged.color.trim() : '';
  if (!HEX_COLOR_RE.test(color)) {
    errors.push(`"${label}.color" must be a hex color (#RRGGBB or #RRGGBBAA).`);
  }

  const align = typeof merged.align === 'string' ? merged.align.trim().toLowerCase() : '';
  if (!VALID_ALIGNS.has(align)) {
    errors.push(`"${label}.align" must be one of: left, center, right.`);
  }

  const rawBaseline = merged.baseline ?? merged.verticalAlign ?? 'middle';
  const baseline = String(rawBaseline).trim().toLowerCase();
  if (!VALID_BASELINES.has(baseline)) {
    errors.push(`"${label}.baseline" must be one of: top, middle, bottom.`);
  }

  const rawWeight = merged.fontWeight ?? merged.weight ?? '';
  const fontWeight = String(rawWeight).trim().toLowerCase();
  if (!FONT_WEIGHT_RE.test(fontWeight)) {
    errors.push(`"${label}.fontWeight" must be normal, bold, or 100..900.`);
  }

  let letterSpacing = 0;
  const rawSpacing = merged.letterSpacing ?? merged.letterSpacingPx;
  if (rawSpacing !== undefined) {
    if (typeof rawSpacing !== 'number' || !Number.isFinite(rawSpacing) || rawSpacing < -10 || rawSpacing > 50) {
      errors.push(`"${label}.letterSpacing" must be between -10 and 50.`);
    } else {
      letterSpacing = rawSpacing;
    }
  }

  let rotateDeg = 0;
  const rawRot = merged.rotateDeg ?? merged.rotationDegrees;
  if (rawRot !== undefined) {
    if (typeof rawRot !== 'number' || !Number.isFinite(rawRot) || rawRot < -360 || rawRot > 360) {
      errors.push(`"${label}.rotateDeg" must be between -360 and 360 degrees.`);
    } else {
      rotateDeg = rawRot;
    }
  }

  let padLength = merged.preserveLeadingZeros ? 4 : 0;
  if (merged.padLength !== undefined) {
    if (!Number.isInteger(merged.padLength) || merged.padLength < 0 || merged.padLength > 10) {
      errors.push(`"${label}.padLength" must be an integer between 0 and 10.`);
    } else {
      padLength = merged.padLength;
    }
  }

  let fitText = null;
  if (merged.fitText !== undefined && merged.fitText !== null) {
    const normalizedFit = String(merged.fitText).trim().toLowerCase();
    if (!VALID_FIT_MODES.has(normalizedFit)) {
      errors.push(`"${label}.fitText" must be shrink-to-fit, clip, or none.`);
    } else {
      fitText = normalizedFit;
    }
  }

  const defaultDateFormat = scaleFactor === 100 ? 'ist_date_upper' : 'ist_datetime';
  const dateFormat = merged.dateFormat !== undefined ? String(merged.dateFormat).trim() : defaultDateFormat;
  if (!VALID_DATE_FORMATS.has(dateFormat)) {
    errors.push(`"${label}.dateFormat" must be ist_datetime, ist_date_upper, or ist_date_short.`);
  }

  return {
    ...box,
    fontFamily,
    fontSizePct,
    fontSizePx,
    fontWeight,
    letterSpacing,
    color,
    align,
    baseline,
    rotateDeg,
    fitText,
    prefix: merged.prefix !== undefined ? String(merged.prefix).slice(0, 24) : '',
    suffix: merged.suffix !== undefined ? String(merged.suffix).slice(0, 24) : '',
    padLength,
    uppercase: Boolean(merged.uppercase),
    dateFormat,
    placeholderText:
      typeof merged.placeholderText === 'string' && merged.placeholderText.trim()
        ? merged.placeholderText.trim().slice(0, 64)
        : null,
  };
}

function validateAvatarPlacement(raw, label, errors, { scaleFactor = 1 } = {}) {
  if (!isPlainObject(raw)) {
    errors.push(`"${label}" must be a placement object.`);
    return null;
  }

  const box = extractBox(raw, label, errors, { scaleFactor });

  const shape = typeof raw.shape === 'string' ? raw.shape.trim().toLowerCase() : '';
  if (!VALID_AVATAR_SHAPES.has(shape)) {
    errors.push(`"${label}.shape" must be one of: circle, square, rounded.`);
  }

  let borderRadiusPct = 15;
  if (raw.borderRadiusPct !== undefined) {
    if (
      typeof raw.borderRadiusPct !== 'number' ||
      !Number.isFinite(raw.borderRadiusPct) ||
      raw.borderRadiusPct < 0 ||
      raw.borderRadiusPct > 50
    ) {
      errors.push(`"${label}.borderRadiusPct" must be between 0 and 50.`);
    } else {
      borderRadiusPct = raw.borderRadiusPct;
    }
  }

  const cropObj = isPlainObject(raw.crop) ? raw.crop : {};
  const rawFit = raw.cropFit ?? cropObj.fit ?? raw.fit;
  const cropFit = typeof rawFit === 'string' ? rawFit.trim().toLowerCase() : '';
  if (!VALID_CROP_FITS.has(cropFit)) {
    errors.push(`"${label}.crop.fit" must be cover or contain.`);
  }

  const rawPos = raw.cropPosition ?? cropObj.position ?? 'centre';
  const normalizedPos = String(rawPos).trim().toLowerCase();
  const cropPosition = normalizedPos === 'center' ? 'centre' : normalizedPos;
  if (!VALID_CROP_POSITIONS.has(normalizedPos)) {
    errors.push(`"${label}.crop.position" is not a supported crop gravity.`);
  }

  let border = null;
  if (raw.border !== undefined && raw.border !== null) {
    if (!isPlainObject(raw.border)) {
      errors.push(`"${label}.border" must be an object.`);
    } else {
      const widthPx = raw.border.widthPx ?? 0;
      const borderColor = String(raw.border.color ?? '#000000').trim();
      if (typeof widthPx !== 'number' || !Number.isFinite(widthPx) || widthPx < 0 || widthPx > 32) {
        errors.push(`"${label}.border.widthPx" must be between 0 and 32.`);
      }
      if (!HEX_COLOR_RE.test(borderColor)) {
        errors.push(`"${label}.border.color" must be a valid hex color.`);
      }
      if (widthPx > 0) {
        border = { color: borderColor, widthPx };
      }
    }
  }

  return {
    ...box,
    shape,
    borderRadiusPct,
    crop: {
      fit: cropFit,
      position: cropPosition,
    },
    border,
    preserveWreath: Boolean(raw.preserveWreath ?? raw.preserveSurroundingArtwork),
  };
}

function validateAndNormalizeEventConfig(rawEvent, errors) {
  if (!isPlainObject(rawEvent)) {
    errors.push('Missing required "event" object inside `details.json`.');
    return null;
  }

  const normalized = {};
  const scalarFields = [
    'title',
    'subtitle',
    'hostName',
    'date',
    'displayDate',
    'time',
    'displayTime',
    'inviteLink',
    'prizePool',
    'quote',
    'description',
  ];

  for (const field of scalarFields) {
    const rawVal = rawEvent[field];
    if (rawVal === undefined || rawVal === null) continue;
    if (typeof rawVal !== 'string') {
      errors.push(`"event.${field}" must be a string.`);
      continue;
    }
    normalized[field] = cleanTextLine(rawVal, 256);
  }

  if (normalized.date && !normalized.displayDate) normalized.displayDate = normalized.date;
  if (normalized.displayDate && !normalized.date) normalized.date = normalized.displayDate;
  if (normalized.time && !normalized.displayTime) normalized.displayTime = normalized.time;
  if (normalized.displayTime && !normalized.time) normalized.time = normalized.displayTime;

  const customFields = {};
  if (rawEvent.customFields !== undefined && rawEvent.customFields !== null) {
    if (!isPlainObject(rawEvent.customFields)) {
      errors.push('"event.customFields" must be a plain object.');
    } else {
      for (const [k, v] of Object.entries(rawEvent.customFields)) {
        if (!/^[a-zA-Z0-9_-]{1,48}$/.test(k)) {
          errors.push(`"event.customFields.${k}" contains invalid key characters.`);
          continue;
        }
        if (typeof v !== 'string') {
          errors.push(`"event.customFields.${k}" must be a string.`);
          continue;
        }
        customFields[k] = cleanTextLine(v, 256);
      }
    }
  }
  normalized.customFields = Object.freeze(customFields);

  return Object.freeze(normalized);
}

function resolveEventFieldValue(eventConfig, source) {
  if (!eventConfig) return '';
  if (source === 'event.date' || source === 'event.displayDate') {
    return eventConfig.date ?? eventConfig.displayDate ?? '';
  }
  if (source === 'event.time' || source === 'event.displayTime') {
    return eventConfig.time ?? eventConfig.displayTime ?? '';
  }
  if (source.startsWith('event.custom.')) {
    const key = source.slice('event.custom.'.length);
    return eventConfig.customFields?.[key] ?? '';
  }
  if (source.startsWith('event.')) {
    const key = source.slice('event.'.length);
    return eventConfig[key] ?? '';
  }
  return eventConfig[source] ?? '';
}

function isSupportedV2EventSource(source) {
  return EVENT_DYNAMIC_SOURCES.has(source) || CUSTOM_EVENT_SOURCE_RE.test(source);
}

/**
 * Inspects dynamic text bounding boxes inside `imageBuffer` across ANY background theme
 * (light parchment, dark obsidian, colored gradients, subtle grain) to detect uncleaned
 * printed placeholder text or high-contrast glyph artifacts so runtime patch cleanup isn't needed.
 */
async function verifyCleanDynamicAreas(imageBuffer, dynamicElements, errors) {
  if (dynamicElements.length === 0) return;

  const { data, info } = await sharp(imageBuffer, { limitInputPixels: MAX_IMAGE_PIXELS })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const W = info.width;
  const H = info.height;
  const lumAt = (x, y) => {
    const o = (y * W + x) * 4;
    return (data[o] + data[o + 1] + data[o + 2]) / 3;
  };

  for (const el of dynamicElements) {
    if (el.classification === 'BAKED') continue;
    for (let pIdx = 0; pIdx < el.placements.length; pIdx++) {
      const p = el.placements[pIdx];
      const x0 = Math.max(0, Math.round((p.x / 100) * W) + 2);
      const y0 = Math.max(0, Math.round((p.y / 100) * H) + 2);
      const x1 = Math.min(W, Math.round(((p.x + p.width) / 100) * W) - 2);
      const y1 = Math.min(H, Math.round(((p.y + p.height) / 100) * H) - 2);
      const bw = x1 - x0;
      const bh = y1 - y0;
      if (bw < 12 || bh < 12) continue;

      // Measure dominant per-row luminance (median) so smooth gradients produce ~0 residual
      const rowMedians = new Float32Array(bh);
      for (let ry = 0; ry < bh; ry++) {
        const vals = [];
        for (let rx = 0; rx < bw; rx += 2) {
          vals.push(lumAt(x0 + rx, y0 + ry));
        }
        vals.sort((a, b) => a - b);
        rowMedians[ry] = vals[Math.floor(vals.length * 0.5)] ?? 0;
      }

      // 8-connected high-contrast crisp glyph-like blobs (|lum - localRowMed| >= 58)
      const visited = new Uint8Array(bw * bh);
      const glyphComps = [];
      let totalInk = 0;
      for (let ry = 0; ry < bh; ry++) {
        const baseL = rowMedians[ry];
        for (let rx = 0; rx < bw; rx++) {
          const bIdx = ry * bw + rx;
          if (visited[bIdx] || Math.abs(lumAt(x0 + rx, y0 + ry) - baseL) < 58) continue;

          const q = [[rx, ry]];
          visited[bIdx] = 1;
          let count = 0;
          let minX = rx;
          let maxX = rx;
          let minY = ry;
          let maxY = ry;

          while (q.length > 0) {
            const [cx, cy] = q.pop();
            count++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = cx + dx;
                const ny = cy + dy;
                if (nx < 0 || nx >= bw || ny < 0 || ny >= bh) continue;
                const nIdx = ny * bw + nx;
                if (!visited[nIdx] && Math.abs(lumAt(x0 + nx, y0 + ny) - rowMedians[ny]) >= 58) {
                  visited[nIdx] = 1;
                  q.push([nx, ny]);
                }
              }
            }
          }

          const spanX = maxX - minX + 1;
          const spanY = maxY - minY + 1;
          if (
            count >= 12 &&
            count <= 2500 &&
            spanX >= 3 &&
            spanY >= 6 &&
            spanX < bw * 0.85
          ) {
            glyphComps.push(count);
            totalInk += count;
          }
        }
      }

      if (glyphComps.length >= 4 && totalInk >= Math.max(80, Math.round(bw * bh * 0.012))) {
        errors.push(
          `Dynamic field "${el.id}" placement [${pIdx}] appears to contain uncleaned printed text or stray ink glyphs inside \`ticket_blueprint.png\` (${glyphComps.length} high-contrast components). Provide clean artwork with empty dynamic regions.`
        );
      }
    }
  }
}

/**
 * Parses and strictly validates the refactored single-blueprint configuration (`details.json`)
 * together with its master PNG buffer (`ticket_blueprint.png`), both for live loads and immutable DB snapshots.
 */
export async function validateDetailsAndImageBuffer({
  imageBuffer,
  detailsJson,
  imageFilename = TICKET_IMAGE_FILENAME,
  imagePath = null,
  allowLegacyCleanup = false,
  verifyCleanAreas = true,
}) {
  const errors = [];

  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    return { ok: false, errors: [`Missing or empty PNG image (${TICKET_IMAGE_FILENAME}).`] };
  }
  if (imageBuffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, errors: [`Image exceeds ${MAX_IMAGE_BYTES} bytes.`] };
  }
  if (typeof detailsJson !== 'string' || Buffer.byteLength(detailsJson, 'utf8') === 0) {
    return { ok: false, errors: [`Missing or empty ${TICKET_DETAILS_FILENAME}.`] };
  }
  if (Buffer.byteLength(detailsJson, 'utf8') > MAX_JSON_BYTES) {
    return { ok: false, errors: [`"${TICKET_DETAILS_FILENAME}" exceeds ${MAX_JSON_BYTES} byte limit.`] };
  }

  let parsed;
  try {
    parsed = JSON.parse(detailsJson);
  } catch (err) {
    return { ok: false, errors: [`Invalid JSON in "${TICKET_DETAILS_FILENAME}": ${err.message}`] };
  }

  if (!isPlainObject(parsed) || hasForbiddenKeys(parsed)) {
    return {
      ok: false,
      errors: [`"${TICKET_DETAILS_FILENAME}" must be a plain JSON object without forbidden prototype keys.`],
    };
  }

  if (parsed.schemaVersion !== 2) {
    errors.push(`"schemaVersion" must be 2 in "${TICKET_DETAILS_FILENAME}".`);
  }

  let realWidth = null;
  let realHeight = null;
  try {
    const meta = await sharp(imageBuffer, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    if (meta.format !== 'png') {
      errors.push(`"${imageFilename}" must be a valid PNG image (detected: ${meta.format ?? 'unknown'}).`);
    }
    if (!meta.width || !meta.height) {
      errors.push(`"${imageFilename}" has unreadable pixel dimensions.`);
    } else {
      realWidth = meta.width;
      realHeight = meta.height;
    }
  } catch (imgErr) {
    errors.push(`"${imageFilename}" could not be decoded by Sharp: ${imgErr.message}`);
  }

  const imageCfg = parsed.image;
  if (!isPlainObject(imageCfg)) {
    errors.push('Missing required "image" configuration block in `details.json`.');
  } else {
    const declaredFile = String(imageCfg.filename ?? '').trim();
    if (declaredFile !== TICKET_IMAGE_FILENAME) {
      errors.push(`"image.filename" must be "${TICKET_IMAGE_FILENAME}".`);
    }
    const fmt = String(imageCfg.format ?? '').trim().toLowerCase();
    if (fmt !== 'png') {
      errors.push('"image.format" must be "png".');
    }

    const cfgW = imageCfg.width;
    const cfgH = imageCfg.height;
    if (!Number.isInteger(cfgW) || cfgW < 1 || cfgW > 10000 || !Number.isInteger(cfgH) || cfgH < 1 || cfgH > 10000) {
      errors.push('"image.width" and "image.height" must be integers between 1 and 10000.');
    } else if (realWidth !== null && realHeight !== null && (cfgW !== realWidth || cfgH !== realHeight)) {
      errors.push(
        `Configured dimensions (${cfgW}x${cfgH}) do not match actual PNG dimensions (${realWidth}x${realHeight}).`
      );
    }

    const coord = imageCfg.coordinateSystem;
    if (
      !isPlainObject(coord) ||
      coord.unit !== 'percent' ||
      coord.origin !== 'top-left' ||
      !Array.isArray(coord.range) ||
      coord.range[0] !== 0 ||
      coord.range[1] !== 100
    ) {
      errors.push('"image.coordinateSystem" must specify unit="percent", origin="top-left", range=[0, 100].');
    }

    if (!isPlainObject(imageCfg.preservation) || imageCfg.preservation.preserveOriginalArtwork !== true) {
      errors.push('"image.preservation.preserveOriginalArtwork" must be explicitly enabled (`true`).');
    }
  }

  const eventConfig = validateAndNormalizeEventConfig(parsed.event, errors);

  let avatars = [];
  if (parsed.avatar === undefined || parsed.avatar === null) {
    errors.push('Missing required "avatar" configuration.');
  } else {
    const rawAvatars = Array.isArray(parsed.avatar) ? parsed.avatar : [parsed.avatar];
    if (rawAvatars.length === 0 || rawAvatars.length > 5) {
      errors.push('"avatar" must contain 1 to 5 placements.');
    } else {
      avatars = rawAvatars.map((av, i) => validateAvatarPlacement(av, `avatar[${i}]`, errors)).filter(Boolean);
    }
  }

  let placeholderCleanup = {
    enabled: false,
    method: 'none',
    failIfUnidentified: false,
  };
  if (parsed.placeholderCleanup !== undefined) {
    if (!isPlainObject(parsed.placeholderCleanup)) {
      errors.push('"placeholderCleanup" must be an object.');
    } else {
      const enabled = parsed.placeholderCleanup.enabled === true;
      const method = enabled
        ? String(parsed.placeholderCleanup.method ?? 'background-aware-local-cleanup').trim()
        : String(parsed.placeholderCleanup.method ?? 'none').trim();
      if (enabled && !allowLegacyCleanup) {
        errors.push(
          '"placeholderCleanup.enabled" must be false for clean two-file blueprints; clean placeholders directly in `ticket_blueprint.png` so no destructive runtime pixel patches run.'
        );
      } else if (enabled && method !== 'background-aware-local-cleanup') {
        errors.push('"placeholderCleanup.method" must be "background-aware-local-cleanup".');
      } else if (!enabled && method !== 'none' && method !== '' && method !== 'background-aware-local-cleanup') {
        errors.push('"placeholderCleanup.method" must be "none" when disabled.');
      }
      placeholderCleanup = {
        enabled,
        method: enabled ? method : 'none',
        failIfUnidentified: parsed.placeholderCleanup.failIfUnidentified !== false,
      };
    }
  }

  const bakedElements = [];
  const dynamicElements = [];
  const seenIds = new Set();

  if (!Array.isArray(parsed.textElements) || parsed.textElements.length === 0) {
    errors.push('Missing required non-empty "textElements" inventory declaring every visible text element.');
  } else if (parsed.textElements.length > MAX_TEXT_ELEMENTS) {
    errors.push(`"textElements" exceeds maximum ${MAX_TEXT_ELEMENTS} entries.`);
  } else {
    for (let i = 0; i < parsed.textElements.length; i++) {
      const rawEl = parsed.textElements[i];
      const ctx = `textElements[${i}]`;
      if (!isPlainObject(rawEl)) {
        errors.push(`"${ctx}" must be an object.`);
        continue;
      }

      const elId = typeof rawEl.id === 'string' ? rawEl.id.trim() : '';
      if (!ELEMENT_ID_RE.test(elId)) {
        errors.push(`"${ctx}.id" must match [a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}.`);
        continue;
      }
      if (seenIds.has(elId)) {
        errors.push(`Duplicate text element id "${elId}".`);
        continue;
      }
      seenIds.add(elId);

      const label = typeof rawEl.label === 'string' ? cleanTextLine(rawEl.label, 160) : '';
      if (!label) {
        errors.push(`"${ctx}.label" must describe the text element.`);
      }

      const classification = typeof rawEl.classification === 'string' ? rawEl.classification.trim() : '';
      if (!VALID_CLASSIFICATIONS.has(classification)) {
        errors.push(
          `"${ctx}.classification" ("${classification}") must be one of: BAKED, EVENT_DYNAMIC, USER_DYNAMIC, MANUAL_DYNAMIC.`
        );
        continue;
      }

      if (classification === 'BAKED') {
        const box = extractBox(rawEl, `${ctx}(${elId})`, errors);
        bakedElements.push({
          id: elId,
          label,
          classification: 'BAKED',
          box,
        });
        continue;
      }

      let source = null;
      let manualText = null;
      if (classification === 'USER_DYNAMIC') {
        source = typeof rawEl.source === 'string' ? rawEl.source.trim() : '';
        if (!USER_DYNAMIC_SOURCES.has(source)) {
          errors.push(`"${ctx}.source" ("${source}") is not a supported USER_DYNAMIC source.`);
        }
      } else if (classification === 'EVENT_DYNAMIC') {
        source = typeof rawEl.source === 'string' ? rawEl.source.trim() : '';
        if (!isSupportedV2EventSource(source)) {
          errors.push(`"${ctx}.source" ("${source}") is not a supported EVENT_DYNAMIC source.`);
        } else if (eventConfig) {
          const configuredVal = resolveEventFieldValue(eventConfig, source);
          if (!configuredVal || configuredVal.length === 0) {
            errors.push(`"${ctx}" requires non-empty "${source}" configured in \`details.json\` \`event\`.`);
          }
        }
      } else if (classification === 'MANUAL_DYNAMIC') {
        const rawManual = rawEl.text ?? rawEl.value;
        manualText = typeof rawManual === 'string' ? cleanTextLine(rawManual, 256) : '';
        if (!manualText) {
          errors.push(`"${ctx}" (MANUAL_DYNAMIC) requires explicit configured "text".`);
        }
      }

      const placementDefaults = {
        fontFamily: rawEl.fontFamily,
        fontSizePct: rawEl.fontSizePct,
        fontSize: rawEl.fontSize,
        fontWeight: rawEl.fontWeight,
        letterSpacing: rawEl.letterSpacing,
        color: rawEl.color,
        align: rawEl.align,
        baseline: rawEl.baseline,
        rotateDeg: rawEl.rotateDeg,
        fitText: rawEl.fitText,
        prefix: rawEl.prefix,
        suffix: rawEl.suffix,
        padLength: rawEl.padLength,
        uppercase: rawEl.uppercase,
        dateFormat: rawEl.dateFormat,
        placeholderText: rawEl.placeholderText,
      };

      const rawPlacements = rawEl.placements !== undefined ? rawEl.placements : [rawEl];
      if (
        !Array.isArray(rawPlacements) ||
        rawPlacements.length === 0 ||
        rawPlacements.length > MAX_PLACEMENTS_PER_ELEMENT
      ) {
        errors.push(`"${ctx}.placements" must contain 1 to ${MAX_PLACEMENTS_PER_ELEMENT} entries.`);
        continue;
      }

      const validatedPlacements = rawPlacements
        .map((p, pIdx) => validateDynamicPlacement(p, placementDefaults, `${ctx}(${elId})[${pIdx}]`, errors))
        .filter(Boolean);

      if (!allowLegacyCleanup && validatedPlacements.some((p) => Boolean(p.placeholderText))) {
        errors.push(
          `Dynamic element "${elId}" defines "placeholderText" inside a clean two-file blueprint. Clean placeholders out of \`ticket_blueprint.png\` and omit "placeholderText".`
        );
      }

      dynamicElements.push({
        id: elId,
        label,
        classification,
        source,
        text: manualText,
        fallbackValue: '',
        placements: validatedPlacements,
      });
    }
  }

  // Enforce BAKED non-overlap across all avatars and dynamic placements
  for (const baked of bakedElements) {
    if (!baked.box) continue;
    for (let i = 0; i < avatars.length; i++) {
      if (boxesOverlap(avatars[i], baked.box)) {
        errors.push(`Avatar placement [${i}] overlaps BAKED static artwork element "${baked.id}".`);
      }
    }
    for (const dyn of dynamicElements) {
      for (let pIdx = 0; pIdx < dyn.placements.length; pIdx++) {
        if (boxesOverlap(dyn.placements[pIdx], baked.box)) {
          errors.push(
            `Dynamic element "${dyn.id}" placement [${pIdx}] overlaps BAKED static artwork element "${baked.id}".`
          );
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  if (verifyCleanAreas && !allowLegacyCleanup) {
    await verifyCleanDynamicAreas(imageBuffer, dynamicElements, errors);
    if (errors.length > 0) {
      return { ok: false, errors };
    }
  }

  const imageSha256 = sha256Hex(imageBuffer);
  const detailsSha256 = sha256Hex(detailsJson, 'utf8');

  return {
    ok: true,
    imageBuffer,
    detailsJson,
    imageSha256,
    detailsSha256,
    blueprint: Object.freeze({
      id: 'active-ticket-blueprint',
      schemaVersion: 2,
      imageFilename,
      imagePath,
      dimensions: Object.freeze({ width: realWidth, height: realHeight }),
      event: eventConfig,
      avatar: avatars,
      bakedElements,
      dynamicElements,
      placeholderCleanup,
    }),
  };
}

/**
 * Validates an immutable SQLite snapshot record in memory, checking SHA-256 digests and schema integrity.
 */
export async function validateBlueprintSnapshot(snapshot) {
  if (!snapshot || !Buffer.isBuffer(snapshot.imagePng) || typeof snapshot.detailsJson !== 'string') {
    return { ok: false, errors: ['Ticket blueprint snapshot is missing or incomplete.'] };
  }

  const actualImgSha = sha256Hex(snapshot.imagePng);
  const actualDetailsSha = sha256Hex(snapshot.detailsJson, 'utf8');
  if (snapshot.imageSha256 && snapshot.imageSha256 !== actualImgSha) {
    return { ok: false, errors: ['Ticket blueprint snapshot PNG integrity check (SHA-256) failed.'] };
  }
  if (snapshot.detailsSha256 && snapshot.detailsSha256 !== actualDetailsSha) {
    return { ok: false, errors: ['Ticket blueprint snapshot JSON integrity check (SHA-256) failed.'] };
  }

  const cacheKey = `${actualImgSha}:${actualDetailsSha}`;
  const cached = snapshotValidationCache.get(cacheKey);
  if (cached) return cached;

  const validated = await validateDetailsAndImageBuffer({
    imageBuffer: snapshot.imagePng,
    detailsJson: snapshot.detailsJson,
    imageFilename: TICKET_IMAGE_FILENAME,
    allowLegacyCleanup: true,
    verifyCleanAreas: false,
  });
  if (validated.ok) {
    boundedCacheSet(snapshotValidationCache, cacheKey, validated, MAX_SNAPSHOT_CACHE);
  }
  return validated;
}

/**
 * Legacy read-only parser preserved strictly for pre-migration historical lotteries lacking a snapshot row.
 * Never used for new lotteries or fallback substitution.
 */
async function loadLegacyBlueprintDirectory(dirRealPath, requestedId) {
  const errors = [];
  const jsonRealPath = resolveContainedRealPath(dirRealPath, path.join(dirRealPath, 'blueprint.json'));
  if (!jsonRealPath || !fs.statSync(jsonRealPath).isFile()) {
    return { ok: false, blueprintId: requestedId, errors: [`Missing legacy "blueprint.json" for "${requestedId}".`] };
  }
  const rawJson = fs.readFileSync(jsonRealPath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, blueprintId: requestedId, errors: [`Invalid legacy JSON: ${err.message}`] };
  }
  if (!isPlainObject(parsed) || hasForbiddenKeys(parsed)) {
    return { ok: false, blueprintId: requestedId, errors: ['Legacy blueprint JSON rejected by security checks.'] };
  }

  const isSchemaV1 = parsed.schemaVersion === 1 || isPlainObject(parsed.dynamicFields);
  const imageFilename = String(parsed.imageFilename ?? parsed.image ?? '').trim();
  if (!SAFE_BASENAME_RE.test(imageFilename) || !imageFilename.toLowerCase().endsWith('.png')) {
    return { ok: false, blueprintId: requestedId, errors: ['Invalid legacy image filename.'] };
  }
  const imageRealPath = resolveContainedRealPath(dirRealPath, path.join(dirRealPath, imageFilename));
  if (!imageRealPath || !fs.statSync(imageRealPath).isFile()) {
    return { ok: false, blueprintId: requestedId, errors: [`Missing legacy artwork "${imageFilename}".`] };
  }

  const imageBuffer = fs.readFileSync(imageRealPath);
  const meta = await sharp(imageBuffer, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
  const realWidth = meta.width;
  const realHeight = meta.height;

  const scaleFactor = isSchemaV1 && parsed.coordinateSystem?.range === '0..1' ? 100 : 1;
  const avatars = [];
  const dynamicElements = [];
  const bakedElements = [];

  if (isSchemaV1 && isPlainObject(parsed.dynamicFields)) {
    for (const [key, rawField] of Object.entries(parsed.dynamicFields)) {
      if (!isPlainObject(rawField)) continue;
      const src = String(rawField.source ?? '').trim();
      if (key === 'userAvatar' || key === 'avatar' || src === 'discord.userAvatar') {
        const av = validateAvatarPlacement(rawField, `dynamicFields.${key}`, errors, { scaleFactor });
        if (av) avatars.push(av);
        continue;
      }
      const cls = LEGACY_EVENT_DYNAMIC_SOURCES.has(src)
        ? 'EVENT_DYNAMIC'
        : LEGACY_USER_DYNAMIC_SOURCES.has(src)
          ? 'USER_DYNAMIC'
          : null;
      if (!cls) continue;
      const isHostBox = src === 'event.hostName' && !parsed.staticText?.some((s) => /hosted by/i.test(String(s.value)));
      const p = validateDynamicPlacement(
        rawField,
        isHostBox && !rawField.prefix ? { prefix: 'HOSTED BY: ' } : {},
        `dynamicFields.${key}`,
        errors,
        { scaleFactor }
      );
      if (p) {
        dynamicElements.push({
          id: key,
          label: key,
          classification: cls,
          source: src,
          text: null,
          fallbackValue: '',
          placements: [p],
        });
      }
    }
  } else {
    const rawAvatars = Array.isArray(parsed.avatar) ? parsed.avatar : parsed.avatar ? [parsed.avatar] : [];
    for (let i = 0; i < rawAvatars.length; i++) {
      const av = validateAvatarPlacement(rawAvatars[i], `avatar[${i}]`, errors);
      if (av) avatars.push(av);
    }
    for (const rawEl of parsed.textElements ?? []) {
      if (!isPlainObject(rawEl)) continue;
      if (rawEl.classification === 'BAKED') {
        bakedElements.push({ id: String(rawEl.id ?? 'baked'), label: String(rawEl.label ?? ''), classification: 'BAKED', box: extractBox(rawEl, 'baked', errors) });
        continue;
      }
      const rawPlacements = rawEl.placements ?? [rawEl];
      const placements = rawPlacements.map((p, idx) => validateDynamicPlacement(p, rawEl, `${rawEl.id}[${idx}]`, errors)).filter(Boolean);
      dynamicElements.push({
        id: String(rawEl.id ?? 'el'),
        label: String(rawEl.label ?? ''),
        classification: rawEl.classification,
        source: rawEl.source ?? null,
        text: rawEl.text ?? null,
        fallbackValue: rawEl.fallbackValue ?? '',
        placements,
      });
    }
  }

  if (errors.length > 0 || avatars.length === 0) {
    return { ok: false, blueprintId: requestedId, errors: errors.length ? errors : ['Legacy blueprint incomplete.'] };
  }

  return {
    ok: true,
    imageBuffer,
    blueprint: Object.freeze({
      id: requestedId,
      schemaVersion: isSchemaV1 ? 1 : 0,
      imageFilename,
      imagePath: imageRealPath,
      dimensions: Object.freeze({ width: realWidth, height: realHeight }),
      event: null,
      avatar: avatars,
      bakedElements,
      dynamicElements,
      placeholderCleanup: parsed.placeholderCleanup
        ? {
            enabled: true,
            method: String(parsed.placeholderCleanup.method ?? 'background-aware-local-cleanup'),
            failIfUnidentified: false,
          }
        : { enabled: false, method: 'none', failIfUnidentified: false },
    }),
  };
}

/**
 * Single-blueprint loader reading ONLY:
 * - `assets/ticket-blueprint/ticket_blueprint.png`
 * - `assets/ticket-blueprint/details.json`
 * Preserves optional legacy read-only loading strictly when resolving pre-migration lotteries lacking DB snapshots.
 */
export function createTicketBlueprintLoader({
  blueprintDir = DEFAULT_TICKET_BLUEPRINT_DIR,
  legacyBlueprintsRoot = DEFAULT_LEGACY_BLUEPRINTS_ROOT,
} = {}) {
  const resolvedDir = path.resolve(blueprintDir);
  const resolvedLegacyRoot = legacyBlueprintsRoot ? path.resolve(legacyBlueprintsRoot) : null;

  async function loadAndValidate() {
    if (!fs.existsSync(resolvedDir)) {
      return {
        ok: false,
        errors: [
          `Blueprint folder \`assets/ticket-blueprint/\` does not exist. Add \`${TICKET_IMAGE_FILENAME}\` and \`${TICKET_DETAILS_FILENAME}\`.`,
        ],
      };
    }

    const dirStat = fs.lstatSync(resolvedDir);
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
      return {
        ok: false,
        errors: ['`assets/ticket-blueprint/` must be a real directory (not a symlink or file).'],
      };
    }
    const dirRealPath = fs.realpathSync(resolvedDir);

    const detailsCandidate = path.join(dirRealPath, TICKET_DETAILS_FILENAME);
    const detailsRealPath = resolveContainedRealPath(dirRealPath, detailsCandidate);
    if (!detailsRealPath || !fs.lstatSync(detailsRealPath).isFile() || fs.lstatSync(detailsRealPath).isSymbolicLink()) {
      return {
        ok: false,
        errors: [`Missing required configuration file \`assets/ticket-blueprint/${TICKET_DETAILS_FILENAME}\`.`],
      };
    }

    const detailsStat = fs.statSync(detailsRealPath);
    if (detailsStat.size > MAX_JSON_BYTES) {
      return {
        ok: false,
        errors: [`"${TICKET_DETAILS_FILENAME}" exceeds ${MAX_JSON_BYTES} byte limit.`],
      };
    }

    const imageCandidate = path.join(dirRealPath, TICKET_IMAGE_FILENAME);
    const imageRealPath = resolveContainedRealPath(dirRealPath, imageCandidate);
    if (!imageRealPath || !fs.lstatSync(imageRealPath).isFile() || fs.lstatSync(imageRealPath).isSymbolicLink()) {
      return {
        ok: false,
        errors: [`Missing required master image \`assets/ticket-blueprint/${TICKET_IMAGE_FILENAME}\`.`],
      };
    }

    const imageStat = fs.statSync(imageRealPath);
    if (imageStat.size > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        errors: [`"${TICKET_IMAGE_FILENAME}" exceeds ${MAX_IMAGE_BYTES} bytes.`],
      };
    }

    const detailsJson = fs.readFileSync(detailsRealPath, 'utf8');
    const imageBuffer = fs.readFileSync(imageRealPath);

    return validateDetailsAndImageBuffer({
      imageBuffer,
      detailsJson,
      imageFilename: TICKET_IMAGE_FILENAME,
      imagePath: imageRealPath,
    });
  }

  async function validateLegacyBlueprint(rawBlueprintId) {
    const bpId = String(rawBlueprintId ?? '').trim();
    if (!resolvedLegacyRoot || !BLUEPRINT_ID_RE.test(bpId) || !fs.existsSync(resolvedLegacyRoot)) {
      return {
        ok: false,
        errors: [`Legacy blueprint "${bpId}" for this historical lottery is no longer available on disk.`],
      };
    }
    const rootStat = fs.lstatSync(resolvedLegacyRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
      return { ok: false, errors: ['Legacy blueprint directory is invalid.'] };
    }
    const rootReal = fs.realpathSync(resolvedLegacyRoot);

    const directDir = resolveContainedRealPath(rootReal, path.join(rootReal, bpId));
    if (directDir && fs.statSync(directDir).isDirectory()) {
      return loadLegacyBlueprintDirectory(directDir, bpId);
    }

    for (const entry of fs.readdirSync(rootReal, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const subDir = resolveContainedRealPath(rootReal, path.join(rootReal, entry.name));
      if (!subDir) continue;
      const jsonPath = resolveContainedRealPath(subDir, path.join(subDir, 'blueprint.json'));
      if (!jsonPath) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        if (String(parsed.blueprintId ?? parsed.id ?? '').trim() === bpId) {
          return loadLegacyBlueprintDirectory(subDir, bpId);
        }
      } catch {
        // Ignore broken legacy directories unrelated to requested ID
      }
    }

    return {
      ok: false,
      errors: [`Recorded legacy blueprint "${bpId}" was not found and will NOT fall back to the new global ticket.`],
    };
  }

  return Object.freeze({
    blueprintDir: resolvedDir,
    legacyBlueprintsRoot: resolvedLegacyRoot,
    loadAndValidate,
    validateSnapshot: validateBlueprintSnapshot,
    validateLegacyBlueprint,
  });
}
```

#### `src/services/ticketRenderer.js`

```javascript
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { formatIstDateShort, formatIstDateTime, formatIstDateUpper } from '../utils/istTime.js';
import { boundedCacheSet, cleanTextLine, sanitizeDiscordCdnUrl, sha256Hex } from '../utils/validation.js';

const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
const MAX_INPUT_PIXELS = 25_000_000;
const AVATAR_TIMEOUT_MS = 1500;
const AVATAR_CACHE_TTL_MS = 5 * 60_000;
const MAX_DISCORD_SAFE_BYTES = 7_500_000;
const cleanedBgCache = new Map();
const rawBgCache = new Map();
const textFitCache = new Map();
const avatarMaskCache = new Map();
const avatarFetchCache = new Map();

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatClaimDateForPlacement(claimedAtMs, dateFormat) {
  if (dateFormat === 'ist_datetime') return formatIstDateTime(claimedAtMs);
  if (dateFormat === 'ist_date_upper') return formatIstDateUpper(claimedAtMs);
  return formatIstDateShort(claimedAtMs);
}

function formatPlacementValue(rawText, placement) {
  let clean = cleanTextLine(rawText, 256);
  if (placement.padLength > 0 && /^\d+$/.test(clean)) {
    clean = clean.padStart(placement.padLength, '0');
  }
  const prefix = placement.prefix ?? '';
  const hasPrefixAlready = prefix && clean.toUpperCase().startsWith(prefix.toUpperCase());
  let combined = `${hasPrefixAlready ? '' : prefix}${clean}${placement.suffix ?? ''}`;
  if (placement.uppercase) {
    combined = combined.toUpperCase();
  }
  return combined.slice(0, 256);
}

function mapAlignToAnchor(align) {
  if (align === 'center') return 'middle';
  if (align === 'right') return 'end';
  return 'start';
}

function mapBaseline(baseline) {
  if (baseline === 'top') return 'text-before-edge';
  if (baseline === 'bottom') return 'text-after-edge';
  return 'central';
}

async function fetchSafeAvatarBuffer(rawAvatarUrl, fetchImpl) {
  const safeUrl = sanitizeDiscordCdnUrl(rawAvatarUrl);
  if (!safeUrl || typeof fetchImpl !== 'function') return null;

  const isGlobalFetch = fetchImpl === globalThis.fetch;
  if (isGlobalFetch) {
    const cached = avatarFetchCache.get(safeUrl);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.buffer;
    }
  }

  try {
    const response = await fetchImpl(safeUrl, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
    });
    if (!response || !response.ok) return null;
    const contentType = String(response.headers?.get?.('content-type') ?? '').toLowerCase();
    if (!contentType.startsWith('image/')) return null;

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_AVATAR_BYTES) {
      return null;
    }
    const buf = Buffer.from(arrayBuffer);
    if (isGlobalFetch) {
      boundedCacheSet(avatarFetchCache, safeUrl, { buffer: buf, expiresAt: Date.now() + AVATAR_CACHE_TTL_MS }, 128);
    }
    return buf;
  } catch {
    return null;
  }
}

async function getDecodedBackground(bgBuffer) {
  const bgHash = sha256Hex(bgBuffer);
  const cached = rawBgCache.get(bgHash);
  if (cached) return { bgHash, ...cached };

  const { data, info } = await sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Detect whether background is fully opaque so final output can omit redundant 4th alpha channel
  let isOpaque = true;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      isOpaque = false;
      break;
    }
  }

  const entry = {
    rawBuffer: data,
    width: info.width,
    height: info.height,
    channels: info.channels,
    isOpaque,
  };
  boundedCacheSet(rawBgCache, bgHash, entry, 4);
  return { bgHash, ...entry };
}

/**
 * Removes printed `{PLACEHOLDER}` ink components locally inside explicitly configured boxes while
 * protecting nearby static labels/dividers/frames and restoring textured parchment via
 * iterative neighborhood diffusion (onion-peel inpainting). Fails closed if a declared placeholder
 * cannot be identified in its region when `failIfUnidentified` is enabled.
 */
async function cleanPlaceholderGlyphsInMemory(
  bgBuffer,
  imgWidth,
  imgHeight,
  dynamicElements,
  { failIfUnidentified = true } = {}
) {
  const { data, info } = await sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixels = new Uint8Array(data);
  const w = info.width;
  const h = info.height;

  const lumAt = (x, y) => {
    const i = (y * w + x) * 4;
    return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
  };

  const cleanMask = new Uint8Array(w * h);
  const protectedMask = new Uint8Array(w * h);
  const unsafeRimMask = new Uint8Array(w * h);
  const placementOverrides = new Map();
  const unidentifiedErrors = [];
  const donorRequests = [];

  for (const el of dynamicElements) {
    for (const p of el.placements) {
      if (!p.placeholderText) continue;

      const x0 = Math.max(0, Math.round((p.x / 100) * imgWidth));
      const y0 = Math.max(0, Math.round((p.y / 100) * imgHeight));
      const boxW = Math.max(2, Math.round((p.width / 100) * imgWidth));
      const boxH = Math.max(2, Math.round((p.height / 100) * imgHeight));
      const x1 = Math.min(w, x0 + boxW);
      const y1 = Math.min(h, y0 + boxH);

      const pad = 16;
      const wx0 = Math.max(0, x0 - pad);
      const wy0 = Math.max(0, y0 - pad);
      const wx1 = Math.min(w, x1 + pad);
      const wy1 = Math.min(h, y1 + pad);
      const ww = wx1 - wx0;
      const wh = wy1 - wy0;

      // Measure bright local parchment baseline (upper quantile)
      const samples = [];
      for (let y = wy0; y < wy1; y += 2) {
        for (let x = wx0; x < wx1; x += 2) {
          samples.push(lumAt(x, y));
        }
      }
      samples.sort((a, b) => a - b);
      const parchmentLum = samples[Math.floor(samples.length * 0.72)] ?? 242;
      const inkThreshold = parchmentLum - 20;

      // Build 8-connected ink components inside padded window
      const visited = new Uint8Array(ww * wh);
      const comps = [];
      for (let y = wy0; y < wy1; y++) {
        for (let x = wx0; x < wx1; x++) {
          const widx = (y - wy0) * ww + (x - wx0);
          if (visited[widx] || lumAt(x, y) >= inkThreshold) continue;
          const q = [[x, y]];
          visited[widx] = 1;
          const compPixels = [];
          let minX = x;
          let maxX = x;
          let minY = y;
          let maxY = y;
          let inBox = 0;

          while (q.length > 0) {
            const [cx, cy] = q.pop();
            compPixels.push([cx, cy]);
            if (cx >= x0 && cx < x1 && cy >= y0 && cy < y1) inBox++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = cx + dx;
                const ny = cy + dy;
                if (nx < wx0 || nx >= wx1 || ny < wy0 || ny >= wy1) continue;
                const nidx = (ny - wy0) * ww + (nx - wx0);
                if (!visited[nidx] && lumAt(nx, ny) < inkThreshold) {
                  visited[nidx] = 1;
                  q.push([nx, ny]);
                }
              }
            }
          }

          comps.push({
            pixels: compPixels,
            minX,
            maxX,
            minY,
            maxY,
            spanX: maxX - minX + 1,
            spanY: maxY - minY + 1,
            fracInBox: inBox / compPixels.length,
            centerX: (minX + maxX) / 2,
            centerY: (minY + maxY) / 2,
          });
        }
      }

      // Filter components: reject wide frame lines, ornaments outside box, and unrelated edge art
      const candidateComps = comps.filter(
        (c) =>
          c.fracInBox >= 0.28 &&
          c.spanX <= boxW + 18 &&
          c.spanY <= boxH + 18 &&
          c.pixels.some(([cx, cy]) => cx >= x0 && cx < x1 && cy >= y0 && cy < y1)
      );

      // Keep dominant inline band when an adjacent static label sits nearby
      let keptComps = candidateComps;
      const isRotatedVertical = Math.abs(p.rotateDeg % 180) === 90;
      if (!isRotatedVertical && candidateComps.length > 2) {
        const sortedY = [...candidateComps].sort((a, b) => a.centerY - b.centerY);
        const bands = [[sortedY[0]]];
        for (let i = 1; i < sortedY.length; i++) {
          const prevBand = bands[bands.length - 1];
          const avgY = prevBand.reduce((s, c) => s + c.centerY, 0) / prevBand.length;
          if (Math.abs(sortedY[i].centerY - avgY) <= Math.max(16, boxH * 0.42)) {
            prevBand.push(sortedY[i]);
          } else {
            bands.push([sortedY[i]]);
          }
        }
        if (bands.length > 1) {
          bands.sort((a, b) => {
            const scoreA = a.reduce((s, c) => s + c.pixels.length * c.fracInBox, 0);
            const scoreB = b.reduce((s, c) => s + c.pixels.length * c.fracInBox, 0);
            return scoreB - scoreA;
          });
          keptComps = bands[0];
        }
      }

      // Separate tiny leading static punctuation fragments on left-aligned inline fields
      if (!isRotatedVertical && p.align === 'left' && keptComps.length > 3) {
        const sortedX = [...keptComps].sort((a, b) => a.minX - b.minX);
        const splitIdx = sortedX.findIndex((c, idx) => idx > 0 && c.minX - sortedX[idx - 1].maxX > 12);
        if (splitIdx > 0 && splitIdx <= 2) {
          keptComps = sortedX.slice(splitIdx);
        }
      }

      // Rescue low baseline underscores/descenders (e.g. `_`) inside the kept horizontal span
      if (!isRotatedVertical && keptComps.length > 0) {
        const kMinX = Math.min(...keptComps.map((c) => c.minX));
        const kMaxX = Math.max(...keptComps.map((c) => c.maxX));
        const kMinY = Math.min(...keptComps.map((c) => c.minY));
        const kMaxY = Math.max(...keptComps.map((c) => c.maxY));
        const keptSetBefore = new Set(keptComps);

        for (const c of comps) {
          if (keptSetBefore.has(c)) continue;
          if (
            c.spanX <= boxW &&
            c.spanY <= 22 &&
            c.pixels.length <= 1200 &&
            c.minX >= kMinX - 4 &&
            c.maxX <= kMaxX + 4 &&
            c.minY >= kMinY - 4 &&
            c.maxY <= kMaxY + 14
          ) {
            keptComps.push(c);
          }
        }
      }

      if (keptComps.length === 0) {
        if (failIfUnidentified) {
          unidentifiedErrors.push(
            `Placeholder "${p.placeholderText}" for element "${el.id}" could not be safely identified inside region (${p.x}%, ${p.y}%, ${p.width}%, ${p.height}%).`
          );
        }
        continue;
      }

      const keptSet = new Set(keptComps);
      for (const c of comps) {
        if (!keptSet.has(c)) {
          for (const [cx, cy] of c.pixels) {
            protectedMask[cy * w + cx] = 1;
          }
        }
      }

      let cleanedMinX = Infinity;
      let cleanedMaxX = -Infinity;
      let cleanedMinY = Infinity;
      let cleanedMaxY = -Infinity;

      // Mark kept placeholder pixels + 4px anti-alias halo (never touching protectedMask)
      for (const c of keptComps) {
        for (const [cx, cy] of c.pixels) {
          cleanedMinX = Math.min(cleanedMinX, cx);
          cleanedMaxX = Math.max(cleanedMaxX, cx);
          cleanedMinY = Math.min(cleanedMinY, cy);
          cleanedMaxY = Math.max(cleanedMaxY, cy);
          for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -4; dx <= 4; dx++) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
              const nidx = ny * w + nx;
              if (!protectedMask[nidx]) {
                cleanMask[nidx] = 1;
              }
            }
          }
          for (let dy = -10; dy <= 10; dy++) {
            for (let dx = -10; dx <= 10; dx++) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                unsafeRimMask[ny * w + nx] = 1;
              }
            }
          }
        }
      }

      donorRequests.push({ x0, y0, x1, y1, bgLum: parchmentLum });

      if (Number.isFinite(cleanedMinX) && !isRotatedVertical && p.align === 'left') {
        placementOverrides.set(p, {
          leftPx: Math.max(x0, cleanedMinX),
          centerYPx: (cleanedMinY + cleanedMaxY) / 2,
          rightPx: Math.max(x1, cleanedMaxX + 12),
        });
      }
    }
  }

  if (unidentifiedErrors.length > 0) {
    throw new Error(unidentifiedErrors.join(' '));
  }

  // Synthesize cleaned placeholder pixels strictly from verified clean local background donors
  // outside halo rims (prevents pale edge-rim smear across cleaned glyph shapes)
  const origSnapshot = new Uint8Array(pixels);
  for (const req of donorRequests) {
    const donors = [];
    const pad = 44;
    const dx0 = Math.max(4, req.x0 - pad);
    const dy0 = Math.max(4, req.y0 - pad);
    const dx1 = Math.min(w - 4, req.x1 + pad);
    const dy1 = Math.min(h - 4, req.y1 + pad);
    for (let y = dy0; y < dy1; y += 2) {
      for (let x = dx0; x < dx1; x += 2) {
        const idx = y * w + x;
        if (cleanMask[idx] || protectedMask[idx] || unsafeRimMask[idx]) continue;
        const l = lumAt(x, y);
        if (l >= req.bgLum - 16 && l <= req.bgLum + 10) {
          const o = idx * 4;
          donors.push({ x, y, r: origSnapshot[o], g: origSnapshot[o + 1], b: origSnapshot[o + 2] });
        }
      }
    }
    if (donors.length === 0) continue;

    for (let y = Math.max(0, req.y0 - 8); y < Math.min(h, req.y1 + 8); y++) {
      for (let x = Math.max(0, req.x0 - 8); x < Math.min(w, req.x1 + 8); x++) {
        const tidx = y * w + x;
        if (!cleanMask[tidx]) continue;
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let wSum = 0;
        const stride = Math.max(1, Math.floor(donors.length / 160));
        for (let k = 0; k < donors.length; k += stride) {
          const d = donors[k];
          const ddx = x - d.x;
          const ddy = y - d.y;
          const dist2 = ddx * ddx + ddy * ddy + 25;
          if (dist2 > 140 * 140) continue;
          const wt = 1 / dist2;
          sumR += d.r * wt;
          sumG += d.g * wt;
          sumB += d.b * wt;
          wSum += wt;
        }
        const baseR = wSum > 0 ? sumR / wSum : donors[0].r;
        const baseG = wSum > 0 ? sumG / wSum : donors[0].g;
        const baseB = wSum > 0 ? sumB / wSum : donors[0].b;
        const donorPick = donors[Math.abs((x * 73856093) ^ (y * 19349663)) % donors.length];
        const grainR = Math.max(-4, Math.min(4, donorPick.r - baseR));
        const grainG = Math.max(-4, Math.min(4, donorPick.g - baseG));
        const grainB = Math.max(-4, Math.min(4, donorPick.b - baseB));
        const pOff = tidx * 4;
        pixels[pOff] = Math.min(255, Math.max(0, Math.round(baseR + grainR * 0.6)));
        pixels[pOff + 1] = Math.min(255, Math.max(0, Math.round(baseG + grainG * 0.6)));
        pixels[pOff + 2] = Math.min(255, Math.max(0, Math.round(baseB + grainB * 0.6)));
        cleanMask[tidx] = 0;
      }
    }
  }

  const cleanedBuffer = await sharp(pixels, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();

  return { cleanedBuffer, placementOverrides };
}

function getCachedAvatarCompositeSteps({ targetW, targetH, shape, borderRadiusPct, border }) {
  const key = `${targetW}x${targetH}:${shape}:${borderRadiusPct}:${border?.color ?? ''}:${border?.widthPx ?? 0}`;
  let steps = avatarMaskCache.get(key);
  if (steps) return steps;

  let maskShapeSvg;
  let borderShapeSvg = '';
  const inset = border ? border.widthPx / 2 : 0;

  if (shape === 'circle') {
    const r = targetW / 2;
    maskShapeSvg = `<circle cx="${r}" cy="${r}" r="${r}" fill="#ffffff" />`;
    if (border) {
      borderShapeSvg = `<circle cx="${r}" cy="${r}" r="${Math.max(1, r - inset)}" fill="none" stroke="${escapeXml(border.color)}" stroke-width="${border.widthPx}" />`;
    }
  } else if (shape === 'rounded') {
    const radiusPx = Math.round((Math.min(targetW, targetH) * borderRadiusPct) / 100);
    maskShapeSvg = `<rect x="0" y="0" width="${targetW}" height="${targetH}" rx="${radiusPx}" ry="${radiusPx}" fill="#ffffff" />`;
    if (border) {
      borderShapeSvg = `<rect x="${inset}" y="${inset}" width="${Math.max(1, targetW - border.widthPx)}" height="${Math.max(1, targetH - border.widthPx)}" rx="${radiusPx}" ry="${radiusPx}" fill="none" stroke="${escapeXml(border.color)}" stroke-width="${border.widthPx}" />`;
    }
  } else {
    maskShapeSvg = `<rect x="0" y="0" width="${targetW}" height="${targetH}" fill="#ffffff" />`;
    if (border) {
      borderShapeSvg = `<rect x="${inset}" y="${inset}" width="${Math.max(1, targetW - border.widthPx)}" height="${Math.max(1, targetH - border.widthPx)}" fill="none" stroke="${escapeXml(border.color)}" stroke-width="${border.widthPx}" />`;
    }
  }

  steps = [
    {
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">${maskShapeSvg}</svg>`),
      blend: 'dest-in',
    },
  ];
  if (borderShapeSvg) {
    steps.push({
      input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">${borderShapeSvg}</svg>`),
      blend: 'over',
    });
  }
  boundedCacheSet(avatarMaskCache, key, steps, 24);
  return steps;
}

async function renderClippedAvatarLayer({ avatarPlacement, imgWidth, imgHeight, avatarBuffer, initialChar }) {
  const rawLeft = Math.round((avatarPlacement.x / 100) * imgWidth);
  const rawTop = Math.round((avatarPlacement.y / 100) * imgHeight);
  const rawW = Math.max(2, Math.round((avatarPlacement.width / 100) * imgWidth));
  const rawH = Math.max(2, Math.round((avatarPlacement.height / 100) * imgHeight));

  let targetW = Math.min(rawW, Math.max(2, imgWidth - rawLeft));
  let targetH = Math.min(rawH, Math.max(2, imgHeight - rawTop));
  let left = rawLeft;
  let top = rawTop;

  if (avatarPlacement.shape === 'circle') {
    const diameter = Math.min(targetW, targetH);
    left += Math.floor((targetW - diameter) / 2);
    top += Math.floor((targetH - diameter) / 2);
    targetW = diameter;
    targetH = diameter;
  }

  const compositeSteps = getCachedAvatarCompositeSteps({
    targetW,
    targetH,
    shape: avatarPlacement.shape,
    borderRadiusPct: avatarPlacement.borderRadiusPct,
    border: avatarPlacement.border,
  });

  let baseLayer;
  if (avatarBuffer) {
    baseLayer = await sharp(avatarBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .resize(targetW, targetH, {
        fit: avatarPlacement.crop.fit,
        position: avatarPlacement.crop.position,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .toBuffer();
  } else {
    const safeInitial = escapeXml(cleanTextLine(initialChar || 'M', 1).toUpperCase() || 'M');
    const fontPx = Math.max(12, Math.round(Math.min(targetW, targetH) * 0.45));
    baseLayer = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}">` +
        `<rect width="${targetW}" height="${targetH}" fill="#40583B" />` +
        `<text x="${targetW / 2}" y="${targetH / 2}" font-family="Arial, sans-serif" font-weight="bold" font-size="${fontPx}" fill="#fcf5da" text-anchor="middle" dominant-baseline="central">${safeInitial}</text>` +
        `</svg>`
    );
  }

  const { data, info } = await sharp(baseLayer)
    .composite(compositeSteps)
    .raw()
    .toBuffer({ resolveWithObject: true });

  return { input: data, raw: { width: info.width, height: info.height, channels: info.channels }, left, top };
}

function resolveDynamicRawValue(element, placement, { blueprint, user, ticketNumber, claimedAtMs, eventContext }) {
  if (element.classification === 'MANUAL_DYNAMIC') {
    return element.text ?? '';
  }

  if (element.classification === 'USER_DYNAMIC') {
    const userMap = {
      'user.username': user?.username ?? user?.displayName ?? user?.id ?? 'Member',
      'user.displayName': user?.displayName ?? user?.username ?? user?.id ?? 'Member',
      'user.id': String(user?.id ?? ''),
      'ticket.number': String(ticketNumber),
      'ticket.claimDate': formatClaimDateForPlacement(claimedAtMs, placement.dateFormat),
      // Legacy aliases (for historical pre-migration tickets only)
      username: user?.username ?? user?.displayName ?? user?.id ?? 'Member',
      'discord.username': user?.username ?? user?.displayName ?? user?.id ?? 'Member',
      displayName: user?.displayName ?? user?.username ?? user?.id ?? 'Member',
      'discord.displayName': user?.displayName ?? user?.username ?? user?.id ?? 'Member',
      userId: String(user?.id ?? ''),
      'discord.userId': String(user?.id ?? ''),
      ticketNumber: String(ticketNumber),
      claimDate: formatClaimDateForPlacement(claimedAtMs, placement.dateFormat),
      'ticket.claimedAtDisplay': formatClaimDateForPlacement(claimedAtMs, placement.dateFormat),
    };
    return userMap[element.source] ?? '';
  }

  if (element.classification === 'EVENT_DYNAMIC') {
    const src = element.source ?? '';
    // Primary source of truth: immutable details.json `event` object (no automatic Discord guild/date fallback!)
    if (blueprint?.event) {
      if (src === 'event.date' || src === 'event.displayDate') {
        return blueprint.event.date ?? blueprint.event.displayDate ?? '';
      }
      if (src === 'event.time' || src === 'event.displayTime') {
        return blueprint.event.time ?? blueprint.event.displayTime ?? '';
      }
      if (src.startsWith('event.custom.')) {
        const key = src.slice('event.custom.'.length);
        return blueprint.event.customFields?.[key] ?? '';
      }
      if (src.startsWith('event.')) {
        const key = src.slice('event.'.length);
        return blueprint.event[key] ?? '';
      }
    }

    // Legacy eventContext support strictly for pre-migration historical lotteries lacking `blueprint.event`
    const shortKey = src.startsWith('event.') ? src.slice(6) : src;
    const val = eventContext?.[src] ?? eventContext?.[shortKey] ?? element.fallbackValue ?? '';
    return String(val);
  }

  return '';
}

async function fitTextSize({ safeText, placement, initialFontSize, availFlowPx, availCrossPx }) {
  if (placement.fitText !== 'shrink-to-fit' || !safeText) {
    return initialFontSize;
  }

  const cacheKey = `${safeText}\0${placement.fontFamily}\0${placement.fontWeight}\0${initialFontSize}\0${placement.letterSpacing}\0${Math.round(availFlowPx)}\0${Math.round(availCrossPx)}`;
  const cached = textFitCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let fontSize = Math.min(initialFontSize, Math.max(6, Math.floor(availCrossPx)));
  const probeW = Math.max(600, Math.round(availFlowPx * 4));
  const probeH = Math.max(200, Math.round(fontSize * 2.4));
  const letterSpacingAttr =
    placement.letterSpacing !== 0 ? ` letter-spacing="${placement.letterSpacing}"` : '';

  const probeSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${probeW}" height="${probeH}">` +
      `<text x="20" y="${probeH / 2}"` +
      ` font-family="${escapeXml(placement.fontFamily)}"` +
      ` font-size="${fontSize}"` +
      ` font-weight="${escapeXml(placement.fontWeight)}"` +
      `${letterSpacingAttr}` +
      ` fill="#000000" text-anchor="start" dominant-baseline="central">${safeText}</text>` +
      `</svg>`
  );

  try {
    const trimmed = await sharp(probeSvg).trim().toBuffer({ resolveWithObject: true });
    const measuredW = trimmed.info.width;
    const measuredH = trimmed.info.height;
    if (measuredW > availFlowPx || measuredH > availCrossPx) {
      const ratio = Math.min(availFlowPx / measuredW, availCrossPx / measuredH) * 0.96;
      fontSize = Math.max(6, Math.floor(fontSize * ratio));
    }
  } catch {
    const estWidth = safeText.length * fontSize * 0.62;
    if (estWidth > availFlowPx) {
      fontSize = Math.max(6, Math.floor((fontSize * availFlowPx) / estWidth));
    }
  }

  boundedCacheSet(textFitCache, cacheKey, fontSize, 512);
  return fontSize;
}

async function buildTextOverlayItem(clipId, rawValue, placement, overrideBox, imgWidth, imgHeight) {
  const boxLeft = overrideBox?.leftPx ?? (placement.x / 100) * imgWidth;
  const boxTop = (placement.y / 100) * imgHeight;
  const boxRight = overrideBox?.rightPx ?? boxLeft + (placement.width / 100) * imgWidth;
  const boxW = Math.max(4, boxRight - boxLeft);
  const boxH = Math.max(4, (placement.height / 100) * imgHeight);

  const isRotatedVertical = Math.abs(placement.rotateDeg % 180) === 90;
  const availFlowPx = (isRotatedVertical ? boxH : boxW) * 0.94;
  const availCrossPx = (isRotatedVertical ? boxW : boxH) * 0.90;

  const initialFontSize =
    placement.fontSizePct !== null
      ? Math.max(6, Math.round((placement.fontSizePct / 100) * imgHeight))
      : Math.round(placement.fontSizePx);

  const safeText = escapeXml(formatPlacementValue(rawValue, placement));
  const fontSize = await fitTextSize({
    safeText,
    placement,
    initialFontSize,
    availFlowPx,
    availCrossPx,
  });

  let textX = boxLeft;
  if (placement.align === 'center') textX = boxLeft + boxW / 2;
  else if (placement.align === 'right') textX = boxLeft + boxW;

  let textY = overrideBox?.centerYPx ?? boxTop + boxH / 2;
  if (!overrideBox?.centerYPx) {
    if (placement.baseline === 'top') textY = boxTop;
    else if (placement.baseline === 'bottom') textY = boxTop + boxH;
  }

  const anchor = mapAlignToAnchor(placement.align);
  const baseline = mapBaseline(placement.baseline);
  const rotCx = (boxLeft + boxW / 2).toFixed(2);
  const rotCy = textY.toFixed(2);
  const transformAttr =
    placement.rotateDeg !== 0 ? ` transform="rotate(${placement.rotateDeg} ${rotCx} ${rotCy})"` : '';
  const letterSpacingAttr =
    placement.letterSpacing !== 0 ? ` letter-spacing="${placement.letterSpacing}"` : '';

  const textEl =
    `<text x="${textX.toFixed(2)}" y="${textY.toFixed(2)}"` +
    ` font-family="${escapeXml(placement.fontFamily)}"` +
    ` font-size="${fontSize}"` +
    ` font-weight="${escapeXml(placement.fontWeight)}"` +
    `${letterSpacingAttr}` +
    ` fill="${escapeXml(placement.color)}"` +
    ` text-anchor="${anchor}"` +
    ` dominant-baseline="${baseline}"` +
    `${transformAttr}>${safeText}</text>`;

  if (placement.fitText === 'none') {
    return { clipDef: '', textNode: textEl };
  }

  const clipDef =
    `<clipPath id="${clipId}">` +
    `<rect x="${boxLeft.toFixed(2)}" y="${boxTop.toFixed(2)}" width="${boxW.toFixed(2)}" height="${boxH.toFixed(2)}" />` +
    `</clipPath>`;

  return {
    clipDef,
    textNode: `<g clip-path="url(#${clipId})">${textEl}</g>`,
  };
}

/**
 * Renders a personalized ticket PNG over an untouched PNG buffer (`imageBuffer` or disk fallback),
 * preserving exact dimensions & aspect ratio, running background-aware placeholder cleanup
 * when enabled, auto-fitting text cleanly, and compositing clipped avatar + SVG overlays.
 */
export async function renderTicketFromBlueprint({
  blueprint,
  imageBuffer = null,
  user,
  ticketNumber,
  claimedAtMs = Date.now(),
  eventContext = {},
  fetchImpl = globalThis.fetch,
}) {
  let bgBuffer = Buffer.isBuffer(imageBuffer)
    ? imageBuffer
    : await fs.readFile(blueprint.imagePath);

  const [decodedBg, avatarBuffer] = await Promise.all([
    getDecodedBackground(bgBuffer),
    fetchSafeAvatarBuffer(user?.avatarURL, fetchImpl),
  ]);

  const imgWidth = decodedBg.width;
  const imgHeight = decodedBg.height;
  if (imgWidth !== blueprint.dimensions.width || imgHeight !== blueprint.dimensions.height) {
    throw new Error(
      `Blueprint image dimensions (${imgWidth}x${imgHeight}) do not match configured dimensions (${blueprint.dimensions.width}x${blueprint.dimensions.height}).`
    );
  }

  let placementOverrides = new Map();
  let useDecodedRaw = true;
  const hasAnyPlaceholder = blueprint.dynamicElements.some((el) =>
    el.placements.some((p) => Boolean(p.placeholderText))
  );
  if (
    hasAnyPlaceholder &&
    blueprint.placeholderCleanup?.enabled === true &&
    blueprint.placeholderCleanup?.method === 'background-aware-local-cleanup'
  ) {
    const boxesHash = sha256Hex(
      JSON.stringify(
        blueprint.dynamicElements.map((el) =>
          el.placements.map((p) => [p.x, p.y, p.width, p.height, p.placeholderText ?? '', p.align, p.rotateDeg])
        )
      )
    ).slice(0, 16);
    const cacheKey = `${blueprint.id}:${decodedBg.bgHash}:${boxesHash}:${blueprint.placeholderCleanup.failIfUnidentified !== false}`;
    let cached = cleanedBgCache.get(cacheKey);
    if (!cached) {
      cached = await cleanPlaceholderGlyphsInMemory(
        bgBuffer,
        imgWidth,
        imgHeight,
        blueprint.dynamicElements,
        { failIfUnidentified: blueprint.placeholderCleanup?.failIfUnidentified !== false }
      );
      boundedCacheSet(cleanedBgCache, cacheKey, cached, 8);
    }
    bgBuffer = cached.cleanedBuffer;
    placementOverrides = cached.placementOverrides;
    useDecodedRaw = false;
  }

  const initialChar = cleanTextLine(user?.username ?? user?.displayName ?? 'M', 8);
  const pendingTextItems = [];
  let clipCounter = 0;

  for (const element of blueprint.dynamicElements) {
    if (element.classification === 'BAKED') continue;
    for (const placement of element.placements) {
      const rawValue = resolveDynamicRawValue(element, placement, {
        blueprint,
        user,
        ticketNumber,
        claimedAtMs,
        eventContext,
      });
      if (String(rawValue).trim().length === 0) continue;
      pendingTextItems.push(
        buildTextOverlayItem(
          `bpclip_${clipCounter++}`,
          rawValue,
          placement,
          placementOverrides.get(placement) ?? null,
          imgWidth,
          imgHeight
        )
      );
    }
  }

  const [avatarLayers, textOverlays] = await Promise.all([
    Promise.all(
      blueprint.avatar.map((av) =>
        renderClippedAvatarLayer({
          avatarPlacement: av,
          imgWidth,
          imgHeight,
          avatarBuffer,
          initialChar,
        })
      )
    ),
    Promise.all(pendingTextItems),
  ]);

  const compositeLayers = [...avatarLayers];
  if (textOverlays.length > 0) {
    const clipDefs = [];
    const textNodes = [];
    for (const item of textOverlays) {
      if (item.clipDef) clipDefs.push(item.clipDef);
      textNodes.push(item.textNode);
    }
    const defsBlock = clipDefs.length > 0 ? `<defs>${clipDefs.join('')}</defs>` : '';
    const overlaySvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${imgWidth}" height="${imgHeight}" viewBox="0 0 ${imgWidth} ${imgHeight}">` +
        `${defsBlock}${textNodes.join('')}` +
        `</svg>`
    );
    compositeLayers.push({ input: overlaySvg, left: 0, top: 0 });
  }

  const buildBaseSharp = () => {
    const base = useDecodedRaw
      ? sharp(decodedBg.rawBuffer, {
          raw: { width: imgWidth, height: imgHeight, channels: decodedBg.channels },
        })
      : sharp(bgBuffer, { limitInputPixels: MAX_INPUT_PIXELS });
    const composited = base.composite(compositeLayers);
    return decodedBg.isOpaque ? composited.removeAlpha() : composited;
  };

  let outBuffer = await buildBaseSharp()
    .png({ compressionLevel: 5, adaptiveFiltering: true })
    .toBuffer();
  if (outBuffer.length > MAX_DISCORD_SAFE_BYTES) {
    outBuffer = await buildBaseSharp()
      .png({ compressionLevel: 7, adaptiveFiltering: true })
      .toBuffer();
  }

  return {
    buffer: outBuffer,
    width: imgWidth,
    height: imgHeight,
    filename: 'lottery-ticket.png',
  };
}
```

#### `src/services/ticketDelivery.js`

```javascript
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
```

#### `src/services/giveawayScheduler.js`

```javascript
import {
  buildGiveawayMessagePayload,
  buildWinnerAnnouncementPayload,
} from '../ui/giveawayView.js';

/**
 * SQLite-backed giveaway scheduler that finalizes due giveaways atomically without
 * Node 32-bit setTimeout overflow bugs and survives bot restarts cleanly.
 */
export function createGiveawayScheduler({
  giveawayStore,
  client,
  logger = null,
  nowFn = () => Date.now(),
  pollIntervalMs = 1000,
}) {
  let timer = null;
  let ticking = false;

  async function publishOutcome(giveaway, winners) {
    try {
      const cachedChannel = client?.channels?.cache?.get?.(giveaway.channelId);
      const channel =
        cachedChannel ?? (await client?.channels?.fetch?.(giveaway.channelId).catch(() => null));
      if (!channel) return;

      const msg = await channel.messages?.fetch?.(giveaway.messageId).catch(() => null);
      if (msg) {
        if (typeof msg.edit === 'function') {
          await msg.edit(buildGiveawayMessagePayload(giveaway)).catch(() => {});
        }
        if (typeof msg.reply === 'function') {
          await msg.reply(buildWinnerAnnouncementPayload({ giveaway, winners })).catch(() => {});
          return;
        }
      }

      if (typeof channel.send === 'function') {
        await channel.send(buildWinnerAnnouncementPayload({ giveaway, winners })).catch(() => {});
      }
    } catch (err) {
      logger?.error({
        event: 'giveaway_announce_failed',
        guildId: giveaway.guildId,
        giveawayId: giveaway.id,
        err,
      });
    }
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const nowMs = nowFn();
      const due = giveawayStore.listDueGiveaways(nowMs);
      for (const gw of due) {
        const finalized = giveawayStore.finalizeGiveaway(gw.id, nowMs);
        if (!finalized.ok) continue;

        logger?.info({
          event: 'giveaway_ended',
          guildId: finalized.giveaway.guildId,
          giveawayId: finalized.giveaway.id,
          winnerCount: finalized.winners.length,
          entryCount: finalized.giveaway.entryCount,
        });

        await publishOutcome(finalized.giveaway, finalized.winners);
      }
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (timer) return;
    void tick();
    timer = setInterval(() => {
      void tick();
    }, pollIntervalMs);
    timer.unref?.();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return Object.freeze({ start, stop, tick });
}
```

---

### 6.6 Gateway Events & Button Interaction Handlers

#### `src/events/giveawayReactionHandler.js`

```javascript
import { RateLimiter } from '../utils/rateLimiter.js';

export const GIVEAWAY_REACTION_EMOJI = '🎁';

/**
 * Handles `messageReactionAdd` and `messageReactionRemove` for `🎁` giveaway participation.
 * Supports partial reaction/user objects across restarts while ignoring bots and foreign guilds.
 */
export function createGiveawayReactionHandler({ giveawayStore, logger = null, rateLimiter = null }) {
  const reactionLimiter = rateLimiter ?? new RateLimiter({ windowMs: 4000, maxRequests: 8 });

  async function processReaction(reaction, user, action) {
    if (!reaction || !user) return false;
    if (reaction.emoji?.id || reaction.emoji?.name !== GIVEAWAY_REACTION_EMOJI) return false;

    const resolvedUser = user.partial ? await user.fetch?.().catch(() => null) : user;
    if (!resolvedUser || resolvedUser.bot || !resolvedUser.id) return false;

    const guildId = reaction.message?.guildId;
    const messageId = reaction.message?.id;
    if (!guildId || !messageId) return false;

    const giveaway = giveawayStore.getGiveawayByMessage({ guildId, messageId });
    if (!giveaway || giveaway.status !== 'active') return false;

    if (action === 'add' && !reactionLimiter.consume(resolvedUser.id).allowed) {
      return false;
    }

    const result =
      action === 'add'
        ? giveawayStore.addEntry({ giveawayId: giveaway.id, guildId, userId: resolvedUser.id })
        : giveawayStore.removeEntry({ giveawayId: giveaway.id, guildId, userId: resolvedUser.id });

    if (result.ok && (result.added || result.removed)) {
      logger?.info({
        event: action === 'add' ? 'giveaway_entry_added' : 'giveaway_entry_removed',
        guildId,
        giveawayId: giveaway.id,
        userId: resolvedUser.id,
        entryCount: result.entryCount,
      });
    }
    return true;
  }

  return Object.freeze({
    onReactionAdd: (reaction, user) => processReaction(reaction, user, 'add'),
    onReactionRemove: (reaction, user) => processReaction(reaction, user, 'remove'),
  });
}
```

#### `src/interactions/lotteryConfirmHandler.js`

```javascript
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { createUiEmbed } from '../ui/embedBuilder.js';
import { buildLotteryReminderPayload } from '../ui/lotteryView.js';

const LOT_CONFIRM_RE = /^lot:confirm:(yes|no):([a-f0-9-]{8,64})$/i;

function canManageLottery(interaction, godIds) {
  if (godIds?.has?.(interaction.user?.id)) return true;
  const perms = interaction.member?.permissions;
  if (!perms || typeof perms.has !== 'function') return false;
  return (
    perms.has(PermissionFlagsBits.ManageGuild) || perms.has(PermissionFlagsBits.ManageEvents)
  );
}

function getCancelledTitle(action) {
  if (action === 'start') return 'Lottery Start Cancelled';
  if (action === 'end') return 'Lottery End Cancelled';
  return 'Lottery Reminder Cancelled';
}

/**
 * Handles `lot:confirm:(yes|no):<id>` interactions with actor verification, live permission
 * checks (anti-TOCTOU), TTL expiration, paced reminder DM dispatch, and single-use consumption.
 */
export function createLotteryConfirmHandler({
  lotteryStore,
  pendingConfirms,
  godIds,
  blueprintLoader = null,
  client = null,
  logger = null,
  nowFn = () => Date.now(),
  delayFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  return async function handleLotteryConfirm(interaction) {
    if (!interaction?.isButton?.()) return;

    const match = LOT_CONFIRM_RE.exec(String(interaction.customId ?? ''));
    if (!match) return;

    const [, choice, confirmId] = match;
    const pending = pendingConfirms.get(confirmId);

    if (!pending || pending.expiresAtMs <= nowFn()) {
      pendingConfirms.delete(confirmId);
      await interaction.reply({
        content: 'This confirmation prompt has expired. Run the command again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.guildId || interaction.guildId !== pending.guildId) {
      await interaction.reply({
        content: 'Lottery confirmations are scoped to the originating server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.user?.id !== pending.actorId) {
      await interaction.reply({
        content: 'Only the moderator who initiated this confirmation can press Yes or No.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!canManageLottery(interaction, godIds)) {
      pendingConfirms.delete(confirmId);
      await interaction.reply({
        content: 'You no longer hold permission to manage lotteries in this server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Consume pending confirmation atomically before executing state change (prevents replay)
    pendingConfirms.delete(confirmId);

    if (choice === 'no') {
      const cancelEmbed = createUiEmbed({
        title: getCancelledTitle(pending.action),
        subtitle: 'No changes were made.',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      await interaction.update({ embeds: [cancelEmbed], components: [] });
      return;
    }

    if (pending.action === 'start') {
      let snapshotToPersist = pending.snapshot ?? null;
      if (blueprintLoader && typeof blueprintLoader.loadAndValidate === 'function') {
        const freshVal = await blueprintLoader.loadAndValidate();
        if (!freshVal.ok) {
          const invalidEmbed = createUiEmbed({
            title: 'Ticket Blueprint Validation Failed',
            subtitle: `Cannot start lottery because \`assets/ticket-blueprint/\` is invalid:\n${freshVal.errors
              .slice(0, 5)
              .map((e) => `• ${e}`)
              .join('\n')}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          });
          await interaction.update({ embeds: [invalidEmbed], components: [] });
          return;
        }
        snapshotToPersist = {
          imagePng: freshVal.imageBuffer,
          detailsJson: freshVal.detailsJson,
          imageSha256: freshVal.imageSha256,
          detailsSha256: freshVal.detailsSha256,
        };
      }

      const res = lotteryStore.startLottery({
        guildId: pending.guildId,
        channelId: pending.channelId,
        hostId: pending.actorId,
        snapshot: snapshotToPersist,
      });

      if (!res.ok) {
        const errEmbed = createUiEmbed({
          title: 'Lottery Already Active',
          subtitle: 'Another lottery is already active in this server. End it before starting a new one.',
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_ERROR,
        });
        await interaction.update({ embeds: [errEmbed], components: [] });
        return;
      }

      logger?.info({
        event: 'lottery_started',
        guildId: pending.guildId,
        channelId: pending.channelId,
        lotteryId: res.lottery.id,
        imageSha256: res.snapshotHashes?.imageSha256 ?? null,
        detailsSha256: res.snapshotHashes?.detailsSha256 ?? null,
        hostId: pending.actorId,
      });

      const snapNote = res.snapshotHashes
        ? `\nImmutable Ticket Snapshot Captured (\`${res.snapshotHashes.imageSha256.slice(0, 12)}\`).`
        : '';
      const startedEmbed = createUiEmbed({
        title: '🎟️ Lottery Started',
        subtitle: `Ticket claims are now open! Members can use \`${pending.prefix}claim\` to receive their ticket.${snapNote}\nSet a new VC/Stage channel with \`${pending.prefix}vc set <#voice-or-stage>\` before running \`${pending.prefix}reminder\` or \`${pending.prefix}draw\`.`,
        footerLeft: 'Claims open',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      await interaction.update({ embeds: [startedEmbed], components: [] });
      return;
    }

    if (pending.action === 'reminder') {
      const recipientData = lotteryStore.listTicketRecipients(pending.guildId);
      if (!recipientData.lottery || !recipientData.requiredVcChannelId) {
        const noVcEmbed = createUiEmbed({
          title: 'Voice / Stage Channel Not Set',
          subtitle: `Reminders cannot start until a channel is set. Run \`${pending.prefix}vc set <#voice-or-stage>\` first.`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_ERROR,
        });
        await interaction.update({ embeds: [noVcEmbed], components: [] });
        return;
      }
      if (recipientData.userIds.length === 0) {
        const emptyEmbed = createUiEmbed({
          title: 'No Ticket Holders',
          subtitle: 'No ticket holders are registered for reminders.',
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_ERROR,
        });
        await interaction.update({ embeds: [emptyEmbed], components: [] });
        return;
      }

      const supportsEditReply = typeof interaction.editReply === 'function';
      if (supportsEditReply) {
        const progressEmbed = createUiEmbed({
          title: '⏳ Sending Lottery Reminders',
          subtitle: `Delivering DMs to **${recipientData.userIds.length}** ticket holder(s)...`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        });
        await interaction.update({ embeds: [progressEmbed], components: [] });
      }

      const dmPayload = buildLotteryReminderPayload({
        guildId: pending.guildId,
        guildName: interaction.guild?.name ?? pending.guildName ?? 'this server',
        vcChannelId: recipientData.requiredVcChannelId,
      });

      const userResolver = client ?? interaction.client;
      let deliveredCount = 0;
      let failedCount = 0;

      for (let i = 0; i < recipientData.userIds.length; i++) {
        const targetId = recipientData.userIds[i];
        try {
          const user = await userResolver?.users?.fetch?.(targetId);
          if (!user || typeof user.send !== 'function') {
            failedCount += 1;
          } else {
            await user.send(dmPayload);
            deliveredCount += 1;
          }
        } catch {
          failedCount += 1;
        }
        if (i < recipientData.userIds.length - 1) {
          await delayFn(100);
        }
      }

      logger?.info({
        event: 'lottery_reminder_sent',
        guildId: pending.guildId,
        lotteryId: recipientData.lottery.id,
        actorId: pending.actorId,
        deliveredCount,
        failedCount,
      });

      const summaryEmbed = createUiEmbed({
        title: '📬 Lottery Reminder Sent',
        subtitle: `Delivered: **${deliveredCount}** · Closed / Failed DMs: **${failedCount}**`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_PURPLE,
      });
      if (supportsEditReply) {
        await interaction.editReply({ embeds: [summaryEmbed], components: [] });
      } else {
        await interaction.update({ embeds: [summaryEmbed], components: [] });
      }
      return;
    }

    const endRes = lotteryStore.endLottery({ guildId: pending.guildId });
    if (!endRes.ok) {
      const errEmbed = createUiEmbed({
        title: 'No Active Lottery',
        subtitle: 'There is no active lottery to end right now.',
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      });
      await interaction.update({ embeds: [errEmbed], components: [] });
      return;
    }

    logger?.info({
      event: 'lottery_ended',
      guildId: pending.guildId,
      lotteryId: endRes.lottery.id,
      actorId: pending.actorId,
      ticketCount: endRes.lottery.ticketCount,
      winnerCount: endRes.lottery.winnerCount,
    });

    const endedEmbed = createUiEmbed({
      title: '🏁 Lottery Ended',
      subtitle: `Ticket claims are closed. Total tickets claimed: **${endRes.lottery.ticketCount}**.`,
      footerRight: BOT_BRAND,
      color: COLORS.ROSE_PURPLE,
    });
    await interaction.update({ embeds: [endedEmbed], components: [] });
  };
}
```

#### `src/interactions/paginationHandler.js`

```javascript
import { MessageFlags } from 'discord.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import { buildLeaderboardPayload } from '../ui/leaderboardView.js';
import { buildLotteryListPayload } from '../ui/lotteryView.js';

const PAGE_CUSTOM_ID_RE = /^(lb-(?:m|dm|vc|dvc)|lot-list):(first|prev|close|next|last):(\d{17,20}):(\d{1,5})$/;

function resolveNextPage(action, currentPage, totalPages) {
  switch (action) {
    case 'first':
      return 1;
    case 'prev':
      return Math.max(1, currentPage - 1);
    case 'next':
      return Math.min(totalPages, currentPage + 1);
    case 'last':
      return totalPages;
    default:
      return currentPage;
  }
}

/**
 * Handles leaderboard button interactions with server-side actor verification and throttling.
 * ASVS V4.1 / V2.4: binds customId ownerId to interaction.user.id and scopes queries to guildId.
 */
export function createPaginationHandler({ statsStore, vcStore = null, lotteryStore = null, logger, rateLimiter }) {
  const buttonLimiter = rateLimiter ?? new RateLimiter({ windowMs: 4000, maxRequests: 6 });

  return async function handleInteraction(interaction) {
    if (!interaction?.isButton?.()) return;

    const match = PAGE_CUSTOM_ID_RE.exec(String(interaction.customId ?? ''));
    if (!match) return;

    const [, namespace, action, ownerId, rawPage] = match;
    const mode = namespace.startsWith('lb-') ? namespace.slice(3) : namespace;

    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Leaderboard controls are only available inside servers.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.user?.id !== ownerId) {
      logger.warn({
        event: 'pagination_denied',
        guildId: interaction.guildId,
        userId: interaction.user?.id ?? 'unknown',
        ownerId,
        mode,
        action,
      });
      await interaction.reply({
        content: 'Only the user who opened this leaderboard can use these buttons.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const limit = buttonLimiter.consume(interaction.user.id);
    if (!limit.allowed) {
      await interaction.reply({
        content: 'Slow down before clicking pagination buttons again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (action === 'close') {
      await interaction.update({ components: [] });
      return;
    }

    if (namespace === 'lot-list') {
      if (!lotteryStore) return;
      const currentData = lotteryStore.listWinners({
        guildId: interaction.guildId,
        page: Number.parseInt(rawPage, 10),
        pageSize: 10,
      });
      const targetPage = resolveNextPage(action, currentData.page, currentData.totalPages);
      const updatedData =
        targetPage === currentData.page
          ? currentData
          : lotteryStore.listWinners({
              guildId: interaction.guildId,
              page: targetPage,
              pageSize: 10,
            });
      await interaction.update(buildLotteryListPayload({ data: updatedData, ownerId }));
      return;
    }

    const targetStore = mode === 'vc' || mode === 'dvc' ? vcStore : statsStore;
    if (!targetStore) return;

    const currentData = targetStore.getLeaderboardPage({
      guildId: interaction.guildId,
      mode,
      page: Number.parseInt(rawPage, 10),
      pageSize: 10,
    });

    const targetPage = resolveNextPage(action, currentData.page, currentData.totalPages);
    const updatedData =
      targetPage === currentData.page
        ? currentData
        : targetStore.getLeaderboardPage({
            guildId: interaction.guildId,
            mode,
            page: targetPage,
            pageSize: 10,
          });

    await interaction.update(
      buildLeaderboardPayload({
        data: updatedData,
        ownerId,
      })
    );
  };
}
```

---

### 6.7 Discord UI Theme & Embed Builders

#### `src/ui/theme.js`

```javascript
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
```

#### `src/ui/embedBuilder.js`

```javascript
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { BOT_BRAND, COLORS } from './theme.js';
import { sanitizeDiscordCdnUrl } from '../utils/validation.js';

const MAX_TITLE = 256;
const MAX_DESCRIPTION = 4096;
const MAX_FOOTER = 2048;

function clip(text, max) {
  const str = String(text ?? '');
  return str.length > max ? `${str.slice(0, max - 3)}...` : str;
}

/**
 * Builds a Rose Purple UI embed matching the reference layout:
 * bold title, concise subtitle, compact left-badged markdown lines, and pipe-separated footer.
 */
export function createUiEmbed({
  title,
  subtitle = '',
  lines = [],
  fields = [],
  footerLeft = '',
  footerRight = BOT_BRAND,
  color = COLORS.ROSE_PURPLE,
  author = null,
  imageURL = null,
  thumbnailURL = null,
  timestampMs = null,
}) {
  const embed = new EmbedBuilder().setColor(color);

  if (author?.name) {
    const safeAuthor = { name: clip(author.name, MAX_TITLE) };
    const safeIcon = sanitizeDiscordCdnUrl(author.iconURL);
    if (safeIcon) {
      safeAuthor.iconURL = safeIcon;
    }
    embed.setAuthor(safeAuthor);
  }

  if (title) {
    embed.setTitle(clip(title, MAX_TITLE));
  }

  const blocks = [];
  if (subtitle) blocks.push(subtitle);
  if (lines.length > 0) blocks.push(lines.join('\n'));
  if (blocks.length > 0) {
    embed.setDescription(clip(blocks.join('\n\n'), MAX_DESCRIPTION));
  }

  if (Array.isArray(fields) && fields.length > 0) {
    embed.addFields(
      fields.slice(0, 25).map((f) => ({
        name: clip(f.name || '\u200b', MAX_TITLE),
        value: clip(f.value || '\u200b', 1024),
        inline: Boolean(f.inline),
      }))
    );
  }

  const safeThumbnail = sanitizeDiscordCdnUrl(thumbnailURL);
  if (safeThumbnail) {
    embed.setThumbnail(safeThumbnail);
  }

  const safeImage = sanitizeDiscordCdnUrl(imageURL);
  if (safeImage) {
    embed.setImage(safeImage);
  }

  const footerText = [footerLeft, footerRight].filter(Boolean).join(' | ');
  if (footerText) {
    embed.setFooter({ text: clip(footerText, MAX_FOOTER) });
  }

  if (typeof timestampMs === 'number' && Number.isFinite(timestampMs)) {
    embed.setTimestamp(timestampMs);
  }

  return embed;
}

/**
 * Reusable Secondary-style pagination bar for multi-page event & leaderboard embeds.
 * Encodes owning user ID in customId so component handlers can verify actor identity server-side.
 */
export function createPaginationRow({ namespace, ownerId, page, totalPages }) {
  const safeNs = String(namespace).replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'page';
  const safeOwner = String(ownerId).replace(/\D/g, '').slice(0, 20) || '0';
  const onFirst = page <= 1;
  const onLast = page >= totalPages;

  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${safeNs}:first:${safeOwner}:${page}`)
      .setLabel('<<')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onFirst),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:prev:${safeOwner}:${page}`)
      .setLabel('<')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onFirst),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:close:${safeOwner}:${page}`)
      .setLabel('X')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:next:${safeOwner}:${page}`)
      .setLabel('>')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onLast),
    new ButtonBuilder()
      .setCustomId(`${safeNs}:last:${safeOwner}:${page}`)
      .setLabel('>>')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(onLast)
  );
}

/**
 * Ensures Discord replies never trigger accidental mass/role/user mentions (ASVS V13).
 */
export function buildSafeReplyPayload({ content, embeds = [], components = [] }) {
  const payload = {
    embeds,
    components,
    allowedMentions: { parse: [], repliedUser: false },
  };
  if (content !== undefined) {
    payload.content = content;
  }
  return payload;
}

/**
 * Standard Rose Error embed reply used uniformly across command modules.
 */
export function buildErrorEmbed(title, subtitle, prefix) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}
```

#### `src/ui/leaderboardView.js`

```javascript
import { BOT_BRAND, formatHms } from './theme.js';
import { buildSafeReplyPayload, createPaginationRow, createUiEmbed } from './embedBuilder.js';
import { formatIstDayLabel } from '../utils/istTime.js';

const LEADERBOARD_META = Object.freeze({
  m: {
    title: 'Messages Leaderboard',
    kind: 'messages',
    daily: false,
    subtitle: 'The messages are being updated in real-time!',
    emptyText: 'No messages recorded yet for this view.',
  },
  dm: {
    title: 'Daily Messages Leaderboard',
    kind: 'messages',
    daily: true,
    subtitle: 'The messages are being updated in real-time!',
    emptyText: 'No messages recorded yet for this view.',
  },
  vc: {
    title: 'Voice Leaderboard',
    kind: 'voice',
    daily: false,
    subtitle: 'Voice state is being updated in real-time!',
    emptyText: 'No voice activity recorded yet for this view.',
  },
  dvc: {
    title: 'Daily Voice Leaderboard',
    kind: 'voice',
    daily: true,
    subtitle: 'Voice state is being updated in real-time!',
    emptyText: 'No voice activity recorded yet for this view.',
  },
});

const RANK_MEDALS = Object.freeze({
  1: '🥇 |',
  2: '🥈 |',
  3: '🥉 |',
});

function formatLeaderboardRow(entry, kind) {
  const rankPrefix = RANK_MEDALS[entry.rank] ?? `${entry.rank} • |`;
  if (kind === 'voice') {
    return `${rankPrefix} <@${entry.userId}> - **${formatHms(entry.count, { comma: true })}** in the vc`;
  }
  const noun = entry.count === 1 ? 'message' : 'messages';
  return `${rankPrefix} <@${entry.userId}> - **${entry.count}** ${noun}`;
}

/**
 * Renders the Rose Purple leaderboard embed and Secondary pagination row
 * across both message (`m`, `dm`) and voice (`vc`, `dvc`) modes.
 */
export function buildLeaderboardPayload({ data, ownerId }) {
  const meta = LEADERBOARD_META[data.mode] ?? LEADERBOARD_META.m;
  const footerRight = meta.daily
    ? `Today IST (${formatIstDayLabel(data.dayKey)}) · ${BOT_BRAND}`
    : `${data.totalEntries} tracked · ${BOT_BRAND}`;

  const lines =
    data.entries.length > 0
      ? data.entries.map((entry) => formatLeaderboardRow(entry, meta.kind))
      : [meta.emptyText];

  const embed = createUiEmbed({
    title: meta.title,
    subtitle: meta.subtitle,
    lines,
    footerLeft: `Page ${data.page}/${data.totalPages}`,
    footerRight,
  });

  const paginationRow = createPaginationRow({
    namespace: `lb-${data.mode}`,
    ownerId,
    page: data.page,
    totalPages: data.totalPages,
  });

  return buildSafeReplyPayload({
    embeds: [embed],
    components: [paginationRow],
  });
}
```

#### `src/ui/giveawayView.js`

```javascript
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from 'discord.js';
import { COLORS } from './theme.js';
import { buildSafeReplyPayload, createUiEmbed } from './embedBuilder.js';
import { SNOWFLAKE_RE } from '../utils/validation.js';

function formatPrizeText(prize) {
  return escapeMarkdown(String(prize ?? 'Giveaway'))
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .slice(0, 240);
}

/**
 * Builds active or ended Rose Purple giveaway embeds modeled after the reference UI,
 * displaying the guild's server banner (when set) and live participant count button.
 */
export function buildGiveawayMessagePayload(giveaway) {
  const isEnded = giveaway.status === 'ended';
  const safePrize = formatPrizeText(giveaway.prize);
  const targetMs = isEnded ? giveaway.endedAtMs ?? giveaway.endsAtMs : giveaway.endsAtMs;
  const unixTimestamp = Math.floor(targetMs / 1000);

  const lines = [
    `• Winners: ${giveaway.winnerCount}`,
    `• ${isEnded ? 'Ended' : 'Ends'}: <t:${unixTimestamp}:R> (<t:${unixTimestamp}:f>)`,
    `• Hosted by: <@${giveaway.hostId}>`,
    '',
  ];

  if (isEnded) {
    const winnersText =
      giveaway.winners?.length > 0
        ? giveaway.winners.map((id) => `<@${id}>`).join(', ')
        : 'None (no valid entries)';
    lines.push(`• Winner(s): ${winnersText}`);
  } else {
    lines.push('• React with 🎁 to participate!');
  }

  const embed = createUiEmbed({
    title: `🎁 ${safePrize} 🎁`,
    lines,
    imageURL: giveaway.bannerUrl ?? null,
    footerLeft: isEnded ? 'Ended at' : 'Ends at',
    footerRight: '',
    timestampMs: targetMs,
    color: COLORS.ROSE_PURPLE,
  });

  return buildSafeReplyPayload({
    content: isEnded ? '🎉 **Giveaway Ended** 🎉' : '🎉 **New Giveaway** 🎉',
    embeds: [embed],
    components: [],
  });
}

function buildGiveawayLinkRow(giveaway) {
  if (
    !SNOWFLAKE_RE.test(String(giveaway?.guildId ?? '')) ||
    !SNOWFLAKE_RE.test(String(giveaway?.channelId ?? '')) ||
    !SNOWFLAKE_RE.test(String(giveaway?.messageId ?? ''))
  ) {
    return [];
  }
  const linkBtn = new ButtonBuilder()
    .setLabel('Giveaway Link')
    .setStyle(ButtonStyle.Link)
    .setURL(`https://discord.com/channels/${giveaway.guildId}/${giveaway.channelId}/${giveaway.messageId}`);
  return [new ActionRowBuilder().addComponents(linkBtn)];
}

/**
 * Builds winner/reroll announcement message with `Giveaway Link` button,
 * restricting user pings strictly to drawn winners (ASVS V13 / Domain #10).
 */
export function buildWinnerAnnouncementPayload({ giveaway, winners, isReroll = false }) {
  const safePrize = formatPrizeText(giveaway.prize);
  const components = buildGiveawayLinkRow(giveaway);

  if (!winners || winners.length === 0) {
    return buildSafeReplyPayload({
      content: `No valid entries for **${safePrize}**, hosted by <@${giveaway.hostId}>.`,
      components,
    });
  }

  const mentions = winners.map((id) => `<@${id}>`).join(', ');
  const content = isReroll
    ? `Congrats, ${mentions} you have won the reroll for **${safePrize}**, hosted by <@${giveaway.hostId}>`
    : `Congrats, ${mentions} you have won **${safePrize}**, hosted by <@${giveaway.hostId}>`;

  return {
    content,
    components,
    allowedMentions: {
      parse: [],
      users: [...winners],
      repliedUser: false,
    },
  };
}
```

#### `src/ui/lotteryView.js`

```javascript
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS, formatBadge } from './theme.js';
import { buildSafeReplyPayload, createPaginationRow, createUiEmbed } from './embedBuilder.js';
import { formatOrdinal } from '../db/lotteryStore.js';
import { formatIstDateTime } from '../utils/istTime.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { SNOWFLAKE_RE } from '../utils/validation.js';

const POSITION_MEDALS = Object.freeze({
  1: '🥇',
  2: '🥈',
  3: '🥉',
});

function formatVcStatusLine(userId, vcChannelId) {
  return vcChannelId ? `<@${userId}> is in <#${vcChannelId}>` : `<@${userId}> is not in VC / Stage`;
}

/**
 * Confirmation prompt embed (`start`, `end`, or `reminder`) with Yes / No buttons.
 */
export function buildLotteryConfirmPayload({ action, confirmId, ownerId, recipientCount = 0 }) {
  let title;
  let subtitle;
  if (action === 'start') {
    title = 'Confirm Lottery Start';
    subtitle = 'Are you sure you want to **start** a new lottery in this channel?';
  } else if (action === 'end') {
    title = 'Confirm Lottery End';
    subtitle = 'Are you sure you want to **end** the active lottery and close ticket claims?';
  } else {
    title = 'Confirm Lottery Reminder';
    subtitle = `Send a DM reminder to **${recipientCount}** ticket holder(s) that the lottery is about to start?`;
  }

  const embed = createUiEmbed({
    title,
    subtitle,
    footerLeft: `Requested by ID ${ownerId}`,
    footerRight: BOT_BRAND,
    color: COLORS.ROSE_PURPLE,
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`lot:confirm:yes:${confirmId}`)
      .setLabel('Yes')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`lot:confirm:no:${confirmId}`)
      .setLabel('No')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Secondary)
  );

  return buildSafeReplyPayload({ embeds: [embed], components: [row] });
}

/**
 * Ticket message matching the DM reference format + rendered blueprint PNG attachment.
 * Fails closed if no rendered PNG buffer is provided (never falls back to a trial image).
 */
export function buildLotteryTicketPayload({
  ticketNumber,
  username,
  claimedAtMs = Date.now(),
  ticketImageBuffer,
}) {
  if (!Buffer.isBuffer(ticketImageBuffer) || ticketImageBuffer.length === 0) {
    throw new Error('Rendered ticket PNG buffer is required for ticket delivery.');
  }

  const safeUsername = escapeMarkdown(sanitizeSecretText(String(username ?? 'member')).trim().slice(0, 64));
  const claimedLabel = formatIstDateTime(claimedAtMs);
  const content = [
    `Ticket ID: #${ticketNumber}`,
    `Username: ${safeUsername}`,
    `Claimed: ${claimedLabel}`,
  ].join('\n');

  return {
    content,
    files: [new AttachmentBuilder(ticketImageBuffer, { name: 'lottery-ticket.png' })],
    allowedMentions: { parse: [], repliedUser: false },
  };
}

/**
 * DM reminder payload modeled after the reference UI with `Join Stage / VC` channel link.
 */
export function buildLotteryReminderPayload({ guildId, guildName, vcChannelId }) {
  const safeGuild = escapeMarkdown(sanitizeSecretText(String(guildName ?? 'the server')).slice(0, 80));
  const hasVc = SNOWFLAKE_RE.test(String(guildId ?? '')) && SNOWFLAKE_RE.test(String(vcChannelId ?? ''));
  const vcMention = hasVc ? `<#${vcChannelId}>` : 'the event Voice / Stage channel';

  const content = [
    '**Lottery Reminder**',
    '',
    `Lottery results in **${safeGuild}** will be announced soon!`,
    `Join ${vcMention} and get ready for the draw.`,
    '> ⚠️ You must be in the assigned VC / Stage when the winners are announced. If your name is selected and you are not connected, your entry will be rerolled.',
  ].join('\n');

  const components = hasVc
    ? [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel('Join Stage / VC')
            .setStyle(ButtonStyle.Link)
            .setURL(`https://discord.com/channels/${guildId}/${vcChannelId}`)
        ),
      ]
    : [];

  return buildSafeReplyPayload({ content, components });
}

/**
 * Inspiration-matched winner embed for `draw <position>` (without banner art).
 */
export function buildLotteryDrawPayload({
  position,
  winner,
  vcChannelId = null,
  avatarURL = null,
  timestampMs = Date.now(),
}) {
  const posLabel = formatOrdinal(position);
  const embed = createUiEmbed({
    title: `${posLabel} Place Winner`,
    subtitle: `Congratulations to the ${posLabel} place winner!\n\n${formatVcStatusLine(winner.userId, vcChannelId)}`,
    fields: [
      { name: 'Winner', value: `<@${winner.userId}>`, inline: true },
      { name: 'Ticket Number', value: `#${winner.ticketNumber}`, inline: true },
      { name: 'Position', value: `${posLabel} Place`, inline: true },
    ],
    thumbnailURL: avatarURL,
    timestampMs,
    footerLeft: '',
    footerRight: '',
    color: COLORS.ROSE_PURPLE,
  });

  return {
    embeds: [embed],
    components: [],
    allowedMentions: {
      parse: [],
      users: [winner.userId],
      repliedUser: false,
    },
  };
}

/**
 * Inspiration-matched reroll embed for `reroll <position>` (without banner art).
 */
export function buildLotteryRerollPayload({
  position,
  previousWinner,
  winner,
  vcChannelId = null,
  avatarURL = null,
  timestampMs = Date.now(),
}) {
  const posLabel = formatOrdinal(position);
  const embed = createUiEmbed({
    title: `${posLabel} Place Rerolled`,
    subtitle: formatVcStatusLine(winner.userId, vcChannelId),
    fields: [
      {
        name: 'Previous Winner',
        value: `<@${previousWinner.userId}> (Ticket #${previousWinner.ticketNumber})`,
        inline: false,
      },
      {
        name: 'New Winner',
        value: `<@${winner.userId}> (Ticket #${winner.ticketNumber})`,
        inline: false,
      },
      {
        name: 'Position',
        value: `${posLabel} Place`,
        inline: false,
      },
    ],
    thumbnailURL: avatarURL,
    timestampMs,
    footerLeft: '',
    footerRight: '',
    color: COLORS.ROSE_PURPLE,
  });

  return {
    embeds: [embed],
    components: [],
    allowedMentions: {
      parse: [],
      users: [winner.userId],
      repliedUser: false,
    },
  };
}

/**
 * Structured Rose Purple winners summary for `list`, ordered by position.
 */
export function buildLotteryListPayload({ data, ownerId }) {
  const { lottery, winners, page, totalPages, totalEntries } = data;
  const statusText = lottery?.status === 'active' ? 'Active' : 'Ended';
  const lines =
    winners.length > 0
      ? winners.map((w) => {
          const medal = POSITION_MEDALS[w.position] ?? formatBadge(`#${w.position}`);
          return `${medal} **${formatOrdinal(w.position)} Place** · <@${w.userId}> — Ticket \`#${w.ticketNumber}\``;
        })
      : ['No lottery positions have been drawn yet.'];

  const embed = createUiEmbed({
    title: '🏆 Lottery Winners',
    subtitle: `Status: **${statusText}** · Tickets Claimed: **${lottery?.ticketCount ?? 0}** · Drawn: **${totalEntries}**`,
    lines,
    footerLeft: `Page ${page}/${totalPages}`,
    footerRight: BOT_BRAND,
    timestampMs: Date.now(),
    color: COLORS.ROSE_PURPLE,
  });

  const components =
    totalPages > 1
      ? [
          createPaginationRow({
            namespace: 'lot-list',
            ownerId,
            page,
            totalPages,
          }),
        ]
      : [];

  return buildSafeReplyPayload({ embeds: [embed], components });
}
```

---

### 6.8 Prefix Commands

#### `src/commands/index.js`

```javascript
import pingCommand from './ping.js';
import { createMessageCommand } from './m.js';
import { createVcCommand } from './vc.js';
import { createLeaderboardCommand } from './lb.js';
import { createChannelLockCommands } from './channelLock.js';
import { createGiveawayCommands } from './giveaway.js';
import { createLotteryCommands } from './lottery.js';
import { createBlueprintCommand } from './blueprint.js';
import { createTicketBlueprintLoader } from '../services/ticketBlueprintRegistry.js';

export function createCommands(deps = {}, legacyVcStore = null) {
  const isDirectStore = deps && typeof deps.getUserStats === 'function';
  const statsStore = isDirectStore ? deps : deps?.statsStore ?? null;
  const vcStore = isDirectStore ? legacyVcStore : deps?.vcStore ?? null;
  const giveawayStore = isDirectStore ? null : deps?.giveawayStore ?? null;
  const lotteryStore = isDirectStore ? null : deps?.lotteryStore ?? null;
  const blueprintLoader = isDirectStore
    ? null
    : deps?.blueprintLoader ?? deps?.blueprintRegistry ?? createTicketBlueprintLoader();
  const pendingConfirms = isDirectStore ? null : deps?.pendingConfirms ?? undefined;
  const logger = isDirectStore ? null : deps?.logger ?? null;

  const list = [pingCommand];
  if (statsStore) list.push(createMessageCommand(statsStore));
  if (vcStore) list.push(createVcCommand(vcStore, lotteryStore));
  if (statsStore || vcStore) list.push(createLeaderboardCommand({ statsStore, vcStore }));
  list.push(...createChannelLockCommands({ logger }));
  if (giveawayStore) list.push(...createGiveawayCommands({ giveawayStore, logger }));
  if (lotteryStore) {
    list.push(...createLotteryCommands({ lotteryStore, pendingConfirms, blueprintLoader, logger }));
    list.push(createBlueprintCommand({ blueprintLoader, lotteryStore, logger }));
  }
  return list;
}

export const allCommands = [pingCommand];
```

#### `src/commands/ping.js`

```javascript
import { BOT_BRAND, formatMetricRow, formatUptime } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';

export default {
  name: 'ping',
  aliases: ['p'],
  description: 'Check live gateway and command response latency',
  guildOnly: false,
  godOnly: false,
  cooldownMs: 2000,

  /**
   * Replies with a Rose Purple latency embed matching the sleek UI style.
   * @param {{message: import('discord.js').Message, prefix: string}} ctx
   */
  async execute({ message, prefix }) {
    const pendingEmbed = createUiEmbed({
      title: 'Musafir Latency',
      subtitle: 'Measuring gateway and response latency...',
      footerLeft: `Prefix: ${prefix}`,
      footerRight: BOT_BRAND,
    });

    const sent = await message.reply(buildSafeReplyPayload({ embeds: [pendingEmbed] }));

    const rawWsPing = message.client?.ws?.ping;
    const hasWsPing = typeof rawWsPing === 'number' && Number.isFinite(rawWsPing) && rawWsPing >= 0;
    const roundtripMs = Math.max(0, (sent?.createdTimestamp ?? Date.now()) - message.createdTimestamp);
    const uptimeText = formatUptime(message.client?.uptime ?? 0);

    const apiRow = hasWsPing
      ? formatMetricRow('API', 'WebSocket', Math.round(rawWsPing), 'ms')
      : '`API` **WebSocket** - **Syncing**';

    const readyEmbed = createUiEmbed({
      title: 'Musafir Latency',
      subtitle: 'Live gateway and command response metrics.',
      lines: [
        apiRow,
        formatMetricRow('BOT', 'Roundtrip', roundtripMs, 'ms'),
        formatMetricRow('UPT', 'Uptime', uptimeText),
      ],
      footerLeft: `Prefix: ${prefix}`,
      footerRight: BOT_BRAND,
    });

    await sent.edit(buildSafeReplyPayload({ embeds: [readyEmbed] }));
  },
};
```

#### `src/commands/m.js`

```javascript
import { BOT_BRAND } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildBotExcludedPayload,
  buildUserNotFoundPayload,
  resolveGuildTargetUser,
} from '../utils/userResolver.js';

function formatMessageStatLine(label, count) {
  const noun = count === 1 ? 'message' : 'messages';
  return `**${label}** - **${count}** ${noun} in this server`;
}

/**
 * Creates the `m` and `m <user>` message stats command scoped per guild.
 * ASVS V4.1 / V13: enforces guild scope, validates mentions safely, and blocks unsolicited pings.
 */
export function createMessageCommand(statsStore) {
  return {
    name: 'm',
    aliases: ['messages', 'msg'],
    description: 'Show message stats for yourself or a mentioned user',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 2000,

    async execute({ message, args, prefix }) {
      const target = await resolveGuildTargetUser(message, args, (candidateId) =>
        statsStore.getUserStats({ guildId: message.guildId, userId: candidateId }).hasRecord
      );
      if (!target.ok) {
        await message.reply(buildUserNotFoundPayload(prefix, 'm'));
        return;
      }

      if (target.isBot) {
        await message.reply(
          buildBotExcludedPayload('Messages', 'Bot accounts are excluded from member message tracking.', prefix)
        );
        return;
      }

      const stats = statsStore.getUserStats({
        guildId: message.guildId,
        userId: target.userId,
      });

      const embed = createUiEmbed({
        title: `${target.displayName}'s Messages`,
        lines: [
          formatMessageStatLine('All time', stats.totalMessages),
          formatMessageStatLine('Weekly', stats.weeklyMessages),
          formatMessageStatLine('Today', stats.dailyMessages),
        ],
        footerLeft: 'Messages are being updated in real-time',
        footerRight: BOT_BRAND,
      });

      await message.reply(buildSafeReplyPayload({ embeds: [embed] }));
    },
  };
}
```

#### `src/commands/vc.js`

```javascript
import { ChannelType, PermissionFlagsBits, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS, formatHms } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildBotExcludedPayload,
  buildUserNotFoundPayload,
  resolveGuildTargetUser,
} from '../utils/userResolver.js';

const CHANNEL_MENTION_OR_ID_RE = /^(?:<#(\d{17,20})>|(\d{17,20}))$/;

function formatBreakdownSection(heading, bucket, { includeTotal = true } = {}) {
  const rows = [`**${heading}:**`];
  if (includeTotal) {
    rows.push(`▸ • Total: **${formatHms(bucket.vcMs)}**`);
  }
  rows.push(`▸ • Unmuted: **${formatHms(bucket.unmutedMs)}**`);
  rows.push(`▸ • Muted: **${formatHms(bucket.muteMs)}**`);
  rows.push(`▸ • Deafened: **${formatHms(bucket.deafMs)}**`);
  rows.push(`▸ • AFK: **${formatHms(bucket.afkMs)}**`);
  return rows.join('\n');
}

function canSetLotteryVc(message, isGod) {
  if (isGod) return true;
  const perms = message.member?.permissions;
  if (!perms || typeof perms.has !== 'function') return false;
  return (
    perms.has(PermissionFlagsBits.ManageGuild) || perms.has(PermissionFlagsBits.ManageEvents)
  );
}

async function handleVcSet({ message, args, prefix, isGod, lotteryStore }) {
  if (!canSetLotteryVc(message, isGod)) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Access Denied',
            subtitle: 'You need **Manage Server** or **Manage Events** permission to configure the lottery VC.',
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  if (!lotteryStore) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Lottery Store Unavailable',
            subtitle: 'Lottery configuration is not enabled.',
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  const match = CHANNEL_MENTION_OR_ID_RE.exec(String(args[1] ?? '').trim());
  if (!match) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Invalid Voice Channel',
            subtitle: `Mention or provide a Voice / Stage channel ID: \`${prefix}vc set <#voice-or-stage>\`.`,
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  const candidateId = match[1] ?? match[2];
  const cached = message.guild?.channels?.cache?.get?.(candidateId);
  const channel = cached ?? (await message.guild?.channels?.fetch?.(candidateId).catch(() => null));
  const isVoiceOrStage =
    Boolean(channel) &&
    channel.guildId === message.guildId &&
    (channel.isVoiceBased?.() ||
      channel.type === ChannelType.GuildVoice ||
      channel.type === ChannelType.GuildStageVoice);

  if (!isVoiceOrStage) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'Voice / Stage Channel Required',
            subtitle: 'Please mention a valid **Voice** or **Stage** channel inside this server.',
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  const setRes = lotteryStore.setRequiredVcChannel({
    guildId: message.guildId,
    channelId: channel.id,
    actorId: message.author.id,
  });

  if (!setRes.ok) {
    await message.reply(
      buildSafeReplyPayload({
        embeds: [
          createUiEmbed({
            title: 'No Lottery Found',
            subtitle: `Start a lottery first using \`${prefix}start\`, then set its VC / Stage with \`${prefix}vc set <#voice-or-stage>\`.`,
            footerLeft: `Prefix: ${prefix}`,
            footerRight: BOT_BRAND,
            color: COLORS.ROSE_ERROR,
          }),
        ],
      })
    );
    return;
  }

  await message.reply(
    buildSafeReplyPayload({
      embeds: [
        createUiEmbed({
          title: 'Lottery VC Channel Set',
          subtitle: `Winners must be connected to <#${channel.id}> for this lottery's reminders and draws.`,
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        }),
      ],
    })
  );
}

/**
 * Creates the `vc` command:
 * - `vc` / `vc <user>` shows Voice Activity Stats (All Time, Daily, Weekly).
 * - `vc set <voicechannel/stage>` configures the required Lottery Voice / Stage channel.
 */
export function createVcCommand(vcStore, lotteryStore = null) {
  return {
    name: 'vc',
    aliases: ['voice'],
    description: 'Show voice stats or configure lottery VC channel (`vc set <channel>`)',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 2000,

    async execute({ message, args, prefix, isGod }) {
      if (String(args[0] ?? '').trim().toLowerCase() === 'set') {
        await handleVcSet({ message, args, prefix, isGod, lotteryStore });
        return;
      }

      const target = await resolveGuildTargetUser(message, args, (candidateId) =>
        vcStore.getUserVcStats({ guildId: message.guildId, userId: candidateId }).hasRecord
      );
      if (!target.ok) {
        await message.reply(buildUserNotFoundPayload(prefix, 'vc'));
        return;
      }

      if (target.isBot) {
        await message.reply(
          buildBotExcludedPayload('Voice Stats', 'Bot accounts are excluded from voice activity tracking.', prefix)
        );
        return;
      }

      const stats = vcStore.getUserVcStats({
        guildId: message.guildId,
        userId: target.userId,
      });

      const safeNameMarkdown = escapeMarkdown(target.displayName);
      const summaryLine = `**${safeNameMarkdown}** spent a total of **${formatHms(stats.total.vcMs)}** in voice channels!`;

      const embed = createUiEmbed({
        author: {
          name: `${target.displayName}'s Voice Stats`,
          iconURL: target.avatarURL,
        },
        subtitle: summaryLine,
        lines: [
          formatBreakdownSection('All Time Breakdown', stats.total, { includeTotal: false }),
          '',
          formatBreakdownSection('Daily Breakdown', stats.daily, { includeTotal: true }),
          '',
          formatBreakdownSection('Weekly Breakdown', stats.weekly, { includeTotal: true }),
        ],
        footerLeft: 'Voice states are being updated in real time',
        footerRight: BOT_BRAND,
      });

      await message.reply(buildSafeReplyPayload({ embeds: [embed] }));
    },
  };
}
```

#### `src/commands/lb.js`

```javascript
import { BOT_BRAND, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { buildLeaderboardPayload } from '../ui/leaderboardView.js';

const LB_SUBCOMMAND_ALIASES = Object.freeze({
  m: 'm',
  dm: 'dm',
  vc: 'vc',
  voice: 'vc',
  dvc: 'dvc',
  dailyvoice: 'dvc',
});

/**
 * Creates the `lb` command supporting message (`m`, `dm`) and voice (`vc`, `dvc`) leaderboards.
 */
export function createLeaderboardCommand(deps) {
  const isDirectStore = deps && typeof deps.getLeaderboardPage === 'function';
  const statsStore = isDirectStore ? deps : deps?.statsStore ?? null;
  const vcStore = isDirectStore ? null : deps?.vcStore ?? null;

  return {
    name: 'lb',
    aliases: ['leaderboard'],
    description: 'List message (m/dm) or voice (vc/dvc) leaderboards',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 3000,

    async execute({ message, args, prefix }) {
      const rawSub = String(args[0] ?? '').trim().toLowerCase();
      const subcommand = LB_SUBCOMMAND_ALIASES[rawSub] ?? '';
      const targetStore =
        subcommand === 'm' || subcommand === 'dm'
          ? statsStore
          : subcommand === 'vc' || subcommand === 'dvc'
            ? vcStore
            : null;

      if (!targetStore) {
        const helpEmbed = createUiEmbed({
          title: 'Leaderboard Usage',
          subtitle: 'Choose which leaderboard to view.',
          lines: [
            `${formatBadge('ALL')} \`${prefix}lb m\` - All-time message leaderboard`,
            `${formatBadge('IST')} \`${prefix}lb dm\` - Daily message leaderboard (IST)`,
            `${formatBadge('VC')} \`${prefix}lb vc\` - All-time voice leaderboard`,
            `${formatBadge('IST')} \`${prefix}lb dvc\` - Daily voice leaderboard (IST)`,
          ],
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
        });
        await message.reply(buildSafeReplyPayload({ embeds: [helpEmbed] }));
        return;
      }

      const data = targetStore.getLeaderboardPage({
        guildId: message.guildId,
        mode: subcommand,
        page: 1,
        pageSize: 10,
      });

      await message.reply(
        buildLeaderboardPayload({
          data,
          ownerId: message.author.id,
        })
      );
    },
  };
}
```

#### `src/commands/channelLock.js`

```javascript
import { PermissionFlagsBits } from 'discord.js';
import { COLORS } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { sanitizeSecretText } from '../utils/logger.js';

const CHANNEL_MENTION_OR_ID_RE = /^(?:<#(\d{17,20})>|(\d{17,20}))$/;

function buildErrorPayload(title, subtitle, prefix) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        footerRight: prefix ? `Prefix: ${prefix}` : '',
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}

async function resolveTargetChannel(message, args) {
  if (!args[0]) {
    return { ok: true, channel: message.channel };
  }
  const match = CHANNEL_MENTION_OR_ID_RE.exec(String(args[0]).trim());
  if (!match) {
    return { ok: false, reason: 'invalid_format' };
  }

  const candidateId = match[1] ?? match[2];
  const cached = message.guild?.channels?.cache?.get?.(candidateId);
  const fetched = cached ?? (await message.guild?.channels?.fetch?.(candidateId).catch(() => null));
  if (!fetched || fetched.guildId !== message.guildId) {
    return { ok: false, reason: 'not_found' };
  }
  return { ok: true, channel: fetched };
}

function createSingleChannelLockCommand(action, logger) {
  const isLock = action === 'lock';

  return {
    name: action,
    aliases: [],
    description: isLock
      ? 'Lock the current or mentioned channel for @everyone'
      : 'Unlock the current or mentioned channel for @everyone',
    guildOnly: true,
    godOnly: false,
    requiredPermissions: [PermissionFlagsBits.ManageChannels],
    cooldownMs: 2000,

    async execute({ message, args, prefix, isGod, invokedBy, correlationId }) {
      if (!message.guildId || !message.guild) {
        await message.reply(buildErrorPayload('Server Required', 'Channel moderation is only available in servers.', prefix));
        return;
      }

      const resolved = await resolveTargetChannel(message, args);
      if (!resolved.ok || !resolved.channel) {
        await message.reply(
          buildErrorPayload('Channel Not Found', 'Specify a valid channel in this server or omit the argument.', prefix)
        );
        return;
      }

      const targetChannel = resolved.channel;
      if (
        targetChannel.guildId !== message.guildId ||
        targetChannel.isThread?.() ||
        typeof targetChannel.permissionOverwrites?.edit !== 'function'
      ) {
        await message.reply(
          buildErrorPayload(
            'Unsupported Channel',
            'Only standard server channels with permission overwrites can be locked or unlocked.',
            prefix
          )
        );
        return;
      }

      // ASVS V8.2 / V8.3: enforce channel-level ManageChannels for non-God actors server-side
      if (!isGod && typeof targetChannel.permissionsFor === 'function') {
        const actor = message.member ?? message.author?.id;
        const actorPerms = targetChannel.permissionsFor(actor);
        if (!actorPerms || !actorPerms.has(PermissionFlagsBits.ManageChannels)) {
          logger?.warn({
            event: `channel_${action}_denied`,
            correlationId,
            guildId: message.guildId,
            channelId: targetChannel.id,
            userId: message.author?.id ?? 'unknown',
            reason: 'missing_channel_permissions',
          });
          await message.reply(
            buildErrorPayload('Access Denied', 'You lack Manage Channels permission in that target channel.', prefix)
          );
          return;
        }
      }

      const botMember =
        message.guild.members?.me ?? (await message.guild.members?.fetchMe?.().catch(() => null));
      if (botMember && typeof targetChannel.permissionsFor === 'function') {
        const botPerms = targetChannel.permissionsFor(botMember);
        if (
          !botPerms ||
          !botPerms.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])
        ) {
          await message.reply(
            buildErrorPayload(
              'Missing Bot Permissions',
              'I need **Manage Channels** and **Manage Permissions** in that channel.',
              prefix
            )
          );
          return;
        }
      }

      const everyoneId = message.guild.roles?.everyone?.id ?? message.guildId;
      const existingOverwrite = targetChannel.permissionOverwrites?.cache?.get?.(everyoneId);
      const currentlyLocked = Boolean(existingOverwrite?.deny?.has?.(PermissionFlagsBits.SendMessages));

      if (isLock === currentlyLocked) {
        const icon = isLock ? '🔒' : '🔓';
        const stateWord = isLock ? 'locked' : 'unlocked';
        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                subtitle: `${icon} <#${targetChannel.id}> is already ${stateWord}.`,
                footerRight: '',
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      const actorLabel = message.author?.tag ?? message.author?.username ?? message.author?.id ?? 'unknown';
      const reason = sanitizeSecretText(
        `${isLock ? 'Locked' : 'Unlocked'} by ${actorLabel} (${message.author?.id ?? 'unknown'})`
      ).slice(0, 512);

      try {
        // Set SendMessages: null on unlock rather than true so inherited/muted restrictions stay intact
        await targetChannel.permissionOverwrites.edit(
          everyoneId,
          { SendMessages: isLock ? false : null },
          { reason }
        );
      } catch (err) {
        logger?.error({
          event: `channel_${action}_failed`,
          correlationId,
          guildId: message.guildId,
          channelId: targetChannel.id,
          userId: message.author?.id ?? 'unknown',
          err,
        });
        const isPermErr = err?.code === 50013 || /missing permissions/i.test(String(err?.message ?? ''));
        await message.reply(
          buildErrorPayload(
            isPermErr ? 'Missing Bot Permissions' : 'Channel Update Failed',
            isPermErr
              ? 'Discord rejected the permission change. Check my role hierarchy and **Manage Permissions**.'
              : 'Could not update channel permissions right now.',
            prefix
          )
        );
        return;
      }

      logger?.info({
        event: isLock ? 'channel_locked' : 'channel_unlocked',
        correlationId,
        guildId: message.guildId,
        channelId: targetChannel.id,
        userId: message.author?.id ?? 'unknown',
        invokedBy,
      });

      const statusText = isLock ? 'locked 🔒' : 'unlocked 🔓';
      await message.reply(
        buildSafeReplyPayload({
          embeds: [
            createUiEmbed({
              subtitle: `✅ <#${targetChannel.id}> has been ${statusText}.`,
              footerRight: '',
              color: COLORS.ROSE_PURPLE,
            }),
          ],
        })
      );
    },
  };
}

/**
 * Creates paired `lock` and `unlock` channel moderation commands sharing authz & error defenses.
 */
export function createChannelLockCommands({ logger = null } = {}) {
  return [
    createSingleChannelLockCommand('lock', logger),
    createSingleChannelLockCommand('unlock', logger),
  ];
}
```

#### `src/commands/giveaway.js`

```javascript
import crypto from 'node:crypto';
import { PermissionFlagsBits } from 'discord.js';
import { BOT_BRAND, COLORS, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildGiveawayMessagePayload,
  buildWinnerAnnouncementPayload,
} from '../ui/giveawayView.js';
import { parseDurationMs } from '../utils/duration.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { SNOWFLAKE_RE, sanitizeDiscordCdnUrl } from '../utils/validation.js';

const WINNER_COUNT_RE = /^\d{1,2}$/;
const MAX_PRIZE_LENGTH = 256;

function buildUsageError(title, subtitle, lines, prefix) {
  return buildSafeReplyPayload({
    embeds: [
      createUiEmbed({
        title,
        subtitle,
        lines,
        footerLeft: `Prefix: ${prefix}`,
        footerRight: BOT_BRAND,
        color: COLORS.ROSE_ERROR,
      }),
    ],
  });
}

/**
 * Creates `gstart` and `greroll` giveaway management commands with CSPRNG draws,
 * atomic SQLite persistence, guild/permission validation, and safe reply announcements.
 */
export function createGiveawayCommands({ giveawayStore, logger = null, nowFn = () => Date.now() }) {
  const gstart = {
    name: 'gstart',
    aliases: ['giveawaystart'],
    description: 'Start a giveaway: gstart <duration> <winners> <prize>',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 3000,

    async execute({ message, args, prefix, invokedBy, correlationId }) {
      const durationMs = parseDurationMs(args[0]);
      const rawWinners = String(args[1] ?? '').trim();
      const winnersOk = WINNER_COUNT_RE.test(rawWinners);
      const winnerCount = winnersOk ? Number.parseInt(rawWinners, 10) : 0;
      const prize = sanitizeSecretText(args.slice(2).join(' ')).trim().slice(0, MAX_PRIZE_LENGTH);

      if (!durationMs || winnerCount < 1 || winnerCount > 50 || !prize) {
        await message.reply(
          buildUsageError(
            'Invalid Giveaway Usage',
            'Provide a valid duration (`1s`..`30d`), winners (`1`..`50`), and prize.',
            [
              `${formatBadge('USE')} \`${prefix}gstart <duration> <winners> <prize>\``,
              `${formatBadge('EG')} \`${prefix}gstart 1h 2 Nitro Basic\``,
            ],
            prefix
          )
        );
        return;
      }

      const giveawayId = crypto.randomUUID();
      const endsAtMs = nowFn() + durationMs;
      const rawBanner =
        message.guild?.bannerURL?.({ size: 1024 }) ?? message.guild?.bannerURL?.() ?? null;
      const bannerUrl = sanitizeDiscordCdnUrl(rawBanner);
      const draftGiveaway = {
        id: giveawayId,
        guildId: message.guildId,
        channelId: message.channel?.id ?? message.channelId,
        hostId: message.author.id,
        prize,
        bannerUrl,
        winnerCount,
        endsAtMs,
        status: 'active',
        winners: [],
        entryCount: 0,
      };

      const payload = buildGiveawayMessagePayload(draftGiveaway);
      const sentMessage =
        typeof message.channel?.send === 'function'
          ? await message.channel.send(payload)
          : await message.reply(payload);

      try {
        giveawayStore.createGiveaway({
          ...draftGiveaway,
          messageId: sentMessage.id,
        });
      } catch (err) {
        await sentMessage.delete?.().catch(() => {});
        throw err;
      }

      if (typeof sentMessage.react === 'function') {
        await sentMessage.react('🎁').catch((err) => {
          logger?.warn({
            event: 'giveaway_react_seed_failed',
            correlationId,
            guildId: message.guildId,
            messageId: sentMessage.id,
            err,
          });
        });
      }

      logger?.info({
        event: 'giveaway_started',
        correlationId,
        guildId: message.guildId,
        channelId: draftGiveaway.channelId,
        giveawayId,
        messageId: sentMessage.id,
        hostId: message.author.id,
        winnerCount,
        durationMs,
        invokedBy,
      });
    },
  };

  const greroll = {
    name: 'greroll',
    aliases: [],
    description: 'Reroll an ended giveaway by replying to the giveaway message',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 3000,

    async execute({ message, args, prefix, invokedBy, correlationId }) {
      const ref = message.reference;
      if (!ref?.messageId) {
        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: 'Reply Required',
                subtitle: `Please reply to the giveaway message you want to reroll, then run \`${prefix}greroll\`.`,
                footerLeft: `Prefix: ${prefix}`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (
        (ref.guildId && ref.guildId !== message.guildId) ||
        !SNOWFLAKE_RE.test(String(ref.messageId))
      ) {
        await message.reply(
          buildUsageError(
            'Invalid Giveaway Reference',
            'Please reply to a giveaway message inside this server.',
            [],
            prefix
          )
        );
        return;
      }

      const rawCount = String(args[0] ?? '').trim();
      const rerollCount = WINNER_COUNT_RE.test(rawCount) ? Number.parseInt(rawCount, 10) : 1;

      const outcome = giveawayStore.rerollGiveaway({
        guildId: message.guildId,
        messageId: ref.messageId,
        count: rerollCount,
      });

      if (!outcome.ok) {
        const reasonMap = {
          not_found: ['Not a Giveaway', 'That replied message is not a tracked giveaway in this server.'],
          still_active: ['Giveaway Still Running', 'Wait until this giveaway ends before rerolling it.'],
          no_entries: ['No Entries', 'No one entered this giveaway, so no winner can be drawn.'],
        };
        const [title, subtitle] = reasonMap[outcome.reason] ?? ['Reroll Failed', 'Could not reroll this giveaway.'];
        await message.reply(buildUsageError(title, subtitle, [], prefix));
        return;
      }

      logger?.info({
        event: 'giveaway_rerolled',
        correlationId,
        guildId: message.guildId,
        giveawayId: outcome.giveaway.id,
        messageId: ref.messageId,
        userId: message.author.id,
        winners: outcome.winners,
        invokedBy,
      });

      const announcement = buildWinnerAnnouncementPayload({
        giveaway: outcome.giveaway,
        winners: outcome.winners,
        isReroll: true,
      });

      const refChannelId = ref.channelId ?? message.channelId;
      const targetMsg =
        refChannelId === (message.channel?.id ?? message.channelId)
          ? await message.channel?.messages?.fetch?.(ref.messageId).catch(() => null)
          : null;

      if (targetMsg && typeof targetMsg.reply === 'function') {
        await targetMsg.reply(announcement);
        return;
      }
      await message.reply(announcement);
    },
  };

  return [gstart, greroll];
}
```

#### `src/commands/lottery.js`

```javascript
import crypto from 'node:crypto';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { buildErrorEmbed, buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import {
  buildLotteryConfirmPayload,
  buildLotteryDrawPayload,
  buildLotteryListPayload,
  buildLotteryRerollPayload,
} from '../ui/lotteryView.js';
import { MAX_LOTTERY_POSITION } from '../db/lotteryStore.js';
import { createTicketBlueprintLoader } from '../services/ticketBlueprintRegistry.js';
import {
  buildRenderedTicketDelivery,
  extractTicketUserProfile,
} from '../services/ticketDelivery.js';
import { sanitizeSecretText } from '../utils/logger.js';
import { sanitizeDiscordCdnUrl } from '../utils/validation.js';

const POSITION_RE = /^\d{1,3}$/;
const CONFIRM_TTL_MS = 60_000;
const MAX_PENDING_CONFIRMS = 500;

function prunePendingConfirms(pendingConfirms, nowMs) {
  for (const [id, entry] of pendingConfirms) {
    if (entry.expiresAtMs <= nowMs) pendingConfirms.delete(id);
  }
  while (pendingConfirms.size >= MAX_PENDING_CONFIRMS) {
    const oldestKey = pendingConfirms.keys().next().value;
    if (!oldestKey) break;
    pendingConfirms.delete(oldestKey);
  }
}

async function resolveWinnerContext(guild, userId, requiredVcChannelId) {
  const member =
    guild?.members?.cache?.get?.(userId) ?? (await guild?.members?.fetch?.(userId).catch(() => null));
  const cachedVc =
    guild?.voiceStates?.cache?.get?.(userId)?.channelId ?? member?.voice?.channelId ?? null;
  const freshVc =
    cachedVc ?? (await guild?.voiceStates?.fetch?.(userId).catch(() => null))?.channelId ?? null;
  const inRequiredVc = Boolean(requiredVcChannelId && freshVc === requiredVcChannelId);
  const rawAvatar = member?.displayAvatarURL?.() ?? member?.user?.displayAvatarURL?.() ?? null;
  return {
    vcChannelId: inRequiredVc ? requiredVcChannelId : null,
    avatarURL: sanitizeDiscordCdnUrl(rawAvatar),
  };
}

/**
 * Creates the 7 lottery management & participation commands:
 * `start`, `end`, `claim`, `draw <position>`, `reroll <position>`, `list`, and `reminder`.
 */
export function createLotteryCommands({
  lotteryStore,
  pendingConfirms = new Map(),
  blueprintLoader = null,
  blueprintRegistry = null,
  renderOptions = {},
  logger = null,
  nowFn = () => Date.now(),
}) {
  const activeLoader = blueprintLoader ?? blueprintRegistry ?? createTicketBlueprintLoader();

  function createConfirmationCommand(action) {
    const isStart = action === 'start';
    return {
      name: action,
      aliases: [],
      description: isStart
        ? 'Validate ticket blueprint & ask confirmation to start a new lottery'
        : 'Ask confirmation to end the active lottery',
      guildOnly: true,
      godOnly: false,
      anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
      cooldownMs: 3000,

      async execute({ message, args, prefix }) {
        const active = lotteryStore.getActiveLottery(message.guildId);
        if (isStart && active) {
          await message.reply(
            buildErrorEmbed(
              'Lottery Already Active',
              `A lottery is already active in this server. End it with \`${prefix}end\` first.`,
              prefix
            )
          );
          return;
        }
        if (!isStart && !active) {
          await message.reply(
            buildErrorEmbed('No Active Lottery', 'There is no active lottery to end right now.', prefix)
          );
          return;
        }

        const nowMs = nowFn();
        let validatedSnapshot = null;
        if (isStart) {
          if (args.length > 0) {
            await message.reply(
              buildErrorEmbed(
                'Blueprint Arguments Not Supported',
                `\`${prefix}start\` no longer accepts a blueprint ID. Configure \`assets/ticket-blueprint/ticket_blueprint.png\` and \`details.json\`, then run \`${prefix}start\`.`,
                prefix
              )
            );
            return;
          }

          const val = await activeLoader.loadAndValidate();
          if (!val.ok) {
            await message.reply(
              buildErrorEmbed(
                'Ticket Blueprint Validation Failed',
                `Cannot start lottery because \`assets/ticket-blueprint/\` is invalid:\n${val.errors
                  .slice(0, 6)
                  .map((e) => `• ${e}`)
                  .join('\n')}`,
                prefix
              )
            );
            return;
          }

          validatedSnapshot = {
            imagePng: val.imageBuffer,
            detailsJson: val.detailsJson,
            imageSha256: val.imageSha256,
            detailsSha256: val.detailsSha256,
          };
        }

        prunePendingConfirms(pendingConfirms, nowMs);
        const confirmId = crypto.randomUUID();
        pendingConfirms.set(confirmId, {
          action,
          guildId: message.guildId,
          channelId: message.channel?.id ?? message.channelId,
          actorId: message.author.id,
          snapshot: validatedSnapshot,
          prefix,
          expiresAtMs: nowMs + CONFIRM_TTL_MS,
        });

        await message.reply(
          buildLotteryConfirmPayload({
            action,
            confirmId,
            ownerId: message.author.id,
          })
        );
      },
    };
  }

  const claim = {
    name: 'claim',
    aliases: [],
    description: 'Claim a lottery ticket via DM or private thread under the lottery channel',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 3000,

    async execute({ message, prefix, correlationId }) {
      const claimRes = lotteryStore.claimTicket({
        guildId: message.guildId,
        userId: message.author.id,
      });

      if (!claimRes.ok) {
        await message.reply(
          buildErrorEmbed(
            'No Active Lottery',
            'There is currently no active lottery open for ticket claims.',
            prefix
          )
        );
        return;
      }

      if (claimRes.alreadyClaimed) {
        if (claimRes.ticket.deliveryMethod !== 'pending') {
          await message.reply({
            embeds: [
              createUiEmbed({
                title: 'Ticket Already Claimed',
                subtitle: `<@${message.author.id}>, you have already claimed your ticket for this lottery! Check your DMs or private ticket thread.`,
                footerLeft: `Prefix: ${prefix}`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
            allowedMentions: {
              parse: [],
              users: [message.author.id],
              repliedUser: true,
            },
          });
          return;
        }
      }

      const { lottery, ticket } = claimRes;
      const snapshot = lotteryStore.getLotteryBlueprintSnapshot(lottery.id, message.guildId);
      const userProfile = extractTicketUserProfile({ author: message.author, member: message.member });
      const [dmChannel, deliveryRes] = await Promise.all([
        typeof message.author?.createDM === 'function'
          ? message.author.createDM().catch(() => null)
          : Promise.resolve(null),
        buildRenderedTicketDelivery({
          lottery,
          snapshot,
          blueprintLoader: activeLoader,
          guild: message.guild,
          user: userProfile,
          ticketNumber: ticket.ticketNumber,
          claimedAtMs: ticket.claimedAtMs,
          renderOptions,
        }),
      ]);

      if (!deliveryRes.ok) {
        if (!claimRes.alreadyClaimed) {
          lotteryStore.rollbackPendingTicket({ lotteryId: lottery.id, userId: message.author.id });
        }
        logger?.error({
          event: 'lottery_blueprint_render_blocked',
          correlationId,
          guildId: message.guildId,
          lotteryId: lottery.id,
          errors: deliveryRes.errors,
        });
        await message.reply(
          buildErrorEmbed(
            'Ticket Blueprint Error',
            `Ticket blueprint snapshot failed validation and cannot fall back automatically:\n${deliveryRes.errors
              .slice(0, 5)
              .map((e) => `• ${e}`)
              .join('\n')}`,
            prefix
          )
        );
        return;
      }

      const ticketPayload = deliveryRes.payload;

      let deliveredVia = null;
      let threadId = null;

      try {
        if (dmChannel && typeof dmChannel.send === 'function') {
          await dmChannel.send(ticketPayload);
        } else {
          await message.author.send(ticketPayload);
        }
        deliveredVia = 'dm';
      } catch {
        // Fallback: create a strictly private thread under the lottery channel for bot + user only
        try {
          const cachedChannel = message.guild?.channels?.cache?.get?.(lottery.channelId);
          const lotteryChannel =
            cachedChannel ??
            (await message.guild?.channels?.fetch?.(lottery.channelId).catch(() => null));
          if (lotteryChannel && typeof lotteryChannel.threads?.create === 'function') {
            const safeSlug =
              sanitizeSecretText(message.author?.username ?? message.author.id)
                .replace(/[^a-z0-9_-]/gi, '')
                .slice(0, 24) || 'member';
            const thread = await lotteryChannel.threads.create({
              name: `ticket-${ticket.ticketNumber}-${safeSlug}`.slice(0, 90),
              type: ChannelType.PrivateThread,
              invitable: false,
              reason: sanitizeSecretText(`Lottery ticket #${ticket.ticketNumber} (${message.author.id})`).slice(
                0,
                512
              ),
            });
            if (typeof thread.members?.add === 'function') {
              await thread.members.add(message.author.id);
            }
            await thread.send(ticketPayload);
            deliveredVia = 'thread';
            threadId = thread.id;
          }
        } catch (threadErr) {
          logger?.warn({
            event: 'lottery_thread_fallback_failed',
            correlationId,
            guildId: message.guildId,
            lotteryId: lottery.id,
            userId: message.author.id,
            err: threadErr,
          });
        }
      }

      if (!deliveredVia) {
        lotteryStore.rollbackPendingTicket({ lotteryId: lottery.id, userId: message.author.id });
        await message.reply(
          buildErrorEmbed(
            'Ticket Delivery Failed',
            'Your DMs are closed and I could not create a private ticket thread in the lottery channel.',
            prefix
          )
        );
        return;
      }

      lotteryStore.markTicketDelivered({
        lotteryId: lottery.id,
        userId: message.author.id,
        deliveryMethod: deliveredVia,
        threadId,
      });

      await message.react('✅').catch(() => {});

      logger?.info({
        event: 'lottery_ticket_claimed',
        correlationId,
        guildId: message.guildId,
        lotteryId: lottery.id,
        userId: message.author.id,
        ticketNumber: ticket.ticketNumber,
        deliveryMethod: deliveredVia,
      });
    },
  };

  function parsePositionArg(rawArg) {
    const s = String(rawArg ?? '').trim();
    if (!POSITION_RE.test(s)) return null;
    const pos = Number.parseInt(s, 10);
    return pos >= 1 && pos <= MAX_LOTTERY_POSITION ? pos : null;
  }

  function createPositionCommand(isReroll) {
    const cmdName = isReroll ? 'reroll' : 'draw';
    return {
      name: cmdName,
      aliases: [],
      description: isReroll
        ? 'Reroll the winner for a drawn lottery position: reroll <position>'
        : 'Draw a random winner for a lottery position: draw <position>',
      guildOnly: true,
      godOnly: false,
      anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
      cooldownMs: 2000,

      async execute({ message, args, prefix, invokedBy, correlationId }) {
        const position = parsePositionArg(args[0]);
        if (!position) {
          await message.reply(
            buildErrorEmbed(
              'Invalid Position',
              `Specify a position between \`1\` and \`${MAX_LOTTERY_POSITION}\`, e.g. \`${prefix}${cmdName} 1\`.`,
              prefix
            )
          );
          return;
        }

        const res = isReroll
          ? lotteryStore.rerollPosition({ guildId: message.guildId, position })
          : lotteryStore.drawPosition({ guildId: message.guildId, position });

        if (!res.ok) {
          const msgMap = {
            no_lottery: ['No Lottery Found', `Start a lottery first using \`${prefix}start\`.`],
            vc_not_set: [
              'Voice / Stage Channel Not Set',
              `${isReroll ? 'Rerolling' : 'Drawing'} cannot start until a channel is set. Run \`${prefix}vc set <#voice-or-stage>\` first.`,
            ],
            already_drawn: [
              'Position Already Drawn',
              `Position #${position} already has winner <@${res.existingWinner?.userId}> (Ticket #${res.existingWinner?.ticketNumber}). Use \`${prefix}reroll ${position}\` instead.`,
            ],
            not_drawn: [
              'Position Not Drawn',
              `No winner has been drawn for Position #${position} yet. Run \`${prefix}draw ${position}\` first.`,
            ],
            no_eligible_tickets: [
              'No Eligible Tickets',
              isReroll
                ? 'There are no remaining eligible ticket holders to reroll to.'
                : 'There are no remaining unclaimed-win tickets available for this draw.',
            ],
          };
          const [title, subtitle] = msgMap[res.reason] ?? [
            `${isReroll ? 'Reroll' : 'Draw'} Failed`,
            `Could not ${cmdName} that position.`,
          ];
          await message.reply(buildErrorEmbed(title, subtitle, prefix));
          return;
        }

        const { vcChannelId, avatarURL } = await resolveWinnerContext(
          message.guild,
          res.winner.userId,
          res.requiredVcChannelId
        );
        logger?.info({
          event: isReroll ? 'lottery_position_rerolled' : 'lottery_position_drawn',
          correlationId,
          guildId: message.guildId,
          lotteryId: res.lottery.id,
          position,
          ...(isReroll ? { previousWinnerId: res.previousWinner.userId } : {}),
          winnerId: res.winner.userId,
          ticketNumber: res.winner.ticketNumber,
          invokedBy,
        });

        await message.reply(
          isReroll
            ? buildLotteryRerollPayload({
                position,
                previousWinner: res.previousWinner,
                winner: res.winner,
                vcChannelId,
                avatarURL,
                timestampMs: nowFn(),
              })
            : buildLotteryDrawPayload({
                position,
                winner: res.winner,
                vcChannelId,
                avatarURL,
                timestampMs: nowFn(),
              })
        );
      },
    };
  }

  const draw = createPositionCommand(false);
  const reroll = createPositionCommand(true);

  const list = {
    name: 'list',
    aliases: [],
    description: 'List all lottery winners ordered by position',
    guildOnly: true,
    godOnly: false,
    cooldownMs: 3000,

    async execute({ message, prefix }) {
      const data = lotteryStore.listWinners({ guildId: message.guildId, page: 1, pageSize: 10 });
      if (!data.lottery) {
        await message.reply(
          buildErrorEmbed(
            'No Lottery Found',
            `No lottery has been started yet in this server. Use \`${prefix}start\` to begin one.`,
            prefix
          )
        );
        return;
      }

      await message.reply(buildLotteryListPayload({ data, ownerId: message.author.id }));
    },
  };

  const reminder = {
    name: 'reminder',
    aliases: [],
    description: 'Ask confirmation and DM all ticket holders that the lottery is about to start',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 5000,

    async execute({ message, prefix }) {
      const recipients = lotteryStore.listTicketRecipients(message.guildId);
      if (!recipients.lottery) {
        await message.reply(
          buildErrorEmbed('No Lottery Found', `Start a lottery first using \`${prefix}start\`.`, prefix)
        );
        return;
      }
      if (!recipients.requiredVcChannelId) {
        await message.reply(
          buildErrorEmbed(
            'Voice / Stage Channel Not Set',
            `Reminders cannot start until a channel is set. Run \`${prefix}vc set <#voice-or-stage>\` first.`,
            prefix
          )
        );
        return;
      }
      if (recipients.userIds.length === 0) {
        await message.reply(
          buildErrorEmbed('No Ticket Holders', 'No members have claimed a lottery ticket yet.', prefix)
        );
        return;
      }

      const nowMs = nowFn();
      prunePendingConfirms(pendingConfirms, nowMs);
      const confirmId = crypto.randomUUID();
      pendingConfirms.set(confirmId, {
        action: 'reminder',
        guildId: message.guildId,
        guildName: message.guild?.name ?? 'this server',
        channelId: message.channel?.id ?? message.channelId,
        actorId: message.author.id,
        prefix,
        expiresAtMs: nowMs + CONFIRM_TTL_MS,
      });

      await message.reply(
        buildLotteryConfirmPayload({
          action: 'reminder',
          confirmId,
          ownerId: message.author.id,
          recipientCount: recipients.userIds.length,
        })
      );
    },
  };

  return [
    createConfirmationCommand('start'),
    createConfirmationCommand('end'),
    claim,
    draw,
    reroll,
    list,
    reminder,
  ];
}
```

#### `src/commands/blueprint.js`

```javascript
import { PermissionFlagsBits, AttachmentBuilder, escapeMarkdown } from 'discord.js';
import { BOT_BRAND, COLORS } from '../ui/theme.js';
import { buildErrorEmbed, buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { formatIstDateTime } from '../utils/istTime.js';
import { createTicketBlueprintLoader } from '../services/ticketBlueprintRegistry.js';
import { renderTicketFromBlueprint } from '../services/ticketRenderer.js';
import {
  buildRenderedTicketDelivery,
  extractTicketUserProfile,
} from '../services/ticketDelivery.js';
import { SNOWFLAKE_RE } from '../utils/validation.js';

function formatErrorList(errors) {
  const visible = errors.slice(0, 8).map((err) => `• ${err}`);
  if (errors.length > 8) visible.push(`• ...and ${errors.length - 8} more issue(s).`);
  return visible.join('\n');
}

function parseUserTargetArg(rawArg) {
  const trimmed = String(rawArg ?? '').trim();
  const mentionMatch = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/.exec(trimmed);
  const id = mentionMatch ? (mentionMatch[1] ?? mentionMatch[2]) : null;
  return id && SNOWFLAKE_RE.test(id) ? id : null;
}

/**
 * Simplified two-file blueprint command group (`blueprint` / `bp`):
 * - `bp validate` — validate `assets/ticket-blueprint/ticket_blueprint.png` + `details.json`
 * - `bp preview [@user]` — render and show sample ticket PNG without saving anything
 * - `bp reissue @user` — re-render participant's ticket from their lottery's immutable SQLite snapshot
 */
export function createBlueprintCommand({
  blueprintLoader = null,
  blueprintRegistry = null,
  lotteryStore = null,
  logger = null,
  renderOptions = {},
  nowFn = () => Date.now(),
}) {
  const activeLoader = blueprintLoader ?? blueprintRegistry ?? createTicketBlueprintLoader();

  return {
    name: 'blueprint',
    aliases: ['bp'],
    description: 'Validate, preview, and reissue the two-file ticket blueprint (`validate`, `preview [@user]`, `reissue @user`)',
    guildOnly: true,
    godOnly: false,
    anyPermissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.ManageEvents],
    cooldownMs: 3000,

    async execute({ message, args, prefix, correlationId }) {
      const sub = String(args[0] ?? '').trim().toLowerCase();

      if (!sub) {
        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: '🎟️ Ticket Blueprint Commands',
                subtitle: [
                  'Configure your event artwork & details directly in `assets/ticket-blueprint/ticket_blueprint.png` and `assets/ticket-blueprint/details.json`:',
                  '',
                  `• \`${prefix}bp validate\` — Validate the currently installed PNG & \`details.json\``,
                  `• \`${prefix}bp preview [@user]\` — Render a sample ticket PNG for inspection`,
                  `• \`${prefix}bp reissue @user\` — Re-render a participant's ticket from their lottery's original snapshot`,
                ].join('\n'),
                footerLeft: `Prefix: ${prefix}`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (sub === 'validate') {
        if (args.length > 1) {
          await message.reply(
            buildErrorEmbed(
              'Blueprint ID Not Supported',
              `Multi-blueprint IDs have been removed. Run \`${prefix}bp validate\` without arguments to validate \`assets/ticket-blueprint/\`.`,
              prefix
            )
          );
          return;
        }

        const res = await activeLoader.loadAndValidate();
        if (!res.ok) {
          await message.reply(
            buildErrorEmbed(
              'Ticket Blueprint Invalid',
              formatErrorList(res.errors),
              prefix
            )
          );
          return;
        }

        const bp = res.blueprint;
        // Dry-run placeholder & rendering check with no network fetch (fail closed on unidentifiable placeholders)
        try {
          await renderTicketFromBlueprint({
            blueprint: bp,
            imageBuffer: res.imageBuffer,
            user: { id: message.author.id, username: 'PreviewCheck', displayName: 'PreviewCheck' },
            ticketNumber: 1,
            claimedAtMs: nowFn(),
            fetchImpl: null,
          });
        } catch (renderErr) {
          await message.reply(
            buildErrorEmbed(
              'Ticket Blueprint Render Check Failed',
              renderErr?.message ?? 'Placeholder cleanup or overlay rendering failed.',
              prefix
            )
          );
          return;
        }

        const countByType = (cls) => bp.dynamicElements.filter((el) => el.classification === cls).length;
        const summary = [
          `**Files:** \`assets/ticket-blueprint/ticket_blueprint.png\` & \`details.json\` (\`schemaVersion: ${bp.schemaVersion}\`)`,
          `**Dimensions:** \`${bp.dimensions.width}×${bp.dimensions.height}\` · **PNG SHA-256:** \`${res.imageSha256.slice(0, 12)}\``,
          `**Event:** ${escapeMarkdown(bp.event.title || '(not set)')} · **Host:** ${escapeMarkdown(bp.event.hostName || '(not set)')}`,
          `**Date / Time:** ${escapeMarkdown(bp.event.date || '(not set)')} | ${escapeMarkdown(bp.event.time || '(not set)')}`,
          `**Avatar Slots:** ${bp.avatar.length} (${bp.avatar.map((a) => `${a.shape}/${a.crop.fit}`).join(', ')})`,
          `**BAKED (Untouched):** ${bp.bakedElements.length} · **Dynamic:** USER=${countByType('USER_DYNAMIC')} · EVENT=${countByType('EVENT_DYNAMIC')} · MANUAL=${countByType('MANUAL_DYNAMIC')}`,
        ].join('\n');

        await message.reply(
          buildSafeReplyPayload({
            embeds: [
              createUiEmbed({
                title: '✅ Ticket Blueprint Valid',
                subtitle: summary,
                footerLeft: `Run ${prefix}bp preview or ${prefix}start`,
                footerRight: BOT_BRAND,
                color: COLORS.ROSE_PURPLE,
              }),
            ],
          })
        );
        return;
      }

      if (sub === 'preview') {
        let targetUserId = null;
        if (args[1]) {
          targetUserId = parseUserTargetArg(args[1]);
          if (!targetUserId) {
            await message.reply(
              buildErrorEmbed(
                'Invalid Preview Argument',
                `\`${prefix}bp preview\` no longer takes a blueprint ID. Use \`${prefix}bp preview\` or \`${prefix}bp preview @user\`.`,
                prefix
              )
            );
            return;
          }
        }

        const res = await activeLoader.loadAndValidate();
        if (!res.ok) {
          await message.reply(
            buildErrorEmbed('Preview Blocked — Blueprint Invalid', formatErrorList(res.errors), prefix)
          );
          return;
        }

        let targetMember = message.member;
        let targetAuthor = message.author;
        if (targetUserId && targetUserId !== message.author.id) {
          targetMember =
            message.guild?.members?.cache?.get?.(targetUserId) ??
            (await message.guild?.members?.fetch?.(targetUserId).catch(() => null));
          targetAuthor =
            targetMember?.user ??
            message.mentions?.users?.get?.(targetUserId) ??
            (await message.client?.users?.fetch?.(targetUserId).catch(() => null)) ??
            { id: targetUserId };
        }

        const sampleProfile = extractTicketUserProfile({ author: targetAuthor, member: targetMember });
        const claimedAtMs = nowFn();

        let rendered;
        try {
          rendered = await renderTicketFromBlueprint({
            blueprint: res.blueprint,
            imageBuffer: res.imageBuffer,
            user: sampleProfile,
            ticketNumber: 103,
            claimedAtMs,
            ...renderOptions,
          });
        } catch (renderErr) {
          await message.reply(
            buildErrorEmbed(
              'Preview Blocked',
              renderErr?.message ?? 'Rendering failed validation cleanly without modifying source artwork.',
              prefix
            )
          );
          return;
        }

        const previewEmbed = createUiEmbed({
          title: '🎟️ Ticket Blueprint Preview',
          subtitle: [
            `Rendered sample ticket **#103** for **${escapeMarkdown(sampleProfile.username)}**`,
            `Event: **${escapeMarkdown(res.blueprint.event.title || 'Configured Event')}** · Dimensions: \`${rendered.width}×${rendered.height}\` · Claimed: ${formatIstDateTime(claimedAtMs)}`,
          ].join('\n'),
          footerLeft: `Run ${prefix}start when ready`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        });

        await message.reply({
          embeds: [previewEmbed],
          files: [new AttachmentBuilder(rendered.buffer, { name: 'preview-ticket.png' })],
          allowedMentions: { parse: [], repliedUser: false },
        });
        return;
      }

      if (sub === 'reissue') {
        if (!lotteryStore) {
          await message.reply(buildErrorEmbed('Lottery Store Unavailable', 'Lottery system is not enabled.', prefix));
          return;
        }
        const targetUserId = parseUserTargetArg(args[1]);
        if (!targetUserId) {
          await message.reply(
            buildErrorEmbed('User Required', `Mention or provide a valid user ID: \`${prefix}bp reissue @user\`.`, prefix)
          );
          return;
        }

        const ticketLookup = lotteryStore.getUserTicket({ guildId: message.guildId, userId: targetUserId });
        if (!ticketLookup.ok) {
          await message.reply(
            buildErrorEmbed(
              'Ticket Not Found',
              `<@${targetUserId}> does not have a registered ticket in any lottery in this server.`,
              prefix
            )
          );
          return;
        }

        const snapshot = lotteryStore.getLotteryBlueprintSnapshot(ticketLookup.lottery.id, message.guildId);
        const targetMember =
          message.guild?.members?.cache?.get?.(targetUserId) ??
          (await message.guild?.members?.fetch?.(targetUserId).catch(() => null));
        const targetUser =
          targetMember?.user ??
          message.mentions?.users?.get?.(targetUserId) ??
          (await message.client?.users?.fetch?.(targetUserId).catch(() => null));

        const profile = extractTicketUserProfile({
          author: targetUser ?? { id: targetUserId },
          member: targetMember,
        });

        const delivery = await buildRenderedTicketDelivery({
          lottery: ticketLookup.lottery,
          snapshot,
          blueprintLoader: activeLoader,
          guild: message.guild,
          user: profile,
          ticketNumber: ticketLookup.ticket.ticketNumber,
          claimedAtMs: ticketLookup.ticket.claimedAtMs,
          renderOptions,
        });

        if (!delivery.ok) {
          logger?.error({
            event: 'lottery_reissue_blueprint_error',
            correlationId,
            guildId: message.guildId,
            lotteryId: ticketLookup.lottery.id,
            targetUserId,
            errors: delivery.errors,
          });
          await message.reply(
            buildErrorEmbed('Ticket Snapshot Unavailable', formatErrorList(delivery.errors), prefix)
          );
          return;
        }

        let sentTo = 'channel';
        try {
          if (targetUser && typeof targetUser.send === 'function') {
            await targetUser.send(delivery.payload);
            sentTo = 'dm';
          }
        } catch {
          sentTo = 'channel';
        }

        const reissueEmbed = createUiEmbed({
          title: '🔄 Ticket Regenerated',
          subtitle: `Regenerated ticket **#${ticketLookup.ticket.ticketNumber}** for <@${targetUserId}> from its original lottery snapshot (number & claim timestamp preserved${sentTo === 'dm' ? '; sent via DM' : ''}).`,
          footerLeft: `Prefix: ${prefix}`,
          footerRight: BOT_BRAND,
          color: COLORS.ROSE_PURPLE,
        });

        await message.reply(
          sentTo === 'dm'
            ? buildSafeReplyPayload({ embeds: [reissueEmbed] })
            : {
                embeds: [reissueEmbed],
                files: delivery.payload.files,
                allowedMentions: { parse: [], repliedUser: false },
              }
        );
        return;
      }

      if (sub === 'list' || sub === 'set' || sub === 'event') {
        await message.reply(
          buildErrorEmbed(
            'Legacy Blueprint Action Removed',
            `\`${prefix}bp ${sub}\` has been removed. Edit \`assets/ticket-blueprint/ticket_blueprint.png\` & \`details.json\` directly, then use:\n• \`${prefix}bp validate\`\n• \`${prefix}bp preview [@user]\`\n• \`${prefix}bp reissue @user\``,
            prefix
          )
        );
        return;
      }

      await message.reply(
        buildErrorEmbed(
          'Unknown Blueprint Action',
          `Valid actions: \`${prefix}bp validate\`, \`${prefix}bp preview [@user]\`, \`${prefix}bp reissue @user\`.`,
          prefix
        )
      );
    },
  };
}
```

---

### 6.9 Security, Validation, Time & Logging Utilities

#### `src/utils/duration.js`

```javascript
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
```

#### `src/utils/istTime.js`

```javascript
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
```

#### `src/utils/logger.js`

```javascript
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
```

#### `src/utils/rateLimiter.js`

```javascript
/**
 * Bounded per-key sliding-window rate limiter to mitigate command floods and memory DoS.
 * ASVS V2.4 / V11.1.4: throttle interactions and cap in-memory state cardinality.
 */
export class RateLimiter {
  /**
   * @param {{windowMs: number, maxRequests: number, maxEntries?: number, nowFn?: () => number}} options
   */
  constructor({ windowMs, maxRequests, maxEntries = 5000, nowFn = () => Date.now() }) {
    this.windowMs = Math.max(1, Number(windowMs));
    this.maxRequests = Math.max(1, Number(maxRequests));
    this.maxEntries = Math.max(1, Number(maxEntries));
    this.nowFn = nowFn;
    this.buckets = new Map();
  }

  get size() {
    return this.buckets.size;
  }

  #evictExpired(now) {
    for (const [key, entry] of this.buckets) {
      if (now >= entry.resetAt) {
        this.buckets.delete(key);
      }
    }
  }

  /**
   * Attempts to consume one slot for `key`.
   * @param {string} key
   * @returns {{allowed: boolean, remaining: number, retryAfterMs: number}}
   */
  consume(key) {
    const now = this.nowFn();
    const existing = this.buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      if (!existing && this.buckets.size >= this.maxEntries) {
        this.#evictExpired(now);
        if (this.buckets.size >= this.maxEntries) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) this.buckets.delete(oldestKey);
        }
      }
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, remaining: this.maxRequests - 1, retryAfterMs: 0 };
    }

    if (existing.count >= this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(1, existing.resetAt - now),
      };
    }

    existing.count += 1;
    return { allowed: true, remaining: this.maxRequests - existing.count, retryAfterMs: 0 };
  }
}
```

#### `src/utils/userResolver.js`

```javascript
import { BOT_BRAND, COLORS, formatBadge } from '../ui/theme.js';
import { buildSafeReplyPayload, createUiEmbed } from '../ui/embedBuilder.js';
import { sanitizeSecretText } from './logger.js';
import { sanitizeDiscordCdnUrl } from './validation.js';

const USER_MENTION_OR_ID_RE = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/;

function buildUserProfile(userId, user, member) {
  const rawName = member?.displayName ?? user?.globalName ?? user?.username ?? `User ${userId.slice(-4)}`;
  const displayName = sanitizeSecretText(rawName).trim().slice(0, 64) || `User ${userId.slice(-4)}`;
  const rawAvatar = member?.displayAvatarURL?.() ?? user?.displayAvatarURL?.() ?? null;
  const avatarURL = sanitizeDiscordCdnUrl(rawAvatar);
  return { displayName, avatarURL };
}

/**
 * Safely resolves an optional target guild member from command args or defaults to message.author.
 * ASVS V2.2 / V4.1: strictly validates Snowflake format and isolates lookups to current guild.
 * @param {import('discord.js').Message} message
 * @param {string[]} args
 * @param {(userId: string) => boolean} [hasExistingRecord]
 */
export async function resolveGuildTargetUser(message, args, hasExistingRecord = () => false) {
  if (!args[0]) {
    const profile = buildUserProfile(message.author.id, message.author, message.member);
    return {
      ok: true,
      userId: message.author.id,
      isBot: Boolean(message.author.bot),
      ...profile,
    };
  }

  const match = USER_MENTION_OR_ID_RE.exec(String(args[0]).trim());
  if (!match) {
    return { ok: false, reason: 'invalid_format' };
  }

  const candidateId = match[1] ?? match[2];
  const cachedMember = message.guild?.members?.cache?.get?.(candidateId);
  const mentioned = message.mentions?.users?.get?.(candidateId);
  if (cachedMember || mentioned) {
    const userObj = cachedMember?.user ?? mentioned;
    const profile = buildUserProfile(candidateId, userObj, cachedMember);
    return {
      ok: true,
      userId: candidateId,
      isBot: Boolean(userObj?.bot),
      ...profile,
    };
  }

  const fetchedMember = await message.guild?.members?.fetch?.(candidateId).catch(() => null);
  if (fetchedMember) {
    const profile = buildUserProfile(candidateId, fetchedMember.user, fetchedMember);
    return {
      ok: true,
      userId: candidateId,
      isBot: Boolean(fetchedMember.user?.bot),
      ...profile,
    };
  }

  if (hasExistingRecord(candidateId)) {
    const profile = buildUserProfile(candidateId, null, null);
    return { ok: true, userId: candidateId, isBot: false, ...profile };
  }

  return { ok: false, reason: 'not_found' };
}

/**
 * Builds the Rose Purple error reply when a target member argument cannot be resolved.
 */
export function buildUserNotFoundPayload(prefix, commandName) {
  const embed = createUiEmbed({
    title: 'User Not Found',
    subtitle: 'Specify a valid server member mention or Discord user ID.',
    lines: [`${formatBadge('USE')} \`${prefix}${commandName}\` or \`${prefix}${commandName} @user\``],
    footerLeft: `Prefix: ${prefix}`,
    footerRight: BOT_BRAND,
    color: COLORS.ROSE_ERROR,
  });
  return buildSafeReplyPayload({ embeds: [embed] });
}

/**
 * Builds a clean Rose Purple exclusion embed when targeting a bot account.
 */
export function buildBotExcludedPayload(title, description, prefix) {
  const embed = createUiEmbed({
    title,
    subtitle: description,
    footerLeft: `Prefix: ${prefix}`,
    footerRight: BOT_BRAND,
  });
  return buildSafeReplyPayload({ embeds: [embed] });
}
```

#### `src/utils/validation.js`

```javascript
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
```
