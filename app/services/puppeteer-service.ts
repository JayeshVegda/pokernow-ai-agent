import puppeteer from 'puppeteer';

import { computeTimeout, sleep } from '../helpers/bot-helper.ts';
import { getLiveOddsHudScript, MultiTierSuggestion, SessionHistorySummary } from './analysis/index.ts';

import type { Response } from '../utils/error-handling-utils.ts';

interface GameInfo {
    game_type: string,
    big_blind: number,
    small_blind: number,
}

export class PuppeteerService {
    private default_timeout: number;
    private headless_flag: boolean;
    private use_existing_browser: boolean;
    private debugging_port: number;

    private browser!: puppeteer.Browser;
    private page!: puppeteer.Page;

    constructor(default_timeout: number, headless_flag: boolean, use_existing_browser: boolean = false, debugging_port: number = 9222) {
        this.default_timeout = default_timeout;
        this.headless_flag = headless_flag;
        this.use_existing_browser = use_existing_browser;
        this.debugging_port = debugging_port;
    }

    async init(): Promise<void> {
        if (this.use_existing_browser) {
            this.browser = await puppeteer.connect({
                browserURL: `http://localhost:${this.debugging_port}`,
                defaultViewport: null,
            });
            // Use the first available page as a placeholder; navigateToGame will find the right tab.
            const pages = await this.browser.pages();
            this.page = pages[0] ?? await this.browser.newPage();
        } else {
            this.browser = await puppeteer.launch({
                defaultViewport: null,
                headless: this.headless_flag
            });
            this.page = await this.browser.newPage();
        }
    }

    async closeBrowser(): Promise<void> {
        if (this.use_existing_browser) {
            // Don't close the user's browser – just disconnect.
            this.browser.disconnect();
        } else {
            await this.browser.close();
        }
    }
    
    getPage(): puppeteer.Page {
        return this.page;
    }

    getCurrentGameId(): string {
        if (!this.page) return "";
        const url = this.page.url();
        const match = url.match(/\/games\/([a-zA-Z0-9_-]+)/);
        return match ? match[1] : "";
    }

    async findGameTab(): Promise<{ page: puppeteer.Page, game_id: string } | null> {
        if (!this.browser) return null;
        try {
            const pages = await this.browser.pages();
            for (const p of pages) {
                const url = p.url();
                const match = url.match(/\/games\/([a-zA-Z0-9_-]+)/);
                if (match && match[1]) {
                    return { page: p, game_id: match[1] };
                }
            }
        } catch (e) {
            // Ignore error
        }
        return null;
    }
    
    async navigateToGame<D, E=Error>(game_id: string): Response<D, E> {
        if (this.use_existing_browser) {
            const pages = await this.browser.pages();
            let match = game_id ? pages.find(p => p.url().includes(game_id)) : undefined;
            if (!match) {
                match = pages.find(p => p.url().match(/\/games\/[a-zA-Z0-9_-]+/));
            }
            if (match) {
                this.page = match;
                await this.page.bringToFront();
                try {
                    const client = await this.page.createCDPSession();
                    await client.send('Emulation.clearDeviceMetricsOverride');
                } catch {}
                return {
                    code: "success",
                    data: null as D,
                    msg: `Connected to open PokerNow tab: ${this.page.url()}`
                };
            }
        }

        if (!game_id) {
            return {
                code: "error",
                error: new Error("Game id cannot be empty.") as E
            }
        }

        const targetUrl = `https://www.pokernow.com/games/${game_id}`;

        if (this.use_existing_browser) {
            const pages = await this.browser.pages();
            this.page = pages[0] ?? await this.browser.newPage();
            await this.page.goto(targetUrl);
            await this.page.bringToFront();
            try {
                const client = await this.page.createCDPSession();
                await client.send('Emulation.clearDeviceMetricsOverride');
            } catch {}
        } else {
            await this.page.goto(targetUrl);
            try {
                const client = await this.page.createCDPSession();
                await client.send('Emulation.clearDeviceMetricsOverride');
            } catch {}
        }

        return {
            code: "success",
            data: null as D,
            msg: `Successfully opened PokerNow game with id ${game_id}.`
        }
    }
    
    async waitForGameInfo<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector('.game-infos > .blind-value-ctn > .blind-value', {timeout: this.default_timeout * 30});
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to wait for game information.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully waited for game information."
        }
    }
    
    async getGameInfo<D, E=Error>(): Response<D, E> {
        var game_info;
        try {
            game_info = await this.page.$eval(".game-infos > .blind-value-ctn > .blind-value", (div: any) => div.textContent);
        } catch (err) {
            return {
                code: "error",
                error: new Error("Could not get game info.") as E
            }
        }
        return {
            code: "success",
            data: game_info as D,
            msg: "Successfully grabbed the game info."
        }
    }
    
    convertGameInfo(game_info: string): GameInfo {
        const re = RegExp("([A-Z]+)~\\s([0-9]+)\\s\/\\s([0-9]+)");
        const matches = re.exec(game_info);
        if (matches && matches.length == 4) {
            return {game_type: matches[1], big_blind: Number(matches[3]), small_blind: Number(matches[2])};
        } else {
            throw new Error("Failed to convert game info.");
        }
    }
    
    // send enter table request as non-host player
    async sendEnterTableRequest<D, E=Error>(name: string, stack_size: number): Response<D, E> {
        if (name.length < 2 || name.length > 14) {
            return {
                code: "error",
                error: new Error("Player name must be betwen 2 and 14 characters long.") as E
            }
        }
        try {
            await this.page.waitForSelector(".table-player-seat-button", {timeout: this.default_timeout * 4});
            await this.page.$eval(".table-player-seat-button", (button: any) => button.click());
        } catch (err) {
            return {
                code: "error",
                error: new Error("Could not find open seat.") as E
            }
        }
        await this.page.waitForSelector('.selected .popover-1.request-ingress-popover', {timeout: this.default_timeout * 4});
        await this.page.focus('.selected input[placeholder="Your Name"]');
        await this.page.keyboard.type(name);
        await this.page.focus('.selected input[placeholder="Intended Stack"]');
        await this.page.keyboard.type(stack_size.toString())
        await this.page.$eval('.selected .form-1 button[type="submit"]', (button: any) => button.click());
        try {
            await this.page.waitForSelector(".alert-1-buttons > button", {timeout: this.default_timeout});
            await this.page.$eval(".alert-1-buttons > button", (button: any) => button.click());
        } catch (err) {
            var message = "Table ingress unsuccessful."
            if (await this.page.$('.selected .form-2-input-control:nth-child(1) > .error-message')) {
                message = "Player name must be unique to game.";
            }
            await this.page.$eval(".selected > .table-player-seat-button", (button: any) => button.click());
            return {
                code: "error",
                error: new Error(message) as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Table ingress request successfully sent."
        }
    }
    
    async waitForTableEntry<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".you-player", {timeout: this.default_timeout * 120});
        } catch (err) {
            return {
                code: "error",
                error: new Error("Table ingress request not accepted by host.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully entered table."
        }
    }

    /** Get the display name of the "you" player (current user in this browser). */
    async getYouPlayerName<D, E=Error>(): Response<D, E> {
        try {
            const name = await this.page.$eval(
                ".you-player .table-player-name",
                (el: any) => el?.textContent?.trim() || ""
            );
            return {
                code: "success",
                data: name as D,
                msg: "Got current player name."
            };
        } catch (err) {
            return {
                code: "error",
                error: new Error("Could not get current player name.") as E
            };
        }
    }

    /**
     * Injects or updates a prominent suggestion badge on the page.
     * Displays main action, sizing, probability & odds HUD, and expandable tactical rationale.
     */
    async injectSuggestion(
        actionStr: string,
        betSizeInBBs: number,
        reason: string = "",
        bigBlind: number = 0,
        metrics?: {
            potOddsPct?: number;
            heroEquityPct?: number;
            evCallBb?: number;
            outsCount?: number;
            drawSummary?: string;
            madeHand?: string;
        },
        coach?: any,
        isPending: boolean = false,
        tierBreakdown?: MultiTierSuggestion | null,
        sessionHistory?: SessionHistorySummary | null
    ): Promise<void> {
        const label = actionStr.toUpperCase();
        let sub = "";
        let chipSub = "";
        if (betSizeInBBs > 0) {
            sub = ` ${betSizeInBBs} BB`;
            if (bigBlind > 0) {
                const chips = Math.round(betSizeInBBs * bigBlind * 10) / 10;
                chipSub = ` (= ${chips} chips)`;
            }
        }
        const mainText = `🤖 ${label}${sub}`;
        const chipHint = chipSub;
        const metricsData = metrics || null;
        const coachData = coach || null;
        const pendingStatus = isPending;
        const tierData = tierBreakdown || null;
        const historyData = sessionHistory || null;

        await this.page.evaluate((mainText: string, reason: string, chipHint: string, metrics: any, coach: any, isPending: boolean, tierData: any, historyData: any) => {
            const id = "pokernow-gpt-suggestion";

            // Inject styles once
            if (!document.getElementById("pokernow-gpt-style")) {
                const style = document.createElement("style");
                style.id = "pokernow-gpt-style";
                style.textContent = `
                    @keyframes pgpt-fadein {
                        from { opacity: 0; transform: translateY(-6px) scale(0.98); }
                        to   { opacity: 1; transform: translateY(0) scale(1); }
                    }
                    .pgpt-tab-bar {
                        display: flex;
                        gap: 3px;
                        background: rgba(255, 255, 255, 0.05);
                        padding: 3px;
                        border-radius: 9px;
                        margin-bottom: 10px;
                        border: 1px solid rgba(255, 255, 255, 0.06);
                    }
                    .pgpt-tab-btn {
                        flex: 1;
                        background: transparent;
                        border: none;
                        color: #a1a1aa;
                        font-size: 10.5px;
                        font-weight: 500;
                        padding: 5px 4px;
                        border-radius: 7px;
                        cursor: pointer;
                        text-align: center;
                        transition: all 0.15s cubic-bezier(0.16, 1, 0.3, 1);
                        font-family: inherit;
                        white-space: nowrap;
                    }
                    .pgpt-tab-btn:hover {
                        color: #f4f4f5;
                        background: rgba(255, 255, 255, 0.06);
                    }
                    .pgpt-tab-btn.active {
                        color: #ffffff;
                        background: rgba(255, 255, 255, 0.14);
                        font-weight: 600;
                        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
                    }
                    .pgpt-panel {
                        display: none;
                    }
                    .pgpt-panel.active {
                        display: block;
                    }
                    .pgpt-progress-bg {
                        background: rgba(255, 255, 255, 0.08);
                        border-radius: 999px;
                        height: 6px;
                        overflow: hidden;
                        margin-top: 5px;
                    }
                    .pgpt-progress-fill {
                        height: 100%;
                        border-radius: 999px;
                        transition: width 0.35s cubic-bezier(0.16, 1, 0.3, 1);
                    }
                    .pgpt-mono {
                        font-family: "SF Mono", ui-monospace, Menlo, Monaco, Consolas, monospace;
                        font-variant-numeric: tabular-nums;
                    }
                    .pgpt-callout {
                        background: rgba(255, 255, 255, 0.035);
                        border: 1px solid rgba(255, 255, 255, 0.07);
                        border-radius: 8px;
                        padding: 9px 12px;
                        margin: 7px 0;
                        font-size: 11.5px;
                        line-height: 1.45;
                        color: #e4e4e7;
                    }
                    .pgpt-callout-blue { border-left: 3px solid #38bdf8; }
                    .pgpt-callout-amber { border-left: 3px solid #fbbf24; }
                    .pgpt-callout-purple { border-left: 3px solid #c084fc; }
                `;
                document.head.appendChild(style);
            }

            let el = document.getElementById(id) as HTMLElement | null;
            if (!el) {
                el = document.createElement("div");
                el.id = id;
                document.body.appendChild(el);
            }

            // Restore saved user position or default to top-right
            const savedPos = (window as any).__pgpt_pos || { top: "16px", right: "16px", left: "auto" };
            el.style.cssText = [
                "position: fixed",
                `top: ${savedPos.top}`,
                `left: ${savedPos.left}`,
                `right: ${savedPos.right}`,
                "z-index: 999999",
                "border-radius: 16px",
                "font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', -system-ui, 'Inter', 'Segoe UI', sans-serif",
                "width: 375px",
                "max-width: 95vw",
                "cursor: default",
                "transition: opacity 0.25s ease, background 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease",
                "backdrop-filter: blur(28px) saturate(190%)",
                "-webkit-backdrop-filter: blur(28px) saturate(190%)",
                "background: rgba(18, 18, 22, 0.90)",
                "border: 1px solid rgba(255, 255, 255, 0.12)",
                "box-shadow: 0 28px 56px -12px rgba(0, 0, 0, 0.85), inset 0 1px 0 rgba(255, 255, 255, 0.16), inset 0 0 0 1px rgba(255, 255, 255, 0.04)",
                "user-select: none",
                "box-sizing: border-box",
            ].join(";");

            el.style.opacity = "1";
            el.style.animation = "pgpt-fadein 0.2s cubic-bezier(0.16, 1, 0.3, 1)";

            // 1. Verdict Badge
            let verdictHtml = "";
            if (coach && coach.verdict) {
                verdictHtml = `
                    <div style="display:inline-flex;align-items:center;gap:6px;background:${coach.verdict.badgeBg};border:1px solid ${coach.verdict.badgeColor}55;color:${coach.verdict.badgeColor};border-radius:8px;padding:4px 10px;font-size:11px;font-weight:600;letter-spacing:0.02em;">
                        <span>${coach.verdict.icon}</span> <span>${coach.verdict.label}</span>
                    </div>
                `;
            }

            // 2. Position & Hand Tier Bar
            let positionAndTierHtml = "";
            if (coach) {
                const posStr = coach.positionLabel || "In Hand";
                const tierBadge = coach.handTier ? `
                    <span style="background:${coach.handTier.bg};color:${coach.handTier.color};border:1px solid ${coach.handTier.color}44;font-weight:600;padding:2px 8px;border-radius:6px;font-size:10px;">
                        ${coach.handTier.tierBadge}
                    </span>
                ` : "";
                positionAndTierHtml = `
                    <div style="display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.07);border-radius:8px;padding:6px 10px;margin-bottom:10px;font-size:11px;">
                        <span style="color:#d4d4d8;font-weight:500;">📍 <b>${posStr}</b></span>
                        ${tierBadge}
                    </div>
                `;
            }

            // 3. Multi-Tier Suggestion Breakdown
            let multiTierHtml = "";
            if (tierData) {
                const t1 = tierData.tier1;
                const t2 = tierData.tier2;
                const t3 = tierData.tier3;
                multiTierHtml = `
                    <div style="background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:9px 11px;margin-bottom:10px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;">
                            <span style="font-size:10px;font-weight:700;color:#e4e4e7;text-transform:uppercase;letter-spacing:0.04em;">⚖️ Decision Tiers Breakdown</span>
                            <span class="pgpt-mono" style="font-size:9.5px;color:#a1a1aa;background:rgba(255,255,255,0.06);padding:1px 6px;border-radius:4px;">🎯 ${tierData.consensusAction}</span>
                        </div>
                        <!-- T1 Reflex -->
                        <div style="display:flex;justify-content:space-between;align-items:center;background:${t1.isChosen ? 'rgba(56,189,248,0.12)' : 'rgba(255,255,255,0.02)'};border:1px solid ${t1.isChosen ? 'rgba(56,189,248,0.35)' : 'rgba(255,255,255,0.05)'};border-radius:7px;padding:6px 9px;margin-bottom:5px;">
                            <div style="flex:1;min-width:0;">
                                <div style="display:flex;align-items:center;gap:6px;">
                                    <span class="pgpt-mono" style="font-size:9px;font-weight:700;color:#38bdf8;background:rgba(56,189,248,0.18);padding:1px 5px;border-radius:4px;">T1 REFLEX</span>
                                    <span style="font-size:11px;font-weight:700;color:#f4f4f5;">${t1.action}</span>
                                    ${t1.isChosen ? '<span class="pgpt-mono" style="font-size:8.5px;color:#38bdf8;border:1px solid rgba(56,189,248,0.4);border-radius:3px;padding:0 4px;font-weight:700;">ACTIVE</span>' : ''}
                                </div>
                                <div style="font-size:9.5px;color:#a1a1aa;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${t1.detail}</div>
                            </div>
                        </div>
                        <!-- T2 Solver -->
                        <div style="display:flex;justify-content:space-between;align-items:center;background:${t2.isChosen ? 'rgba(52,211,153,0.12)' : 'rgba(255,255,255,0.02)'};border:1px solid ${t2.isChosen ? 'rgba(52,211,153,0.35)' : 'rgba(255,255,255,0.05)'};border-radius:7px;padding:6px 9px;margin-bottom:5px;">
                            <div style="flex:1;min-width:0;">
                                <div style="display:flex;align-items:center;gap:6px;">
                                    <span class="pgpt-mono" style="font-size:9px;font-weight:700;color:#34d399;background:rgba(52,211,153,0.18);padding:1px 5px;border-radius:4px;">T2 SOLVER</span>
                                    <span style="font-size:11px;font-weight:700;color:#f4f4f5;">${t2.action}</span>
                                    ${t2.isChosen ? '<span class="pgpt-mono" style="font-size:8.5px;color:#34d399;border:1px solid rgba(52,211,153,0.4);border-radius:3px;padding:0 4px;font-weight:700;">ACTIVE</span>' : ''}
                                </div>
                                <div style="font-size:9.5px;color:#a1a1aa;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${t2.detail}</div>
                            </div>
                        </div>
                        <!-- T3 Cloud -->
                        <div style="display:flex;justify-content:space-between;align-items:center;background:${t3.isChosen ? 'rgba(192,132,252,0.12)' : 'rgba(255,255,255,0.02)'};border:1px solid ${t3.isChosen ? 'rgba(192,132,252,0.35)' : 'rgba(255,255,255,0.05)'};border-radius:7px;padding:6px 9px;">
                            <div style="flex:1;min-width:0;">
                                <div style="display:flex;align-items:center;gap:6px;">
                                    <span class="pgpt-mono" style="font-size:9px;font-weight:700;color:#c084fc;background:rgba(192,132,252,0.18);padding:1px 5px;border-radius:4px;">T3 CLOUD</span>
                                    <span style="font-size:11px;font-weight:700;color:#f4f4f5;">${t3.action}</span>
                                    ${t3.isChosen ? '<span class="pgpt-mono" style="font-size:8.5px;color:#c084fc;border:1px solid rgba(192,132,252,0.4);border-radius:3px;padding:0 4px;font-weight:700;">ACTIVE</span>' : ''}
                                </div>
                                <div style="font-size:9.5px;color:#a1a1aa;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${t3.detail}</div>
                            </div>
                        </div>
                    </div>
                `;
            }

            // 4. Coach Tip Balloon
            let coachTipHtml = "";
            if (coach && coach.coachTip) {
                coachTipHtml = `
                    <div class="pgpt-callout pgpt-callout-blue">
                        <div style="font-weight:600;color:#60a5fa;margin-bottom:2px;">💡 Coach Insight</div>
                        <div style="color:#f4f4f5;line-height:1.45;">${coach.coachTip}</div>
                        ${coach.handTier?.preflopAdvice ? `<div style="font-size:10px;color:#a1a1aa;margin-top:6px;border-top:1px solid rgba(255,255,255,0.08);padding-top:5px;">🎯 <b>Starting Hand:</b> ${coach.handTier.preflopAdvice}</div>` : ""}
                    </div>
                `;
            }

            // 5. PokerNow Sizing Preset Tip
            let sizingTipHtml = "";
            if (coach && coach.pokerNowSizingTip) {
                sizingTipHtml = `
                    <div style="margin-top:5px;">
                        <span class="pgpt-mono" style="display:inline-block;background:rgba(52,211,153,0.12);border:1px solid rgba(52,211,153,0.25);color:#86efac;border-radius:6px;padding:3px 8px;font-size:11px;font-weight:600;">
                            ${coach.pokerNowSizingTip}
                        </span>
                    </div>
                `;
            }

            // 6. Board Danger Alert
            let alertHtml = "";
            if (coach && coach.boardAlert) {
                alertHtml = `
                    <div class="pgpt-callout pgpt-callout-amber">
                        <div style="font-weight:600;color:#fbbf24;margin-bottom:2px;">⚠️ Board Texture Alert</div>
                        <div style="color:#fef08a;line-height:1.4;">${coach.boardAlert}</div>
                    </div>
                `;
            }

            // 7. Opponent Exploit Tip
            let oppHtml = "";
            if (coach && coach.opponentTip) {
                oppHtml = `
                    <div class="pgpt-callout pgpt-callout-purple">
                        <div style="font-weight:600;color:#c084fc;margin-bottom:2px;">🎯 Opponent Tendency</div>
                        <div style="color:#e9d5ff;line-height:1.4;">${coach.opponentTip}</div>
                    </div>
                `;
            }

            // 8. Probability HUD & Progress Meter
            let metricsHtml = "";
            let progressMeterHtml = "";
            if (metrics && (metrics.heroEquityPct !== undefined || metrics.potOddsPct !== undefined)) {
                const eqVal = metrics.heroEquityPct !== undefined ? metrics.heroEquityPct : 0;
                const oddsVal = metrics.potOddsPct !== undefined ? metrics.potOddsPct : 0;
                const eq = metrics.heroEquityPct !== undefined ? metrics.heroEquityPct + "%" : "--";
                const odds = metrics.potOddsPct !== undefined ? metrics.potOddsPct + "%" : "--";
                const ev = metrics.evCallBb !== undefined 
                    ? (metrics.evCallBb >= 0 ? "+" + metrics.evCallBb : metrics.evCallBb) + " BB" 
                    : "--";
                const evColor = (metrics.evCallBb !== undefined && metrics.evCallBb >= 0) ? "#34d399" : "#f87171";
                const outsText = metrics.outsCount ? `${metrics.outsCount} outs` : "None";

                const progressColor = eqVal >= oddsVal ? "#34d399" : "#f87171";
                progressMeterHtml = `
                    <div style="margin:10px 0 8px 0;background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.07);border-radius:10px;padding:9px 11px;">
                        <div style="display:flex;justify-content:space-between;font-size:10.5px;color:#a1a1aa;margin-bottom:3px;font-weight:500;">
                            <span>Hero Win Equity: <b class="pgpt-mono" style="color:${progressColor};font-weight:700;">${eq}</b></span>
                            <span>Pot Odds (Target): <b class="pgpt-mono" style="color:#f4f4f5;font-weight:600;">${odds}</b></span>
                        </div>
                        <div class="pgpt-progress-bg">
                            <div class="pgpt-progress-fill" style="width:${Math.min(100, Math.max(5, eqVal))}%;background:${progressColor};"></div>
                        </div>
                    </div>
                `;

                metricsHtml = `
                    <div style="background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.07);border-radius:10px;padding:9px 12px;margin:8px 0;display:grid;grid-template-columns:1fr 1fr;gap:7px;font-size:11px;">
                        <div><span style="color:#71717a;font-size:9.5px;text-transform:uppercase;font-weight:600;letter-spacing:0.04em;">Win Equity</span><br><b class="pgpt-mono" style="color:#38bdf8;font-size:13px;font-weight:700;">${eq}</b></div>
                        <div><span style="color:#71717a;font-size:9.5px;text-transform:uppercase;font-weight:600;letter-spacing:0.04em;">Pot Odds</span><br><b class="pgpt-mono" style="color:#f4f4f5;font-size:13px;font-weight:700;">${odds}</b></div>
                        <div><span style="color:#71717a;font-size:9.5px;text-transform:uppercase;font-weight:600;letter-spacing:0.04em;">Call EV</span><br><b class="pgpt-mono" style="color:${evColor};font-size:13px;font-weight:700;">${ev}</b></div>
                        <div><span style="color:#71717a;font-size:9.5px;text-transform:uppercase;font-weight:600;letter-spacing:0.04em;">Draw Outs</span><br><b class="pgpt-mono" style="color:#fbbf24;font-size:13px;font-weight:700;">${outsText}</b></div>
                    </div>
                `;
            }

            // 9. Past Games & History Panel
            let oppsHtml = "";
            if (historyData && historyData.activeOpponents && historyData.activeOpponents.length > 0) {
                oppsHtml = historyData.activeOpponents.map((o: any) => `
                    <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);border-radius:8px;padding:7px 9px;margin-bottom:6px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                            <span style="font-weight:600;color:#f4f4f5;font-size:11px;">👤 ${o.name} <span style="font-size:9.5px;color:#71717a;">(${o.handsSeen}h)</span></span>
                            <span class="pgpt-mono" style="font-size:9px;color:#818cf8;background:rgba(129,140,248,0.15);padding:1px 5px;border-radius:4px;font-weight:600;">${o.archetypeTag}</span>
                        </div>
                        <div class="pgpt-mono" style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:4px;font-size:9.5px;color:#a1a1aa;background:rgba(0,0,0,0.2);padding:4px 6px;border-radius:5px;">
                            <div>VPIP: <b style="color:#e4e4e7;">${o.vpipPct}%</b></div>
                            <div>PFR: <b style="color:#e4e4e7;">${o.pfrPct}%</b></div>
                            <div>3B: <b style="color:#e4e4e7;">${o.threeBetPct}%</b></div>
                            <div>F-CB: <b style="color:#e4e4e7;">${o.foldCbetPct}%</b></div>
                        </div>
                    </div>
                `).join("");
            } else {
                oppsHtml = `<div style="font-size:10.5px;color:#71717a;padding:8px 10px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.05);border-radius:8px;">Observing table tendencies as hands progress...</div>`;
            }

            let showdownsHtml = "";
            if (historyData && historyData.recentShowdowns && historyData.recentShowdowns.length > 0) {
                showdownsHtml = historyData.recentShowdowns.map((s: any) => `
                    <div style="background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.06);border-radius:8px;padding:7px 9px;margin-bottom:6px;font-size:10.5px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
                            <span style="font-weight:600;color:#f4f4f5;">${s.playerName}</span>
                            <span class="pgpt-mono" style="font-weight:700;color:${s.wonAmount > 0 ? '#34d399' : '#a1a1aa'};font-size:10px;">${s.wonAmount > 0 ? '+' + s.wonAmount + ' BB' : '0 BB'}</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">
                            <span class="pgpt-mono" style="font-weight:700;color:#fbbf24;background:rgba(251,191,36,0.12);padding:1px 5px;border-radius:4px;font-size:10px;">[${s.holeCards}]</span>
                            <span style="color:#71717a;font-size:9.5px;">on</span>
                            <span class="pgpt-mono" style="color:#d4d4d8;font-size:10px;">[${s.boardCards}]</span>
                        </div>
                        <div style="font-size:9.5px;color:#94a3b8;line-height:1.3;">${s.handCategory} • ${s.actionLine}</div>
                    </div>
                `).join("");
            } else {
                showdownsHtml = `<div style="font-size:10.5px;color:#71717a;padding:8px 10px;background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.05);border-radius:8px;">No showdowns revealed yet this session.</div>`;
            }

            const reasonHtml = reason
                ? `<div style="font-size:11px;color:#d4d4d8;line-height:1.5;background:rgba(0,0,0,0.25);border:1px solid rgba(255,255,255,0.06);border-radius:8px;padding:9px 11px;margin-top:8px;">
                    ${metrics && metrics.madeHand ? `<div style="color:#93c5fd;font-weight:600;margin-bottom:4px;">🃏 ${metrics.madeHand}</div>` : ''}
                    ${reason}
                   </div>`
                : "";

            const chipHintHtml = chipHint
                ? `<div class="pgpt-mono" style="font-size:12px;font-weight:600;color:#86efac;margin-top:3px;">${chipHint}</div>`
                : "";

            const statusBadge = isPending 
                ? `<span class="pgpt-mono" style="font-size:9.5px;color:#38bdf8;background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.25);padding:2px 7px;border-radius:6px;font-weight:600;">⚡ Reflex (&lt;33ms)</span>`
                : `<span class="pgpt-mono" style="font-size:9.5px;color:#34d399;background:rgba(52,211,153,0.12);border:1px solid rgba(52,211,153,0.25);padding:2px 7px;border-radius:6px;font-weight:600;">Tri-System Consensus</span>`;

            el.innerHTML = `
                <!-- Draggable Header -->
                <div id="pgpt-header" style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid rgba(255,255,255,0.07);background:rgba(255,255,255,0.025);cursor:grab;">
                    <div style="display:flex;align-items:center;gap:7px;">
                        <span style="color:#71717a;font-size:12px;letter-spacing:-1px;line-height:1;user-select:none;">⋮⋮</span>
                        <span style="font-size:11px;font-weight:600;color:#e4e4e7;letter-spacing:0.04em;">POKER COACH</span>
                        ${statusBadge}
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                        <button id="pgpt-min-btn" title="Minimize/Maximize" style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);color:#a1a1aa;cursor:pointer;font-size:11px;width:22px;height:22px;border-radius:6px;display:flex;align-items:center;justify-content:center;transition:all 0.15s ease;">🗕</button>
                    </div>
                </div>

                <!-- Main Content Body -->
                <div id="pgpt-body" style="padding:12px 14px;">
                    <!-- Position & Preflop Hand Tier Bar -->
                    ${positionAndTierHtml}

                    <!-- Action & Sizing Header -->
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px;">
                        <div>
                            <div style="font-size:23px;font-weight:700;color:#ffffff;letter-spacing:-0.02em;line-height:1.15;">
                                ${mainText}
                            </div>
                            ${chipHintHtml}
                            ${sizingTipHtml}
                        </div>
                        <div>
                            ${verdictHtml}
                        </div>
                    </div>

                    <!-- Segmented Tab Control -->
                    <div class="pgpt-tab-bar">
                        <button class="pgpt-tab-btn active" data-tab="tiers">🎯 Tiers & Coach</button>
                        <button class="pgpt-tab-btn" data-tab="math">📊 Odds & Math</button>
                        <button class="pgpt-tab-btn" data-tab="history">📜 Past Games</button>
                        <button class="pgpt-tab-btn" data-tab="hands">📖 Hands</button>
                    </div>

                    <!-- Panel 1: Tiers & Coach Advice -->
                    <div id="pgpt-panel-tiers" class="pgpt-panel active">
                        ${multiTierHtml}
                        ${coachTipHtml}
                        ${alertHtml}
                        ${oppHtml}
                    </div>

                    <!-- Panel 2: Odds & Math Detail -->
                    <div id="pgpt-panel-math" class="pgpt-panel">
                        ${progressMeterHtml}
                        ${metricsHtml}
                        ${reasonHtml}
                    </div>

                    <!-- Panel 3: Past Games & Showdown History -->
                    <div id="pgpt-panel-history" class="pgpt-panel">
                        <div style="margin-bottom:10px;">
                            <div style="font-size:10px;font-weight:700;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:5px;">👥 Active Opponents</div>
                            ${oppsHtml}
                        </div>
                        <div>
                            <div style="font-size:10px;font-weight:700;color:#a1a1aa;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:5px;">📜 Session Showdown Logs</div>
                            ${showdownsHtml}
                        </div>
                    </div>

                    <!-- Panel 4: Hand Hierarchy Cheat Sheet -->
                    <div id="pgpt-panel-hands" class="pgpt-panel" style="font-size:11px;color:#d4d4d8;line-height:1.5;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.07);border-radius:10px;padding:10px 12px;">
                        <div style="font-weight:600;color:#f4f4f5;font-size:10.5px;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:8px;">🃏 Official Hand Rankings</div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-bottom:8px;">
                            <div>1. 👑 <b>Royal Flush</b></div>
                            <div>2. 🌈 <b>Straight Flush</b></div>
                            <div>3. 💣 <b>Four of a Kind</b></div>
                            <div>4. 🏠 <b>Full House</b></div>
                            <div>5. 🌊 <b>Flush</b> <span style="color:#34d399;">(beats Str)</span></div>
                            <div>6. 📏 <b>Straight</b></div>
                            <div>7. 🎯 <b>Three of a Kind</b></div>
                            <div>8. ✌️ <b>Two Pair</b></div>
                            <div>9. ☝️ <b>One Pair</b></div>
                            <div>10. 🃏 <b>High Card</b></div>
                        </div>
                        <div style="border-top:1px solid rgba(255,255,255,0.08);padding-top:6px;font-size:10px;color:#a1a1aa;">
                            💡 Flush beats Straight • Full House beats Flush • Position gives last word.
                        </div>
                    </div>
                </div>
            `;

            // Setup Tab Switching
            const tabBtns = el.querySelectorAll(".pgpt-tab-btn");
            tabBtns.forEach(btn => {
                btn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    const targetTab = btn.getAttribute("data-tab");
                    tabBtns.forEach(b => b.classList.remove("active"));
                    btn.classList.add("active");

                    el?.querySelectorAll(".pgpt-panel").forEach(p => p.classList.remove("active"));
                    const targetPanel = el?.querySelector(`#pgpt-panel-${targetTab}`);
                    if (targetPanel) targetPanel.classList.add("active");
                });
            });

            // Setup Minimize/Maximize
            const minBtn = el.querySelector("#pgpt-min-btn");
            const bodyEl = el.querySelector("#pgpt-body") as HTMLElement | null;
            if (minBtn && bodyEl) {
                minBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (bodyEl.style.display === "none") {
                        bodyEl.style.display = "block";
                        minBtn.textContent = "🗕";
                        el!.style.width = "375px";
                    } else {
                        bodyEl.style.display = "none";
                        minBtn.textContent = "🗖";
                        el!.style.width = "220px";
                    }
                });
            }

            // Setup Smooth Dragging
            const header = el.querySelector("#pgpt-header") as HTMLElement | null;
            if (header) {
                let isDragging = false;
                let startX = 0;
                let startY = 0;
                let initialLeft = 0;
                let initialTop = 0;

                header.onmousedown = (e: MouseEvent) => {
                    isDragging = true;
                    header.style.cursor = "grabbing";
                    const rect = el!.getBoundingClientRect();
                    initialLeft = rect.left;
                    initialTop = rect.top;
                    startX = e.clientX;
                    startY = e.clientY;

                    // Switch positioning to left/top explicitly
                    el!.style.right = "auto";
                    el!.style.left = `${initialLeft}px`;
                    el!.style.top = `${initialTop}px`;

                    const onMouseMove = (moveEvent: MouseEvent) => {
                        if (!isDragging) return;
                        const dx = moveEvent.clientX - startX;
                        const dy = moveEvent.clientY - startY;
                        const newLeft = Math.max(10, Math.min(window.innerWidth - 385, initialLeft + dx));
                        const newTop = Math.max(10, Math.min(window.innerHeight - 100, initialTop + dy));
                        el!.style.left = `${newLeft}px`;
                        el!.style.top = `${newTop}px`;
                        (window as any).__pgpt_pos = { left: `${newLeft}px`, top: `${newTop}px`, right: "auto" };
                    };

                    const onMouseUp = () => {
                        isDragging = false;
                        header.style.cursor = "grab";
                        window.removeEventListener("mousemove", onMouseMove);
                        window.removeEventListener("mouseup", onMouseUp);
                    };

                    window.addEventListener("mousemove", onMouseMove);
                    window.addEventListener("mouseup", onMouseUp);
                };
            }
        }, mainText, reason, chipHint, metricsData, coachData, pendingStatus, tierData, historyData);
    }

    /**
     * Dim the suggestion overlay after the player's turn ends,
     * so the user knows it's from the previous round without losing position.
     */
    async dimSuggestion(): Promise<void> {
        await this.page.evaluate(() => {
            const el = document.getElementById("pokernow-gpt-suggestion") as HTMLElement | null;
            if (!el) return;
            el.style.animation = "none";
            el.style.opacity = "0.45";
            el.style.border = "1px solid rgba(255, 255, 255, 0.08)";
            el.style.background = "rgba(18, 18, 22, 0.65)";
            el.style.boxShadow = "0 12px 28px -6px rgba(0, 0, 0, 0.6)";
            const headerLabel = el.querySelector("#pgpt-header span:nth-child(2)") as HTMLElement | null;
            if (headerLabel) {
                headerLabel.style.color = "#a1a1aa";
                headerLabel.textContent = "POKER COACH (Waiting for Opponents)";
            }
        });
    }

    /**
     * Injects the persistent, draggable, and resizable Live Odds Calculator HUD into the page.
     * Stays on screen continuously throughout the game and recalculates after every action.
     */
    async initLiveOddsCalculator(): Promise<void> {
        try {
            if (!this.page) return;
            const script = getLiveOddsHudScript();
            await this.page.evaluate((s: string) => {
                const el = document.createElement('script');
                el.textContent = s;
                document.head.appendChild(el);
            }, script);
            console.log("[PuppeteerService] Live Odds Calculator HUD initialized.");
        } catch (err) {
            console.warn("[PuppeteerService] Could not inject Live Odds Calculator HUD:", err);
        }
    }

    /**
     * Synchronizes backend deep Monte Carlo calculation, player stats, and hand analysis
     * with the in-page Live Odds Calculator HUD.
     */
    async syncLiveOddsCalculator(ctx: any): Promise<void> {
        try {
            if (!this.page) return;
            await this.page.evaluate((data: any) => {
                if (typeof (window as any).__pgpt_sync_odds === 'function') {
                    (window as any).__pgpt_sync_odds(data);
                }
            }, {
                equity: ctx.equity ? {
                    hero_equity_pct: ctx.equity.hero_equity_pct,
                    villain_equity_pct: ctx.equity.villain_equity_pct,
                    tie_pct: ctx.equity.tie_pct,
                    ev_call_bb: ctx.equity.ev_call_bb
                } : null,
                pot_math: ctx.pot_math,
                hand_analysis: ctx.hand_analysis,
                board_texture: ctx.board_texture
            });
        } catch {}
    }

    // game has not started yet -> "waiting state"
    // joined when hand is currently in progress -> "in next hand"
    // if player is in waiting state, wait for next hand
    // otherwise, return
    async waitForNextHand<D, E=Error>(num_players: number, max_turn_length: number): Response<D, E> {
        // check if the player is in a waiting state
        // if not, return
        try {
            await this.page.waitForSelector([".you-player > .waiting", ".you-player > .waiting-next-hand"].join(','), {timeout: this.default_timeout});
        } catch (err) {
            return {
                code: "error",
                error: new Error("Player is not in waiting state.") as E
            }
        }
        // if player is in waiting state, wait for the waiting state to disappear
        try {
            await this.page.waitForSelector([".you-player > .waiting", ".you-player > .waiting-next-hand"].join(','), 
            {hidden: true, timeout: computeTimeout(num_players, max_turn_length, 4) * 5 + this.default_timeout});
        } catch (err) {
            return {
                code: "error",
                error: new Error("Player is not in waiting state.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Waited for next hand to start."
        }
    }
    
    async getNumPlayers<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".table-player", {timeout: this.default_timeout});
            const table_players_count = await this.page.$$eval(".table-player", (divs: any) => divs.length) as number;
            const table_player_status_count = await this.page.$$eval(".table-player-status-icon", (divs: any) => divs.length) as number;
            const num_players = table_players_count - table_player_status_count;
            return {
                code: "success",
                data: num_players as D,
                msg: `Successfully got number of players in table: ${num_players}`
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to compute number of players in table.") as E
            }
        }
    
    }
    
    // wait for bot's turn or winner of hand has been determined
    async waitForBotTurnOrWinner<D, E=Error>(num_players: number, max_turn_length: number): Response<D, E> {
        try {
            const el = await this.page.waitForSelector([".action-signal", ".table-player.winner"].join(','), {timeout: computeTimeout(num_players, max_turn_length, 4) * 5 + this.default_timeout});
            const class_name = await this.page.evaluate(el => el!.className, el);
            return {
                code: "success",
                data: class_name as D,
                msg: `Waited for ${class_name}`
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("It is not the player's turn.") as E
            }
        }
    }
    
    async waitForBotTurnEnd<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".action-signal", {hidden: true, timeout: this.default_timeout * 15});
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to wait for bot's turn to end.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully waited for bot's turn to end."
        }
    }
    
    async getPotSize<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".table > .table-pot-size > .main-value");
            const pot_size_str = await this.page.$eval(".table > .table-pot-size > .main-value", (p: any) => p.textContent);
            return {
                code: "success",
                data: pot_size_str as D,
                msg: "Successfully retrieved table pot size."
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to retrieve table pot size.") as E
            }
        }
    }
    
    async getHand<D, E=Error>(): Response<D, E> {
        try {
            const cards_div = await this.page.$$(".you-player > .table-player-cards > div");
            let cards: string[] = [];
            for (const card_div of cards_div) {
                const card_value = await card_div.$eval(".value", (span: any) => span.textContent);
                const sub_suit_letter = await card_div.$eval(".sub-suit", (span: any) => span.textContent);
                if (card_value && sub_suit_letter) {
                    cards.push(card_value + sub_suit_letter);
                } else {
                    throw "Invalid card.";
                }
            }
            return {
                code: "success",
                data: cards as D,
                msg: "Successfully retrieved player's hand."
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to retrieve player's hand.") as E
            }
        }
    }
    
    async getStackSize<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".you-player > .table-player-infos-ctn > div > .table-player-stack");
            const stack_size_str = await this.page.$eval(".you-player > .table-player-infos-ctn > div > .table-player-stack", (p: any) => p.textContent);
            return {
                code: "success",
                data: stack_size_str as D,
                msg: "Successfully retrieved bot's stack size."
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to retrieve bot's stack size.") as E
            }
        }
    }

    async getLegalActionOptions(): Promise<{ canCheck: boolean; canCall: boolean; canFold: boolean; canRaise: boolean; callAmount: number }> {
        try {
            return await this.page.evaluate(() => {
                const container = document.querySelector(".game-decisions-ctn > .action-buttons");
                if (!container) {
                    return { canCheck: false, canCall: false, canFold: false, canRaise: false, callAmount: 0 };
                }
                const checkBtn = container.querySelector(".check") as HTMLButtonElement | null;
                const callBtn = container.querySelector(".call") as HTMLButtonElement | null;
                const foldBtn = container.querySelector(".fold") as HTMLButtonElement | null;
                const raiseBtn = container.querySelector(".raise") as HTMLButtonElement | null;

                const isAvailable = (btn: HTMLButtonElement | null) => {
                    if (!btn || btn.disabled) return false;
                    const style = window.getComputedStyle(btn);
                    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
                };

                let callAmount = 0;
                if (callBtn) {
                    const text = callBtn.textContent || "";
                    const match = text.match(/([0-9]+(?:\.[0-9]+)?)/);
                    if (match) callAmount = parseFloat(match[1]);
                }

                return {
                    canCheck: isAvailable(checkBtn),
                    canCall: isAvailable(callBtn),
                    canFold: isAvailable(foldBtn),
                    canRaise: isAvailable(raiseBtn),
                    callAmount
                };
            });
        } catch {
            return { canCheck: false, canCall: false, canFold: false, canRaise: false, callAmount: 0 };
        }
    }

    async waitForCallOption<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".game-decisions-ctn > .action-buttons > .call", {timeout: this.default_timeout});
            const is_disabled = await this.page.$eval(".game-decisions-ctn > .action-buttons > .call", (button: any) => button.disabled);
            if (is_disabled) {
                throw new Error("Call option is disabled.")
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("No option to call available.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully waited for call option."
        }
    }
    
    async call<D, E=Error>(): Response<D, E> {
        try {
            await this.page.$eval(".game-decisions-ctn > .action-buttons > .call", (button: any) => button.click());
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to execute call action.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully executed call action."
        }
    }
    
    async waitForFoldOption<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".game-decisions-ctn > .action-buttons > .fold", {timeout: this.default_timeout});
            const is_disabled = await this.page.$eval(".game-decisions-ctn > .action-buttons > .fold", (button: any) => button.disabled);
            if (is_disabled) {
                throw new Error("Fold option is disabled.")
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("No option to fold available.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully waited for fold option."
        }
    }

    async fold<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".game-decisions-ctn > .action-buttons > .fold", {timeout: this.default_timeout});
            await this.page.$eval(".game-decisions-ctn > .action-buttons > .fold", (button: any) => button.click());
        } catch (err) {
            return {
                code: "error",
                error: new Error("No option to fold available.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully executed fold action."
        }
    }
    
    async cancelUnnecessaryFold<D, E=Error>(): Response<D, E> {
        const fold_alert_text = "Are you sure that you want do an unnecessary fold?Do not show this again in this session? "
        try {
            await this.page.waitForSelector(".alert-1", {timeout: this.default_timeout});
            const text = await this.page.$eval(".alert-1 > .content", (div: any) => div.textContent);
            if (text === fold_alert_text) {
                await this.page.$eval(".alert-1 > .alert-1-buttons > .button-1.red", (button: any) => button.click());
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("No option to cancel unnecessary fold available.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully cancelled unnecessary fold."
        }
    }
    
    async waitForCheckOption<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".game-decisions-ctn > .action-buttons > .check", {timeout: this.default_timeout});
            const is_disabled = await this.page.$eval(".game-decisions-ctn > .action-buttons > .check", (button: any) => button.disabled);
            if (is_disabled) {
                throw new Error("Check option is disabled.")
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("No option to check available.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully waited for check option."
        }
    }
    
    async check<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".game-decisions-ctn > .action-buttons > .check", {timeout: this.default_timeout});
            await this.page.$eval(".game-decisions-ctn > .action-buttons > .check", (button: any) => button.click());
        } catch (err) {
            return {
                code: "error",
                error: new Error("No option to check available.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully executed check action."
        }
    }
    
    async waitForBetOption<D, E=Error>(): Response<D ,E> {
        try {
            await this.page.waitForSelector(".game-decisions-ctn > .action-buttons > .raise", {timeout: this.default_timeout});
            const is_disabled = await this.page.$eval(".game-decisions-ctn > .action-buttons > .raise", (button: any) => button.disabled);
            if (is_disabled) {
                throw new Error("Bet or raise option is disabled.")
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("No option to bet or raise available.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Successfully waited for bet or raise option."
        }
    }
    
    async betOrRaise<D, E=Error>(bet_amount: number): Response<D, E> {
        try {
            const bet_action = await this.page.$eval(".game-decisions-ctn > .action-buttons > .raise", (button: any) => button.textContent);
            await this.page.$eval(".game-decisions-ctn > .action-buttons > .raise", (button: any) => button.click());
    
            if (bet_action === "Raise") {
                const res = await this.getCurrentBet();
                if (res.code === "success") {
                    const current_bet = res.data as number;
                    bet_amount += current_bet;
                }
            }
            await this.page.waitForSelector(".game-decisions-ctn > form > .raise-bet-value > div > input", {timeout: this.default_timeout});
            await this.page.evaluate(() => {
                const input = document.querySelector(".game-decisions-ctn > form > .raise-bet-value > div > input") as HTMLInputElement;
                if (input) {
                    input.value = "";
                    input.focus();
                }
            });
            await this.page.keyboard.down('Control');
            await this.page.keyboard.press('KeyA');
            await this.page.keyboard.up('Control');
            await this.page.keyboard.press('Backspace');
            await sleep(100);
            await this.page.keyboard.type(bet_amount.toString(), {delay: 50});
            await this.page.waitForSelector(".game-decisions-ctn > form > .action-buttons > .bet", {timeout: this.default_timeout});
            await this.page.$eval(".game-decisions-ctn > form > .action-buttons > .bet", (input: any) => input.click());
        } catch (err) {
            return {
                code: "error",
                error: new Error(`Failed to bet with amount ${bet_amount}.`) as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: `Successfully executed bet action with amount ${bet_amount}.`
        }
    }

    async getCurrentBet<D, E=Error>(): Response<D, E> {
        try {
            const el = await this.page.waitForSelector(".you-player > .table-player-bet-value", {timeout: this.default_timeout});
            const current_bet = await this.page.evaluate((el: any) => isNaN(el.textContent) ? '0' : el.textContent, el);
            return {
                code: "success",
                data: parseFloat(current_bet) as D,
                msg: `Successfully retrieved current bet amount: ${current_bet}`
            }
        } catch (err) {
            return {
                code: "error",
                error: new Error("No existing bet amount found.") as E
            }
        }
    }

    async waitForHandEnd<D, E=Error>(): Response<D, E> {
        try {
            await this.page.waitForSelector(".table-player.winner", {hidden: true, timeout: this.default_timeout * 10});
        } catch (err) {
            return {
                code: "error",
                error: new Error("Failed to wait for hand to finish.") as E
            }
        }
        return {
            code: "success",
            data: null as D,
            msg: "Waited for hand to finish."
        }
    }
}
