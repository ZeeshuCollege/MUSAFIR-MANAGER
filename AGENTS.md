# Workspace Agent & Skill Policy — Discord Event Management Bot

This workspace uses Antigravity's native customization layout (`.agents/skills/`, `.agents/plugins/`, `.agents/skills.json`) backed by two local compatible libraries:
- General engineering/infra library: `~/.agents/skills_library/` (`skills_index.json`)
- Security library: `~/.agents/security_skills_library/` (`ashrafiucse/skills/` 25 skills; `unitoneai/` 48 non-duplicate compatible skills across `skills/` and `roles/`)

> Keep this file concise (`< 24,000` bytes so Antigravity loads it cleanly without truncation).

## Mandatory Skill Usage Policy

All relevant installed skills MUST be consulted and followed automatically throughout the entire development lifecycle of the Discord Event Management Bot—never wait for reminders and never improvise security or architecture decisions from memory. Read the target `SKILL.md` (and referenced `references/`, `plays/`, `templates/`, or `docs/`) before starting each phase.

### Lifecycle Phase-to-Skill Matrix

| Development Phase | Mandatory Workspace / Plugin Skills | Supporting Library & Global Skills |
|---|---|---|
| **Project Planning, Requirements & Threat Modeling** | `discord-bot-architect`, `nodejs-backend-patterns`, `secure-software-engineering`, `owasp-code-security-skills:prd-securability-enhancement` | `design-threat-review`, `threat-modeling`, `concise-planning`, `architecture-patterns`, `architecture-decision-records`, `backend-architect`, `superpowers:brainstorming`, `superpowers:writing-plans` |
| **Writing & Structuring Code** | `nodejs-backend-patterns`, `discord-bot-architect`, `owasp-code-security-skills:securability-engineering`, `owasp-code-security-skills:security-guidance` | `nodejs-best-practices`, `typescript-expert`, `error-handling-patterns`, `api-design-principles` |
| **Developing Modules & Business Flows** | `discord-bot-architect`, `nodejs-backend-patterns`, `tdd-workflow`, `secure-software-engineering` | `flow-security`, `auth-review`, `rbac-design`, `api-rate-limit-handler`, `discord-automation` *(when Rube MCP is connected)* |
| **UI & Discord Embed / Component Design** | `discord-bot-architect` *(slash commands, buttons, select menus, modals, embeds)* | `injection-flaws` *(output encoding/sanitization)*, `design-taste-frontend` / `shadcn-ui` *(if admin web UI is built)* |
| **Database & API / Webhook Development** | `nodejs-backend-patterns`, `owasp-code-security-skills:api-security-review` | `database-design`, `sqlite-development`, `postgres-best-practices`, `api-security`, `api-security-best-practices`, `injection-flaws` |
| **Testing & Validation** | `tdd-workflow`, `agentic-bundle-aas-qa-test-automation` (`testing-patterns`, `api-contract-testing`, `e2e-testing-patterns`, `ci-cd-and-automation`, `k6-load-testing`, `browser-automation`, `webapp-testing`, `playwright-skill`, `screen-reader-testing`, `python-testing-patterns`) | `superpowers:test-driven-development`, `superpowers:verification-before-completion`, `lint-and-validate` |
| **Debugging & Troubleshooting** | `systematic-debugging` *(Integralist + `.agents/skills/shared/`)*, QA `test-fixing` | `superpowers:systematic-debugging` *(global fallback)* |
| **Observability & Instrumentation** | `observability-and-instrumentation`, `owasp-code-security-skills:securability-engineering` | `observability-engineer`, `data-exposure` *(incl. `logging-a09.md`)* |
| **Security Reviews, Audits & Scanning** | `decepticon` *(authorized MUSAFIR MANAGER scope only)*, `secure-code-review`, `security-and-hardening`, `sast-scan`, `secret-scan`, `dependency-audit`, `security-preflight`, `skill-scanner`, `owasp-code-security-skills` (`code-review-security`, `web-security-review`, `sca-audit`, `secrets-scan`, `securability-engineering-review`, `iac-security-review`) | `security-audit`, `auth-review`, `injection-flaws`, `flow-security`, `secrets-detection`, `dependency-vulns`, `crypto-review`, `config-hardening`, `data-exposure`, `api-security`, `secrets-management` |
| **AI / LLM / MCP Features *(if added)*** | `owasp-ai-security-skills` (`agent-security-audit`, `mcp-server-review`, `llm-risk-assess`, `prompt-injection-test`, `agentic-ai-risk-assess`, `ai-security-verification`, `multi-agentic-threat-model`) | `ashrafiucse` / `unitoneai/skills/ai-security/*` *(via local library)* |
| **Performance Optimization** | `observability-and-instrumentation`, `code-review-and-quality` | `performance-engineer`, QA `k6-load-testing` |
| **Final Code Reviews & Re-Audits** | `code-review-and-quality`, `secure-code-review`, `decepticon` *(fix retesting & verification)*, QA `code-review-checklist`, `owasp-code-security-skills:code-review-security` | `security-audit` *(Mode: fix verification & incremental PR audit)*, `coderabbit:code-review`, `superpowers:requesting-code-review` |
| **Deployment Prep, CI/CD & Incident Readiness** | `security-preflight`, `observability-and-instrumentation`, `security-and-hardening`, QA `ci-cd-and-automation`, `owasp-code-security-skills:iac-security-review` | `pipeline-security`, `secrets-management`, `config-hardening`, `ir-playbook`, `unitoneai/docs/fixer-policy.md`; `~/.agents/skills_library/` (`docker-expert`, `deployment-procedures`, `incident-responder`) |

## Continuous Security Policy (Discord Event Management Bot)

Apply security continuously across four stages without waiting to be asked:
1. **Before implementing a feature:** Threat-model (`design-threat-review` / `threat-modeling` / `secure-software-engineering`) and define testable ASVS Level 2+ security acceptance criteria (`prd-securability-enhancement`) covering actors, assets, trust boundaries, abuse cases, and failure modes.
2. **During development:** Build secure-by-default (`securability-engineering`, `security-guidance`), enforce canonical input handling (`canonicalize -> sanitize -> validate`), Derived Integrity (never trust client-supplied role/state/prize/balance values), and Request Surface Minimization.
3. **During & after changes / pre-deployment:** Run targeted SAST, secret scan, dependency audit, authz/flow audit, and negative security tests; resolve all verified Critical and High findings and **re-audit** after fixes (`security-audit` fix verification + `unitoneai/docs/fixer-policy.md`).
4. **Post-deployment & operations:** Maintain dependency/CVE monitoring, secret rotation schedules, tamper-evident security event logging, and incident response readiness (`ir-playbook`).

### 17 Mandatory Security Review Domains

Every security review of this bot MUST evaluate relevant items across all 17 domains:
1. **Secure Node.js & Discord.js implementation:** Safe async error handling, pinned Node LTS, no `eval`/`new Function`/shell-interpolated `exec`, prototype pollution guards, bounded regex (anti-ReDoS), safe shard/gateway lifecycle.
2. **Authentication & authorization:** Deny-by-default checks; strong session/JWT/OAuth2 PKCE + exact `redirect_uri`/`state` validation if a web API/dashboard exists; server-side role & object-level (BOLA/BFLA) checks.
3. **Discord admin & moderator permission validation:** Enforce Guild/Member permission checks, role-hierarchy comparisons (preventing moderators from acting on higher roles/bot owners), and server/guild allowlists inside every command, button, select menu, and modal handler—never trust Discord client UI visibility or `setDefaultMemberPermissions` alone.
4. **Bot token & environment variable protection:** Keep `DISCORD_TOKEN`, webhook secrets, DB credentials, and API keys out of git, build artifacts, embeds, and logs; enforce `.gitignore`, `.env` exclusion, and immediate rotation + history purge on exposure.
5. **Database security & access control:** Parameterized queries / bound ORM expressions only (no raw SQL concatenation); least-privilege DB roles/file ACLs; strict `guild_id`/`user_id` tenant scoping on every query; protection for sensitive stored data.
6. **API & webhook security:** Ed25519 signature verification on HTTP interaction endpoints (raw body), HMAC + constant-time comparison + replay window on webhooks (fail-closed when secret is missing), strict CORS/TLS, outbound SSRF IP/DNS protections.
7. **Injection defenses:** SQL/NoSQL injection, OS command injection (`execFile`/arg arrays only), XSS/template injection, path traversal (`path.resolve` containment check), log forging (CWE-117 CRLF stripping), and CSV/export formula injection.
8. **Command abuse & privilege escalation:** Strict `customId`/modal state binding to authorized actor & guild, cooldowns, channel/guild locks, mass-assignment allowlists, protection against derived/stale permission state.
9. **Rate limiting & anti-spam:** Per-user, per-guild, and per-action throttles across slash commands, buttons, modals, DMs, and HTTP routes; outbound notification/DM fan-out caps (`flow-security` F9) to prevent Discord API 429 bans.
10. **Giveaway & event manipulation defenses:** Use CSPRNG (`crypto.randomInt`/`crypto.randomBytes`, never `Math.random()`) for draws; atomic conditional DB transitions/unique constraints against multi-entry, race-condition double-claim (TOCTOU), eligibility/role-requirement bypass, self-win/alt-rigging, and post-draw tampering.
11. **Unauthorized event & game operations:** Validate state-machine transitions atomically (`flow-security` F1-F8), verify participant ownership and match/bracket turn authority server-side, reject replay and step-skipping.
12. **Dependency & supply-chain security:** Committed lockfiles (`package-lock.json` / `npm ci`), live CVE/OSV checks, install/lifecycle script review, typosquatting checks (`dangerous-packages.md`), and avoiding unmaintained packages.
13. **Server config & deployment security:** Hardened runtime (non-root user, least-privilege OS/container ACLs, TLS 1.2+), SHA-pinned GitHub Actions, scoped `GITHUB_TOKEN`, no production debug modes or exposed admin/metrics ports.
14. **Error handling & information leakage:** Generic user-facing ephemeral Discord error messages; zero leaked stack traces, SQL errors, file paths, or secrets in embeds/replies; specific typed exception handling (fail closed).
15. **Denial-of-service resilience:** Pagination/list caps, attachment size/decompression limits, timeouts & circuit breakers on external HTTP/DB calls, backpressure/bounded concurrency on long event jobs.
16. **Logging, monitoring & incident detection:** Structured audit logs (who, what, guild, target, outcome, correlation ID) for admin/mod actions, giveaway draws/overrides, config changes, and denied access; zero secrets/PII in logs; alerting & `ir-playbook` readiness.
17. **Backup & disaster recovery:** Encrypted backups, tested restore procedures, DB transaction integrity/reconciliation checks, and immutable backup retention before schema migrations.

### 12 Strict Security Development Rules

1. Apply **secure-by-default** design to every new module.
2. **Threat-model** security-sensitive features before writing implementation code.
3. **Review** every security-sensitive code change (`secure-code-review`, `code-review-security`, and relevant domain skills).
4. **Scan dependencies** for known vulnerabilities on every manifest/lockfile change and pre-deploy.
5. **Scan the repository** for exposed credentials and secrets before commits/releases.
6. **Validate every user-controlled input** at trust boundaries with explicit schemas, bounds, and safe parsers.
7. **Never trust Discord interaction inputs** (`options`, `customId`, modal values, cached permissions, client flags) without server-side permission and state validation.
8. **Never expose sensitive data** (tokens, secrets, PII, raw stack traces, internal errors) in logs, embeds, or user replies.
9. **Run automated security & negative tests** after security-related changes (proving denied/unauthorized paths fail closed).
10. **Fix verified Critical and High vulnerabilities** before deployment.
11. **Re-audit after applying security fixes** using evidence-based `file:line` verification (`security-audit` fix verification + `unitoneai/docs/fixer-policy.md`).
12. **Maintain a living security audit report** (`SECURITY-AUDIT.md` and `THREAT-MODEL.md` once code development begins) recording findings, severity, `file:line` evidence, falsifiers, and remediation status.

### Honest Assurance Standard

- **Never claim the bot is unhackable, invulnerable, or completely immune to attacks.** Report only checks actually executed after the latest edit, cite verified evidence (`file:line`, test output, scanner status), and explicitly state remaining risks, unassessed attack surfaces, and uninstalled external scanner gaps.
- When importing untrusted third-party skills in the future, audit them first with `skill-scanner`.

## Git & GitHub Workflow Policy

- **Primary Remote (`origin`):** `https://github.com/ZeeshuCollege/MUSAFIR-MANAGER.git` (branch `main`; public repository — treat every commit as publicly visible).
- **Mandatory Post-Update Push:** After every completed workspace update, commit tracked changes cleanly and push to `origin main`.
- **Fail-Closed Pre-Push Secret Gate:** Before every `git add`, `git commit`, and `git push`, run `secret-scan` / `secrets-detection` hygiene checks (`git status --ignored`, staged diff pattern scan against `.agents` / source / config) to prove `.env`, `.env.*`, tokens, private keys, DB files, and credentials are excluded by `.gitignore` and absent from staged files and commit history. Never commit or push `.env`; if any secret is ever staged or pushed, abort/rotate the credential immediately before rewriting history.

## Discovering Additional Library Skills

- Active library skills are declared in `.agents/skills.json` under `include_only` (to respect Antigravity's `<skills>` context budget without losing discovery).
- Discover additional general skills via `~/.agents/skills_library/.aas-catalog/skills_index.json` and additional security skills (cloud/K8s/compliance/role guides, e.g., `appsec-engineer`, `container-security`, `container-iac-security`, `containment`, `post-incident-review`) under `~/.agents/security_skills_library/`.
- Avoid duplicates across `.agents/skills/`, `.agents/plugins/`, `.agents/skills.json`, and enabled global plugins. Never reactivate or run uninspected external skills; `unitoneai/skills/vuln-management/cve-triage` is intentionally excluded (unsafe `!curl | python3` pre-prompt command).

## Known External Prerequisites & Compatibility Notes

- **`decepticon` (Installed at `.agents/skills/decepticon/`):** Adapted for Antigravity from `BitterSecurity/Decepticon` (`skills/decepticon/`, replacing the older `integrations/agent-skills/decepticon/` path; `v2.2.2` / `main@930a876`). **Mandatory Scope:** Only local MUSAFIR MANAGER source code, modules, local DB/tests, and user-approved staging infrastructure; source-first and non-destructive only (no DoS, persistence, credential theft, lateral movement, or external/production targets; explicit approval required for anything beyond safe local checks). **Runtime Prerequisites:** Full container orchestration requires **Docker + Docker Compose v2** and the **`decepticon` CLI** (or **Python >= 3.13** for the SDK). Because `docker` and `decepticon` are not installed on this host yet, `decepticon` MCP (`decepticon mcp serve`) is intentionally not registered in `mcp_config.json`; until installed, `decepticon` operates in non-destructive source/test verification mode alongside existing `.agents/skills/`.
- **`discord-automation`**: Live execution requires configuring and authenticating Rube MCP (`https://rube.app/mcp` with `discord` and `discordbot` toolkits).
- **`playwright-skill` (QA Plugin)**: Requires running `npm run setup` inside its plugin skill directory before first browser test execution.
- **Uninstalled External Security CLI Tools**: Local shell currently lacks `gitleaks`, `trufflehog`, `semgrep`, `trivy`, `osv-scanner`, `snyk`, `bandit`, `zizmor`, `uv`/`uvx`, and `ruby`. Until installed, `jpoindexter` (`secret-scan`, `sast-scan`, `dependency-audit`, `security-preflight`), `owasp:secrets-scan`/`sca-audit`, and UnitOneAI SARIF/scorecard scripts fall back to built-in Python (`python 3.11.9` + `PyYAML`, e.g., `skill-scanner`, `osv_scan.py`, `decode_blob.py`), `npm audit`, PowerShell/`git`, or manual pattern analysis. Do not silently claim automated binary coverage when a CLI is absent.
- **Windows Path & Reference Notes**:
  - Three `owasp-code-security-skills` skills (`securability-engineering`, `securability-engineering-review`, `security-guidance`) include a 1-line git-symlink text stub `references` -> `../../../../data`; load the plugin's bundled `data/asvs/`, `data/fiasse/`, `data/opencre/`, and `plays/` directly instead.
  - `ashrafiucse` helper `.sh` scripts (`probe_tools.sh`, `pr_diff_scope.sh`, `secrets-detection/scripts/scan.sh`) require POSIX tools (`bash`/`rg`); use PowerShell `Select-String`/`git` or Python scripts directly on Windows when `rg` is absent from PATH.
  - Some skills (`secure-code-review` GSA-TTS, `secure-software-engineering` `magnus919`, `ashrafiucse`, `unitoneai`) cross-reference sibling skills outside the requested install subset (e.g., `multi-tenant-saas-architecture`, `container-iac-security`, `privacy-engineering`); flag those explicitly if invoked.
  - `systematic-debugging` (`Integralist`) uses supporting refs in `.agents/skills/shared/`; `code-review-and-quality` uses `security-and-hardening/references/security-checklist.md` for security checklists.
