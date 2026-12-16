# Threat Model — Musafir Event Manager Bot

**Baseline ASVS Level:** Level 2 (authenticated Discord community server/guild operations, privileged `GOD_IDS` controls, event/giveaway readiness)  
**Scope:** Core bot runtime, configuration loader (`DISCORD_TOKEN`, `GOD_IDS`, prefix `,`), Discord Gateway message prefix parser, Rose Purple UI builders, structured logger, rate limiting, and `ping` command.

---

## 1. Assets & Security Objectives

| Asset | Sensitivity / Impact if Compromised | Location / Flow | Owner |
|---|---|---|---|
| `DISCORD_TOKEN` | Critical — full impersonation of the bot across all guilds | `.env` -> startup config loader -> Discord `Client` | Bot Owner |
| `GOD_IDS` Privilege List | High — bypasses prefix requirement & gates future God-tier commands | `.env` -> validated `Set<string>` -> prefix dispatcher & authz guard | Bot Owner |
| Bot Availability & Gateway Quota | Medium/High — command spam or API 429 bans disable event operations | `messageCreate` -> rate limiter -> Discord REST reply | Runtime / Bot Ops |
| Error / Runtime Telemetry | Medium — stack traces or unredacted errors could leak paths or secrets | Command runner -> structured JSON logger -> stderr/stdout | Runtime / Bot Ops |

## 2. Actors × Authority Matrix

| Actor | Trust Basis | Allowed Authority | Explicitly Denied |
|---|---|---|---|
| **God User (`GOD_IDS`)** | Server-side `message.author.id` in validated `GOD_IDS` set (non-bot, non-webhook) | Trigger prefix commands both with `,` (`,ping`) and without `,` (`ping`); subject to safety & rate guards | Spoofing via webhooks/bots; arbitrary shell/eval execution; token inspection |
| **Regular Discord Member** | Non-bot, non-webhook `message.author` outside `GOD_IDS` | Invoke public `,`-prefixed commands (`,ping`) within cooldown/rate limits | Prefixless command bypass (`ping`); `godOnly` / admin commands |
| **Bots / Webhooks / System Messages** | `author.bot === true` or `webhookId !== null` or `system === true` | None (ignored before parsing) | All command execution & prefixless triggers (prevents loops & webhook spoofing) |

## 3. Data Flows & Trust Boundaries

1. **Startup Config Boundary (`.env` / `process.env` -> `src/config/env.js`)**
   - Reads `DISCORD_TOKEN`, `GOD_IDS`, `COMMAND_PREFIX`, `LOG_LEVEL`, validates format strictly (`canonicalize -> sanitize -> validate`), freezes immutable config (`Object.freeze`), and never logs or exports raw secrets into error text.
2. **Discord Gateway Untrusted Input Boundary (`messageCreate` -> `src/core/parser.js` -> `src/core/dispatcher.js`)**
   - Every message is untrusted input. Rejects bots, webhooks, system messages, oversized messages (`> 2000` chars), and malformed commands; resolves command names via `Map.prototype.get` (immune to prototype pollution).
3. **Discord Output Boundary (`src/ui/embed.js` -> `message.reply`)**
   - Enforces Discord embed length bounds, Rose Purple theme (`#B56597`), generic user-safe errors (with opaque correlation ID only), and `allowedMentions: { parse: [], repliedUser: false }` so reflected/future text cannot trigger `@everyone`/`@here`/role pings.
4. **Observability Boundary (`src/utils/logger.js`)**
   - Emits newline-safe structured JSON (CRLF control characters stripped against CWE-117 log forging) with explicit regex + exact-secret redaction before output.

## 4. Threat Register (STRIDE → Detector Skill & Testable Acceptance Criteria)

| ID | STRIDE | Threat Scenario | Severity | Detector Skill | Acceptance Criterion (Checkable) |
|---|---|---|---|---|---|
| **T-01** | Information Disclosure | `DISCORD_TOKEN` leaked in git history, logs, crash stack trace, or Discord reply | Critical | `secrets-scan`, `secrets-detection`, `data-exposure` | `.env` excluded by `.gitignore`; `logger` scrubs Discord token patterns & exact token string; startup errors never echo token; verified by unit tests & pre-push scan. |
| **T-02** | Spoofing / Elevation | Webhook, another bot, or non-God user spoofs or triggers prefixless `ping` or future God commands | Critical | `auth-review`, `rbac-design` | Dispatcher drops `author.bot`, `webhookId`, `system`; `GOD_IDS` compared strictly against server-side `author.id` in validated `Set`; non-God `ping` returns `null` (negative tests pass). |
| **T-03** | Tampering / Injection | Command name crafts `__proto__`, `constructor`, `toString`, or injection payload into lookup/logs | High | `injection-flaws`, `code-review-security` | Commands registered in `Map`; name & alias validated against `/^[a-z0-9_-]{1,32}$/`; logs strip `[\r\n\x00-\x1f\x7f]`; tested against prototype keys & CRLF strings. |
| **T-04** | Denial of Service | User spams `,ping` or giant message content causing REST 429 bans or unbounded memory growth | High | `api-security`, `config-hardening` | Sliding-window per-user rate limiter + per-command cooldown enforced; limiter storage bounded with TTL eviction; oversized messages ignored cleanly; negative throttle tests pass. |
| **T-05** | Tampering / Info Disclosure | Reflected input or command failure triggers accidental mass mentions (`@everyone`) or leaks stack traces | High | `securability-engineering`, `data-exposure` | Replies enforce `allowedMentions: { parse: [], repliedUser: false }`; unhandled command errors catch with `requestId` & send generic Rose Purple error embed without stack/path/secret. |
| **T-06** | Repudiation | Command denials, rate-limit drops, and errors cannot be traced | Medium | `observability-and-instrumentation`, `data-exposure` | Structured JSON logs record `timestamp`, `level`, `event`, `correlationId`, `guildId`, `userId`, `command`, `outcome` with secrets redacted. |
| **T-07** | Supply Chain | Vulnerable or tampered npm dependency / unpinned lockfile | High | `dependency-audit`, `sca-audit`, `dependency-vulns` | Minimal production dependencies pinned via committed `package-lock.json`; `npm audit` and `osv_scan.py` run after install with zero unaddressed Critical/High CVEs. |

## 5. Pre-Seeded Actor × Surface Coverage Matrix (Audit Contract)

Every future `security-audit` pass must disposition all cells (`✅ SEC-NNN` / `🟢 VERIFIED-SAFE` / `⬜ NOT-ASSESSED`):

| Surface ↓ · Actor → | Bot / Webhook | Regular Member | God User (`GOD_IDS`) | Bot Runtime |
|---|---|---|---|---|
| `.env` / Startup Config | N/A | N/A | N/A | ⬜ |
| Prefix Parser (`messageCreate`) | ⬜ | ⬜ | ⬜ | N/A |
| Prefixless Bypass Dispatch | ⬜ | ⬜ | ⬜ | N/A |
| `ping` Command & Replies | ⬜ | ⬜ | ⬜ | ⬜ |
| Rate Limiter & Error Handling | ⬜ | ⬜ | ⬜ | ⬜ |
| Structured Logs & Telemetry | N/A | N/A | N/A | ⬜ |
