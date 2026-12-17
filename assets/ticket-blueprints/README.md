# MUSAFIR MANAGER — Manual Ticket Blueprints

Place each event's ChatGPT-generated artwork and configuration in its own subfolder:

```text
assets/ticket-blueprints/
  birthday-racing/
    background.png     # Original artwork (never modified, overwritten, or stretched)
    blueprint.json     # Explicit per-image text inventory + normalized % box layout
```

## Per-Image `blueprint.json` Specification

All coordinates (`x`, `y`, `width`, `height`) use **normalized percentages (`0`–`100`)** relative to `dimensions.width` and `dimensions.height` (verified to match the actual pixels of `background.png`).

### 1. Required Root Properties
- **`id`**: Must match the folder name (`[a-z0-9][a-z0-9_-]*`).
- **`imageFilename`** *(or `image`)*: Safe filename inside the blueprint folder (e.g. `"background.png"`).
- **`dimensions`**: `{ "width": 1536, "height": 1024 }`.
- **`avatar`**: Object or array of objects with `x`, `y`, `width`, `height` (`%`), `shape` (`"circle" | "square" | "rounded"`), optional `borderRadiusPct` (`0–50`), and `crop: { "fit": "cover" | "contain", "position": "centre" | "top" | "bottom" | "left" | "right" | "attention" | "entropy" }`.
- **`textElements`**: Required array declaring **every visible text element** in the image.

### 2. Text Element Inventory & Classification (`textElements[]`)
Every entry MUST declare `id`, `label`, `classification`, and bounding box (`x`, `y`, `width`, `height` in `%`):

1. **`BAKED`** — Static artwork/text painted inside `background.png`.
   - Never drawn over or modified by the renderer.
   - Any dynamic overlay or avatar intersecting a `BAKED` box is rejected during validation.
2. **`USER_DYNAMIC`** — Retrieved from Discord user or ticket records (`source`: `"username" | "displayName" | "userId" | "ticketNumber" | "claimDate"`).
3. **`EVENT_DYNAMIC`** — Retrieved from the live event/lottery record (`source`: `"eventId" | "lotteryId" | "guildName" | "vcChannel" | "hostName" | "blueprintId"`).
4. **`MANUAL_DYNAMIC`** — Custom admin-written text (`text`: `"NON-TRANSFERABLE PASS"`).

### 3. Editable Typography & Repeated Placements
Every `USER_DYNAMIC`, `EVENT_DYNAMIC`, and `MANUAL_DYNAMIC` entry must specify:
- **`fontFamily`**, **`fontSizePct`** (`%` of image height, or `fontSize` px), **`fontWeight`**, **`color`** (`#RRGGBB`), and **`align`** (`"left" | "center" | "right"`).
- Optional: `baseline`, `letterSpacing`, `rotateDeg`, `prefix`, `suffix`, `padLength`, `uppercase`, `dateFormat` (`"ist_datetime" | "ist_date_upper" | "ist_date_short"`).
- **Repeated fields** (e.g. ticket numbers on stub and main panel): define a `placements: [ { x, y, width, height, ... }, ... ]` array inside the element (or multiple elements with the same `source`). Every rendered text box is hard-clipped to its `[x, y, width, height]` region so dynamic text can never bleed onto `BAKED` artwork.

## Bot Commands
- `,blueprint list` — List all blueprints with live validation status
- `,blueprint validate <id>` — Verify image, dimensions, inventory classifications, and non-overlap rules
- `,blueprint preview <id> [@user]` — Render a sample PNG ticket before assigning to an event
- `,blueprint set <id>` — Assign a validated blueprint to the active/latest lottery
- `,blueprint reissue @user` — Regenerate an existing ticket preserving its original number & claim date
- `,start [blueprint-id]` — Start a lottery (optionally pre-assigned to `<blueprint-id>`)
