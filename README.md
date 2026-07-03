# Aion Tiling

Dynamic tiling manager for KDE Plasma 6 (Wayland) — click a window to make it the primary focus; everything rearranges like a trading dashboard.

## Layout

```
┌──────────────────────┬────────────────────┬──────┐
│                      │                    │      │
│                      │     Secondary      │      │
│      Primary         │     16:9 sticky    │      │
│      61.8% width     │     (Meta+Z)       │  Ov… │
│      golden ratio    │                    │  erf…│
│                      ├────────────────────┤  low │
│                      │   [ Collapsed ]    │      │
│                      │   [   fan    ]     │      │
│                      │   [  stack   ]     │      │
└──────────────────────┴────────────────────┴──────┘
```

- **Primary** — left 61.8% golden ratio, full height. Click any window to promote it here.
- **Secondary** — right-top 16:9. Mark a window sticky with `Meta+Z`. Click it to swap with primary.
- **Overflow** — stacked card rolodex. Hover any card to expand a preview; older cards stay in fan, newer cards push down.

## Features

- 6px gaps between all windows
- Click-to-promote (any window becomes primary on click)
- Sticky secondary slot with 16:9 aspect ratio
- Card rolodex overflow with opacity depth on collapsed cards
- Smooth animation (smoothstep easing at 60fps)
- Stationary-cursor detection prevents accidental expansion during sweeps

## Requirements

- KDE Plasma 6
- Wayland

KWin 5 / X11 is not supported (uses KWin 6 JS API).

## Installation

```bash
# Copy to KWin scripts directory
cp -r aion-tiling ~/.local/share/kwin/scripts/

# Restart KWin (Wayland)
systemctl restart --user plasma-kwin_wayland.service

# Or enable via KDE System Settings → Window Management → KWin Scripts
kwriteconfig5 --file kwinrc --group Plugins --key aion-tilingEnabled true
```

## Configuration

Edit `contents/code/config.js`:

| Setting | Default | Description |
|---------|---------|-------------|
| `GAP` | 6 | Gap between windows (px) |
| `GOLDEN_RATIO` | 0.618 | Primary area width fraction |
| `TAB_H` | 36 | Collapsed card height (px) |
| `PREVIEW_H` | 200 | Expanded preview height (px) |
| `PANEL_HEIGHT` | 44 | Panel height offset (px) |

## Shortcuts

| Key | Action |
|-----|--------|
| `Meta+Z` | Toggle secondary sticky window |
| `Meta+Shift+T` | Toggle tiling on/off |
| Click any window | Promote to primary |

## Development

The tiling script lives in `contents/code/main.js` (~700 lines). Key subsystems:

- **Layout engine** — `applyLayout()` → `doMasterStack()` → `doCascade()`
- **Animation** — smoothstep interpolation via `startAnim()` / `animTick()`
- **Click-to-promote** — 200ms poll via `_activePollTimer`
- **Hover expansion** — instant hit-test on the cascade

### Reloading during development

```bash
# Clear KWin cache
rm -rf ~/.cache/kwin/

# Unload, reload, start
qdbus org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript aion-tiling
qdbus org.kde.KWin /Scripting org.kde.kwin.Scripting.loadScript \
  /home/$USER/.local/share/kwin/scripts/aion-tiling/ aion-tiling
qdbus org.kde.KWin /Scripting org.kde.kwin.Scripting.start
```

### Debugging

```bash
journalctl --user -f | grep aion
```

## Known Issues

- `workspace.clientArea()` is broken in KWin 6 — uses hardcoded `PANEL_HEIGHT` instead
- `frameGeometry` must be assigned directly; `move()`, `resize()`, `Qt.rect()` don't work in KWin 6 JS
- All QTimers must be stored in global variables or KWin garbage-collects them
- Window signals (`clientMaximizedSet`, `clientMinimized`) are unreliable — polling used instead

## License

MIT
