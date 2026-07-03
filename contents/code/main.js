// Aion Tiling Manager v27 — KWin 6 Wayland script
// Master-stack layout with accordion overflow. See contents/code/config.js for tunables.

/*
 * Aion Tiling Manager v27 — master-stack only, identity-based persistence
 *
 * Primary: left 61.8% (golden), full height
 * Secondary: right-top, 16:9 (including title bar)
 * Overflow: accordion stack (tab-height titles), hover expands preview
 * Gaps: configurable px wallpaper bleed
 * State: survives KWin restarts via JSON file
 *
 * Click → promote   Meta+Z → secondary   Meta+D → clear   Meta+Shift+T → toggle
 */

// ── Config (overridden by config.js) ──

var C = {
    GAP: 6,
    GAP2: 12,
    PANEL_HEIGHT: 44,
    GOLDEN_RATIO: 0.618,
    TAB_H: 36,
    PREVIEW_H: 200,
    TITLE_BAR_BIAS: 0,
    ACTIVE_POLL_MS: 200,
    MINIMIZE_POLL_MS: 1000,
    HOVER_POLL_MS: 150,
    STATE_FILE: "/home/shibbityshwab/.config/aion-tiling-state.json"
};

try { Qt.include("./config.js"); } catch(e) {}

C.GAP2 = C.GAP * 2;

// ── Helpers ──

function log(msg) { console.info("aion-tiling: " + msg); }

var _clientAreaBroken = false;
function getWorkArea() {
    if (!_clientAreaBroken) {
        try {
            var s0 = workspace.screenOrder[0];
            var a = workspace.clientArea(0, s0);
            if (a && a.width > 0 && a.height > 0) return a;
            a = workspace.clientArea(0, 0);
            if (a && a.width > 0 && a.height > 0) return a;
        } catch(e) { _clientAreaBroken = true; }
    }
    try {
        var sgeo = workspace.screenOrder[0];
        if (sgeo && sgeo.width > 0 && sgeo.height > 0)
            return { x: 0, y: 0, width: sgeo.width, height: sgeo.height - C.PANEL_HEIGHT };
    } catch(e) {}
    return { x: 0, y: 0, width: 2560, height: 1396 };
}

function isValidWindow(win) {
    try {
        if (!win || !win.internalId) return false;
        var t = String(win.internalId);
        if (!t || t.length === 0 || t === "null") return false;
        if (win.minimized) return false;
        if (win.normalWindow !== undefined && !win.normalWindow) return false;
        if (win.specialWindow || win.dialog || win.popupWindow || win.splash || win.dock || win.desktopWindow || win.tooltip || win.notification || win.criticalNotification || win.appletPopup) return false;
        return true;
    } catch(e) { return false; }
}

function getWinIdentity(win) {
    try { return { class: String(win.resourceClass || ""), caption: String(win.caption || "").slice(0, 80) }; }
    catch(e) { return null; }
}

function findByIdentity(idObj) {
    if (!idObj || !idObj.class) return null;
    var all = workspace.windowList();
    for (var i = 0; i < all.length; i++) {
        var w = all[i];
        if (!isValidWindow(w)) continue;
        try {
            if (String(w.resourceClass || "") === idObj.class && String(w.caption || "").slice(0, 80) === idObj.caption)
                return w;
        } catch(e) {}
    }
    return null;
}

function saveState() {
    // KWin 6 sandbox blocks QFile and QProcess — persistence dead
}

function loadState() {
    // KWin 6 sandbox blocks QFile and QProcess — persistence dead
}

function findById(id) {
    if (!id) return null;
    var all = workspace.windowList();
    for (var i = 0; i < all.length; i++) {
        try { if (String(all[i].internalId) === id) return all[i]; } catch(e) {}
    }
    return null;
}

function setOne(win, x, y, w, h) {
    try {
        if (w < 1) w = 1;
        // Respect the window's own minimum height so KWin doesn't reject/minimize it
        var minH = 1;
        try { if (win.minSize && win.minSize.height > 0) minH = win.minSize.height; } catch(e) {}
        if (h < minH) h = minH;
        win.frameGeometry = { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
    } catch(e) {}
}

function getTiledWindows() {
    var all = workspace.windowList();
    var tiled = [];
    for (var i = 0; i < all.length; i++) {
        if (isValidWindow(all[i])) tiled.push(all[i]);
    }
    return tiled;
}

// ── Persistent state ──

var primaryId = null;
var secondaryId = null;
var _overflowOrder = [];       // internalIds, newest first (index 0 = most recent)
var _hoverExpandedId = null;   // internalId of the hover-expanded tab (sticky)
var _knownWindows = {};        // internalId → true for windows we've seen
var _overflowArea = null;      // { x, y, w, h } of the overflow accordion zone
var _cursorHoverId = null;     // current window under cursor (for sticky detection)
var _layoutGuard = false;
var _pending = false;
var _startupDone = false;
var _startupTimer = null;
var _backupTimer = null;
var _hoverTimer = null;
var _activePollTimer = null;
var _lastActiveId = null;         // for polling-based active detection

// ── Animation system for smooth card transitions ──
var _animTimer = null;
var _animTargets = {};   // { internalId: { x, y, w, h, opacity } }
var _animSteps = 0;
var _animMaxSteps = 10;  // ~180ms at 16ms/frame
var _lastHoverChange = 0; // cooldown timestamp for hover expansion
var _lastCursorX = -1, _lastCursorY = -1, _stationaryTicks = 0; // stationary-cursor detection

function startAnim(windowId, targetX, targetY, targetW, targetH, targetOpacity) {
    var win = findById(windowId);
    if (!win || !isValidWindow(win)) return;
    
    // Respect minimum size so KWin doesn't reject the geometry
    var minH = 1, minW = 1;
    try { if (win.minSize && win.minSize.height > 0) minH = win.minSize.height; } catch(e) {}
    try { if (win.minSize && win.minSize.width > 0) minW = win.minSize.width; } catch(e) {}
    if (targetH < minH) targetH = minH;
    if (targetW < minW) targetW = minW;
    
    // Capture current position as animation start
    var geo = win.frameGeometry;
    var fromX = geo ? geo.x : targetX;
    var fromY = geo ? geo.y : targetY;
    var fromW = geo ? geo.width : targetW;
    var fromH = geo ? geo.height : targetH;
    var fromOp = (typeof win.opacity === 'number') ? win.opacity : 1.0;
    
    _animTargets[windowId] = {
        fromX: fromX, fromY: fromY, fromW: fromW, fromH: fromH, fromOp: fromOp,
        toX: targetX, toY: targetY, toW: targetW, toH: targetH, toOp: targetOpacity
    };
    _animSteps = _animMaxSteps;
    
    // Apply immediately — so layout works even if anim timer doesn't start
    try {
        win.frameGeometry = { x: targetX, y: targetY, width: targetW, height: targetH };
        if (typeof win.opacity !== 'undefined') win.opacity = targetOpacity;
    } catch(e) {}
    
    try { if (_animTimer && !_animTimer.isActive()) _animTimer.start(); } catch(e) {}
}

function animTick() {
    if (_animSteps <= 0) return;
    _animSteps--;
    var raw = 1.0 - (_animSteps / _animMaxSteps);
    var t = raw * raw * (3 - 2 * raw);  // smoothstep easing

    for (var wid in _animTargets) {
        if (!_animTargets.hasOwnProperty(wid)) continue;
        var win = findById(wid);
        if (!win) continue;
        var target = _animTargets[wid];

        var cx = Math.round(target.fromX + (target.toX - target.fromX) * t);
        var cy = Math.round(target.fromY + (target.toY - target.fromY) * t);
        var cw = Math.round(target.fromW + (target.toW - target.fromW) * t);
        var ch = Math.round(target.fromH + (target.toH - target.fromH) * t);

        // Clamp to minSize so KWin doesn't reject intermediate frames
        try {
            if (win.minSize) {
                if (win.minSize.width > 0 && cw < win.minSize.width) cw = win.minSize.width;
                if (win.minSize.height > 0 && ch < win.minSize.height) ch = win.minSize.height;
            }
        } catch(e) {}

        try {
            win.frameGeometry = { x: cx, y: cy, width: cw, height: ch };
            if (typeof win.opacity !== 'undefined') {
                win.opacity = target.fromOp + (target.toOp - target.fromOp) * t;
            }
        } catch(e) {}
    }

    if (_animSteps <= 0) {
        // Snap to final positions
        for (var wid2 in _animTargets) {
            if (!_animTargets.hasOwnProperty(wid2)) continue;
            var w2 = findById(wid2);
            var t2 = _animTargets[wid2];
            if (!w2) continue;
            try {
                w2.frameGeometry = { x: t2.toX, y: t2.toY, width: t2.toW, height: t2.toH };
                if (typeof w2.opacity !== 'undefined') w2.opacity = t2.toOp;
            } catch(e) {}
        }
        _animTargets = {};
        try { if (_animTimer) _animTimer.stop(); } catch(e) {}
    }
}

// ── Layout engine ──

var _workArea = null;
var _workAreaDirty = true;
function invalidateWorkArea() { _workAreaDirty = true; }

function applyLayout() {
    if (!tilingEnabled) return;
    if (_layoutGuard) { _pending = true; return; }
    _layoutGuard = true; _pending = false;
    try {
        if (_workAreaDirty) { _workArea = getWorkArea(); _workAreaDirty = false; }
        var W = _workArea.width, H = _workArea.height;
        var x = _workArea.x, y = _workArea.y;

        var primaryWin = primaryId ? findById(primaryId) : null;
        var secondaryWin = secondaryId ? findById(secondaryId) : null;
        if (primaryWin && !isValidWindow(primaryWin)) { primaryWin = null; primaryId = null; }
        if (secondaryWin && !isValidWindow(secondaryWin)) { secondaryWin = null; secondaryId = null; }

        var tiled = getTiledWindows();
        var overflowWins = [];
        for (var i = 0; i < tiled.length; i++) {
            var wid = String(tiled[i].internalId);
            if (wid === primaryId || wid === secondaryId) continue;
            if (primaryWin && wid === String(primaryWin.internalId)) continue;
            if (secondaryWin && wid === String(secondaryWin.internalId)) continue;
            overflowWins.push(tiled[i]);
        }

        // Sort overflow by recency (front of cascade = most recent)
        overflowWins.sort(function(a, b) {
            var ai = _overflowOrder.indexOf(String(a.internalId));
            var bi = _overflowOrder.indexOf(String(b.internalId));
            if (ai === -1) ai = 999; if (bi === -1) bi = 999;
            return ai - bi;
        });

        // Always clean stale IDs and current primary/secondary from overflow order
        _overflowOrder = _overflowOrder.filter(function(id) {
            return id !== primaryId && id !== secondaryId && findById(id) !== null;
        });

        // If no primary assigned yet, grab the first overflow window
        if (!primaryId && overflowWins.length > 0) {
            primaryId = String(overflowWins[0].internalId);
            primaryWin = overflowWins.shift();
            _knownWindows[primaryId] = true;
            log('Auto-primary: ' + primaryWin.caption);
        }

        doMasterStack(primaryWin, secondaryWin, overflowWins, x, y, W, H);

        // Re-clean overflow order (auto-fill may have changed primaryId)
        _overflowOrder = _overflowOrder.filter(function(id) {
            return id !== primaryId && id !== secondaryId && findById(id) !== null;
        });
        saveState();
    } catch(e) {}
    _layoutGuard = false;
}

function doMasterStack(p, s, overflow, workX, workY, W, H) {
    // Inner layout area — 6px margins on all four sides
    var lx = workX + C.GAP;
    var ly = workY + C.GAP;
    var lw = W - C.GAP2;
    var lh = H - C.GAP2;

    // Auto-fill: if nothing focused, promote first overflow → primary
    if (!p && !s) {
        if (overflow.length > 0) {
            p = overflow.shift();
            primaryId = String(p.internalId);
            _knownWindows[primaryId] = true;
        }
        if (!p && overflow.length === 0) return;
    }

    // ── Secondary only: primary auto-fills, secondary right-top | overflow right ──
    if (!p && s) {
        if (overflow.length > 0) {
            p = overflow.shift();
            primaryId = String(p.internalId);
            _knownWindows[primaryId] = true;
        }
        if (!p) { startAnim(String(s.internalId), lx, ly, lw, lh, 1.0); return; }  // no primary available, give secondary full area
        var masterW = Math.floor((lw - C.GAP) * C.GOLDEN_RATIO);
        var sideW = lw - masterW - C.GAP;
        var secH = Math.min(Math.floor(lh * 0.5), Math.floor(sideW * 9 / 16));
        startAnim(String(p.internalId), lx, ly, masterW, lh, 1.0);
        startAnim(String(s.internalId), lx + masterW + C.GAP, ly, sideW, secH, 1.0);
        if (overflow.length > 0)
            doCascade(overflow, lx + masterW + C.GAP, ly + secH + C.GAP, sideW, lh - secH - C.GAP);
        return;
    }

    // ── Primary only: p left | overflow fills right ──
    if (p && !s) {
        var masterW = Math.floor((lw - C.GAP) * C.GOLDEN_RATIO);
        var sideW = lw - masterW - C.GAP;
        if (overflow.length === 0) { startAnim(String(p.internalId), lx, ly, lw, lh, 1.0); return; }
        startAnim(String(p.internalId), lx, ly, masterW, lh, 1.0);
        doCascade(overflow, lx + masterW + C.GAP, ly, sideW, lh);
        return;
    }

    // ── Primary + Secondary: p left | s right-top | overflow below s ──
    var masterW = Math.floor((lw - C.GAP) * C.GOLDEN_RATIO);
    var sideW = lw - masterW - C.GAP;
    var secH = Math.min(Math.floor(lh * 0.5), Math.floor(sideW * 9 / 16));
    startAnim(String(p.internalId), lx, ly, masterW, lh, 1.0);
    startAnim(String(s.internalId), lx + masterW + C.GAP, ly, sideW, secH, 1.0);
    if (overflow.length > 0)
        doCascade(overflow, lx + masterW + C.GAP, ly + secH + C.GAP, sideW, lh - secH - C.GAP);
}

function doCascade(wins, x, y, w, h) {
    // ── Stacked-card rolodex with smooth animation & depth opacity ──
    // Cards fan out from top to bottom; newest at bottom of stack.
    // Collapsed: 14px visible of each title bar, opacity fades 0.88^n toward back.
    // Hovered card expands in place with 1.0 opacity; older cards slide up;
    // newer cards fan below. All transitions animated via startAnim().

    var n = wins.length;
    if (n === 0) return;
    _overflowArea = { x: x, y: y, w: w, h: h };

    var CARD_H = C.TAB_H;
    var STACK_OFFSET = 36;   // px of each card visible when collapsed (full title bar)
    var PREVIEW_H = C.PREVIEW_H;
    var DEPTH_FADE = 0.70;   // steep opacity falloff — cards recede quickly
    var MIN_OPACITY = 0.20;
    var COLLAPSED_OPACITY = 0.45;

    // Per-window effective collapse height (respects minSize)
    function cardH(win) {
        var mh = 1;
        try { if (win.minSize && win.minSize.height > 0) mh = win.minSize.height; } catch(e) {}
        return Math.max(CARD_H, mh);
    }

    // wins[] sorted by _overflowOrder: [0]=newest … [n-1]=oldest
    // Visual stack: oldest at top (small y), newest at bottom (large y)

    // ── Determine which card (if any) is expanded ──
    var expandedIdx = -1;
    if (_hoverExpandedId) {
        for (var i = 0; i < n; i++) {
            if (String(wins[i].internalId) === _hoverExpandedId) {
                expandedIdx = i; break;
            }
        }
        if (expandedIdx < 0) _hoverExpandedId = null;
    }

    // ── ALL COLLAPSED: fan stack, newest at bottom, opacity depth gradient ──
    if (expandedIdx < 0) {
        for (var i = 0; i < n; i++) {
            var cy = y + (n - 1 - i) * STACK_OFFSET;
            startAnim(String(wins[i].internalId), x, cy, w, cardH(wins[i]), COLLAPSED_OPACITY);
        }
        return;
    }

    // ── ONE CARD EXPANDED ──
    // Grow the expanded card in-place — it stays at its collapsed position 
    // and simply gets taller, overlapping cards around it. Nothing else moves.
    // This eliminates the chain-reaction when sweeping the cursor.
    var eWin = wins[expandedIdx];
    var eCardH = cardH(eWin);
    var collapsedTop = y + (n - 1 - expandedIdx) * STACK_OFFSET;
    var expandedH = Math.min(PREVIEW_H, h - C.GAP);
    expandedH = Math.max(eCardH, expandedH);
    if (collapsedTop + expandedH > y + h) {
        expandedH = Math.max(eCardH, y + h - collapsedTop);
    }

    // Older cards (above) — stay in collapsed fan positions
    for (var o = expandedIdx + 1; o < n; o++) {
        var cyO = y + (n - 1 - o) * STACK_OFFSET;
        startAnim(String(wins[o].internalId), x, cyO, w, cardH(wins[o]), COLLAPSED_OPACITY);
    }

    // Expanded card at collapsed Y, full PREVIEW_H, full opacity
    startAnim(String(eWin.internalId), x, collapsedTop, w, expandedH, 1.0);

    // Newer cards (below) — pushed down with STACK_OFFSET fan
    var expandedBottom = collapsedTop + expandedH;
    var pushBase = expandedBottom + C.GAP;
    for (var nu = expandedIdx - 1; nu >= 0; nu--) {
        var nch = cardH(wins[nu]);
        var pushY = pushBase + (expandedIdx - 1 - nu) * STACK_OFFSET;
        if (pushY + nch > y + h) {
            nch = Math.max(1, y + h - pushY);
        }
        if (nch < 1) nch = 1;
        startAnim(String(wins[nu].internalId), x, pushY, w, nch, COLLAPSED_OPACITY);
    }
}

// ── Hover detection for accordion expansion ──

function checkHover() {
    if (!tilingEnabled || !_overflowArea || _layoutGuard) return;
    try {
        var pos = workspace.cursorPos;
        if (!pos) return;
        var mx = pos.x, my = pos.y;

        var oa = _overflowArea;
        var inArea = (mx >= oa.x && mx <= oa.x + oa.w && my >= oa.y && my <= oa.y + oa.h);

        if (!inArea) return;

        var tiled = getTiledWindows();
        var foundId = null;

        // Hit-test in visual stack order: iterate newest-first
        // (newest = bottom of fan = drawn ON TOP, so hit priority goes to visible cards)
        for (var j = 0; j < _overflowOrder.length; j++) {
            var wid = _overflowOrder[j];
            if (wid === primaryId || wid === secondaryId) continue;
            for (var i = 0; i < tiled.length; i++) {
                if (String(tiled[i].internalId) !== wid) continue;
                try {
                    var g = tiled[i].frameGeometry;
                    if (!g) continue;
                    if (mx >= g.x && mx < g.x + g.width && my >= g.y && my < g.y + g.height) {
                        foundId = wid;
                        break;
                    }
                } catch(e) {}
            }
            if (foundId) break;
        }

        _cursorHoverId = foundId;

        // Track cursor movement — only expand when cursor is stationary
        var cursorMoved = (mx !== _lastCursorX || my !== _lastCursorY);
        _lastCursorX = mx; _lastCursorY = my;
        if (cursorMoved) {
            _stationaryTicks = 0;
        } else {
            _stationaryTicks++;
        }

        // Subtle highlight: bump opacity on the card under cursor before expansion
        if (foundId && foundId !== _hoverExpandedId) {
            var hw = findById(foundId);
            if (hw && typeof hw.opacity !== 'undefined') {
                try { hw.opacity = 0.95; } catch(e) {}
            }
        }

        // Expand only when cursor stops on a card for ~320ms (4 stationary ticks at 80ms)
        // While sweeping, cards stay collapsed — no chain-reaction rearrangements.
        // Instant expansion — no delay needed since older cards stay put
        if (foundId && foundId !== _hoverExpandedId) {
            _hoverExpandedId = foundId;
            applyLayout();
        } else if (!foundId && _hoverExpandedId) {
            _hoverExpandedId = null;
            applyLayout();
        }
    } catch(e) {}
}

// ── Active window tracking (polling — no signal dependency) ──

function pollActiveWindow() {
    if (!tilingEnabled || _layoutGuard) return;
    try {
        var active = workspace.activeClient || workspace.activeWindow;
        if (!active) { _lastActiveId = null; return; }
        var aid = String(active.internalId);
        if (aid === _lastActiveId) return;  // no change
        _lastActiveId = aid;

        if (!isValidWindow(active)) return;

        // New window → cascade (don't steal focus)
        if (!_knownWindows[aid]) {
            _knownWindows[aid] = true;
            _overflowOrder.unshift(aid);
            log("New window: " + active.caption + " → cascade");
            try {
                active.closed.connect(function() {
                    try {
                        var wid = String(active.internalId);
                        _knownWindows[wid] = false;
                        _overflowOrder = _overflowOrder.filter(function(id) { return id !== wid; });
                        if (wid === primaryId) primaryId = null;
                        if (wid === secondaryId) secondaryId = null;
                        if (wid === _hoverExpandedId) _hoverExpandedId = null;
                        if (_lastActiveId === wid) _lastActiveId = null;
                        applyLayout();
                    } catch(e) {}
                });
            } catch(e) {}
            applyLayout();
            return;
        }

        // Secondary clicked → swap with primary
        if (aid === secondaryId) {
            var oldP = primaryId;
            primaryId = aid;
            secondaryId = oldP;
            _overflowOrder = _overflowOrder.filter(function(id) { return id !== aid && id !== oldP; });
            if (oldP) _overflowOrder.unshift(oldP);
            log("Promoting secondary: " + active.caption);
            applyLayout();
            return;
        }

        // Skip if this window is already primary
        if (aid === primaryId) return;

        // Known overflow window activated → promote to primary
        var oldPrimary = primaryId;
        log("Promoting: " + active.caption);
        primaryId = aid;
        _overflowOrder = _overflowOrder.filter(function(id) { return id !== aid; });
        if (oldPrimary && oldPrimary !== aid) _overflowOrder.unshift(oldPrimary);
        if (_hoverExpandedId === aid) _hoverExpandedId = null;
        applyLayout();
    } catch(e) {}
}

// ── Shortcut handlers ──

function setSecondary() {
    try {
        var client = workspace.activeClient || workspace.activeWindow;
        if (!client || !isValidWindow(client)) return;
        var cid = String(client.internalId);
        _knownWindows[cid] = true;
        secondaryId = cid;
        _overflowOrder = _overflowOrder.filter(function(id) { return id !== cid; });
        applyLayout();
    } catch(e) {}
}

function clearFocus() { primaryId = null; secondaryId = null; log("Cleared"); applyLayout(); }

// ── Tiling toggle ──

var tilingEnabled = true;
function toggle() {
    tilingEnabled = !tilingEnabled;
    if (tilingEnabled) {
        log("Tiling ON");
        invalidateWorkArea();
        applyLayout();
        if (_hoverTimer) _hoverTimer.start();
        if (_activePollTimer) _activePollTimer.start();
    } else {
        log("Tiling OFF");
        if (_hoverTimer) _hoverTimer.stop();
        if (_activePollTimer) _activePollTimer.stop();
        if (_animTimer) _animTimer.stop();
        _animTargets = {};
        _animSteps = 0;
    }
}

// ── Entry point ──

function main() {
    log("=== v27 master-stack START ===");

    // Load persisted state
    try { loadState(); } catch(e) {}

    // Register shortcuts — try both KWin 5 (3-arg) and KWin 6 (2-arg) signatures
    function regShort(name, key, cb) {
        try { registerShortcut(name, name, key, cb); } catch(e) {}
        try { registerShortcut(name, key, cb); } catch(e) {}
    }
    try {
        regShort("AionTiling Secondary", "Meta+Z", function() { setSecondary(); });
        regShort("AionTiling Clear", "Meta+D", function() { clearFocus(); });
        regShort("AionTiling Toggle", "Meta+Shift+T", function() { toggle(); });
    } catch(e) {}

    // Connect lifecycle signals (window open/close) — keep these, they're reliable
    try { workspace.screensChanged.connect(function() { invalidateWorkArea(); applyLayout(); }); } catch(e) {}
    try { workspace.windowAdded.connect(function(w) {
        if (!isValidWindow(w)) return;
        if (!_startupDone) { _pending = true; return; }
        applyLayout();
    }); } catch(e) {}
    try { workspace.windowRemoved.connect(function(w) {
        if (!w) return;
        var wid = String(w.internalId);
        if (wid === primaryId) primaryId = null;
        if (wid === secondaryId) secondaryId = null;
        _overflowOrder = _overflowOrder.filter(function(id) { return id !== wid; });
        if (_hoverExpandedId === wid) _hoverExpandedId = null;
        if (_lastActiveId === wid) _lastActiveId = null;
        delete _knownWindows[wid];
        if (_startupDone) applyLayout();
    }); } catch(e) {}

    // Initial window enumeration
    var all = workspace.windowList();
    for (var i = 0; i < all.length; i++) {
        var win = all[i];
        if (!isValidWindow(win)) continue;
        var wid = String(win.internalId);
        _knownWindows[wid] = true;
        if (!primaryId) primaryId = wid;
        if (wid !== primaryId && wid !== secondaryId) _overflowOrder.unshift(wid);
        try {
            win.closed.connect(function() {
                try {
                    var cwid = String(this.internalId);
                    _knownWindows[cwid] = false;
                    _overflowOrder = _overflowOrder.filter(function(id) { return id !== cwid; });
                    if (cwid === primaryId) primaryId = null;
                    if (cwid === secondaryId) secondaryId = null;
                    if (cwid === _hoverExpandedId) _hoverExpandedId = null;
                    applyLayout();
                } catch(e) {}
            });
        } catch(e) {}
    }

    var area = getWorkArea();
    log("Work area: " + area.width + "x" + area.height);
    applyLayout();
    log("=== v27 READY (" + getTiledWindows().length + " windows) ===");

    // Delayed final layout: catch any windows that loaded after initial scan.
    // Suppresses chaotic repositioning during Plasma session restore.
    try {
        _startupTimer = new QTimer();
        _startupTimer.singleShot = true;
        _startupTimer.interval = 800;
        _startupTimer.timeout.connect(function() {
            _startupDone = true;
            if (_pending) { _pending = false; applyLayout(); }
        });
        _startupTimer.start();
    } catch(e) {}

    // Backup: unconditionally set _startupDone after 2s in case timer failed
    try {
        _backupTimer = new QTimer();
        _backupTimer.singleShot = true;
        _backupTimer.interval = 2000;
        _backupTimer.timeout.connect(function() {
            if (!_startupDone) {
                _startupDone = true;
                if (_pending) { _pending = false; applyLayout(); }
            }
        });
        _backupTimer.start();
    } catch(e) {}

    // Hover detection — accordion expansion (80ms poll)
    try {
        _hoverTimer = new QTimer();
        _hoverTimer.interval = 80;
        _hoverTimer.timeout.connect(checkHover);
        _hoverTimer.start();
    } catch(e) {}

    // Active window polling — click-to-promote without signal dependency (50ms poll)
    try {
        _activePollTimer = new QTimer();
        _activePollTimer.interval = 50;
        _activePollTimer.timeout.connect(pollActiveWindow);
        _activePollTimer.start();
    } catch(e) {}

    // Animation timer — smooth card transitions at ~60fps (16ms)
    try {
        _animTimer = new QTimer();
        _animTimer.interval = 16;
        _animTimer.timeout.connect(animTick);
    } catch(e) {}
}

main();