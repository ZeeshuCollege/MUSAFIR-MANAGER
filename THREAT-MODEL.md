# Threat Model — Musafir Event Manager Bot

**Baseline ASVS Level:** Level 2 (authenticated Discord community server/guild operations, privileged `GOD_IDS` controls, channel moderation, SQLite message & voice telemetry, event/giveaway readiness)  
**Scope:** Core bot runtime, configuration loader (`DISCORD_TOKEN`, `GOD_IDS`, prefix `,`), SQLite message & voice telemetry (`node:sqlite`), IST daily windowing (`Asia/Kolkata`), Discord Gateway prefix/voice listeners, channel moderation (`lock`/`unlock`), interactive pagination buttons, Rose Purple UI builders, structured logger, rate limiting, and commands (`ping`, `m`, `lb m`, `lb dm`, `vc`, `lb vc`, `lb dvc`, `lock`, `unlock`).

---

## 1. Assets & Security Objectives

| Asset | Sensitivity / Impact if Compromised | Location / Flow | Owner |
|---|---|---|---|
| `DISCORD_TOKEN` | Critical — full impersonation of the bot across all guilds | `.env` -> startup config loader -> Discord `Client` | Bot Owner |
| `GOD_IDS` Privilege List | High — bypasses prefix requirement & gates privileged controls | `.env` -> validated `Set<string>` -> prefix dispatcher & authz guard | Bot Owner |
| Guild Message & VC Telemetry (`musafir.sqlite`) | Medium — per-guild message & voice durations (`vc_ms`, `mute_ms`, `deaf_ms`, `afk_ms`, `stream_ms`, `video_ms`, `day_ist`); cross-guild leakage breaks tenant privacy | `messageCreate` / `voiceStateUpdate` -> `statsStore` / `vcStore` -> `m` / `vc` / `lb` commands & pagination buttons | Runtime / Bot Ops |
| Channel Permission Overwrites (`lock`/`unlock`) | High — unauthorized channel locks/unlocks disrupt community communication or open restricted channels | `messageCreate` -> `dispatcher` -> `channelLock` -> Discord `permissionOverwrites.edit` | Guild Admins / Bot Ops |
| Bot Availability & Gateway Quota | Medium/High — command spam, button floods, or SQLite lock contention degrade responsiveness | `messageCreate` / `interactionCreate` / `voiceStateUpdate` -> rate limiter -> DB / REST reply | Runtime / Bot Ops |
| Error / Runtime Telemetry | Medium — stack traces or unredacted errors could leak paths or secrets | Command runner -> structured JSON logger -> gitignored `logs/bot.log` | Runtime / Bot Ops |

## 2. Actors × Authority Matrix

| Actor | Trust Basis | Allowed Authority | Explicitly Denied |
|---|---|---|---|
| **God User (`GOD_IDS`)** | Server-side `message.author.id` in validated `GOD_IDS` set (non-bot, non-webhook) | Trigger prefix commands both with `,` and without `,` (`ping`, `m`, `vc`, `lb`, `lock`, `unlock`); bypass channel/member perms safely inside guild; subject to safety & rate guards | Spoofing via webhooks/bots; cross-guild DB/channel access; locking non-overwritable DM/threads; modifying other users' pagination controls |
| **Guild Moderator (`ManageChannels`)** | Non-bot, non-webhook `message.member` holding guild & channel `ManageChannels` permission | Invoke `,lock` and `,unlock` on guild channels they can manage (plus member commands) | Prefixless bypass; locking channels where they lack channel-level `ManageChannels`; locking channels in other guilds |
| **Regular Discord Member** | Non-bot, non-webhook `message.author` outside `GOD_IDS` | Invoke public `,`-prefixed commands (`,ping`, `,m`, `,vc`, `,lb m`, `,lb dm`, `,lb vc`, `,lb dvc`); interact with own pagination buttons | Prefixless command bypass; `,lock`/`,unlock`; cross-guild stats queries; hijacking another user's pagination buttons |
| **Bots / Webhooks / System Messages** | `author.bot === true` or `webhookId !== null` or `system === true` | None (ignored before parsing, message counting, and VC tracking) | All command execution, prefixless triggers, message counts, and VC duration accrual |

## 3. Data Flows & Trust Boundaries

1. **Startup Config Boundary (`.env` / `process.env` -> `src/config/env.js`)**
   - Reads `DISCORD_TOKEN`, `GOD_IDS`, `DB_PATH`, `LOG_FILE`, `LOG_LEVEL`; enforces workspace root containment on paths, freezes immutable config (`Object.freeze`), and never echoes secrets.
2. **Discord Gateway Untrusted Input Boundary (`messageCreate` -> counter + `src/core/parser.js` -> `src/core/dispatcher.js`)**
   - Drops bots, webhooks, system messages, DMs (for guild-only stats/leaderboard/moderation commands), oversized payloads (`> 2000` chars), and malformed tokens; resolves commands via `Map`.
3. **Interactive Component Boundary (`interactionCreate` -> `src/interactions/paginationHandler.js`)**
   - Parses `customId` strictly with anchored regex (`lb-(m|dm|vc|dvc)`), verifies `interaction.guildId` and requester ownership (`interaction.user.id === ownerId`), enforces rate limits, clamps page bounds, and re-queries current guild only.
4. **Voice State & Channel Moderation Boundaries (`voiceStateUpdate` -> `src/db/vcStore.js`, `lock`/`unlock` -> `src/commands/channelLock.js`)**
   - Ignores bots in `voiceStateUpdate`, validates guild/channel overwrites and both actor (`ManageChannels`) & bot (`ManageChannels`, `ManageRoles`) permissions server-side, sets `@everyone` `SendMessages: false` (lock) or `null` inherit (unlock), tracks normal vs `guild.afkChannelId` voice segments cleanly across IST daily & Monday weekly boundaries (`18:30Z`), upgrades schema columns idempotently via `PRAGMA table_info`, and discards stale orphan crash sessions at startup.
5. **SQLite Persistence Boundary (`src/db/database.js`, `src/db/statsStore.js`, `src/db/vcStore.js`)**
   - Opens local SQLite DB via built-in `node:sqlite` with `WAL`, `busy_timeout=5000`, `foreign_keys=ON`, `STRICT` tables, parameterized prepared statements only, and strict `guild_id` scoping on every query.
6. **Discord Output & Observability Boundaries (`src/ui/embedBuilder.js`, `src/utils/logger.js`)**
   - Enforces `allowedMentions: { parse: [], repliedUser: false }`, escapes member display names (`escapeMarkdown`), validates Discord CDN avatar URLs, enforces Rose Purple UI bounds, strips CRLF (CWE-117), scrubs secrets, and keeps terminal output quiet until `ClientReady`.

## 4. Threat Register (STRIDE → Detector Skill & Testable Acceptance Criteria)

| ID | STRIDE | Threat Scenario | Severity | Detector Skill | Acceptance Criterion (Checkable) |
|---|---|---|---|---|---|
| **T-01** | Information Disclosure | `DISCORD_TOKEN` leaked in git history, logs, crash stack trace, or Discord reply | Critical | `secrets-scan`, `secrets-detection`, `data-exposure` | `.env`, `logs/`, & `data/*.sqlite*` excluded by `.gitignore`; `logger` scrubs tokens; verified by unit tests & pre-push scan. |
| **T-02** | Spoofing / Elevation | Webhook, another bot, or non-God user spoofs or triggers prefixless commands or `godOnly` ops | Critical | `auth-review`, `rbac-design` | Parser & counters drop `bot`/`webhookId`/`system`; `GOD_IDS` checked server-side on `author.id`; negative tests fail closed. |
| **T-03** | Tampering / Injection | Command or log injection (`__proto__`, `constructor`, CRLF `\r\n`) corrupts lookup, reason, or logs | High | `injection-flaws`, `code-review-security` | `Map` registry + regex `[a-z0-9_-]{1,32}`; logs & audit reasons strip control chars; unit tests pass. |
| **T-04** | Denial of Service | User spams commands/buttons or floods unique IDs causing REST 429 bans or memory/DB contention | High | `api-security`, `config-hardening`, `sqlite-development` | Sliding-window rate limiter + bounded Map cardinality; SQLite WAL + `busy_timeout=5000` + `BEGIN IMMEDIATE`; pagination capped (`10`/page). |
| **T-05** | Tampering / Info Disclosure | Mentions in leaderboard/stats ping users (`@everyone`/`<@id>`) or errors leak stack/SQL paths | High | `securability-engineering`, `data-exposure` | Replies set `allowedMentions: { parse: [], repliedUser: false }`; caught errors show generic embed + correlation ID only. |
| **T-06** | Repudiation | Command denials, moderation actions, rate-limit drops, and errors cannot be traced | Medium | `observability-and-instrumentation`, `data-exposure` | Structured JSON logs include `timestamp`, `level`, `event`, `correlationId`, `guildId`, `userId`, `outcome` in `logs/bot.log` with secrets redacted. |
| **T-07** | Supply Chain | Vulnerable or tampered npm dependency / unpinned lockfile | High | `dependency-audit`, `sca-audit`, `dependency-vulns` | Built-in `node:sqlite` (zero native DB packages); minimal deps pinned in `package-lock.json`; `npm audit --omit=dev` runs cleanly. |
| **T-08** | Tampering (SQLi) | Untrusted message, channel, or mention arg injects SQL into stats or leaderboard queries | Critical | `injection-flaws`, `sqlite-development` | All queries use prepared `?` bindings + `STRICT` tables; zero string interpolation in SQL; negative tests verify malicious strings rejected safely. |
| **T-09** | Information Disclosure (Tenant Bleed) | Stats, VC telemetry, or leaderboard query exposes counts from another guild or counts DM messages | High | `auth-review`, `multi-tenant-isolation` | Every stats & VC write/read filters `guild_id = ?` strictly; cross-guild isolation & DM exclusion covered by automated tests. |
| **T-10** | Elevation / Tampering | Unauthorized user clicks or forges leaderboard pagination `customId` (`lb-(m|dm|vc|dvc):next:...`) | High | `auth-review`, `flow-security` | Anchored `customId` regex + server-side `interaction.user.id === ownerId` & guild check; page clamped `1..totalPages`; non-owner click receives ephemeral denial. |
| **T-11** | Integrity / Counting Skew | Bot/webhook/replayed message inflates daily IST or total message counts | Medium | `flow-security`, `sqlite-development` | Counter drops bots/webhooks/system/DMs, bounds recent `message.id` dedup set, and computes `Asia/Kolkata` (`UTC+05:30`) day boundary deterministically (`18:30Z` rollover tests pass). |
| **T-12** | Information Disclosure / Integrity | Live `.sqlite` / `.sqlite-wal` / `.sqlite-shm` or `.log` files committed to public GitHub repo | High | `secrets-scan`, `config-hardening` | `.gitignore` explicitly excludes `data/`, `logs/`, `*.log`, `*.sqlite*`, `*.db*`, WAL/SHM artifacts; pre-push verification confirms exclusion. |
| **T-13** | Elevation / Tampering | Regular member without `ManageChannels` runs `,lock`/`,unlock` or targets another guild's channel | High | `auth-review`, `rbac-design` | Dispatcher requires `ManageChannels` for non-God users; handler re-checks target `guildId`, channel `ManageChannels`, and non-thread `permissionOverwrites`; negative tests fail closed. |
| **T-14** | Elevation / Denial | `,unlock` explicitly grants `SendMessages: true` (overriding restricted category/muted setups) or crashes on missing bot permissions (`50013`) | High | `auth-review`, `flow-security` | `lock` sets `{ SendMessages: false }`; `unlock` resets `{ SendMessages: null }` (inherit); bot permission check & sanitized `50013` handler fail cleanly without stack traces. |
| **T-15** | Integrity / Time Skew | Bot accounts, offline crash downtime, mute/deaf transitions, or IST midnight crossover corrupt `vc_ms`/`mute_ms`/`deaf_ms` | Medium | `flow-security`, `sqlite-development` | Bots ignored; mute/deaf/stream/video segments flush accurately on state transitions & live queries; `splitIntervalByIstDay` splits intervals across `18:30Z`; orphan crash sessions discarded on startup. |
| **T-16** | Tampering / Unfair Draw | Weak RNG (`Math.random()`), multi-entry spam, post-expiry entry, or concurrent TOCTOU double-finalization skews giveaway draws | Critical | `flow-security`, `crypto-review`, `sqlite-development` | Draws use `crypto.randomInt`; SQLite `PRIMARY KEY (giveaway_id, user_id)` prevents multi-entry; conditional `UPDATE ... WHERE id = ? AND status = 'active'` prevents TOCTOU double-finalize; late entries fail closed. |
| **T-17** | Elevation / IDOR | Regular member starts/rerolls giveaway, spoofs cross-guild reply reference on `greroll`, or pings `@everyone`/`@here` inside giveaway `<prize>` | High | `auth-review`, `flow-security`, `injection-flaws` | `gstart`/`greroll` require `ManageGuild` or `ManageEvents` (or `GOD_IDS`); `greroll` requires in-guild reply target to an `ended` giveaway; `allowedMentions: { parse: [], users: winnerIds, repliedUser: false }` prevents mass/role pings. |
| **T-18** | Denial of Service | Unbounded `<duration>` triggers 32-bit Node `setTimeout` overflow, `<winners>` DoS loop, or ReDoS stalls parsing; bot restart drops active giveaway | Medium | `securability-engineering`, `availability` | Duration parsed in linear $O(n)$ bounded `[1s, 30d]`; winners clamped `[1, 50]`; prize capped `256` chars; SQLite-backed scheduler resumes active giveaways on restart without 32-bit timer overflow. |
| **T-19** | Elevation / Replay | Unauthorized user clicks `Yes`/`No` on `start`/`end` confirmation, stale mod clicks after demotion, or replay creates duplicate active lotteries | High | `auth-review`, `flow-security` | Pending confirmation (`confirmId`) verifies `actorId === user.id`, `guildId`, live `ManageGuild`/`ManageEvents`/`GOD_IDS`, and single-use consumption; SQLite partial unique index `WHERE status = 'active'` enforces `<= 1` active lottery per guild. |
| **T-20** | Tampering / Info Exposure | Double-claim race condition (`TOCTOU`), public ticket leak, unauthorized thread member invites, or phantom registration when DM & thread both fail | High | `flow-security`, `data-exposure`, `sqlite-development` | Sequential ticket allocated inside `BEGIN IMMEDIATE` with `PK(lottery_id, user_id)`; private fallback threads set `PrivateThread` + `invitable: false` under lottery channel and add only target user; failed DM+thread rolls back ticket row & omits `✅` reaction. |
| **T-21** | Tampering / Unfair Draw | Weak RNG, duplicate user winning multiple positions, overwriting drawn position without `reroll`, or rerolling undrawn position | Critical | `flow-security`, `crypto-review`, `sqlite-development` | Draws use `crypto.randomInt`; `PK(lottery_id, position)` + `UNIQUE(lottery_id, user_id)` enforce 1 win per user & position; `draw` rejects already-drawn positions; `reroll` rejects undrawn positions & excludes current winners. |
| **T-22** | Elevation / Amplification (F9) | Regular user alters lottery VC (`vc set`) or triggers mass reminder DMs (`reminder`), or confirmation replay floods members with 429 bans | High | `flow-security`, `auth-review`, `api-security` | `vc set` & `reminder` require `ManageGuild`/`ManageEvents`/`GOD_IDS`; `vc set` restricts to guild voice/stage channels; `draw`/`reroll` & `reminder` fail closed unless VC/stage channel set; `reminder` requires single-use confirm + deduplicated paced DM batch (`<= 500` recipients). |
| **T-23** | Traversal / SVG Injection / SSRF | Crafted blueprint ID/JSON traverses filesystem (`../`), injects SVG `<script>`/`<!ENTITY>` or CSS into Sharp/librsvg, fetches non-Discord avatar URLs, or feeds decompression bombs | Critical | `injection-flaws`, `api-security`, `config-hardening` | `blueprintId` regex + `realpath` containment within `assets/ticket-blueprints/`; XML-escaped dynamic fields & allowlisted hex/font styles; avatar fetch limited to HTTPS `cdn.discordapp.com` (`<= 4MB`, no redirects, `5s` timeout); Sharp `limitInputPixels` bounded. |
| **T-24** | Tampering / Corruption | Event falls back silently to wrong blueprint, overwrites `background.png`, stretches aspect ratio, or assigns new ticket number on regeneration | High | `flow-security`, `data-exposure`, `sqlite-development` | Strict per-lottery `blueprint_id` check (fails closed on missing/invalid blueprint without silent cross-blueprint fallback); `background.png` read-only & never resized; SQLite `BEGIN IMMEDIATE` preserves `ticket_number` & `claimed_at_ms`. |

## 5. Pre-Seeded Actor × Surface Coverage Matrix (Audit Contract)

| Surface ↓ · Actor → | Bot / Webhook | Regular Member | Guild Moderator | God User (`GOD_IDS`) | Bot Runtime |
|---|---|---|---|---|---|
| `.env` / Startup Config | N/A | N/A | N/A | N/A | ⬜ |
| Prefix Parser & Bypass (`messageCreate`) | ⬜ | ⬜ | ⬜ | ⬜ | N/A |
| Message & VC Counters + IST Windowing | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ |
| SQLite Stores (`statsStore`, `vcStore`, `giveawayStore`, `lotteryStore`) | N/A | ⬜ | ⬜ | ⬜ | ⬜ |
| `lock` & `unlock` Channel Moderation | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ |
| `gstart`, `greroll` & Giveaway Reactions (`🎁`) | 🟢 Dropped (`src/events/giveawayReactionHandler.js`) | 🟢 Commands denied (`ManageGuild`/`ManageEvents`); `🎁` reaction adds/removes entry once per active GW | 🟢 Authorized to `gstart`/`greroll` (`src/commands/giveaway.js`) | 🟢 Authorized inside guild (`GOD_IDS`) | 🟢 CSPRNG `crypto.randomInt` draws (`src/db/giveawayStore.js`), atomic `status='active'` finalize & un-react guard, $O(n)$ duration `[1s, 30d]`, `Partials.Reaction`/`Message` support (`src/bot.js`), winner-only `allowedMentions` |
| Lottery (`start`/`end`/`claim`/`vc set`/`reminder`/`draw`/`reroll`/`list`) | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ |
| `m`, `vc` & `lb m`/`dm`/`vc`/`dvc` | N/A | ⬜ | ⬜ | ⬜ | ⬜ |
| Pagination Buttons (`interactionCreate`) | N/A | ⬜ | ⬜ | ⬜ | ⬜ |
| Rate Limiter & Error Handling | N/A | ⬜ | ⬜ | ⬜ | ⬜ |
| Structured Logs & Quiet Terminal | N/A | N/A | N/A | N/A | ⬜ |
