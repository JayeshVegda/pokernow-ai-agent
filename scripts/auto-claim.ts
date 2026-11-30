import puppeteer, { Page } from 'puppeteer';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

// Configuration: uses environment variables if present, otherwise provided credentials
const COOKIE_APT = process.env.POKERNOW_APT || "b7k3npi262tvjo95at47d9e2i31os0t3ajr3s0mofmhjs";
const COOKIE_NPT = process.env.POKERNOW_NPT || "VWgMSSf2o5MF1w__eLTPu7xWmZUAXO84cVcHJkIY8pLMoG6Ini";
const COOKIE_CSRF = process.env.POKERNOW_CSRF || "9Z5e2ERhRVOxujmUJn5KbV_gKclIjSmfsq7t6IjpW78";
const COOKIE_CF_DEVICE = process.env.POKERNOW_CF_DEVICE || "1784570844";

const TARGET_URL = "https://www.pokernow.com/lounge";

interface ClaimResult {
    success: boolean;
    status: "claimed" | "cooldown" | "not_found" | "auth_expired" | "error";
    message: string;
    cooldownRemaining?: string;
    userProfile?: string;
    chipsBalance?: string;
}

export async function attemptClaim(headless: boolean = true): Promise<ClaimResult> {
    console.log(`[${new Date().toLocaleTimeString()}] 🚀 Launching browser for PokerNow Lounge Claim...`);

    const browser = await puppeteer.launch({
        headless: headless,
        args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-blink-features=AutomationControlled",
            "--window-size=1280,800"
        ]
    });

    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 1280, height: 800 });

        // Realistic User-Agent to avoid Cloudflare flags
        await page.setUserAgent(
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        );

        // Inject cookies
        console.log("🍪 Injecting PokerNow session cookies...");
        await page.setCookie(
            {
                name: "apt",
                value: COOKIE_APT,
                domain: ".pokernow.com",
                path: "/",
                httpOnly: true,
                secure: true
            },
            {
                name: "npt",
                value: COOKIE_NPT,
                domain: ".pokernow.com",
                path: "/",
                httpOnly: true,
                secure: true
            },
            {
                name: "pn_csrf",
                value: COOKIE_CSRF,
                domain: "www.pokernow.com",
                path: "/",
                secure: true
            }
        );

        // Track API responses
        let apiClaimResponse: any = null;
        page.on("response", async (response) => {
            const url = response.url();
            if (url.includes("/claim") || url.includes("/chips") || url.includes("/bonus") || url.includes("/lounge")) {
                try {
                    const ct = response.headers()["content-type"] || "";
                    if (ct.includes("application/json")) {
                        const json = await response.json();
                        console.log(`📡 [API Response: ${response.status()}] ${url.split("?")[0]}:`, json);
                        if (url.includes("claim") || url.includes("bonus")) {
                            apiClaimResponse = json;
                        }
                    }
                } catch {
                    // non-json or consumed body
                }
            }
        });

        console.log(`🌐 Navigating to ${TARGET_URL}...`);
        await page.goto(TARGET_URL, {
            waitUntil: "networkidle2",
            timeout: 45000
        });

        // Let any SPA React hydration finish
        await new Promise((r) => setTimeout(r, 3000));

        // 1. Check Login / Profile State
        const profileInfo = await page.evaluate(() => {
            const userEl = document.querySelector(".user-profile, .user-name, .header-user, .profile-name, .current-user");
            const chipEl = document.querySelector(".chips-amount, .user-chips, .balance-value, .chips-count");
            const pageTitle = document.title;
            const bodyText = document.body.innerText;
            const isGuest = bodyText.includes("Log In") && !bodyText.includes("Log Out");

            return {
                title: pageTitle,
                userName: userEl?.textContent?.trim() || null,
                chips: chipEl?.textContent?.trim() || null,
                isGuest,
                url: window.location.href
            };
        });

        console.log(`📄 Page Title: "${profileInfo.title}"`);
        console.log(`👤 User State: ${profileInfo.userName ? profileInfo.userName : (profileInfo.isGuest ? "Not Logged In (Guest)" : "Session Active")}`);
        if (profileInfo.chips) {
            console.log(`💰 Current Chips: ${profileInfo.chips}`);
        }

        // Check if Cloudflare challenge is blocking
        const isCloudflare = await page.evaluate(() => {
            return document.title.includes("Just a moment") || document.querySelector("#challenge-running") !== null;
        });

        if (isCloudflare) {
            console.warn("⚠️ Cloudflare challenge page detected. Waiting 5s for clearance...");
            await new Promise((r) => setTimeout(r, 5000));
        }

        // 2. Locate Free Chips Claim Button or Cooldown Timer
        const claimEvaluation = await page.evaluate(() => {
            // Find any element containing "FREE CHIPS"
            const candidates = Array.from(document.querySelectorAll("*")).filter(el => {
                const text = el.textContent || "";
                return text.includes("FREE CHIPS") && el.children.length <= 3;
            }) as HTMLElement[];

            // Find the most clickable parent or child
            let targetEl: HTMLElement | null = null;
            for (const el of candidates) {
                if (el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role") === "button" || el.classList.contains("button") || el.onclick) {
                    targetEl = el;
                    break;
                }
            }
            if (!targetEl && candidates.length > 0) {
                targetEl = candidates[candidates.length - 1]; // innermost element with text
            }

            // Also check for cooldown text
            let cooldownText: string | null = null;
            const body = document.body.innerText;
            const match = body.match(/(?:claim again in|next claim in|available in)\s*([0-9a-zA-Z\s:]+)/i);
            if (match) {
                cooldownText = match[1].trim();
            }

            return {
                buttonFound: !!targetEl,
                tagName: targetEl?.tagName,
                className: targetEl?.className,
                buttonText: targetEl?.textContent?.replace(/\s+/g, " ")?.trim(),
                cooldownText
            };
        });

        console.log("🔍 Search Results:", claimEvaluation);

        // Save a screenshot for verification
        const screenshotPath = path.resolve("./claim-verification.png");
        await page.screenshot({ path: screenshotPath, fullPage: false });
        console.log(`📸 Saved screenshot to: ${screenshotPath}`);

        // 3. Act on findings
        if (claimEvaluation.buttonFound) {
            console.log(`🎯 Claim button found: "${claimEvaluation.buttonText}". Clicking...`);
            
            await page.evaluate(() => {
                const candidates = Array.from(document.querySelectorAll("*")).filter(el => {
                    const text = el.textContent || "";
                    return text.includes("FREE CHIPS") && el.children.length <= 3;
                }) as HTMLElement[];
                const target = candidates[candidates.length - 1];
                if (target) {
                    target.click();
                    (target.closest("button, a, div") as HTMLElement)?.click();
                }
            });

            await new Promise((r) => setTimeout(r, 4000));

            // Check if any modal confirmation button appeared (e.g. "Confirm" / "Claim")
            await page.evaluate(() => {
                const modalBtns = Array.from(document.querySelectorAll(".modal button, .popup button, .swal2-confirm, button"));
                const confirmBtn = modalBtns.find(b => {
                    const t = (b.textContent || "").toLowerCase();
                    return t === "claim" || t === "confirm" || t === "get chips" || t === "ok";
                }) as HTMLElement | undefined;
                if (confirmBtn) confirmBtn.click();
            });

            await new Promise((r) => setTimeout(r, 3000));

            // Re-read chips balance and cooldown
            const postState = await page.evaluate(() => {
                const chipEl = document.querySelector(".chips-amount, .user-chips, .balance-value, .chips-count, .user-balance");
                const body = document.body.innerText;
                const match = body.match(/(?:claim again in|next claim in|available in)\s*([0-9a-zA-Z\s:]+)/i);
                return {
                    chips: chipEl?.textContent?.trim() || null,
                    cooldown: match ? match[1].trim() : null
                };
            });

            const postScreenshotPath = path.resolve("./claim-post-click.png");
            await page.screenshot({ path: postScreenshotPath });
            console.log(`📸 Saved post-click screenshot to: ${postScreenshotPath}`);

            return {
                success: true,
                status: "claimed",
                message: `Successfully clicked "${claimEvaluation.buttonText}"!`,
                userProfile: profileInfo.userName || undefined,
                chipsBalance: postState.chips || profileInfo.chips || undefined,
                cooldownRemaining: postState.cooldown || undefined
            };
        } else if (claimEvaluation.cooldownText) {
            const time = claimEvaluation.cooldownText || "Cooldown active";
            console.log(`⏳ Chips are currently on cooldown: ${time}`);
            return {
                success: false,
                status: "cooldown",
                message: `Claim is currently on cooldown (${time}).`,
                cooldownRemaining: time,
                userProfile: profileInfo.userName || undefined,
                chipsBalance: profileInfo.chips || undefined
            };
        } else if (profileInfo.isGuest) {
            return {
                success: false,
                status: "auth_expired",
                message: "Session cookie was rejected or expired (page loaded as Guest)."
            };
        } else {
            return {
                success: false,
                status: "not_found",
                message: "Lounge page loaded, but no claim button or active cooldown timer was found on screen.",
                userProfile: profileInfo.userName || undefined,
                chipsBalance: profileInfo.chips || undefined
            };
        }
    } catch (err: any) {
        console.error("❌ Error during claim execution:", err);
        return {
            success: false,
            status: "error",
            message: err.message || String(err)
        };
    } finally {
        await browser.close();
        console.log("🔒 Browser closed.");
    }
}

// CLI Execution Support
const isDaemon = process.argv.includes("--daemon");
const INTERVAL_MS = 6 * 60 * 60 * 1000 + 45000; // 6 hours + 45s buffer

async function main() {
    console.log("=========================================");
    console.log("   PokerNow Auto-Claimer (Verification)  ");
    console.log("=========================================");
    
    const result = await attemptClaim(true);
    console.log("\n--- Execution Summary ---");
    console.log("Result Status:", result.status.toUpperCase());
    console.log("Details:", result.message);
    if (result.cooldownRemaining) console.log("Cooldown:", result.cooldownRemaining);
    if (result.chipsBalance) console.log("Balance:", result.chipsBalance);
    console.log("-------------------------\n");

    if (isDaemon) {
        console.log(`🔄 Daemon mode active. Next claim scheduled in 6 hours...`);
        setInterval(async () => {
            console.log(`\n[${new Date().toLocaleTimeString()}] Running scheduled 6-hour claim...`);
            await attemptClaim(true);
        }, INTERVAL_MS);
    }
}

// Run directly if invoked from CLI
if (process.argv[1]?.includes("auto-claim")) {
    main();
}
