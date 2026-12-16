# Security Audit — Musafir Event Manager

**Date:** 2026-12-16  
**Scope:** Working tree (`src/`, `tests/`, `package.json`, `package-lock.json`, `.gitignore`, `.env.example`, `AGENTS.md`, `THREAT-MODEL.md`)  
**Standards Applied:** OWASP Top 10 (2021), OWASP ASVS v5.0 Level 2, FIASSE v1.0.4 / SSEM, Node.js & Discord.js Security Domains (`AGENTS.md`)

---

## Executive Summary

Assessed the Event Management Bot runtime, prefix dispatcher, `GOD_IDS` bypass controls, `node:sqlite` message telemetry store, IST daily rollover logic, `m` / `lb m` / `lb dm` commands, interactive pagination button handler, Rose Purple UI builder, structured JSON logger, and rate limiter. All verified trust boundaries (`.env` and `data/*.sqlite*` isolation, secret redaction, prepared SQL statements with strict `guild_id` scoping, button `customId` actor binding, anti-CRLF logging, safe mentions, and bounded rate limiters) passed unit and negative security tests. No unaddressed Critical or High findings were identified in current workspace code.

---

## Verification Evidence Summary

| Check | Command / Tool | Result | Notes / Limitations |
|---|---|---|---|
| Automated Unit & Security Tests | `npm test` (`node --test tests/*.test.js`) | **PASS** (`27/27`) | Covers `.env` & `DB_PATH`/`LOG_FILE` traversal defense (`CWE-22`), token redaction, `GOD_IDS` bypass, bot/webhook exclusion, SQLite WAL/`STRICT` store, cross-guild isolation, IST midnight rollover, `m` / `lb m` / `lb dm`, button authz & close, rate limiting, file logging, activation banner, and shutdown shard-log suppression |
| Dependency Audit | `npm audit --omit=dev` | **PASS** (`0` vulns) | Verified against committed `package-lock.json`; SQLite uses built-in `node:sqlite` |
| Static SAST & Secret Pattern Sweep | PowerShell `Select-String` across `src/`, `tests/`, `docs/`, `scripts/` | **PASS** (`0` unexpected hits) | `1` expected `process.stdout.write(formatActivationBanner(info))` in `src/index.js:30`; `3` token-shape hits matched only `FAKE_TOKEN` test fixtures in `tests/`; external binaries (`semgrep`, `gitleaks`, `trufflehog`, `trivy`, `osv-scanner`) not installed on PATH |
| Quiet Terminal Live Smoke Check | Spawned `node src/index.js` against Discord Gateway | **PASS** | `stdout` printed only the 2-line activation banner (`Bot Activated: MUSAFIR ᵀᴹ#7921` / `Servers: 1 \| Prefix: , \| Commands: ping, m, lb \| God IDs: 2`), `stderr` empty, structured `bot_ready` written only to `logs/bot.log` (temporary smoke `logs/` cleaned after verification) |
| Secret, DB & Log Exclusion Gate | `git ls-files`, `git check-ignore -v` | **PASS** | `.env`, `data/`, `*.sqlite*`, `logs/`, `*.log`, and `node_modules/` strictly excluded by `.gitignore` before push to public `origin/main` |

---

## Coverage Matrix (Actor × Surface from `THREAT-MODEL.md`)

| Surface ↓ · Actor → | Bot / Webhook | Regular Member | God User (`GOD_IDS`) | Bot Runtime |
|---|---|---|---|---|
| `.env` / Startup Config | N/A | N/A | N/A | 🟢 Validated regex/Snowflakes & `DB_PATH`/`LOG_FILE` root containment (`src/config/env.js:13-93`), redacted startup failure (`src/index.js:12,68`), `.env` gitignored |
| Prefix Parser & Bypass (`messageCreate`) | 🟢 Dropped (`src/core/parser.js:23`) | 🟢 Requires `,` (`src/core/parser.js:34-48`) | 🟢 Allows `,` & registered bypass (`src/core/parser.js:34-64`) | N/A |
| Message Counter & IST Windowing | 🟢 Dropped (`src/bot.js:7-16`) | 🟢 Counted in-guild (`src/bot.js:68-83`) | 🟢 Counted in-guild (`src/bot.js:68-83`) | 🟢 Replay dedup (`src/db/statsStore.js:90-100`), UTC+05:30 rollover (`src/utils/istTime.js:1-62`) |
| SQLite Stats Store (`node:sqlite`) | N/A | 🟢 Prepared `?` + `guild_id` scope (`src/db/statsStore.js:30-192`) | 🟢 Same guild isolation | 🟢 WAL, `busy_timeout=5000`, `STRICT` tables, `BEGIN IMMEDIATE` (`src/db/database.js:44-60`) |
| `m` / `m <user>` & `lb m` / `lb dm` | N/A | 🟢 Guild-only + mention/ID verified (`src/commands/m.js:13-53`, `src/commands/lb.js:13-47`) | 🟢 Same guild & mention safety | 🟢 Safe `allowedMentions` (`src/ui/embedBuilder.js:77-86`) |
| Pagination Buttons (`interactionCreate`) | N/A | 🟢 `customId` regex + `ownerId` match (`src/interactions/paginationHandler.js:5,32-68`) | 🟢 Same actor ownership & throttle | 🟢 Re-queries guild page clamped `1..totalPages` (`src/interactions/paginationHandler.js:75-97`) |
| Rate Limiter & Error Handling | N/A | 🟢 Sliding-window + per-cmd cooldown (`src/core/dispatcher.js:107-131`) | 🟢 Subject to anti-flood limits (`src/utils/rateLimiter.js:34-60`) | 🟢 Bounded `maxEntries` eviction (`src/utils/rateLimiter.js:39-45`), opaque errors (`src/core/dispatcher.js:150-169`) |
| Structured Logs & Terminal Output | N/A | N/A | N/A | 🟢 CRLF stripped + secrets scrubbed (`src/utils/logger.js:19-28`), silent JSON audit sink in gitignored `logs/bot.log` (`src/utils/logger.js:95-132`, `src/index.js:17-52`), terminal shows sanitized banner only on `ClientReady` (`src/bot.js:42-66,97-110`) |

---

## Remaining Risks & Recommendations

1. **Public GitHub Repository Visibility (`ZeeshuCollege/MUSAFIR-MANAGER`):** Repo is currently public. `.env`, `data/`, `logs/`, and `*.sqlite*` are excluded via `.gitignore`, but keep monitoring future commits cleanly and consider switching visibility to Private on GitHub.
2. **External Binary Scanners Not Installed:** `gitleaks`, `trufflehog`, `semgrep`, `trivy`, and `osv-scanner` are absent on local PATH; current scans rely on `npm audit`, PowerShell pattern sweeps, and manual/negative tests.
3. **Live Button & Multi-User Runtime Verification:** Gateway `ClientReady` handshake succeeded as `MUSAFIR ᵀᴹ#7921` across `1` server; append-only `logs/bot.log` should have log rotation configured before heavy long-running production load.
4. **Upcoming Feature Gates:** Before adding giveaways, competitions, moderation, or role rewards, update `THREAT-MODEL.md` and implement CSPRNG draws (`crypto.randomInt`), conditional atomic DB state transitions against TOCTOU/double-claim, guild/role-hierarchy authz checks, and per-guild DM/channel fan-out caps.
