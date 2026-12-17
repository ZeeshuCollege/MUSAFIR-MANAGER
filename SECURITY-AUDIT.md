# Security Audit — Musafir Event Manager

**Date:** 2026-12-16  
**Scope:** Working tree (`src/`, `tests/`, `assets/lottery-ticket-trial.png`, `package.json`, `package-lock.json`, `.gitignore`, `.env.example`, `AGENTS.md`, `THREAT-MODEL.md`)  
**Standards Applied:** OWASP Top 10 (2021), OWASP ASVS v5.0 Level 2, FIASSE v1.0.4 / SSEM, Node.js & Discord.js Security Domains (`AGENTS.md`)

---

## Executive Summary

Assessed the Event Management Bot runtime, prefix dispatcher, `GOD_IDS`, `ManageChannels`, and `ManageGuild`/`ManageEvents` authorization controls, `lock`/`unlock` channel moderation, `gstart`/`greroll` reaction-based giveaway engine (`🎁`) with CSPRNG draws (`crypto.randomInt`) and persistent scheduler, `start`/`end`/`claim`/`vc set`/`reminder`/`draw`/`reroll`/`list` lottery engine with confirmation prompts, DM + `PrivateThread` (`invitable: false`) plain-text ticket + trial PNG attachment (`assets/lottery-ticket-trial.png`), mandatory Voice/Stage channel enforcement before `draw`/`reroll`, paced DM reminder broadcast (`reminder`) with confirmation + recipient cap, `node:sqlite` message/voice/giveaway/lottery stores, IST daily/weekly rollover logic, `m` / `vc` / `lb` commands, interactive pagination & confirmation buttons, Rose Purple UI builder, structured file logger, and rate limiter. All verified trust boundaries passed unit and negative security tests. No unaddressed Critical or High findings were identified in current workspace code.

---

## Verification Evidence Summary

| Check | Command / Tool | Result | Notes / Limitations |
|---|---|---|---|
| Automated Unit & Security Tests | `npm test` (`node --test tests/*.test.js`) | **PASS** (`45/45`) | Covers `.env` & `DB_PATH`/`LOG_FILE` traversal (`CWE-22`), token redaction, `GOD_IDS`/`ManageChannels`/`ManageGuild`/`ManageEvents` authz, `lock`/`unlock`, `gstart`/`greroll` (`🎁` reactions, `crypto.randomInt` CSPRNG, TOCTOU guards), lottery (`start` resets required VC channel cleanly; `end`/`reminder` confirm replay & single-active constraint, `claim` DM/PrivateThread plain-text + blueprint/trial PNG & rollback, `vc set` Voice/Stage validation + blocking `reminder`/`draw`/`reroll` until VC is set, `blueprint` list/validate/preview/set/reissue + Sharp/SVG injection & traversal defenses), VC & message telemetry, IST rollovers & `formatIstDateTime`, legacy migration, and quiet shutdown |
| Dependency Audit | `npm audit --omit=dev` | **PASS** (`0` vulns) | Verified against committed `package-lock.json` including `sharp`; SQLite uses built-in `node:sqlite` |
| Static SAST & Secret Pattern Sweep | PowerShell `Select-String` across `src/` & `tests/` | **PASS** (`0` unexpected hits) | `1` expected `process.stdout.write(formatActivationBanner(info))` in `src/index.js:39` and expected XSS test fixture in `tests/ticketBlueprint.test.js:275`; external binaries (`semgrep`, `gitleaks`, `trufflehog`, `trivy`, `osv-scanner`) not installed on PATH |
| Quiet Terminal Live Smoke Check | Spawned `node src/index.js` against local DB & Discord Gateway | **PASS** | `data/musafir.sqlite` created/migrated cleanly (`guild_lotteries.vc_channel_id`, `blueprint_id`, `guild_lottery_settings`); `stdout` printed only the 2-line activation banner (`Bot Activated: MUSAFIR ᵀᴹ#7921` / `Servers: 2 \| Prefix: , \| Commands: ping, m, vc, lb, lock, unlock, gstart, greroll, start, end, claim, draw, reroll, list, reminder, blueprint \| God IDs: 2`), `stderr` empty, `bot_ready` written only to `logs/bot.log` (temporary smoke `logs/` cleaned afterward) |
| Secret, DB & Log Exclusion Gate | `git ls-files`, `git check-ignore -v`, cached diff regex check | **PASS** | `.env`, `data/`, `*.sqlite*`, `logs/`, `*.log`, and `node_modules/` strictly excluded by `.gitignore` before push to public `origin/main` |

---

## Coverage Matrix (Actor × Surface from `THREAT-MODEL.md`)

| Surface ↓ · Actor → | Bot / Webhook | Regular Member | Guild Moderator | God User (`GOD_IDS`) | Bot Runtime |
|---|---|---|---|---|---|
| `.env` / Startup Config | N/A | N/A | N/A | N/A | 🟢 Validated regex/Snowflakes & `DB_PATH`/`LOG_FILE` root containment (`src/config/env.js:13-93`), redacted startup failure (`src/index.js:12,68`), `.env` gitignored |
| Prefix Parser & Bypass (`messageCreate`) | 🟢 Dropped (`src/core/parser.js:23`) | 🟢 Requires `,` (`src/core/parser.js:34-48`) | 🟢 Requires `,` (`src/core/parser.js:34-48`) | 🟢 Allows `,` & registered bypass (`src/core/parser.js:34-64`) | N/A |
| Message & VC Counters + IST Windowing | 🟢 Bots dropped (`src/bot.js:7-16`, `src/db/vcStore.js:272-277`) | 🟢 Counted in-guild (`src/bot.js`, `src/db/vcStore.js`) | 🟢 Counted in-guild | 🟢 Counted in-guild | 🟢 Message dedup (`src/db/statsStore.js:90-100`), IST rollover & midnight split (`src/utils/istTime.js:1-62`, `src/db/vcStore.js:12-35`), crash orphan discard (`src/db/vcStore.js:330-355`) |
| SQLite Stores (`statsStore`, `vcStore`, `giveawayStore`, `lotteryStore`) | N/A | 🟢 Prepared `?` + `guild_id` scope (`src/db/*.js`) | 🟢 Same guild isolation | 🟢 Same guild isolation | 🟢 WAL, `busy_timeout=5000`, `STRICT` tables, FK cascade, `BEGIN IMMEDIATE`, partial unique index (`src/db/database.js`) |
| `lock` & `unlock` Channel Moderation | 🟢 Dropped | 🟢 Denied (`src/core/dispatcher.js:54-76`, `src/commands/channelLock.js:84-100`) | 🟢 Requires guild+channel `ManageChannels` (`src/commands/channelLock.js:84-101`) | 🟢 Authorized inside guild (`src/commands/channelLock.js:84`) | 🟢 Rejects threads & foreign channels (`src/commands/channelLock.js:68-81`), checks bot `ManageChannels`+`ManageRoles` (`103-120`), sets `SendMessages: false`/`null` (`148-154`), sanitized reason (`142-145`) |
| `gstart`, `greroll` & Giveaway Reactions (`🎁`) | 🟢 Dropped (`src/events/giveawayReactionHandler.js`) | 🟢 Commands denied (`ManageGuild`/`ManageEvents`); `🎁` reaction adds/removes entry once per active in-guild GW (`src/db/giveawayStore.js`) | 🟢 Authorized to `gstart`/`greroll` (`src/commands/giveaway.js`) | 🟢 Authorized inside guild (`GOD_IDS`) | 🟢 CSPRNG `crypto.randomInt` draws (`src/db/giveawayStore.js`), atomic `status='active'` finalize & un-react guard, $O(n)$ bounded duration `[1s, 30d]` (`src/utils/duration.js`), `Partials.Reaction`/`Message` (`src/bot.js`), CDN banner validation (`src/utils/validation.js`), winner-only `allowedMentions` + `Giveaway Link` (`src/ui/giveawayView.js`) |
| Lottery (`start`/`end`/`claim`/`vc set`/`reminder`/`draw`/`reroll`/`list`) | 🟢 Dropped | 🟢 `claim` DM or `PrivateThread` (`invitable: false`) plain-text + blueprint/trial PNG + `list` (`src/commands/lottery.js`, `src/ui/lotteryView.js`) | 🟢 `start`/`end`/`reminder` confirm + `vc set`/`draw`/`reroll` (`ManageGuild`/`ManageEvents`) | 🟢 Authorized inside guild (`GOD_IDS`) | 🟢 Actor/perm/TTL-bound confirm buttons (`src/interactions/lotteryConfirmHandler.js`), sequential tickets + rollback on delivery failure (`src/db/lotteryStore.js`), CSPRNG draws + `start` clears prior VC + `vc_not_set` fail-closed guard on `reminder`/`draw`/`reroll` + `UNIQUE(lottery_id, user_id)` + VC/Stage check + capped paced reminder DMs |
| Manual Ticket Blueprints (`blueprint` & Sharp Renderer) | N/A | 🟢 Denied (`ManageGuild`/`ManageEvents`) | 🟢 `list`/`validate`/`preview`/`set`/`reissue` (`src/commands/blueprint.js`) | 🟢 Authorized inside guild (`GOD_IDS`) | 🟢 `realpath` containment in `assets/ticket-blueprints/` (`src/services/ticketBlueprintRegistry.js`), XML escaping + color/font allowlists, CDN-only avatar fetch (`redirect: 'error'`, `<= 4MB`), non-destructive Sharp compositing + fail-closed missing-blueprint guard (`src/services/ticketRenderer.js`, `src/services/ticketDelivery.js`) |
| `m`, `vc` (`vc`/`vc <user>`/`vc set`) & `lb m`/`dm`/`vc`/`dvc` | N/A | 🟢 Guild-only + mention/ID verified (`src/utils/userResolver.js`, `src/commands/vc.js`, `src/commands/lb.js`) | 🟢 Same controls + Voice/Stage type validation on `vc set` | 🟢 Same controls | 🟢 Live VC flush on query (`src/db/vcStore.js`), safe `allowedMentions` (`src/ui/embedBuilder.js`) |
| Pagination Buttons (`interactionCreate`) | N/A | 🟢 `customId` `lb-(m\|dm\|vc\|dvc)` + `ownerId` match (`src/interactions/paginationHandler.js:5,32-68`) | 🟢 Same actor ownership | 🟢 Same actor ownership | 🟢 Re-queries guild page clamped `1..totalPages` (`src/interactions/paginationHandler.js:75-97`) |
| Rate Limiter & Error Handling | N/A | 🟢 Sliding-window + per-cmd cooldown (`src/core/dispatcher.js:107-131`) | 🟢 Subject to anti-flood limits | 🟢 Subject to anti-flood limits (`src/utils/rateLimiter.js:34-60`) | 🟢 Bounded `maxEntries` eviction (`src/utils/rateLimiter.js:39-45`), opaque errors (`src/core/dispatcher.js:150-169`, `src/commands/channelLock.js:168-188`) |
| Structured Logs & Quiet Terminal | N/A | N/A | N/A | N/A | 🟢 CRLF stripped + secrets scrubbed (`src/utils/logger.js:19-28`), silent JSON audit sink in gitignored `logs/bot.log` (`src/utils/logger.js:95-132`, `src/index.js:17-58`), banner only on `ClientReady` (`src/bot.js:47-66,97-110`) |

---

## Remaining Risks & Recommendations

1. **Public GitHub Repository Visibility (`ZeeshuCollege/MUSAFIR-MANAGER`):** Repo is currently public. `.env`, `data/`, `logs/`, and `*.sqlite*` are excluded via `.gitignore`, but keep monitoring future commits cleanly and consider switching visibility to Private on GitHub.
2. **External Binary Scanners Not Installed:** `gitleaks`, `trufflehog`, `semgrep`, `trivy`, and `osv-scanner` are absent on local PATH; current scans rely on `npm audit`, PowerShell pattern sweeps, and manual/negative tests.
3. **Live Button & Multi-User Runtime Verification:** Gateway `ClientReady` handshake succeeded as `MUSAFIR ᵀᴹ#7921` across `1` server; append-only `logs/bot.log` should have log rotation configured before heavy long-running production load.
4. **Upcoming Feature Gates:** Before adding giveaways, competitions, moderation, or role rewards, update `THREAT-MODEL.md` and implement CSPRNG draws (`crypto.randomInt`), conditional atomic DB state transitions against TOCTOU/double-claim, guild/role-hierarchy authz checks, and per-guild DM/channel fan-out caps.
