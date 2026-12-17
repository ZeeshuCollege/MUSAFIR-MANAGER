---
name: decepticon
description: Operate the Decepticon security platform (CLI / optional MCP) and apply adversarial verification workflows strictly within the authorized MUSAFIR MANAGER project scope. Use for vulnerability discovery, authz/injection/event-system testing, fix verification, and evidence-based reporting on local source code, modules, test DB, or approved staging — never against unauthorized or production targets.
license: Apache-2.0
metadata:
  homepage: "https://github.com/BitterSecurity/Decepticon"
  upstream_path: "skills/decepticon/SKILL.md"
  upstream_tag: "v2.2.2"
  upstream_commit: "930a876a9eb2feeb210c36555d66703535eeef80"
---

# Decepticon Security Skill (MUSAFIR MANAGER Adaptation)

This project-level Antigravity skill adapts the official Apache-2.0 Decepticon Agent Skill (`skills/decepticon/` in `BitterSecurity/Decepticon`) for **MUSAFIR MANAGER**.

## Mandatory Project Scope & Safety Guardrails

- **ONLY authorized target:** The local `MUSAFIR EVENT MANAGER` repository — its source code (`src/`), application modules, local database/test environment (`data/`, `tests/`), local dev environment, and explicitly user-approved staging infrastructure.
- **Strictly prohibited targets:** Unrelated Discord bots, live/third-party Discord servers, external websites, IP addresses, or any third-party infrastructure.
- **Non-destructive testing only:** Always begin with source-code analysis and non-destructive negative tests in an isolated local environment (`node --test`). Never execute destructive exploitation, denial-of-service / Gateway flooding, persistence, credential theft/exfiltration, lateral movement, or attacks against production systems.
- **Explicit escalation gate:** Any runtime action beyond safe local/static testing requires explicit user approval and an agreed scope.
- **Secret protection:** Never print, exfiltrate, commit, or transmit `.env`, `DISCORD_TOKEN`, DB credentials, or PII.
- **Runtime fallback when Docker / `decepticon` CLI is not installed:** Full autonomous Decepticon containers require **Docker + Docker Compose v2** and the **`decepticon` CLI** (or **Python >= 3.13** for the SDK). When those binaries are unavailable on the host, execute Decepticon's adversarial verification workflow using read-only source auditing, threat-chain analysis, and negative `node --test` tests alongside `.agents/skills/` (`sast-scan`, `secret-scan`, `dependency-audit`, `security-and-hardening`, `secure-code-review`, `security-audit`, `flow-security`, `auth-review`).

## Authorized Development Responsibilities

Use Decepticon continuously throughout development (review -> test -> verify -> prioritize -> fix -> retest -> document):
- Authentication, authorization (`GOD_IDS`, `ManageChannels`, `ManageGuild`, `ManageEvents`), and privilege escalation paths.
- Insecure command handling, input validation, SQLite/injection surfaces, and secret exposure.
- Giveaway, lottery, giveaway reaction, VC/Stage gate, and event-system race/state-machine weaknesses.
- Post-fix retesting and maintaining [SECURITY-AUDIT.md](../../../SECURITY-AUDIT.md) with verified file/line evidence.

---

# Decepticon CLI

Wrap the installed `decepticon` command once the CLI + Docker prerequisites are installed. Check its version and help before choosing commands; installed releases may differ from repository `main`.

```bash
decepticon --version
decepticon --help
decepticon status --json
decepticon doctor --json
```

If the command is missing, use the project's
[installation guide](https://github.com/BitterSecurity/Decepticon#install).
Do not install a similarly named Python package as a launcher replacement.
For first-time configuration use `decepticon onboard`; it needs an interactive
terminal and provider input. Never include credentials in a report.

## Run and resume

`decepticon start` starts services and opens an interactive terminal UI. Run it
in a persistent PTY when the host agent supports terminal interaction. Read the
screen, enter the requested input, and inspect the resulting screen before
sending another action. Without interactive terminal access, hand the exact
command to the operator. Do not claim that a background shell launch completed
an engagement.

```bash
decepticon start
decepticon --resume             # choose a saved session
decepticon --resume=<thread-id> # resume a known session
decepticon --continue           # continue the latest session
```

New engagements prompt for a name, in-scope targets and exclusions, then show
the normalized scope for review. Optional discovery suggestions are included
only when selected. Use only the user's authorized `MUSAFIR MANAGER` scope; ask for missing scope
information. Saved scopes are retained. There is no separate
`/mode red approve` command or approval marker. Plan is optional. Enter `/help` inside
the terminal for commands supported by that running version.

Slash commands such as `/status`, `/sessions`, `/mode`, `/blue`, and
`/export` are terminal input, not shell subcommands. Do not invent shell forms
like `decepticon scan`, `decepticon blue up`, or `decepticon start --target`.
See [examples.md](examples.md) for terminal, service, and result workflows.

## Inspect and report

Use `decepticon status --json` for service state and `decepticon doctor --json`
for diagnostics. Use `decepticon engagements` to list local workspaces and
`decepticon logs --engagement <name-or-thread-id> --limit 20` to replay recent
conversation messages. `decepticon logs langgraph` follows service logs; bound
the observation with the host terminal timeout or interrupt it after the needed
sample. Consult `logs --help` first.
A running container does not establish engagement progress or completion.

Read the conversation and actual workspace `findings/FIND-*.md` and `report/`
artifacts when available. Report observed state, evidence paths, verification
status, and remaining work. Missing artifacts do not establish a clean result.
Exiting the UI leaves services running; use `decepticon stop` when the user
requests stack shutdown. `update`, `onboard --reset`, and `remove` change the
installation: use them only when the requested operation calls for them.

`decepticon cancel <name-or-thread-id>` requests cancellation of an active
agent run and leaves services running. Use it when the user requests a run stop,
then inspect the transcript to report the observed outcome.

## Optional MCP integration

The CLI workflow does not require MCP. Registering Decepticon MCP (`decepticon mcp serve`)
requires a working `decepticon` CLI + Docker stack (`decepticon start`) first and is
NOT pre-wired when those host runtimes are absent. If the user later installs them
and asks for programmatic background control or observation, use [reference.md](reference.md)
for tool arguments, cursors, workspace constraints, and findings limitations. Registering MCP
is documented in the [integration guide](https://github.com/BitterSecurity/Decepticon/blob/main/docs/integrations/external-agents.md).
Do not run `decepticon mcp serve` as a one-shot shell query; it is a persistent
stdio server. MCP tools and skill retrieval do not grant target authorization.
