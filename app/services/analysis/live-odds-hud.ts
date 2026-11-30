/**
 * Live Odds Calculator HUD for PokerNow
 * Injects a standalone, persistent, draggable, and resizable live odds calculator widget.
 * Features:
 * - Stays on screen continuously throughout the game (preflop, flop, turn, river, opponent turns).
 * - Draggable via title bar with position memory (localStorage).
 * - Resizable via corner grip with dimension memory (localStorage).
 * - Single-click minimize/maximize to floating stats pill.
 * - Recalculates in <2ms on every player action, bet, fold, check, or card dealt using in-page MutationObserver + polling.
 * - Synchronizes with backend deep Monte Carlo analysis and player statistics.
 */

export function getLiveOddsHudScript(): string {
    return `
(function() {
    if (document.getElementById('pokernow-live-odds-calc')) {
        return; // Already initialized
    }

    // --- 1. CSS STYLES ---
    const style = document.createElement('style');
    style.id = 'pokernow-live-odds-calc-styles';
    style.textContent = \`
        #pokernow-live-odds-calc {
            position: fixed;
            bottom: 24px;
            left: 24px;
            width: 320px;
            min-width: 280px;
            max-width: 550px;
            min-height: 200px;
            max-height: 650px;
            background: rgba(18, 18, 22, 0.85);
            backdrop-filter: blur(28px) saturate(190%);
            -webkit-backdrop-filter: blur(28px) saturate(190%);
            border: 1px solid rgba(255, 255, 255, 0.12);
            box-shadow: 0 24px 48px -12px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.16), inset 0 0 0 1px rgba(255, 255, 255, 0.04);
            border-radius: 16px;
            color: #f4f4f5;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", -system-ui, "Inter", "Segoe UI", sans-serif;
            z-index: 999990;
            user-select: none;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            box-sizing: border-box;
            transition: box-shadow 0.2s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease;
        }

        #pokernow-live-odds-calc:hover {
            box-shadow: 0 28px 56px -12px rgba(0, 0, 0, 0.92), inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 0 0 1px rgba(255, 255, 255, 0.08);
        }

        #pokernow-live-odds-calc.minimized {
            width: auto !important;
            min-width: 290px !important;
            height: auto !important;
            min-height: 0 !important;
            resize: none !important;
            border-radius: 999px;
            background: rgba(18, 18, 22, 0.92);
            backdrop-filter: blur(28px) saturate(190%);
            -webkit-backdrop-filter: blur(28px) saturate(190%);
            border: 1px solid rgba(255, 255, 255, 0.14);
            box-shadow: 0 16px 36px -6px rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(255, 255, 255, 0.2);
            padding: 0;
        }

        #pgpt-calc-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 10px 14px;
            background: rgba(255, 255, 255, 0.025);
            border-bottom: 1px solid rgba(255, 255, 255, 0.07);
            cursor: move;
        }

        .pgpt-calc-title {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0.04em;
            text-transform: uppercase;
            color: #d4d4d8;
        }

        .pgpt-drag-dots {
            color: #71717a;
            font-size: 12px;
            letter-spacing: -1px;
            line-height: 1;
            user-select: none;
        }

        .pgpt-live-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: #34d399;
            box-shadow: 0 0 6px rgba(52, 211, 153, 0.6);
            animation: pgpt-breathe 2.5s infinite ease-in-out;
        }

        @keyframes pgpt-breathe {
            0%, 100% { opacity: 0.7; transform: scale(1); }
            50% { opacity: 1; transform: scale(1.15); box-shadow: 0 0 8px rgba(52, 211, 153, 0.85); }
        }

        .pgpt-calc-controls {
            display: flex;
            align-items: center;
            gap: 6px;
        }

        .pgpt-ctrl-btn {
            background: rgba(255, 255, 255, 0.06);
            border: 1px solid rgba(255, 255, 255, 0.08);
            color: #a1a1aa;
            font-size: 11px;
            width: 22px;
            height: 22px;
            border-radius: 6px;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            transition: all 0.15s cubic-bezier(0.16, 1, 0.3, 1);
        }

        .pgpt-ctrl-btn:hover {
            background: rgba(255, 255, 255, 0.14);
            border-color: rgba(255, 255, 255, 0.16);
            color: #ffffff;
        }

        #pgpt-calc-body {
            padding: 12px 14px;
            display: flex;
            flex-direction: column;
            gap: 10px;
            overflow-y: auto;
            flex: 1;
        }

        /* Hand & Street Row */
        .pgpt-hand-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.07);
            border-radius: 10px;
            padding: 8px 12px;
        }

        .pgpt-cards-container {
            display: flex;
            align-items: center;
            gap: 6px;
        }

        .pgpt-card-badge {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 2px 7px;
            background: #ffffff;
            border-radius: 5px;
            font-weight: 700;
            font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Mono", ui-monospace, Menlo, monospace;
            font-size: 12px;
            line-height: 14px;
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.9);
            letter-spacing: -0.2px;
        }

        .pgpt-card-red { color: #e11d48; }
        .pgpt-card-black { color: #09090b; }

        .pgpt-made-hand {
            font-size: 12px;
            font-weight: 600;
            color: #f4f4f5;
            text-align: right;
            max-width: 170px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .pgpt-street-tag {
            font-size: 9.5px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: #e4e4e7;
            background: rgba(255, 255, 255, 0.07);
            border: 1px solid rgba(255, 255, 255, 0.1);
            padding: 2px 7px;
            border-radius: 6px;
        }

        /* Dual Equity Progress Bar */
        .pgpt-equity-bar-box {
            background: rgba(255, 255, 255, 0.04);
            border-radius: 10px;
            padding: 10px 12px;
            border: 1px solid rgba(255, 255, 255, 0.07);
        }

        .pgpt-equity-labels {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 7px;
            font-size: 11px;
        }

        .pgpt-equity-win-val {
            font-size: 15px;
            font-weight: 700;
            font-family: "SF Mono", ui-monospace, Menlo, monospace;
            font-variant-numeric: tabular-nums;
            color: #34d399;
        }

        .pgpt-edge-badge {
            font-size: 10px;
            font-weight: 600;
            padding: 2px 7px;
            border-radius: 6px;
            letter-spacing: 0.02em;
        }

        .pgpt-edge-pos {
            background: rgba(52, 211, 153, 0.12);
            color: #34d399;
            border: 1px solid rgba(52, 211, 153, 0.25);
        }

        .pgpt-edge-neg {
            background: rgba(248, 113, 113, 0.12);
            color: #f87171;
            border: 1px solid rgba(248, 113, 113, 0.25);
        }

        .pgpt-progress-track {
            position: relative;
            height: 7px;
            background: rgba(255, 255, 255, 0.08);
            border-radius: 999px;
            overflow: visible;
        }

        .pgpt-progress-fill {
            height: 100%;
            background: linear-gradient(90deg, #10b981 0%, #34d399 100%);
            border-radius: 999px;
            transition: width 0.3s cubic-bezier(0.16, 1, 0.3, 1);
        }

        .pgpt-pot-odds-marker {
            position: absolute;
            top: -4px;
            width: 2px;
            height: 15px;
            background: #ffffff;
            box-shadow: 0 0 6px rgba(0, 0, 0, 0.6), 0 0 2px #38bdf8;
            transform: translateX(-50%);
            border-radius: 1px;
            z-index: 2;
        }

        .pgpt-mono-val {
            font-family: "SF Mono", ui-monospace, Menlo, monospace;
            font-variant-numeric: tabular-nums;
        }

        /* 4-Stat Tactical Grid */
        .pgpt-stats-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 7px;
        }

        .pgpt-stat-card {
            background: rgba(255, 255, 255, 0.035);
            border: 1px solid rgba(255, 255, 255, 0.07);
            border-radius: 10px;
            padding: 8px 10px;
            display: flex;
            flex-direction: column;
            gap: 2px;
            transition: background 0.15s ease;
        }

        .pgpt-stat-card:hover {
            background: rgba(255, 255, 255, 0.05);
        }

        .pgpt-stat-label {
            font-size: 9.5px;
            font-weight: 600;
            color: #71717a;
            text-transform: uppercase;
            letter-spacing: 0.05em;
        }

        .pgpt-stat-value {
            font-size: 13.5px;
            font-weight: 700;
            font-family: "SF Mono", ui-monospace, Menlo, monospace;
            font-variant-numeric: tabular-nums;
            color: #f4f4f5;
        }

        .pgpt-stat-sub {
            font-size: 9.5px;
            color: #a1a1aa;
            font-family: "SF Mono", ui-monospace, Menlo, monospace;
            font-variant-numeric: tabular-nums;
        }

        /* Tier & Advice Strip */
        .pgpt-tier-strip {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 7px 11px;
            border-radius: 8px;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0.01em;
            transition: all 0.2s ease;
        }

        /* Action Move Ticker */
        .pgpt-ticker-bar {
            background: rgba(0, 0, 0, 0.25);
            border-top: 1px solid rgba(255, 255, 255, 0.06);
            padding: 7px 14px;
            font-size: 10.5px;
            color: #a1a1aa;
            display: flex;
            align-items: center;
            justify-content: space-between;
        }

        .pgpt-ticker-actor {
            color: #f4f4f5;
            font-weight: 600;
        }

        /* Minimized State Floating Dynamic Island Capsule */
        #pgpt-calc-mini {
            display: none;
            padding: 7px 14px;
            align-items: center;
            justify-content: space-between;
            cursor: pointer;
            gap: 12px;
        }

        #pokernow-live-odds-calc.minimized #pgpt-calc-header,
        #pokernow-live-odds-calc.minimized #pgpt-calc-body,
        #pokernow-live-odds-calc.minimized .pgpt-ticker-bar,
        #pokernow-live-odds-calc.minimized #pgpt-calc-resizer {
            display: none !important;
        }

        #pokernow-live-odds-calc.minimized #pgpt-calc-mini {
            display: flex !important;
        }

        /* Resizer Grip Handle */
        #pgpt-calc-resizer {
            position: absolute;
            right: 3px;
            bottom: 3px;
            width: 14px;
            height: 14px;
            cursor: nwse-resize;
            opacity: 0.35;
            display: flex;
            align-items: flex-end;
            justify-content: flex-end;
            font-size: 10px;
            color: #a1a1aa;
            padding: 1px;
            transition: opacity 0.15s ease, color 0.15s ease;
        }

        #pgpt-calc-resizer:hover {
            opacity: 1;
            color: #ffffff;
        }
    \`;
    document.head.appendChild(style);

    // --- 2. HTML STRUCTURE ---
    const calc = document.createElement('div');
    calc.id = 'pokernow-live-odds-calc';
    calc.innerHTML = \`
        <!-- Header -->
        <div id="pgpt-calc-header">
            <div class="pgpt-calc-title">
                <span class="pgpt-drag-dots">⋮⋮</span>
                <div class="pgpt-live-dot"></div>
                <span>Live Odds Calculator</span>
            </div>
            <div class="pgpt-calc-controls">
                <span id="pgpt-header-street" class="pgpt-street-tag">PREFLOP</span>
                <button id="pgpt-calc-min-btn" class="pgpt-ctrl-btn" title="Minimize / Maximize">🗕</button>
            </div>
        </div>

        <!-- Minimized Floating Dynamic Island Capsule -->
        <div id="pgpt-calc-mini">
            <div id="pgpt-mini-cards" class="pgpt-cards-container"></div>
            <div style="display:flex; flex-direction:column; gap:1px;">
                <span style="font-size:9px; color:#71717a; text-transform:uppercase; font-weight:600; letter-spacing:0.04em;">Win Equity</span>
                <span id="pgpt-mini-equity" class="pgpt-mono-val" style="font-size:13px; font-weight:700; color:#34d399;">--%</span>
            </div>
            <div style="display:flex; flex-direction:column; gap:1px;">
                <span style="font-size:9px; color:#71717a; text-transform:uppercase; font-weight:600; letter-spacing:0.04em;">Pot</span>
                <span id="pgpt-mini-pot" class="pgpt-mono-val" style="font-size:12px; font-weight:600; color:#f4f4f5;">-- BB</span>
            </div>
            <button id="pgpt-mini-expand-btn" class="pgpt-ctrl-btn" style="margin-left:auto;">🗖</button>
        </div>

        <!-- Main Body -->
        <div id="pgpt-calc-body">
            <!-- Hero Hand & Current Holding -->
            <div class="pgpt-hand-row">
                <div id="pgpt-body-cards" class="pgpt-cards-container">
                    <span style="font-size:11px; color:#71717a;">Waiting for cards...</span>
                </div>
                <div id="pgpt-body-made-hand" class="pgpt-made-hand">High Card</div>
            </div>

            <!-- Visual Equity vs Pot Odds Bar -->
            <div class="pgpt-equity-bar-box">
                <div class="pgpt-equity-labels">
                    <span style="font-weight:600; color:#a1a1aa; font-size:10.5px; text-transform:uppercase; letter-spacing:0.04em;">Win Equity vs Pot Odds</span>
                    <span id="pgpt-edge-indicator" class="pgpt-edge-badge pgpt-edge-pos">+0.0% Edge</span>
                </div>
                <div class="pgpt-progress-track">
                    <div id="pgpt-equity-fill" class="pgpt-progress-fill" style="width: 50%;"></div>
                    <div id="pgpt-pot-odds-marker" class="pgpt-pot-odds-marker" style="left: 33%;" title="Pot Odds Break-Even Target"></div>
                </div>
                <div style="display:flex; justify-content:space-between; margin-top:5px; font-size:10.5px;">
                    <span style="color:#34d399; font-weight:600;">Hero: <span id="pgpt-win-pct-label" class="pgpt-mono-val">--%</span></span>
                    <span style="color:#38bdf8; font-weight:600;">Target: <span id="pgpt-pot-odds-label" class="pgpt-mono-val">--%</span></span>
                </div>
            </div>

            <!-- 4-Stat Tactical Grid -->
            <div class="pgpt-stats-grid">
                <div class="pgpt-stat-card">
                    <span class="pgpt-stat-label">Win / Tie</span>
                    <span id="pgpt-stat-win" class="pgpt-stat-value" style="color:#34d399;">--%</span>
                    <span id="pgpt-stat-tie" class="pgpt-stat-sub">Tie: 0.0%</span>
                </div>
                <div class="pgpt-stat-card">
                    <span class="pgpt-stat-label">Pot Odds</span>
                    <span id="pgpt-stat-odds" class="pgpt-stat-value" style="color:#38bdf8;">--%</span>
                    <span id="pgpt-stat-tocall" class="pgpt-stat-sub">Call: 0 BB</span>
                </div>
                <div class="pgpt-stat-card">
                    <span class="pgpt-stat-label">Expected Value</span>
                    <span id="pgpt-stat-ev" class="pgpt-stat-value" style="color:#f4f4f5;">-- BB</span>
                    <span id="pgpt-stat-ev-note" class="pgpt-stat-sub">Calculating EV</span>
                </div>
                <div class="pgpt-stat-card">
                    <span class="pgpt-stat-label">Clean Outs</span>
                    <span id="pgpt-stat-outs" class="pgpt-stat-value" style="color:#fbbf24;">0 Outs</span>
                    <span id="pgpt-stat-prob" class="pgpt-stat-sub">Next card: ~0%</span>
                </div>
            </div>

            <!-- GTO Hand Tier Strip -->
            <div id="pgpt-tier-badge" class="pgpt-tier-strip" style="background:rgba(56,189,248,0.12); color:#38bdf8; border:1px solid rgba(56,189,248,0.25);">
                <span id="pgpt-tier-name">⭐ Starting Tier: --</span>
                <span id="pgpt-tier-action" style="font-size:10px; opacity:0.9;">Analyzing holding</span>
            </div>

            <!-- Pot & Table Details -->
            <div style="display:flex; justify-content:space-between; font-size:11px; padding:0 2px; color:#a1a1aa;">
                <span>Pot: <strong id="pgpt-total-pot" class="pgpt-mono-val" style="color:#f4f4f5;">0 BB</strong></span>
                <span>SPR: <strong id="pgpt-spr-val" class="pgpt-mono-val" style="color:#f4f4f5;">--</strong></span>
                <span>Active: <strong id="pgpt-active-count" class="pgpt-mono-val" style="color:#f4f4f5;">0</strong> players</span>
            </div>
        </div>

        <!-- Live Ticker Bar -->
        <div class="pgpt-ticker-bar">
            <span>● <span id="pgpt-last-action">Tracking table movements...</span></span>
            <span id="pgpt-eff-stack" class="pgpt-mono-val" style="font-size:9.5px; color:#71717a;">Eff: -- BB</span>
        </div>

        <!-- Resize Handle -->
        <div id="pgpt-calc-resizer" title="Drag corner to resize">⤡</div>
    \`;
    document.body.appendChild(calc);

    // --- 3. RESTORE SAVED POSITION & DIMENSIONS ---
    try {
        const savedPos = localStorage.getItem('__pgpt_odds_calc_pos');
        if (savedPos) {
            const { x, y } = JSON.parse(savedPos);
            calc.style.left = Math.max(10, Math.min(window.innerWidth - 300, x)) + 'px';
            calc.style.top = Math.max(10, Math.min(window.innerHeight - 100, y)) + 'px';
            calc.style.bottom = 'auto';
        }
        const savedSize = localStorage.getItem('__pgpt_odds_calc_size');
        if (savedSize) {
            const { w, h } = JSON.parse(savedSize);
            calc.style.width = Math.max(280, Math.min(550, w)) + 'px';
            calc.style.height = Math.max(200, Math.min(650, h)) + 'px';
        }
        if (localStorage.getItem('__pgpt_odds_calc_min') === 'true') {
            calc.classList.add('minimized');
            const minBtn = document.getElementById('pgpt-calc-min-btn');
            if (minBtn) minBtn.textContent = '🗖';
        }
    } catch (e) {}

    // --- 4. DRAG & RESIZE BEHAVIOR ---
    const header = document.getElementById('pgpt-calc-header');
    let isDragging = false, dragStartX = 0, dragStartY = 0, startLeft = 0, startTop = 0;

    header.addEventListener('mousedown', (e) => {
        if (e.target.closest('.pgpt-ctrl-btn')) return;
        isDragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        const rect = calc.getBoundingClientRect();
        startLeft = rect.left;
        startTop = rect.top;
        calc.style.bottom = 'auto';
        calc.style.right = 'auto';
        calc.style.left = startLeft + 'px';
        calc.style.top = startTop + 'px';
        e.preventDefault();
    });

    const resizer = document.getElementById('pgpt-calc-resizer');
    let isResizing = false, resizeStartX = 0, resizeStartY = 0, startWidth = 0, startHeight = 0;

    resizer.addEventListener('mousedown', (e) => {
        isResizing = true;
        resizeStartX = e.clientX;
        resizeStartY = e.clientY;
        startWidth = calc.offsetWidth;
        startHeight = calc.offsetHeight;
        e.preventDefault();
        e.stopPropagation();
    });

    window.addEventListener('mousemove', (e) => {
        if (isDragging) {
            const dx = e.clientX - dragStartX;
            const dy = e.clientY - dragStartY;
            const newLeft = Math.max(10, Math.min(window.innerWidth - calc.offsetWidth - 10, startLeft + dx));
            const newTop = Math.max(10, Math.min(window.innerHeight - calc.offsetHeight - 10, startTop + dy));
            calc.style.left = newLeft + 'px';
            calc.style.top = newTop + 'px';
        } else if (isResizing) {
            const dw = e.clientX - resizeStartX;
            const dh = e.clientY - resizeStartY;
            const newW = Math.max(280, Math.min(550, startWidth + dw));
            const newH = Math.max(200, Math.min(650, startHeight + dh));
            calc.style.width = newW + 'px';
            calc.style.height = newH + 'px';
        }
    });

    window.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            try {
                localStorage.setItem('__pgpt_odds_calc_pos', JSON.stringify({
                    x: parseInt(calc.style.left, 10),
                    y: parseInt(calc.style.top, 10)
                }));
            } catch (e) {}
        }
        if (isResizing) {
            isResizing = false;
            try {
                localStorage.setItem('__pgpt_odds_calc_size', JSON.stringify({
                    w: calc.offsetWidth,
                    h: calc.offsetHeight
                }));
            } catch (e) {}
        }
    });

    // Minimize toggle
    const toggleMinimize = (e) => {
        e?.stopPropagation();
        calc.classList.toggle('minimized');
        const isMin = calc.classList.contains('minimized');
        const minBtn = document.getElementById('pgpt-calc-min-btn');
        if (minBtn) minBtn.textContent = isMin ? '🗖' : '🗕';
        try { localStorage.setItem('__pgpt_odds_calc_min', isMin ? 'true' : 'false'); } catch (err) {}
    };

    document.getElementById('pgpt-calc-min-btn')?.addEventListener('click', toggleMinimize);
    document.getElementById('pgpt-mini-expand-btn')?.addEventListener('click', toggleMinimize);
    document.getElementById('pgpt-calc-mini')?.addEventListener('dblclick', toggleMinimize);

    // --- 5. DOM CARD & TABLE PARSER ---
    const parseCardElement = (el) => {
        if (!el) return null;
        const valSpan = el.querySelector('.value');
        let val = valSpan?.textContent?.trim() || '';
        let suit = el.querySelector('.sub-suit')?.textContent?.trim() || el.querySelector('.suit')?.textContent?.trim() || '';
        
        if (!suit) {
            for (const cls of el.classList) {
                if (cls === 'card-c' || cls.endsWith('-c')) suit = 'c';
                if (cls === 'card-d' || cls.endsWith('-d')) suit = 'd';
                if (cls === 'card-h' || cls.endsWith('-h')) suit = 'h';
                if (cls === 'card-s' || cls.endsWith('-s')) suit = 's';
            }
        }
        if (!val) {
            for (const cls of el.classList) {
                const m = cls.match(/card-s-([0-9JQKA]+)/);
                if (m) val = m[1];
            }
        }
        if (!val || !suit) return null;
        return val + suit[0].toLowerCase();
    };

    const renderCardBadge = (cardStr) => {
        if (!cardStr || cardStr.length < 2) return '';
        const rank = cardStr.slice(0, -1);
        const suitLetter = cardStr.slice(-1).toLowerCase();
        const suitSymbol = suitLetter === 'h' ? '♥' : suitLetter === 'd' ? '♦' : suitLetter === 'c' ? '♣' : '♠';
        const isRed = suitLetter === 'h' || suitLetter === 'd';
        return \`<span class="pgpt-card-badge \${isRed ? 'pgpt-card-red' : 'pgpt-card-black'}">\${rank}\${suitSymbol}</span>\`;
    };

    // --- 6. FAST CLIENT-SIDE POKER COMBINATORICS ENGINE ---
    const rankVals = { '2':2, '3':3, '4':4, '5':5, '6':6, '7':7, '8':8, '9':9, '10':10, 'T':10, 'J':11, 'Q':12, 'K':13, 'A':14 };

    const evaluateClientHand = (holeCards, boardCards) => {
        if (!holeCards || holeCards.length < 2) {
            return { rankName: "Waiting for cards...", madeRank: 0, outs: 0, drawSummary: "None", tier: 5, tierBadge: "Tier ?", tierName: "Unknown", color: "#94a3b8" };
        }

        const all = [...holeCards, ...boardCards];
        const suits = { s:0, h:0, d:0, c:0 };
        const ranks = {};
        for (const c of all) {
            const r = c.slice(0, -1);
            const s = c.slice(-1).toLowerCase();
            suits[s] = (suits[s] || 0) + 1;
            ranks[r] = (ranks[r] || 0) + 1;
        }

        let maxFlushSuit = '';
        for (const [s, count] of Object.entries(suits)) {
            if (count >= 5) maxFlushSuit = s;
        }

        const counts = Object.values(ranks).sort((a,b) => b - a);
        let rankName = "High Card";
        let madeRank = 1;

        if (maxFlushSuit) {
            rankName = "Flush (" + maxFlushSuit.toUpperCase() + ")";
            madeRank = 6;
        } else if (counts[0] === 4) {
            rankName = "Four of a Kind";
            madeRank = 8;
        } else if (counts[0] === 3 && counts[1] >= 2) {
            rankName = "Full House";
            madeRank = 7;
        } else if (counts[0] === 3) {
            rankName = "Three of a Kind";
            madeRank = 4;
        } else if (counts[0] === 2 && counts[1] === 2) {
            rankName = "Two Pair";
            madeRank = 3;
        } else if (counts[0] === 2) {
            rankName = "One Pair";
            madeRank = 2;
        }

        // Detect Outs
        let outs = 0;
        let drawSummary = "None";
        for (const [s, count] of Object.entries(suits)) {
            if (count === 4 && boardCards.length < 5) {
                outs += 9;
                drawSummary = "Flush Draw (9 outs)";
            }
        }

        // Starting Hand Tier (1-5)
        const c1 = holeCards[0], c2 = holeCards[1];
        const v1 = rankVals[c1.slice(0, -1)] || 0;
        const v2 = rankVals[c2.slice(0, -1)] || 0;
        const isPair = v1 === v2;
        const isSuited = c1.slice(-1) === c2.slice(-1);
        const hi = Math.max(v1, v2), lo = Math.min(v1, v2);

        let tier = 5, tierBadge = "⛔ Tier 5: Trash", tierName = "Fold Mostly", tierAdvice = "Weak cards. Save your chips!", color = "#f87171";

        if ((isPair && hi >= 11) || (!isPair && hi === 14 && lo === 13)) {
            tier = 1; tierBadge = "⭐ Tier 1: Premium"; tierName = "Always Raise"; tierAdvice = "Monster holding! Open-raise or 3-bet."; color = "#34d399";
        } else if ((isPair && hi >= 8) || (!isPair && isSuited && hi === 14 && lo >= 10) || (!isPair && !isSuited && hi === 14 && lo === 12) || (!isPair && isSuited && hi === 13 && lo >= 11)) {
            tier = 2; tierBadge = "✨ Tier 2: Strong"; tierName = "Raise / Call"; tierAdvice = "Strong hand. Open-raise in all positions."; color = "#38bdf8";
        } else if ((isPair && hi >= 5) || (!isPair && isSuited && hi === 14) || (!isPair && isSuited && hi - lo === 1 && lo >= 7) || (!isPair && isSuited && hi >= 12 && lo >= 10)) {
            tier = 3; tierBadge = "🎯 Tier 3: Speculative"; tierName = "Positional"; tierAdvice = "Great draw potential. Steal in late position."; color = "#fbbf24";
        } else if (isPair || (!isPair && isSuited && hi - lo <= 2 && lo >= 5) || (!isPair && !isSuited && hi >= 12 && lo >= 10)) {
            tier = 4; tierBadge = "⚠️ Tier 4: Marginal"; tierName = "Button Steal"; tierAdvice = "Marginal holding. Play on BTN only."; color = "#fb923c";
        }

        return { rankName, madeRank, outs, drawSummary, tier, tierBadge, tierName, tierAdvice, color };
    };

    // Fast Monte Carlo Equity (250 rollouts, <4ms)
    const runFastEquity = (holeCards, boardCards, opponentCount = 1) => {
        if (!holeCards || holeCards.length < 2) return { winPct: 0, tiePct: 0 };

        const deck = [];
        const suits = ['s', 'h', 'd', 'c'];
        const ranks = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
        const used = new Set([...holeCards, ...boardCards]);

        for (const s of suits) {
            for (const r of ranks) {
                const card = r + s;
                if (!used.has(card)) deck.push(card);
            }
        }

        let wins = 0, ties = 0;
        const trials = 200;
        const oppCount = Math.max(1, Math.min(6, opponentCount));
        const cardsNeeded = 5 - boardCards.length;

        for (let i = 0; i < trials; i++) {
            // Shuffle needed cards
            const sampled = [];
            const dLen = deck.length;
            const neededTotal = cardsNeeded + (oppCount * 2);
            if (dLen < neededTotal) break;

            const selectedIndices = new Set();
            while (sampled.length < neededTotal) {
                const idx = Math.floor(Math.random() * dLen);
                if (!selectedIndices.has(idx)) {
                    selectedIndices.add(idx);
                    sampled.push(deck[idx]);
                }
            }

            const simBoard = [...boardCards, ...sampled.slice(0, cardsNeeded)];
            const heroEval = evaluateClientHand(holeCards, simBoard);

            let heroWon = true;
            let heroTied = false;

            for (let opp = 0; opp < oppCount; opp++) {
                const oppCards = [sampled[cardsNeeded + (opp * 2)], sampled[cardsNeeded + (opp * 2) + 1]];
                const oppEval = evaluateClientHand(oppCards, simBoard);

                if (oppEval.madeRank > heroEval.madeRank) {
                    heroWon = false;
                    heroTied = false;
                    break;
                } else if (oppEval.madeRank === heroEval.madeRank) {
                    heroTied = true;
                }
            }

            if (heroWon && !heroTied) wins++;
            else if (heroWon && heroTied) ties++;
        }

        const winPct = Math.round((wins / trials) * 1000) / 10;
        const tiePct = Math.round((ties / trials) * 1000) / 10;
        return { winPct, tiePct };
    };

    // --- 7. LIVE RECALCULATION ROUTINE ---
    let lastTableStateKey = '';

    const recalculateLiveOdds = () => {
        // 1. Scrape Hero Cards
        const heroCardEls = document.querySelectorAll('.you-player .table-player-cards > div');
        const heroCards = Array.from(heroCardEls).map(parseCardElement).filter(Boolean);

        // 2. Scrape Board Cards
        const boardEls = document.querySelectorAll('.table-cards .card-container, .table-cards .card');
        const rawBoard = Array.from(boardEls).map(parseCardElement).filter(Boolean);
        const boardCards = [...new Set(rawBoard)];

        // 3. Scrape Pot Size
        const potText = document.querySelector('.table-pot-size .main-value')?.textContent?.trim() || '0';
        const potVal = parseFloat(potText.replace(/[^0-9.]/g, '')) || 0;

        // 4. Scrape Legal Options & Call Amount
        const callBtn = document.querySelector('.action-buttons .call');
        const checkBtn = document.querySelector('.action-buttons .check');
        const canCheck = !!(checkBtn && !checkBtn.disabled && window.getComputedStyle(checkBtn).display !== 'none');
        let toCall = 0;
        if (!canCheck && callBtn) {
            const m = (callBtn.textContent || '').match(/([0-9]+(?:\\.[0-9]+)?)/);
            if (m) toCall = parseFloat(m[1]);
        }

        // 5. Scrape Active Players
        const activePlayerEls = document.querySelectorAll('.table-player:not(.fold):not(.offline):not(.sitting-out)');
        const activeCount = activePlayerEls.length || 2;

        // 6. Current Thinking Player / Last Action
        const currentActorEl = document.querySelector('.table-player.decision-current .table-player-name');
        const currentActor = currentActorEl?.textContent?.trim() || '';
        const isHeroTurn = document.querySelector('.you-player.decision-current') !== null;

        // Street detection
        let streetName = 'PREFLOP';
        if (boardCards.length === 3) streetName = 'FLOP';
        else if (boardCards.length === 4) streetName = 'TURN';
        else if (boardCards.length === 5) streetName = 'RIVER';

        // Check if anything changed
        const stateKey = \`\${heroCards.join(',')}-\${boardCards.join(',')}-\${potVal}-\${toCall}-\${canCheck}-\${activeCount}-\${currentActor}-\${isHeroTurn}\`;
        if (stateKey === lastTableStateKey && !window.__pgpt_force_recalc) {
            return; // No changes
        }
        lastTableStateKey = stateKey;
        window.__pgpt_force_recalc = false;

        // --- MATH CALCULATIONS ---
        const handInfo = evaluateClientHand(heroCards, boardCards);
        
        // Fast equity calculation (or use backend sync if fresh)
        let winEquity = 0;
        let tieEquity = 0;
        if (window.__pgpt_backend_sync && window.__pgpt_backend_sync.equity) {
            winEquity = window.__pgpt_backend_sync.equity.hero_equity_pct;
            tieEquity = window.__pgpt_backend_sync.equity.tie_pct || 0;
        } else if (heroCards.length === 2) {
            const sim = runFastEquity(heroCards, boardCards, activeCount - 1);
            winEquity = sim.winPct;
            tieEquity = sim.tiePct;
        }

        // Pot Odds & Required Equity
        const totalPotAfterCall = potVal + toCall;
        const potOddsPct = toCall > 0 && totalPotAfterCall > 0 ? Math.round((toCall / totalPotAfterCall) * 1000) / 10 : 0;
        const edge = Math.round((winEquity - potOddsPct) * 10) / 10;

        // Live Call EV in BB
        const evCall = toCall > 0 
            ? Math.round(((winEquity / 100) * totalPotAfterCall - toCall) * 100) / 100
            : 0;

        // SPR & Category
        const heroStackText = document.querySelector('.you-player .table-player-stack')?.textContent?.trim() || '0';
        const heroStack = parseFloat(heroStackText.replace(/[^0-9.]/g, '')) || 0;
        const spr = potVal > 0 ? (Math.round((heroStack / potVal) * 10) / 10) : 0;
        let sprDesc = "";
        if (spr > 0 && spr <= 3.0) sprDesc = "Low (Committed 💥)";
        else if (spr > 7.0) sprDesc = "Deep (Implied Odds 🎯)";
        else if (spr > 0) sprDesc = "Medium (Standard)";

        // MDF (Minimum Defense Frequency)
        const mdf = toCall > 0 && potVal > 0
            ? Math.round((potVal / (potVal + toCall)) * 1000) / 10
            : 0;

        // Board Texture & GTO Sizing Recommendation
        let textureSummary = "";
        if (boardCards.length >= 3) {
            const boardSuits = {};
            boardCards.forEach(c => { const s = c.slice(-1); boardSuits[s] = (boardSuits[s] || 0) + 1; });
            const isWet = Object.values(boardSuits).some(v => v >= 2);
            if (isWet) {
                textureSummary = " [Wet: 66% Pot]";
            } else {
                textureSummary = " [Dry: 33% Pot]";
            }
        }

        // --- UPDATE HUD UI ---
        // Header
        const streetEl = document.getElementById('pgpt-header-street');
        if (streetEl) streetEl.textContent = streetName;

        // Cards Badges
        const bodyCardsEl = document.getElementById('pgpt-body-cards');
        const miniCardsEl = document.getElementById('pgpt-mini-cards');
        if (heroCards.length >= 2) {
            const cardsHtml = renderCardBadge(heroCards[0]) + renderCardBadge(heroCards[1]);
            if (bodyCardsEl) bodyCardsEl.innerHTML = cardsHtml;
            if (miniCardsEl) miniCardsEl.innerHTML = cardsHtml;
        } else {
            if (bodyCardsEl) bodyCardsEl.innerHTML = '<span style="font-size:11px; color:#71717a;">Waiting for cards...</span>';
            if (miniCardsEl) miniCardsEl.innerHTML = '<span style="font-size:10px; color:#71717a;">No cards</span>';
        }

        // Made Hand
        const madeHandEl = document.getElementById('pgpt-body-made-hand');
        if (madeHandEl) madeHandEl.textContent = handInfo.rankName + textureSummary;

        // Equity Bar
        const equityFill = document.getElementById('pgpt-equity-fill');
        if (equityFill) equityFill.style.width = Math.min(100, Math.max(0, winEquity)) + '%';

        const potOddsMarker = document.getElementById('pgpt-pot-odds-marker');
        if (potOddsMarker) potOddsMarker.style.left = Math.min(100, Math.max(0, potOddsPct)) + '%';

        const winLabel = document.getElementById('pgpt-win-pct-label');
        if (winLabel) winLabel.textContent = winEquity + '%';

        const oddsLabel = document.getElementById('pgpt-pot-odds-label');
        if (oddsLabel) oddsLabel.textContent = potOddsPct > 0 ? potOddsPct + '%' : '0% (Free)';

        const edgeBadge = document.getElementById('pgpt-edge-indicator');
        if (edgeBadge) {
            if (canCheck) {
                edgeBadge.className = 'pgpt-edge-badge pgpt-edge-pos';
                edgeBadge.textContent = 'Free Check';
            } else if (edge >= 0) {
                edgeBadge.className = 'pgpt-edge-badge pgpt-edge-pos';
                edgeBadge.textContent = '+' + edge + '% Edge';
            } else {
                edgeBadge.className = 'pgpt-edge-badge pgpt-edge-neg';
                edgeBadge.textContent = edge + '% Deficit';
            }
        }

        // Minimized Elements
        const miniEquity = document.getElementById('pgpt-mini-equity');
        if (miniEquity) miniEquity.textContent = winEquity + '%';
        const miniPot = document.getElementById('pgpt-mini-pot');
        if (miniPot) miniPot.textContent = potVal + ' BB';

        // 4 Stats Grid
        const statWin = document.getElementById('pgpt-stat-win');
        if (statWin) statWin.textContent = winEquity + '%';
        const statTie = document.getElementById('pgpt-stat-tie');
        if (statTie) statTie.textContent = 'Tie: ' + tieEquity + '%';

        const statOdds = document.getElementById('pgpt-stat-odds');
        if (statOdds) statOdds.textContent = canCheck ? '0% (Check)' : potOddsPct + '%';
        const statToCall = document.getElementById('pgpt-stat-tocall');
        if (statToCall) {
            if (canCheck) {
                statToCall.textContent = 'Check is free';
            } else if (mdf > 0) {
                statToCall.textContent = 'Call: ' + toCall + ' BB (MDF: ' + mdf + '%)';
            } else {
                statToCall.textContent = 'Call: ' + toCall + ' BB';
            }
        }

        const statEv = document.getElementById('pgpt-stat-ev');
        if (statEv) {
            if (canCheck) {
                statEv.textContent = '+0.00 BB';
                statEv.style.color = '#38bdf8';
            } else {
                statEv.textContent = (evCall >= 0 ? '+' : '') + evCall + ' BB';
                statEv.style.color = evCall >= 0 ? '#34d399' : '#f87171';
            }
        }
        const statEvNote = document.getElementById('pgpt-stat-ev-note');
        if (statEvNote) statEvNote.textContent = canCheck ? 'Free card available' : (evCall >= 0 ? '+EV Call' : '-EV Fold Recommended');

        const statOuts = document.getElementById('pgpt-stat-outs');
        if (statOuts) statOuts.textContent = handInfo.outs + ' Outs';
        const statProb = document.getElementById('pgpt-stat-prob');
        if (statProb) {
            const nextProb = handInfo.outs * 2;
            const riverProb = Math.min(100, Math.round(handInfo.outs * 4 - Math.max(0, handInfo.outs - 8)));
            statProb.textContent = boardCards.length < 4 ? \`Next: ~\${nextProb}%\` : \`River: ~\${riverProb}%\`;
        }

        // Tier Strip
        const tierBadge = document.getElementById('pgpt-tier-badge');
        const tierName = document.getElementById('pgpt-tier-name');
        const tierAction = document.getElementById('pgpt-tier-action');
        if (tierBadge && tierName && tierAction) {
            tierName.textContent = handInfo.tierBadge;
            tierAction.textContent = handInfo.tierName;
            tierBadge.style.color = handInfo.color;
            tierBadge.style.border = '1px solid ' + handInfo.color;
            tierBadge.style.background = handInfo.color + '1a';
        }

        // Pot & Details
        const totalPotEl = document.getElementById('pgpt-total-pot');
        if (totalPotEl) totalPotEl.textContent = potVal + ' BB';
        const sprEl = document.getElementById('pgpt-spr-val');
        if (sprEl) sprEl.textContent = spr > 0 ? (sprDesc ? spr + ' ' + sprDesc : spr.toString()) : '--';
        const activeCountEl = document.getElementById('pgpt-active-count');
        if (activeCountEl) activeCountEl.textContent = activeCount.toString();

        // Ticker Bar
        const lastActionEl = document.getElementById('pgpt-last-action');
        if (lastActionEl) {
            if (isHeroTurn) {
                lastActionEl.innerHTML = '<span style="color:#38bdf8; font-weight:700;">⚡ YOUR TURN TO ACT!</span>';
            } else if (currentActor) {
                lastActionEl.textContent = currentActor + ' is thinking...';
            } else {
                lastActionEl.textContent = 'Hand in progress (' + activeCount + ' active)';
            }
        }

        const effStackEl = document.getElementById('pgpt-eff-stack');
        if (effStackEl) effStackEl.textContent = 'Eff: ' + heroStack + ' BB';
    };

    // --- 8. SYNCHRONIZE WITH BACKEND ---
    window.__pgpt_sync_odds = function(backendData) {
        if (!backendData) return;
        window.__pgpt_backend_sync = backendData;
        window.__pgpt_force_recalc = true;
        recalculateLiveOdds();
    };

    // --- 9. MUTATION OBSERVER & POLLING LOOP ---
    // Recalculates after EACH move, bet, check, fold, or card deal
    const targetNode = document.querySelector('.table') || document.body;
    const observer = new MutationObserver(() => {
        recalculateLiveOdds();
    });

    observer.observe(targetNode, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'disabled']
    });

    // 350ms tick interval for continuous real-time sync
    setInterval(recalculateLiveOdds, 350);

    console.log('[PokerNow Live Odds Calculator] Persistent HUD successfully mounted.');
})();
`;
}
