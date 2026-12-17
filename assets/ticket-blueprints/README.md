# MUSAFIR MANAGER — Manual Ticket Blueprints

Place each event's ticket design in its own subfolder:

```text
assets/ticket-blueprints/
  birthday-racing/
    background.png     # Original ChatGPT-generated artwork (never modified or stretched)
    blueprint.json     # Normalized percentage overlay configuration
```

## Supported `blueprint.json` Schema

All coordinates (`x`, `y`, `width`, `height`, `maxWidthPct`) use **normalized percentages (`0`–`100`)** relative to `dimensions.width` and `dimensions.height`, which must match the actual pixel dimensions of `background.png`.

- **`id`**: Must match the folder name (`[a-z0-9][a-z0-9_-]*`).
- **`imageFilename`** *(or `image`)*: Raster image filename inside the blueprint folder (e.g. `"background.png"`).
- **`dimensions`**: `{ "width": 1536, "height": 1024 }`.
- **`avatar`**: Object (or array of objects) with `x`, `y`, `width`, `height` (`%`), `shape` (`"circle" | "square" | "rounded"`), optional `borderRadiusPct` (`0–50`), and `crop: { "fit": "cover" | "contain", "position": "centre" | "top" | "bottom" | "left" | "right" | "attention" | "entropy" }`.
- **`username` / `ticketNumber` / `claimDate`**: Object **or array of objects** (for repeated placements such as stub + main panel) with `x`, `y` (`%`), `fontFamily`, `fontSizePct` (`%` of image height, or `fontSize` px), optional `fontWeight`, `letterSpacing`, `maxWidthPct`, `rotateDeg`, `prefix`, `suffix`, `padLength`, `uppercase`, `dateFormat` (`"ist_datetime" | "ist_date_upper" | "ist_date_short"`), `color` (`#RRGGBB`), and `align` (`"left" | "center" | "right"`).
- **`additionalFields`** *(optional)*: Array or map of extra dynamic text fields (`key`, `defaultValue`, plus placement properties).

## Bot Commands

- `,blueprint list` — List discovered blueprints and their validation status
- `,blueprint validate <id>` — Validate artwork, JSON schema, and coordinate bounds
- `,blueprint preview <id> [@user]` — Render and inspect a live sample PNG ticket
- `,blueprint set <id>` — Assign a validated blueprint to the current lottery
- `,start [blueprint-id]` — Start a lottery (optionally pre-assigned to `<blueprint-id>`)
