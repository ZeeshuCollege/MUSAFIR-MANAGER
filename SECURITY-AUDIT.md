# Security Audit — Musafir Event Manager

**Date:** 2026-12-16  
**Scope:** Working tree (`src/`, `tests/`, `package.json`, `package-lock.json`, `.gitignore`, `.env.example`, `AGENTS.md`, `THREAT-MODEL.md`)  
**Standards Applied:** OWASP Top 10 (2021), OWASP ASVS v5.0 Level 2, FIASSE v1.0.4 / SSEM, Node.js & Discord.js Security Domains (`AGENTS.md`)

---

## Executive Summary

Assessed the Event Management Bot runtime, prefix dispatcher, `GOD_IDS` & `ManageChannels` authorization controls, `lock`/`unlock` channel moderation, `node:sqlite` message & voice telemetry stores (including schema migration & AFK tracking), IST daily/weekly rollover logic, `m` / `vc` / `lb m` / `lb dm` / `lb vc` / `lb dvc` commands, interactive pagination button handler, Rose Purple UI builder, structured file logger, and rate limiter. All verified trust boundaries (`.env` / `data/*.sqlite*` / `logs/*.log` isolation, secret redaction, prepared SQL statements with strict `guild_id` scoping, channel-overwrite `SendMessages: null` unlock safety, display-name markdown/CDN escaping, bot/offline-time VC exclusions, button `customId` actor binding, anti-CRLF logging, safe mentions, and bounded rate limiters) passed unit and negative security tests. No unaddressed Critical or High findings were identified in current workspace code.

---

## Verification Evidence Summary

| Check | Command / Tool | Result | Notes / Limitations |
|---|---|---|---|
| Automated Unit & Security Tests | `npm test` (`node --test tests/*.test.js`) | **PASS** (`35/35`) | Covers `.env` & `DB_PATH`/`LOG_FILE` traversal defense (`CWE-22`), token redaction, `GOD_IDS` & `ManageChannels` authz, `lock`/`unlock` overwrite safety & thread/cross-guild rejection, voice state tracking (`unmuted`/`muted`/`deafened`/`afk`), IST midnight & weekly Monday rollover, legacy SQLite migration, bot/crash exclusion, cross-guild isolation, `m`/`vc`/`lb` commands, button authz & close, rate limiting, file logging, activation banner, and shutdown suppression |
| Dependency Audit | `npm audit --omit=dev` | **PASS** (`0` vulns) | Verified against committed `package-lock.json`; SQLite uses built-in `node:sqlite` |
| Static SAST & Secret Pattern Sweep | PowerShell `Select-String` across `src/`, `tests/`, `docs/`, `scripts/` | **PASS** (`0` unexpected hits) | `1` expected `process.stdout.write(formatActivationBanner(info))` in `src/index.js:33`; `3` token-shape hits matched only `FAKE_TOKEN` test fixtures in `tests/`; external binaries (`semgrep`, `gitleaks`, `trufflehog`, `trivy`, `osv-scanner`) not installed on PATH |
| Quiet Terminal Live Smoke Check | Spawned `node src/index.js` against local DB & Discord Gateway | **PASS** | `data/musafir.sqlite` schema upgraded cleanly; `stdout` printed only the 2-line activation banner (`Bot Activated: MUSAFIR ᵀᴹ#7921` / `Servers: 1 \| Prefix: , \| Commands: ping, m, vc, lb, lock, unlock \| God IDs: 2`), `stderr` empty, structured `bot_ready` written only to `logs/bot.log` (temporary smoke `logs/` cleaned after verification) |
| Secret, DB & Log Exclusion Gate | `git ls-files`, `git check-ignore -v` | **PASS** | `.env`, `data/`, `*.sqlite*`, `logs/`, `*.log`, and `node_modules/` strictly excluded by `.gitignore` before push to public `origin/main` |

---

## Coverage Matrix (Actor × Surface from `THREAT-MODEL.md`)

| Surface ↓ · Actor → | Bot / Webhook | Regular Member | Guild Moderator | God User (`GOD_IDS`) | Bot Runtime |
|---|---|---|---|---|---|
| `.env` / Startup Config | N/A | N/A | N/A | N/A | 🟢 Validated regex/Snowflakes & `DB_PATH`/`LOG_FILE` root containment (`src/config/env.js:13-93`), redacted startup failure (`src/index.js:12,68`), `.env` gitignored |
| Prefix Parser & Bypass (`messageCreate`) | 🟢 Dropped (`src/core/parser.js:23`) | 🟢 Requires `,` (`src/core/parser.js:34-48`) | 🟢 Requires `,` (`src/core/parser.js:34-48`) | 🟢 Allows `,` & registered bypass (`src/core/parser.js:34-64`) | N/A |
| Message & VC Counters + IST Windowing | 🟢 Bots dropped (`src/bot.js:7-16`, `src/db/vcStore.js:272-277`) | 🟢 Counted in-guild (`src/bot.js`, `src/db/vcStore.js`) | 🟢 Counted in-guild | 🟢 Counted in-guild | 🟢 Message dedup (`src/db/statsStore.js:90-100`), IST rollover & midnight split (`src/utils/istTime.js:1-62`, `src/db/vcStore.js:12-35`), crash orphan discard (`src/db/vcStore.js:330-355`) |
| SQLite Stores (`statsStore` & `vcStore`) | N/A | 🟢 Prepared `?` + `guild_id` scope (`src/db/statsStore.js`, `src/db/vcStore.js`) | 🟢 Same guild isolation | 🟢 Same guild isolation | 🟢 WAL, `busy_timeout=5000`, `STRICT` tables, `BEGIN IMMEDIATE` (`src/db/database.js:6-109`) |
| `lock` & `unlock` Channel Moderation | 🟢 Dropped | 🟢 Denied (`src/core/dispatcher.js:54-72`, `src/commands/channelLock.js:84-100`) | 🟢 Requires guild+channel `ManageChannels` (`src/commands/channelLock.js:84-101`) | 🟢 Authorized inside guild (`src/commands/channelLock.js:84`) | 🟢 Rejects threads & foreign channels (`src/commands/channelLock.js:68-81`), checks bot `ManageChannels`+`ManageRoles` (`103-120`), sets `SendMessages: false`/`null` (`161-167`), sanitized reason (`156-159`) |
| `m`, `vc` & `lb m`/`dm`/`vc`/`dvc` | N/A | 🟢 Guild-only + mention/ID verified (`src/utils/userResolver.js`, `src/commands/vc.js:29-73`, `src/commands/lb.js`) | 🟢 Same controls | 🟢 Same controls | 🟢 Live VC flush on query (`src/db/vcStore.js`), safe `allowedMentions` (`src/ui/embedBuilder.js`) |
| Pagination Buttons (`interactionCreate`) | N/A | 🟢 `customId` `lb-(m\|dm\|vc\|dvc)` + `ownerId` match (`src/interactions/paginationHandler.js:5,32-68`) | 🟢 Same actor ownership | 🟢 Same actor ownership | 🟢 Re-queries guild page clamped `1..totalPages` (`src/interactions/paginationHandler.js:75-97`) |
| Rate Limiter & Error Handling | N/A | 🟢 Sliding-window + per-cmd cooldown (`src/core/dispatcher.js:107-131`) | 🟢 Subject to anti-flood limits | 🟢 Subject to anti-flood limits (`src/utils/rateLimiter.js:34-60`) | 🟢 Bounded `maxEntries` eviction (`src/utils/rateLimiter.js:39-45`), opaque errors (`src/core/dispatcher.js:150-169`, `src/commands/channelLock.js:168-188`) |
| Structured Logs & Quiet Terminal | N/A | N/A | N/A | N/A | 🟢 CRLF stripped + secrets scrubbed (`src/utils/logger.js:19-28`), silent JSON audit sink in gitignored `logs/bot.log` (`src/utils/logger.js:95-132`, `src/index.js:17-58`), banner only on `ClientReady` (`src/bot.js:47-66,97-110`) |

---

## Remaining Risks & Recommendations

1. **Public GitHub Repository Visibility (`ZeeshuCollege/MUSAFIR-MANAGER`):** Repo is currently public. `.env`, `data/`, `logs/`, and `*.sqlite*` are excluded via `.gitignore`, but keep monitoring future commits cleanly and consider switching visibility to Private on GitHub.
2. **External Binary Scanners Not Installed:** `gitleaks`, `trufflehog`, `semgrep`, `trivy`, and `osv-scanner` are absent on local PATH; current scans rely on `npm audit`, PowerShell pattern sweeps, and manual/negative tests.
3. **Live Button & Multi-User Runtime Verification:** Gateway `ClientReady` handshake succeeded as `MUSAFIR ᵀᴹ#7921` across `1` server; append-only `logs/bot.log` should have log rotation configured before heavy long-running production load.
4. **Upcoming Feature Gates:** Before adding giveaways, competitions, moderation, or role rewards, update `THREAT-MODEL.md` and implement CSPRNG draws (`crypto.randomInt`), conditional atomic DB state transitions against TOCTOU/double-claim, guild/role-hierarchy authz checks, and per-guild DM/channel fan-out caps.
