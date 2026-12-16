# Threat Model — Musafir Event Manager Bot

**Baseline ASVS Level:** Level 2 (authenticated Discord community server/guild operations, privileged `GOD_IDS` controls, SQLite message telemetry, event/giveaway readiness)  
**Scope:** Core bot runtime, configuration loader (`DISCORD_TOKEN`, `GOD_IDS`, prefix `,`), SQLite stats store (`node:sqlite`), IST daily windowing (`Asia/Kolkata`), Discord Gateway message prefix parser, interactive pagination buttons, Rose Purple UI builders, structured logger, rate limiting, and commands (`ping`, `m`, `lb m`, `lb dm`).

---

## 1. Assets & Security Objectives

| Asset | Sensitivity / Impact if Compromised | Location / Flow | Owner |
|---|---|---|---|
| `DISCORD_TOKEN` | Critical — full impersonation of the bot across all guilds | `.env` -> startup config loader -> Discord `Client` | Bot Owner |
| `GOD_IDS` Privilege List | High — bypasses prefix requirement & gates future God-tier commands | `.env` -> validated `Set<string>` -> prefix dispatcher & authz guard | Bot Owner |
| Guild Message Telemetry (`musafir.sqlite`) | Medium — per-guild message counts (`guild_id`, `user_id`, `day_ist`); cross-guild leakage breaks tenant privacy | `messageCreate` -> `statsStore` -> `m` / `lb` commands & pagination buttons | Runtime / Bot Ops |
| Bot Availability & Gateway Quota | Medium/High — command spam, button floods, or SQLite lock contention degrade responsiveness | `messageCreate` / `interactionCreate` -> rate limiter -> DB / REST reply | Runtime / Bot Ops |
| Error / Runtime Telemetry | Medium — stack traces or unredacted errors could leak paths or secrets | Command runner -> structured JSON logger -> stderr/stdout | Runtime / Bot Ops |

## 2. Actors × Authority Matrix

| Actor | Trust Basis | Allowed Authority | Explicitly Denied |
|---|---|---|---|
| **God User (`GOD_IDS`)** | Server-side `message.author.id` in validated `GOD_IDS` set (non-bot, non-webhook) | Trigger prefix commands both with `,` and without `,` (`ping`, `m`, `m <user>`, `lb m`, `lb dm`); subject to safety & rate guards | Spoofing via webhooks/bots; cross-guild DB access; modifying other users' pagination controls unless authorized |
| **Regular Discord Member** | Non-bot, non-webhook `message.author` outside `GOD_IDS` | Invoke public `,`-prefixed commands (`,ping`, `,m`, `,m <user>`, `,lb m`, `,lb dm`); interact with own pagination buttons | Prefixless command bypass; `godOnly` / admin commands; cross-guild stats queries; hijacking another user's pagination buttons |
| **Bots / Webhooks / System Messages** | `author.bot === true` or `webhookId !== null` or `system === true` | None (ignored before parsing & message counting) | All command execution, prefixless triggers, and message count increments |

## 3. Data Flows & Trust Boundaries

1. **Startup Config Boundary (`.env` / `process.env` -> `src/config/env.js`)**
   - Reads `DISCORD_TOKEN`, `GOD_IDS`, `DB_PATH` (optional validated path under project/data), `LOG_LEVEL`; freezes immutable config (`Object.freeze`) and never echoes secrets.
2. **Discord Gateway Untrusted Input Boundary (`messageCreate` -> counter + `src/core/parser.js` -> `src/core/dispatcher.js`)**
   - Drops bots, webhooks, system messages, DMs (for guild-only stats/leaderboard commands), oversized payloads (`> 2000` chars), and malformed tokens; resolves commands via `Map`.
3. **Interactive Component Boundary (`interactionCreate` -> `src/interactions/paginationHandler.js`)**
   - Parses `customId` strictly with anchored regex, verifies `interaction.guildId` and requester ownership (`interaction.user.id === ownerId`), enforces rate limits, clamps page bounds, and re-queries current guild only.
4. **SQLite Persistence Boundary (`src/db/database.js` & `src/db/statsStore.js`)**
   - Opens local SQLite DB via built-in `node:sqlite` with `WAL`, `busy_timeout=5000`, `foreign_keys=ON`, `STRICT` tables, parameterized prepared statements only, and strict `guild_id` scoping on every query.
5. **Discord Output & Observability Boundaries (`src/ui/embedBuilder.js`, `src/utils/logger.js`)**
   - Enforces `allowedMentions: { parse: [], repliedUser: false }`, Rose Purple UI bounds, CRLF stripping (CWE-117), and exact/regex secret scrubbing.

## 4. Threat Register (STRIDE → Detector Skill & Testable Acceptance Criteria)

| ID | STRIDE | Threat Scenario | Severity | Detector Skill | Acceptance Criterion (Checkable) |
|---|---|---|---|---|---|
| **T-01** | Information Disclosure | `DISCORD_TOKEN` leaked in git history, logs, crash stack trace, or Discord reply | Critical | `secrets-scan`, `secrets-detection`, `data-exposure` | `.env` & `data/*.sqlite*` excluded by `.gitignore`; `logger` scrubs tokens; verified by unit tests & pre-push scan. |
| **T-02** | Spoofing / Elevation | Webhook, another bot, or non-God user spoofs or triggers prefixless commands or `godOnly` ops | Critical | `auth-review`, `rbac-design` | Parser & counter drop `bot`/`webhookId`/`system`; `GOD_IDS` checked server-side on `author.id`; negative tests fail closed. |
| **T-03** | Tampering / Injection | Command or log injection (`__proto__`, `constructor`, CRLF `\r\n`) corrupts lookup or logs | High | `injection-flaws`, `code-review-security` | `Map` registry + regex `[a-z0-9_-]{1,32}`; logs strip control chars; unit tests pass. |
| **T-04** | Denial of Service | User spams commands/buttons or floods unique IDs causing REST 429 bans or memory/DB contention | High | `api-security`, `config-hardening`, `sqlite-development` | Sliding-window rate limiter + bounded Map cardinality; SQLite WAL + `busy_timeout=5000` + `BEGIN IMMEDIATE`; pagination capped (`10`/page). |
| **T-05** | Tampering / Info Disclosure | Mentions in leaderboard/stats ping users (`@everyone`/`<@id>`) or errors leak stack/SQL paths | High | `securability-engineering`, `data-exposure` | Replies set `allowedMentions: { parse: [], repliedUser: false }`; caught errors show generic embed + correlation ID only. |
| **T-06** | Repudiation | Command denials, rate-limit drops, and errors cannot be traced | Medium | `observability-and-instrumentation`, `data-exposure` | Structured JSON logs include `timestamp`, `level`, `event`, `correlationId`, `guildId`, `userId`, `outcome` with secrets redacted. |
| **T-07** | Supply Chain | Vulnerable or tampered npm dependency / unpinned lockfile | High | `dependency-audit`, `sca-audit`, `dependency-vulns` | Built-in `node:sqlite` (zero native DB packages); minimal deps pinned in `package-lock.json`; `npm audit` & `osv_scan.py` run cleanly. |
| **T-08** | Tampering (SQLi) | Untrusted message or mention arg injects SQL into stats or leaderboard queries | Critical | `injection-flaws`, `sqlite-development` | All queries use prepared `?` bindings + `STRICT` tables; zero string interpolation in SQL; negative tests verify malicious strings rejected safely. |
| **T-09** | Information Disclosure (Tenant Bleed) | Stats or leaderboard query exposes counts from another guild or counts DM messages | High | `auth-review`, `multi-tenant-isolation` | Every stats write & read filters `guild_id = ?` strictly; cross-guild isolation & DM exclusion covered by automated tests. |
| **T-10** | Elevation / Tampering | Unauthorized user clicks or forges leaderboard pagination `customId` (`lb:m:next:...`) | High | `auth-review`, `flow-security` | Anchored `customId` regex + server-side `interaction.user.id === ownerId` & guild check; page clamped `1..totalPages`; non-owner click receives ephemeral denial. |
| **T-11** | Integrity / Counting Skew | Bot/webhook/replayed message inflates daily IST or total message counts | Medium | `flow-security`, `sqlite-development` | Counter drops bots/webhooks/system/DMs, bounds recent `message.id` dedup set, and computes `Asia/Kolkata` (`UTC+05:30`) day boundary deterministically (`18:30Z` rollover tests pass). |
| **T-12** | Information Disclosure / Integrity | Live `.sqlite` / `.sqlite-wal` / `.sqlite-shm` files committed to public GitHub repo | High | `secrets-scan`, `config-hardening` | `.gitignore` explicitly excludes `data/`, `*.sqlite*`, `*.db*`, WAL/SHM artifacts; pre-push verification confirms exclusion. |

## 5. Pre-Seeded Actor × Surface Coverage Matrix (Audit Contract)

| Surface ↓ · Actor → | Bot / Webhook | Regular Member | God User (`GOD_IDS`) | Bot Runtime |
|---|---|---|---|---|
| `.env` / Startup Config | N/A | N/A | N/A | ⬜ |
| Prefix Parser & Bypass (`messageCreate`) | ⬜ | ⬜ | ⬜ | N/A |
| Message Counter & IST Windowing | ⬜ | ⬜ | ⬜ | ⬜ |
| SQLite Stats Store (`node:sqlite`) | N/A | ⬜ | ⬜ | ⬜ |
| `m` / `m <user>` & `lb m` / `lb dm` | N/A | ⬜ | ⬜ | ⬜ |
| Pagination Buttons (`interactionCreate`) | N/A | ⬜ | ⬜ | ⬜ |
| Rate Limiter & Error Handling | N/A | ⬜ | ⬜ | ⬜ |
| Structured Logs & Telemetry | N/A | N/A | N/A | ⬜ |
