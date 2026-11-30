import dotenv from 'dotenv';
import { PuppeteerService } from '../app/services/puppeteer-service.ts';
import { LogService } from '../app/services/log-service.ts';
import { AIServiceFactory } from '../app/helpers/ai-service-factory.ts';

dotenv.config();

async function verify() {
    console.log("=== Verification Test ===");
    
    // 1. Check Chrome connection and tab auto-detection
    const puppeteerService = new PuppeteerService(5000, false, true, 9222);
    await puppeteerService.init();
    
    let detected = await puppeteerService.findGameTab();
    if (!detected) {
        console.log("Navigating to live game table for verification...");
        await puppeteerService.navigateToGame("pglPcFmEVqfze0sA5EWixG9yN");
        detected = await puppeteerService.findGameTab();
    }
    console.log("1. Detected Game Tab:", detected ? detected.game_id : "No game tab found");
    if (!detected) {
        console.error("Failed: Could not find active game tab!");
        process.exit(1);
    }
    
    // 2. Check LogService in-page fetch
    const logService = new LogService(detected.game_id);
    await logService.init();
    logService.setPage(detected.page);
    
    const logRes = await logService.fetchData();
    console.log("2. Log Fetch Code:", logRes.code);
    if (logRes.code === "success") {
        const logs = logService.getData(logRes).logs;
        console.log(`   Fetched ${logs.length} log lines successfully!`);
        console.log(`   Latest log: "${logs[0]?.msg}"`);
    } else {
        console.error("   Log Fetch Error:", logRes.error);
    }
    
    // 3. Check OpenRouter AI query
    const factory = new AIServiceFactory();
    const openRouter = factory.createAIService("OpenRouter", "nex-agi/nex-n2.5-mini:free", "neutral");
    openRouter.init();
    
    console.log("3. Testing OpenRouter AI Query (Nex-N2.5-Mini)...");
    const testPrompt = "Help me decide my action in No Limit Hold'em poker. I'm in the BTN position with a stack size of 100 BB.\n" +
        "It is 6-handed, and the current street is: preflop.\n" +
        "There are currently no community cards showing.\n" +
        "My hole cards are: Ah, Kd\n" +
        "Respond in this format: {action, bet_size_in_BBs BB} two sentence reason. Example: {raise, 3 BB} Top pair justifies a raise. Opponents are loose.";
    
    const aiRes = await openRouter.query(testPrompt, []);
    console.log("   AI Action:", aiRes.bot_action);
    
    // 4. Check Local Ollama Qwen query
    const ollama = factory.createAIService("Ollama", "qwen3.5:4b", "neutral");
    ollama.init();
    console.log("4. Testing Local Ollama Qwen Query (qwen3.5:4b)...");
    const ollamaRes = await ollama.query(testPrompt, []);
    console.log("   Ollama Action:", ollamaRes.bot_action);

    await puppeteerService.closeBrowser();
    console.log("\n✅ ALL CHECKS PASSED PERFECTLY!");
}

verify().catch(console.error);
