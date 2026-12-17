# MUSAFIR MANAGER — Two-File Ticket Blueprint System

MUSAFIR MANAGER uses a simplified, single-blueprint setup consisting of **exactly two manually maintained files**:

```text
assets/ticket-blueprint/
  ticket_blueprint.png   # Original ChatGPT ticket artwork (never overwritten, stretched, or redesigned)
  details.json           # Complete versioned configuration (schemaVersion: 2, 0..100% coordinates)
```

For every new event, simply replace `ticket_blueprint.png` and update `details.json`.

---

## Complete `details.json` Schema (`schemaVersion: 2`)

All coordinates (`x`, `y`, `width`, `height`) MUST use **normalized percentages from `0` to `100`**, measured from the **top-left corner** of the image. Mixing `0..1` fractions is rejected during validation.

```json
{
  "schemaVersion": 2,
  "image": {
    "filename": "ticket_blueprint.png",
    "width": 2172,
    "height": 724,
    "format": "png",
    "coordinateSystem": {
      "unit": "percent",
      "origin": "top-left",
      "range": [0, 100]
    },
    "preservation": {
      "preserveOriginalArtwork": true,
      "preserveAspectRatio": true,
      "neverOverwriteSourceImage": true,
      "staticArtworkMustNotBeRedrawn": true,
      "renderOutputFormat": "png"
    }
  },
  "event": {
    "title": "STRANGERZ RAFFLE",
    "subtitle": "Raffle Event",
    "hostName": "RASHIKA",
    "date": "DEC 25, 2026",
    "time": "09:00 PM IST",
    "inviteLink": "discord.gg/musafir",
    "prizePool": "1000 INR",
    "quote": "Join • Participate • Win",
    "description": "Official Musafir Community Raffle Ticket",
    "customFields": {
      "tier": "VIP PASS"
    }
  },
  "avatar": {
    "x": 80.11,
    "y": 24.72,
    "width": 7.92,
    "height": 23.76,
    "shape": "circle",
    "crop": { "fit": "cover", "position": "centre" },
    "border": { "color": "#40583B", "widthPx": 0 },
    "preserveSurroundingArtwork": true
  },
  "placeholderCleanup": {
    "enabled": false,
    "method": "none"
  },
  "textElements": [
    {
      "id": "baked_subtitle",
      "label": "Raffle Event",
      "classification": "BAKED",
      "x": 25.83,
      "y": 43.92,
      "width": 26.2,
      "height": 8.15
    },
    {
      "id": "event_title",
      "label": "Main event title",
      "classification": "EVENT_DYNAMIC",
      "source": "event.title",
      "x": 14.5,
      "y": 24.5,
      "width": 47.5,
      "height": 19.0,
      "fontFamily": "serif",
      "fontSize": 112,
      "fontWeight": "700",
      "color": "#40583B",
      "align": "center",
      "baseline": "middle",
      "letterSpacing": 0,
      "rotateDeg": 0,
      "fitText": "shrink-to-fit"
    },
    {
      "id": "ticket_number",
      "label": "Sequential zero-padded ticket number",
      "classification": "USER_DYNAMIC",
      "source": "ticket.number",
      "placements": [
        {
          "x": 74.8,
          "y": 72.2,
          "width": 18.5,
          "height": 8.8,
          "fontFamily": "serif",
          "fontSize": 56,
          "fontWeight": "700",
          "color": "#40583B",
          "align": "center",
          "baseline": "middle",
          "padLength": 4,
          "fitText": "shrink-to-fit"
        }
      ]
    },
    {
      "id": "footer_note",
      "label": "Custom static-to-event note",
      "classification": "MANUAL_DYNAMIC",
      "text": "NON-TRANSFERABLE PASS",
      "x": 30,
      "y": 90,
      "width": 40,
      "height": 6,
      "fontFamily": "sans-serif",
      "fontSize": 22,
      "fontWeight": "600",
      "color": "#40583B",
      "align": "center",
      "baseline": "middle"
    }
  ]
}
```

### Text Classification Reference
1. **`BAKED`** — Static artwork/labels painted inside `ticket_blueprint.png`. Never touched by the renderer; any overlapping avatar or dynamic element causes validation failure.
2. **`EVENT_DYNAMIC`** — Resolved strictly from `details.json`'s `event` block (never overwritten by Discord guild name or clock fallbacks). Supported sources:
   `event.title`, `event.subtitle`, `event.hostName`, `event.date`, `event.displayDate`, `event.time`, `event.displayTime`, `event.inviteLink`, `event.prizePool`, `event.quote`, `event.description`, `event.custom.<key>`.
3. **`USER_DYNAMIC`** — Resolved dynamically from Discord & SQLite ticket records. Supported sources:
   `user.username`, `user.displayName`, `user.id`, `ticket.number`, `ticket.claimDate`.
4. **`MANUAL_DYNAMIC`** — Admin-configured custom string declared directly in `text`.

---

## Clean Artwork Rule (Zero Runtime Cleanup Patches)

1. **`ticket_blueprint.png` must have genuinely blank dynamic regions** containing only its own clean background texture/gradient (no printed `{PLACEHOLDER}` text).
2. **`placeholderCleanup.enabled` must stay `false`** (`"method": "none"`) for `schemaVersion: 2`, and dynamic fields must omit `"placeholderText"`.
3. During `,bp validate` and `,start`, the validator inspects every dynamic bounding box via Sharp (`verifyCleanDynamicAreas`) and rejects blueprints containing printed text or high-contrast ink artifacts.
4. At render time, every pixel outside the vector SVG `<text>` glyph strokes and clipped circular/rounded/square avatar boundaries stays bit-for-bit identical (`0` changed pixels, zero white/cloudy cleanup patches on any color theme).

## Event Workflow & Immutable SQLite Snapshots

1. **Prepare files:** Replace `assets/ticket-blueprint/ticket_blueprint.png` and edit `assets/ticket-blueprint/details.json`.
2. **Validate:** Run `,bp validate` to verify PNG decoding, exact dimensions, `details.json` schema, event values, zero `BAKED` overlaps, and local placeholder identification.
3. **Preview:** Run `,bp preview` or `,bp preview @user` to inspect a sample rendered ticket PNG.
4. **Start lottery:** Run `,start` and confirm **Yes**.
   - On confirmation, MUSAFIR MANAGER atomically captures the exact PNG bytes (`BLOB`), `details.json` text, and SHA-256 checksums into the SQLite `STRICT` table `guild_lottery_ticket_blueprints`.
5. **Safe file updates anytime:** You can replace `ticket_blueprint.png` and `details.json` for your next event even while the current lottery is active — every participant claim (`,claim`) and `,bp reissue @user` for an active or past lottery renders strictly from its own immutable SQLite snapshot.
