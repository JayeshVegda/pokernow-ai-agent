import fs from 'fs';
import puppeteer, { Browser, Page } from 'puppeteer';

export interface ControllerMapping {
    name: string;
    checkCallBtn: number;    // Button 0 (A / Cross)
    foldBtn: number;         // Button 1 (B / Circle)
    openRaiseAltBtn: number; // Button 3 (X / Square)
    raiseBtn: number;        // Button 4 (Y / Triangle)
    halfPotBtn: number;      // Button 6 (L1 / LB)
    potBtn: number;          // Button 7 (R1 / RB)
    timeBankBtn: number;     // Button 10 (Select / Back)
    confirmBetBtn: number;   // Button 11 (Start)
    hudToggleBtn: number;    // Button 13 (L3 / Left Thumb)
    dpadAxisY: number;       // Axis 7 (D-Pad Up/Down)
    dpadAxisX: number;       // Axis 6 (D-Pad Left/Right)
}

export const DEFAULT_SHANWAN_MAPPING: ControllerMapping = {
    name: 'ShanWan PC/PS3/Android GamePad',
    checkCallBtn: 0,   // A / Cross
    foldBtn: 1,        // B / Circle
    openRaiseAltBtn: 3,// X / Square
    raiseBtn: 4,       // Y / Triangle
    halfPotBtn: 6,     // L1
    potBtn: 7,         // R1
    timeBankBtn: 10,   // SELECT
    confirmBetBtn: 11, // START
    hudToggleBtn: 13,  // L3
    dpadAxisY: 7,      // Hat0Y: -32767 = Up, +32767 = Down
    dpadAxisX: 6       // Hat0X: -32767 = Left, +32767 = Right
};

export class PokerNowControllerService {
    private devicePath: string;
    private mapping: ControllerMapping;
    private debuggingPort: number;
    private browser: Browser | null = null;
    private page: Page | null = null;
    private isRunning: boolean = false;
    private lastAxisYState: number = 0; // -1 (up), 0 (center), 1 (down)
    private lastAxisXState: number = 0; // -1 (left), 0 (center), 1 (right)

    constructor(
        devicePath: string = '/dev/input/by-id/usb-ShanWan_PC_PS3_Android_GamePad-joystick',
        mapping: ControllerMapping = DEFAULT_SHANWAN_MAPPING,
        debuggingPort: number = 9222
    ) {
        // Fallback to /dev/input/js0 if by-id doesn't exist
        if (!fs.existsSync(devicePath) && fs.existsSync('/dev/input/js0')) {
            this.devicePath = '/dev/input/js0';
        } else {
            this.devicePath = devicePath;
        }
        this.mapping = mapping;
        this.debuggingPort = debuggingPort;
    }

    public async start(): Promise<void> {
        console.log('\n======================================================');
        console.log('🎮 PokerNow Gamepad Controller Bridge');
        console.log('======================================================');
        console.log(`Checking controller device: ${this.devicePath}`);

        if (!fs.existsSync(this.devicePath)) {
            throw new Error(`Controller device not found at ${this.devicePath}. Is it plugged in?`);
        }

        console.log(`✅ Gamepad detected: ${this.mapping.name}`);
        console.log(`Connecting to Chrome on port ${this.debuggingPort}...`);

        await this.connectToBrowser();
        this.startControllerLoop();
        this.isRunning = true;

        console.log('\n🎮 Controller Bindings Ready:');
        console.log('  [A / ✕]       : Check / Call (or Confirm Bet when form open)');
        console.log('  [B / ◯]       : Fold (or Cancel Bet when form open)');
        console.log('  [Y / △ or X]  : Open Bet / Raise');
        console.log('  [D-Pad ↑ / ↓] : Increase / Decrease Bet amount');
        console.log('  [L1 / LB]     : Half Pot preset (1/2 Pot)');
        console.log('  [R1 / RB]     : Pot preset');
        console.log('  [START]       : Confirm Bet');
        console.log('  [SELECT]      : Extra Time Bank');
        console.log('  [L3 Stick]    : Toggle On-Screen Controller HUD');
        console.log('======================================================\n');
    }

    private async connectToBrowser(): Promise<void> {
        try {
            this.browser = await puppeteer.connect({
                browserURL: `http://127.0.0.1:${this.debuggingPort}`,
                defaultViewport: null
            });

            const pages = await this.browser.pages();
            this.page = pages.find(p => p.url().match(/pokernow\.(com|club)\/games\//)) || null;

            if (!this.page) {
                console.log('⚠️  No active PokerNow table found in Chrome.');
                console.log('   Please open your PokerNow game in Chrome, then the controller will link automatically.');
            } else {
                console.log(`🎯 Linked to PokerNow Table: ${this.page.url()}`);
                await this.resetViewport(this.page);
                await this.injectOnScreenHud();
            }

            // Watch for new tabs or navigations
            this.browser.on('targetcreated', async target => {
                try {
                    const targetPage = await target.page();
                    if (targetPage && targetPage.url().match(/pokernow\.(com|club)\/games\//)) {
                        this.page = targetPage;
                        console.log(`🎯 Switched to new PokerNow Table: ${this.page.url()}`);
                        await this.resetViewport(this.page);
                        await this.injectOnScreenHud();
                    }
                } catch {}
            });
        } catch (err: any) {
            console.error(`❌ Could not connect to Chrome on port ${this.debuggingPort}: ${err.message}`);
            console.log('   Make sure you launched Chrome with ./start-chrome.sh');
            throw err;
        }
    }

    private async resetViewport(page: Page): Promise<void> {
        try {
            const client = await page.createCDPSession();
            await client.send('Emulation.setDeviceMetricsOverride', {
                width: 0,
                height: 0,
                deviceScaleFactor: 0,
                mobile: false
            });
            await client.send('Emulation.clearDeviceMetricsOverride');
        } catch {}
    }

    private async ensurePage(): Promise<Page | null> {
        if (!this.browser || !this.browser.isConnected()) {
            try {
                await this.connectToBrowser();
            } catch {
                return null;
            }
        }
        if (!this.page || this.page.isClosed()) {
            const pages = await this.browser!.pages();
            this.page = pages.find(p => p.url().match(/pokernow\.(com|club)\/games\//)) || null;
            if (this.page) {
                await this.resetViewport(this.page);
                await this.injectOnScreenHud();
            }
        }
        return this.page;
    }

    private startControllerLoop(): void {
        const fd = fs.openSync(this.devicePath, 'r');
        const buffer = Buffer.alloc(8);

        const readNext = () => {
            fs.read(fd, buffer, 0, 8, null, (err, bytesRead) => {
                if (err) {
                    console.error('Controller read error:', err.message);
                    return;
                }
                if (bytesRead === 8) {
                    const value = buffer.readInt16LE(4);
                    const type = buffer.readUInt8(6);
                    const number = buffer.readUInt8(7);

                    this.handleJoystickEvent(type, number, value);
                }
                setImmediate(readNext);
            });
        };

        readNext();
    }

    private handleJoystickEvent(type: number, number: number, value: number): void {
        const isInit = (type & 0x80) !== 0;
        if (isInit) return; // Ignore synthetic init events

        const eventType = type & ~0x80;
        const JS_EVENT_BUTTON = 0x01;
        const JS_EVENT_AXIS = 0x02;

        // Completely ignore L2 and R2 triggers/buttons (numbers 8 and 9, or axes 4 and 5)
        if (eventType === JS_EVENT_BUTTON && (number === 8 || number === 9)) {
            return;
        }
        if (eventType === JS_EVENT_AXIS && (number === 4 || number === 5)) {
            return;
        }

        if (eventType === JS_EVENT_BUTTON) {
            if (value === 1) {
                // Button pressed down
                this.onButtonDown(number);
            }
        } else if (eventType === JS_EVENT_AXIS) {
            this.onAxisMove(number, value);
        }
    }

    private async onButtonDown(button: number): Promise<void> {
        const m = this.mapping;
        switch (button) {
            case m.checkCallBtn:
                await this.executeAction('CHECK_CALL', 'A / ✕');
                break;
            case m.foldBtn:
                await this.executeAction('FOLD', 'B / ◯');
                break;
            case m.raiseBtn:
            case m.openRaiseAltBtn:
                await this.executeAction('OPEN_RAISE', 'Y / △');
                break;
            case m.halfPotBtn:
                await this.executeAction('PRESET_HALF_POT', 'L1 (1/2 Pot)');
                break;
            case m.potBtn:
                await this.executeAction('PRESET_POT', 'R1 (Pot)');
                break;
            case m.confirmBetBtn:
                await this.executeAction('CONFIRM_BET', 'START (Confirm)');
                break;
            case m.timeBankBtn:
                await this.executeAction('TIME_BANK', 'SELECT (Time Bank)');
                break;
            case m.hudToggleBtn:
                await this.toggleOnScreenHud();
                break;
            default:
                // Ignored
                break;
        }
    }

    private onAxisMove(axis: number, value: number): void {
        const m = this.mapping;

        if (axis === m.dpadAxisY) {
            // Hat0Y: -32767 (Up), +32767 (Down), 0 (Neutral)
            if (value < -16000 && this.lastAxisYState !== -1) {
                this.lastAxisYState = -1;
                this.executeAction('BET_UP', 'D-Pad ↑ (+Bet)');
            } else if (value > 16000 && this.lastAxisYState !== 1) {
                this.lastAxisYState = 1;
                this.executeAction('BET_DOWN', 'D-Pad ↓ (-Bet)');
            } else if (Math.abs(value) < 8000) {
                this.lastAxisYState = 0;
            }
        } else if (axis === m.dpadAxisX) {
            // Hat0X: -32767 (Left), +32767 (Right), 0 (Neutral)
            if (value < -16000 && this.lastAxisXState !== -1) {
                this.lastAxisXState = -1;
                this.executeAction('BET_STEP_DOWN', 'D-Pad ← (-Step)');
            } else if (value > 16000 && this.lastAxisXState !== 1) {
                this.lastAxisXState = 1;
                this.executeAction('BET_STEP_UP', 'D-Pad → (+Step)');
            } else if (Math.abs(value) < 8000) {
                this.lastAxisXState = 0;
            }
        }
    }

    private async executeAction(actionType: string, label: string): Promise<void> {
        const page = await this.ensurePage();
        if (!page) {
            console.log(`[Controller: ${label}] ⚠️ Table page not detected in Chrome.`);
            return;
        }

        try {
            // Evaluated as a pure string in Chrome to prevent esbuild/tsx from injecting __name helpers
            const script = `
                (function(action) {
                    function flashHud(badgeId) {
                        try {
                            var badge = document.getElementById(badgeId);
                            if (badge) {
                                badge.style.transform = 'scale(1.25)';
                                badge.style.borderColor = '#10b981';
                                badge.style.boxShadow = '0 0 12px #10b981';
                                setTimeout(function() {
                                    badge.style.transform = 'scale(1)';
                                    badge.style.borderColor = '#3b82f6';
                                    badge.style.boxShadow = 'none';
                                }, 220);
                            }
                        } catch (e) {}
                    }

                    var decisions = document.querySelector('.game-decisions-ctn');
                    var raiseForm = decisions ? decisions.querySelector('form') : null;
                    var isRaiseFormOpen = !!(raiseForm && window.getComputedStyle(raiseForm).display !== 'none');

                    switch (action) {
                        case 'CHECK_CALL': {
                            flashHud('pn-hud-a');
                            if (isRaiseFormOpen) {
                                var confirmBtn = raiseForm.querySelector('.action-buttons .bet, button.bet');
                                if (confirmBtn) {
                                    confirmBtn.click();
                                    return { success: true, msg: 'Confirmed Bet' };
                                }
                            }
                            var callBtn = decisions ? decisions.querySelector('.action-buttons .call, button.call') : null;
                            if (callBtn && !callBtn.hasAttribute('disabled') && window.getComputedStyle(callBtn).display !== 'none') {
                                callBtn.click();
                                return { success: true, msg: 'Called: ' + (callBtn.innerText || '').trim() };
                            }
                            var checkBtn = decisions ? decisions.querySelector('.action-buttons .check, button.check') : null;
                            if (checkBtn && !checkBtn.hasAttribute('disabled') && window.getComputedStyle(checkBtn).display !== 'none') {
                                checkBtn.click();
                                return { success: true, msg: 'Checked' };
                            }
                            var preCheck = document.querySelector('.table-action-notification input[type="checkbox"], .pre-action-check');
                            if (preCheck) {
                                preCheck.click();
                                return { success: true, msg: 'Pre-Action Check toggled' };
                            }
                            return { success: false, msg: 'Neither Check nor Call button is active' };
                        }

                        case 'FOLD': {
                            flashHud('pn-hud-b');
                            if (isRaiseFormOpen) {
                                var closeBtn = (raiseForm.querySelector('.close-button, .cancel, button.close') ||
                                    decisions.querySelector('.close-button'));
                                if (closeBtn) {
                                    closeBtn.click();
                                    return { success: true, msg: 'Closed Bet Form' };
                                }
                            }
                            var foldBtn = decisions ? decisions.querySelector('.action-buttons .fold, button.fold') : null;
                            if (foldBtn && !foldBtn.hasAttribute('disabled') && window.getComputedStyle(foldBtn).display !== 'none') {
                                foldBtn.click();
                                setTimeout(function() {
                                    var alertBtn = document.querySelector('.alert-1 .alert-1-buttons .button-1.red');
                                    if (alertBtn) alertBtn.click();
                                }, 100);
                                return { success: true, msg: 'Folded' };
                            }
                            return { success: false, msg: 'Fold button not active' };
                        }

                        case 'OPEN_RAISE': {
                            flashHud('pn-hud-y');
                            var raiseBtn = decisions ? decisions.querySelector('.action-buttons .raise, button.raise') : null;
                            if (raiseBtn && !raiseBtn.hasAttribute('disabled') && window.getComputedStyle(raiseBtn).display !== 'none') {
                                raiseBtn.click();
                                return { success: true, msg: 'Opened Bet/Raise Slider' };
                            }
                            return { success: false, msg: 'Raise button not active' };
                        }

                        case 'CONFIRM_BET': {
                            flashHud('pn-hud-start');
                            var confBtn = decisions ? decisions.querySelector('form .action-buttons .bet, button.bet') : null;
                            if (confBtn && !confBtn.hasAttribute('disabled')) {
                                confBtn.click();
                                return { success: true, msg: 'Bet Confirmed' };
                            }
                            return { success: false, msg: 'Confirm bet button not active' };
                        }

                        case 'BET_UP':
                        case 'BET_DOWN': {
                            flashHud(action === 'BET_UP' ? 'pn-hud-up' : 'pn-hud-down');
                            if (!isRaiseFormOpen && decisions) {
                                var rBtn = decisions.querySelector('.action-buttons .raise');
                                if (rBtn) rBtn.click();
                            }
                            var input = decisions ? decisions.querySelector('form input') : null;
                            if (input) {
                                var val = parseFloat(input.value) || 0;
                                var step = action === 'BET_UP' ? 1 : -1;
                                val = Math.max(1, Math.round((val + step) * 100) / 100);
                                input.value = val.toString();
                                input.dispatchEvent(new Event('input', { bubbles: true }));
                                input.dispatchEvent(new Event('change', { bubbles: true }));
                                return { success: true, msg: 'Bet adjusted to ' + val };
                            }
                            return { success: false, msg: 'Bet input not found' };
                        }

                        case 'PRESET_HALF_POT':
                        case 'PRESET_POT': {
                            if (!isRaiseFormOpen && decisions) {
                                var rBtn2 = decisions.querySelector('.action-buttons .raise');
                                if (rBtn2) rBtn2.click();
                            }
                            var targetRegex = action === 'PRESET_HALF_POT' ? /1\\/2|half/i : /^pot/i;
                            var btns = decisions ? Array.from(decisions.querySelectorAll('form button, .raise-presets button')) : [];
                            var matched = btns.find(function(b) { return targetRegex.test((b.innerText || '').trim()); });
                            if (matched) {
                                matched.click();
                                return { success: true, msg: 'Selected preset: ' + (matched.innerText || '').trim() };
                            }
                            return { success: false, msg: 'Preset button not found' };
                        }

                        case 'TIME_BANK': {
                            flashHud('pn-hud-sel');
                            var timeBankBtn = document.querySelector('.time-bank, .button-1.time-bank');
                            if (timeBankBtn) {
                                timeBankBtn.click();
                                return { success: true, msg: 'Activated Time Bank' };
                            }
                            return { success: false, msg: 'Time bank not available' };
                        }

                        default:
                            return { success: false, msg: 'Unknown action: ' + action };
                    }
                })(${JSON.stringify(actionType)});
            `;

            const result: any = await page.evaluate(script);

            const statusIcon = result && result.success ? '✅' : 'ℹ️ ';
            const msg = result ? result.msg : '';
            console.log(`🎮 [${label.padEnd(16)}] ${statusIcon} ${msg}`);
        } catch (err: any) {
            console.error(`🎮 [${label}] Error executing action: ${err.message}`);
        }
    }

    private async injectOnScreenHud(): Promise<void> {
        if (!this.page) return;
        try {
            const script = `
                (function() {
                    var hud = document.getElementById('pn-gamepad-overlay');
                    if (hud) return;

                    hud = document.createElement('div');
                    hud.id = 'pn-gamepad-overlay';
                    hud.style.cssText = 'position: fixed; bottom: 14px; left: 50%; transform: translateX(-50%); background: rgba(15, 23, 42, 0.94); border: 1.5px solid #3b82f6; border-radius: 30px; padding: 6px 18px; display: flex; align-items: center; gap: 12px; z-index: 999999; box-shadow: 0 8px 24px rgba(0,0,0,0.7); font-family: system-ui, -apple-system, sans-serif; font-size: 11px; color: #e2e8f0; user-select: none; pointer-events: none; transition: opacity 0.3s ease;';

                    function badge(id, key, label, color) {
                        return '<div id="' + id + '" style="display: flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 12px; background: rgba(30, 41, 59, 0.8); border: 1px solid #475569; transition: all 0.15s ease;">' +
                            '<span style="background: ' + color + '; color: #000; font-weight: 800; font-size: 10px; border-radius: 50%; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center;">' + key + '</span>' +
                            '<span style="color: #cbd5e1; font-weight: 500;">' + label + '</span>' +
                        '</div>';
                    }

                    hud.innerHTML = '<span style="color: #60a5fa; font-weight: 700; display: flex; align-items: center; gap: 4px;">🎮 Gamepad</span>' +
                        badge('pn-hud-a', 'A', 'Check/Call', '#22c55e') +
                        badge('pn-hud-b', 'B', 'Fold', '#ef4444') +
                        badge('pn-hud-y', 'Y', 'Raise', '#eab308') +
                        badge('pn-hud-up', '↑', '+Bet', '#38bdf8') +
                        badge('pn-hud-down', '↓', '-Bet', '#38bdf8') +
                        badge('pn-hud-l1', 'L1', '1/2 Pot', '#a855f7') +
                        badge('pn-hud-r1', 'R1', 'Pot', '#a855f7') +
                        badge('pn-hud-start', '▶', 'Confirm', '#10b981');

                    document.body.appendChild(hud);
                })();
            `;
            await this.page.evaluate(script);
        } catch (err: any) {}
    }

    private async toggleOnScreenHud(): Promise<void> {
        if (!this.page) return;
        try {
            const script = `
                (function() {
                    var hud = document.getElementById('pn-gamepad-overlay');
                    if (hud) {
                        hud.style.display = hud.style.display === 'none' ? 'flex' : 'none';
                    }
                })();
            `;
            await this.page.evaluate(script);
            console.log('🎮 Toggled On-Screen Gamepad HUD');
        } catch {}
    }
}
