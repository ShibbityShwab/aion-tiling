/*
 * Aion Tiling — Configuration
 *
 * Edit these values to customize the tiling behavior.
 * Changes take effect on next KWin reload (Meta+Shift+T toggles).
 */

var CONFIG = {
    // Visual
    GAP: 6,                // px gap between all windows (wallpaper bleed)
    PANEL_HEIGHT: 44,      // px — hardcoded because KWin 6 clientArea() is broken
    GOLDEN_RATIO: 0.618,   // primary area width fraction (1/φ ≈ 0.618)

    // Accordion overflow
    TAB_H: 36,             // px — collapsed window height (safe minimum, shows title bar)
    MAX_OVERFLOW: 5,       // max visible overflow tabs (oldest get minimized)
    PREVIEW_H: 200,        // px — expanded height on hover

    // Secondary window (YouTube)
    // 16:9 aspect with title bar + browser chrome compensation.
    // Browsers typically have ~40px of chrome above the video area (tab + address bar).
    // Adjust up if you see black bars above/below video, down if video is cropped.
    TITLE_BAR_BIAS: 0,     // px added to calculated 16:9 height (0 = pure 16:9 incl. title bar)

    // Timers (ms)
    ACTIVE_POLL_MS: 200,   // how often to check for active window changes
    MINIMIZE_POLL_MS: 1000,// how often to check for minimized windows
    HOVER_POLL_MS: 150,    // how often to poll cursor for hover expansion

    // State file for persistence across KWin restarts
    STATE_FILE: "/home/shibbityshwab/.config/aion-tiling-state.json"
};

// Shortcut aliases
var GAP2 = CONFIG.GAP * 2;
