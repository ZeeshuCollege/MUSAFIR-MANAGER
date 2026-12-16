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
| Automated Unit & Security Tests | `npm test` (`node --test tests/*.test.js`) | **PASS** (`25/25`) | Covers `.env` & `DB_PATH` traversal defense, token redaction, `GOD_IDS` bypass, bot/webhook exclusion, SQLite WAL/`STRICT` store, cross-guild isolation, IST midnight rollover, `m` / `lb m` / `lb dm`, button authz & close, rate limiting, and `createBot` intents |
| Dependency Audit | `npm audit` | **PASS** (`0` vulns across `27` audited packages) | Verified against committed `package-lock.json`; SQLite uses built-in `node:sqlite` |
| Multi-Ecosystem OSV Advisory Scan | `osv_scan.py --no-epss` | **PASS** (`0` vulns across `25` `package@version` pairs) | Offline mode (`--no-epss`); live EPSS scoring skipped |
| Install Lifecycle Script Check | `package-lock.json` (`hasInstallScript`) | **PASS** (`0` packages with install scripts) | Inspected committed lockfile |
| Static SQLi / SAST Pattern Sweep | Python regex sweep across `19` `src/**/*.js` files | **PASS** (`0` vulnerable hits) | `4` literal SQL arithmetic hits in `src/db/statsStore.js:34,41,49,60` falsified (`+ 1` inside static prepared statements, zero variable interpolation); external binaries (`semgrep`, `gitleaks`, `trufflehog`, `trivy`, `osv-scanner`) not installed on PATH |
| Secret & DB Exclusion Gate | `git status --short --ignored`, `git check-ignore -v` | **PASS** | `.env`, `data/`, `*.sqlite*`, `*.sqlite-wal`, `*.sqlite-shm`, and `node_modules/` strictly excluded by `.gitignore` before push to public `origin/main` |

---

## Coverage Matrix (Actor × Surface from `THREAT-MODEL.md`)

| Surface ↓ · Actor → | Bot / Webhook | Regular Member | God User (`GOD_IDS`) | Bot Runtime |
|---|---|---|---|---|
| `.env` / Startup Config | N/A | N/A | N/A | 🟢 Validated regex/Snowflakes & `DB_PATH` containment (`src/config/env.js:11-94`), `.env` gitignored |
| Prefix Parser & Bypass (`messageCreate`) | 🟢 Dropped (`src/core/parser.js:23`) | 🟢 Requires `,` (`src/core/parser.js:34-48`) | 🟢 Allows `,` & registered bypass (`src/core/parser.js:34-64`) | N/A |
| Message Counter & IST Windowing | 🟢 Dropped (`src/bot.js:7-16`) | 🟢 Counted in-guild (`src/bot.js:54-66`) | 🟢 Counted in-guild (`src/bot.js:54-66`) | 🟢 Replay dedup (`src/db/statsStore.js:90-100`), UTC+05:30 rollover (`src/utils/istTime.js:1-62`) |
| SQLite Stats Store (`node:sqlite`) | N/A | 🟢 Prepared `?` + `guild_id` scope (`src/db/statsStore.js:30-192`) | 🟢 Same guild isolation | 🟢 WAL, `busy_timeout=5000`, `STRICT` tables, `BEGIN IMMEDIATE` (`src/db/database.js:44-60`) |
| `m` / `m <user>` & `lb m` / `lb dm` | N/A | 🟢 Guild-only + mention/ID verified (`src/commands/m.js:13-53`, `src/commands/lb.js:13-47`) | 🟢 Same guild & mention safety | 🟢 Safe `allowedMentions` (`src/ui/embedBuilder.js:77-86`) |
| Pagination Buttons (`interactionCreate`) | N/A | 🟢 `customId` regex + `ownerId` match (`src/interactions/paginationHandler.js:5,32-68`) | 🟢 Same actor ownership & throttle | 🟢 Re-queries guild page clamped `1..totalPages` (`src/interactions/paginationHandler.js:75-97`) |
| Rate Limiter & Error Handling | N/A | 🟢 Sliding-window + per-cmd cooldown (`src/core/dispatcher.js:107-131`) | 🟢 Subject to anti-flood limits (`src/utils/rateLimiter.js:34-60`) | 🟢 Bounded `maxEntries` eviction (`src/utils/rateLimiter.js:39-45`), opaque errors (`src/core/dispatcher.js:150-169`) |
| Structured Logs & Telemetry | N/A | N/A | N/A | 🟢 CRLF stripped + secrets scrubbed (`src/utils/logger.js:11-20`) |

---

## Remaining Risks & Recommendations

1. **Public GitHub Repository Visibility (`ZeeshuCollege/MUSAFIR-MANAGER`):** Repo is currently public. `.env`, `data/`, and `*.sqlite*` are excluded via `.gitignore`, but keep monitoring future commits cleanly and consider switching visibility to Private on GitHub.
2. **External Binary Scanners Not Installed:** `gitleaks`, `trufflehog`, `semgrep`, `trivy`, and `osv-scanner` are absent on local PATH; current scans rely on built-in Python scripts (`osv_scan.py`, `scan_skill.py`), `npm audit`, and targeted regex inspection.
3. **Live In-Guild Runtime Verification:** Gateway `ClientReady` handshake previously succeeded as `MUSAFIR MANAGER#7921`; live in-guild message counting, `,m`, `,lb m`, `,lb dm` (plus bare God bypass), and real Discord button clicks require inviting the bot into a server and running `npm start`.
4. **Upcoming Feature Gates:** Before adding giveaways, competitions, moderation, or role rewards, update `THREAT-MODEL.md` and implement CSPRNG draws (`crypto.randomInt`), conditional atomic DB state transitions against TOCTOU/double-claim, guild/role-hierarchy authz checks, and per-guild DM/channel fan-out caps.
