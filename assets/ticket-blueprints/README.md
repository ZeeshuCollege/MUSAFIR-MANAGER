# Legacy Multi-Blueprint Archive (Deprecated for New Events)

> **Deprecated for new events:** MUSAFIR MANAGER now uses the simplified two-file ticket system in [`assets/ticket-blueprint/`](../ticket-blueprint/README.md):
> - `assets/ticket-blueprint/ticket_blueprint.png`
> - `assets/ticket-blueprint/details.json`

This folder (`assets/ticket-blueprints/`) is kept **read-only solely for pre-migration historical lottery records** created before `guild_lottery_ticket_blueprints` snapshots were introduced. New lotteries started via `,start` capture immutable snapshots directly from `assets/ticket-blueprint/` and never discover or select folders here.
