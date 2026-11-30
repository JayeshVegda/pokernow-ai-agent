import prompt from 'prompt-sync';
import { ChatCompletionMessageParam } from "openai/resources/chat/completions.mjs";

import { sleep } from './helpers/bot-helper.ts';

import { AIService, BotAction, defaultCheckAction, defaultFoldAction } from './interfaces/ai-client-interfaces.ts';
import { ProcessedLogs } from './interfaces/log-processing-interfaces.ts';

import { Game } from './models/game.ts';
import { Table } from './models/table.ts';

import { LogService } from './services/log-service.ts';
import { PlayerService } from './services/player-service.ts';
import { PuppeteerService } from './services/puppeteer-service.ts';

import { constructQuery, constructQueryWithContext, TableActionOptions } from './helpers/construct-query-helper.ts';
import { generateCoachAdvice, evaluateStartingHandTier, buildMultiTierSuggestion, buildSessionHistorySummary } from './services/analysis/index.ts';
import { classifySituation } from './services/analysis/classifier.ts';
import { compileSituation } from './services/analysis/situation-compiler.ts';
import { generateCandidateActions } from './services/analysis/action-guard.ts';
import { evaluateTriSystemRouting } from './services/analysis/adaptive-router.ts';
import { enforceLegality } from './services/analysis/legality-guard.ts';
import { sampleActionFromPolicy, PolicyDistribution } from './services/analysis/policy-types.ts';
import { DecisionModelService } from './services/ai/decision-model-service.ts';

import { DebugMode, logResponse } from './utils/error-handling-utils.ts';
import { postProcessLogs, postProcessLogsAfterHand, preProcessLogs } from './utils/log-processing-utils.ts';
import { getIdToInitialStackFromMsg, getIdToNameFromMsg, getIdToTableSeatFromMsg, getNameToIdFromMsg, getPlayerStacksMsg, getTableSeatToIdFromMsg, validateAllMsg } from './utils/message-processing-utils.ts';
import { convertToBBs, convertToValue } from './utils/value-conversion-utils.ts'

export class Bot {
    private log_service: LogService;
    private ai_service: AIService;
    private player_service: PlayerService;
    private puppeteer_service: PuppeteerService;
    private decision_service: DecisionModelService = new DecisionModelService();

    private game_id: string;
    private debug_mode: DebugMode;
    private query_retries: number;
    private assistant_mode: boolean;

    private first_created: string;
    private hand_history: ChatCompletionMessageParam | any;

    private table!: Table;
    private game!: Game;
    private bot_name!: string;

    constructor(log_service: LogService, 
                ai_service: AIService,
                player_service: PlayerService,
                puppeteer_service: PuppeteerService,
                game_id: string,
                debug_mode: DebugMode,
                query_retries: number,
                assistant_mode: boolean = false) 
    {
        this.log_service = log_service;
        this.ai_service = ai_service;
        this.player_service = player_service;
        this.puppeteer_service = puppeteer_service;

        this.game_id = game_id;
        this.debug_mode = debug_mode;
        this.query_retries = query_retries;
        this.assistant_mode = assistant_mode;

        this.first_created = "";
        this.hand_history = [];
    }

    public async run() {
        await this.openGame();
        if (this.assistant_mode) {
            await this.waitForUserToSit();
        } else {
            await this.enterTableInProgress();
        }
        // retrieve initial num players
        await this.updateNumPlayers();
        //TODO: implement loop until STOP SIGNAL (perhaps from UI?)
        while (true) {
            await this.waitForNextHand();
            await this.updateNumPlayers();
            await this.updateGameInfo();
            console.log("Number of players in game:", this.table.getNumPlayers());
            this.table.setPlayersInPot(this.table.getNumPlayers());
            await this.playOneHand();
            this.hand_history = [];
            this.table.nextHand();
        }
    }

    private async openGame() {
        console.log(`The PokerNow game with id: ${this.game_id || 'detecting...'} will now open.`);
        
        logResponse(await this.puppeteer_service.navigateToGame(this.game_id), this.debug_mode);

        // Sync detected game ID and page with log service
        const detectedGameId = this.puppeteer_service.getCurrentGameId();
        if (detectedGameId) {
            this.game_id = detectedGameId;
            this.log_service.setGameId(detectedGameId);
            console.log(`[Assistant Mode] Active game ID: ${this.game_id}`);
        }
        this.log_service.setPage(this.puppeteer_service.getPage());

        logResponse(await this.puppeteer_service.waitForGameInfo(), this.debug_mode);
    
        console.log("Getting game info.");
        const res = await this.puppeteer_service.getGameInfo();
        logResponse(res, this.debug_mode);
        if (res.code == "success") {
            const game_info = this.puppeteer_service.convertGameInfo(res.data as string);
            this.table = new Table(this.player_service);
            this.game = new Game(this.game_id, this.table, game_info.big_blind, game_info.small_blind, game_info.game_type, 30);
        } else {
            throw new Error ("Failed to get game info.");
        }
    }

    private async enterTableInProgress() {
        const io = prompt();
        while (true) {
            const name = io("What is your desired player name? ");
            console.log(`Your player name will be ${name}.` )
            this.bot_name = name;
    
            const stack_size = io("What is your desired stack size? ");
            console.log(`Your initial stack size will be ${stack_size}.`)
    
            console.log(`Attempting to enter table with name: ${name} and stack size: ${stack_size}.`);
            const code = logResponse(await this.puppeteer_service.sendEnterTableRequest(name, Number(stack_size)), this.debug_mode);
    
            if (code === "success") {
                break;
            }
            console.log("Please try again.");
        }
        console.log("Waiting for table host to accept ingress request.");
        logResponse(await this.puppeteer_service.waitForTableEntry(), this.debug_mode);
        await this.puppeteer_service.initLiveOddsCalculator();
    }

    /**
     * Assistant mode: wait for the user to manually sit down in the browser,
     * then read the player name from the page.
     */
    private async waitForUserToSit() {
        console.log("\n[Assistant Mode] Please select a seat in the browser, enter your name and stack size, then submit.");
        console.log("[Assistant Mode] Waiting for the host to accept your request. AI will start monitoring once you are seated...\n");

        // Wait until .you-player appears (host accepted, user is seated)
        const res = await this.puppeteer_service.waitForTableEntry();
        logResponse(res, this.debug_mode);

        // Read the player name that the user typed
        const nameRes = await this.puppeteer_service.getYouPlayerName();
        if (nameRes.code === "success" && nameRes.data) {
            this.bot_name = (nameRes.data as string).trim();
            console.log(`[Assistant Mode] Detected player name: ${this.bot_name}`);
        } else {
            // Fallback: ask in terminal
            const io = prompt();
            this.bot_name = io("Could not detect your player name, please enter it manually: ");
        }
        await this.puppeteer_service.initLiveOddsCalculator();
    }

    private async updateNumPlayers() {
        const res = await this.puppeteer_service.getNumPlayers();
        if (res.code === "success") {
            this.table.setNumPlayers(Number(res.data));
        }
    }

    private async waitForNextHand() {
        console.log("Waiting for next hand to start.")
        await this.puppeteer_service.initLiveOddsCalculator();
        await this.puppeteer_service.waitForNextHand(this.table.getNumPlayers(), this.game.getMaxTurnLength());
    }

    // pull logs
    // wait for any player action to start
    // check if it is the player's turn -> perform actions
    // check if there is a winner -> perform end of hand actions
    private async playOneHand() {
        let processed_logs: ProcessedLogs = {
            valid_msgs: new Array<Array<string>>,
            last_created: this.first_created,
            first_fetch: true,
            raw_logs: undefined
        };
        while (true) {
            var res;
            // wait for the bot's turn -> perform actions
            // OR winner is detected -> pull all the logs
            console.log("Checking for bot's turn or winner of hand.");

            res = await this.puppeteer_service.waitForBotTurnOrWinner(this.table.getNumPlayers(), this.game.getMaxTurnLength());
            if (res.code == "success") {
                const data = res.data as string;
                if (data.includes("action-signal")) {
                    console.log("Performing bot's turn.");

                    // fetch logs, hand, pot and stack concurrently to minimise latency
                    const [logsResult, pot_size, hand, stack_size] = await Promise.all([
                        (async () => {
                            try {
                                await sleep(500);
                                return await this.pullAndProcessLogs(processed_logs.last_created, processed_logs.first_fetch);
                            } catch (err) {
                                console.log("Failed to pull logs.");
                                return processed_logs;
                            }
                        })(),
                        this.getPotSize(),
                        this.getHand(),
                        this.getStackSize(),
                    ]);
                    processed_logs = logsResult;

                    this.table.setPot(convertToBBs(pot_size, this.game.getBigBlind()));

                    // If logs never succeeded (first_fetch still true), the name→id map is
                    // not yet populated so updateHero and constructQuery would both crash.
                    // Skip everything AI-related and wait for the next turn.
                    if (processed_logs.first_fetch) {
                        console.log("Skipping AI query: logs not yet available, waiting for next turn.");
                    } else {
                        await this.updateHero(hand, convertToBBs(stack_size, this.game.getBigBlind()));
                        // post process logs and construct query
                        await postProcessLogs(this.table.getLogsQueue(), this.game);

                        // Detect actual table buttons on PokerNow DOM
                        const legalOptions = await this.puppeteer_service.getLegalActionOptions();
                        const { query, ctx } = constructQueryWithContext(this.game, legalOptions);

                        // Synchronize deep Monte Carlo equity & hand analysis with the Live Odds HUD
                        await this.puppeteer_service.syncLiveOddsCalculator(ctx);

                        // 1. INSTANT ZERO-LATENCY HUD RENDER (<15ms):
                        // Immediately shows Hero's Hand Tier, Win Equity, Pot Odds, and Baseline Action!
                        const metrics = {
                            potOddsPct: ctx.pot_math.pot_odds_pct,
                            heroEquityPct: ctx.equity?.hero_equity_pct,
                            evCallBb: ctx.equity?.ev_call_bb,
                            outsCount: ctx.hand_analysis.draws.outs_count,
                            drawSummary: ctx.hand_analysis.draws.draw_summary,
                            madeHand: ctx.hand_analysis.description
                        };

                        // SOTA 2026 TRI-SYSTEM COGNITIVE ARCHITECTURE:
                        try {
                            const situationContext = compileSituation(ctx, legalOptions);
                            const candidates = generateCandidateActions(ctx.pot_math, ctx.game_state.hero_stack_bb, legalOptions);
                            const equityFraction = (ctx.equity?.hero_equity_pct ?? 50) / 100;

                            // 1. System 1 Decision Model Reflex (Laya / Jev) in ~33ms
                            const system1Result = await this.decision_service.evaluatePokerSpot(
                                situationContext,
                                candidates,
                                ctx.pot_math,
                                equityFraction
                            );

                            // 2. Evaluate Tri-System Routing (Act / Escalate Gate)
                            const routing = evaluateTriSystemRouting(situationContext, ctx, system1Result);
                            console.log(`[TriSystemRouter] Tier: ${routing.tier}. Reason: ${routing.escalation_reason}`);

                            // Sample System 1 Action & Enforce Table Physics
                            const sys1Sampled = sampleActionFromPolicy(system1Result.policy);
                            const sys1Validated = enforceLegality({
                                sampled_action: sys1Sampled,
                                to_call_bb: ctx.pot_math.amount_to_call_bb,
                                min_raise_bb: ctx.pot_math.min_raise_bb,
                                hero_stack_bb: ctx.game_state.hero_stack_bb,
                                current_pot_bb: ctx.pot_math.current_pot_bb,
                                legal_options: legalOptions
                            });

                            if (this.assistant_mode) {
                                const instantCoach = generateCoachAdvice(ctx, sys1Validated.action_str, sys1Validated.bet_size_in_BBs);
                                const isPending = routing.escalate_to_frontier;
                                const statusMsg = isPending
                                    ? `⚡ System 1 Reflex: ${sys1Validated.action_str.toUpperCase()} (${(system1Result.confidence * 100).toFixed(0)}%). Deliberating with System 2 (${routing.tier})...`
                                    : `⚡ System 1 Decision (~33ms): ${system1Result.reasoning}`;

                                const instantTiers = buildMultiTierSuggestion(
                                    ctx,
                                    {
                                        action: sys1Validated.action_str,
                                        size_bb: sys1Validated.bet_size_in_BBs,
                                        confidence: system1Result.confidence,
                                        reasoning: system1Result.reasoning
                                    },
                                    null,
                                    { action_str: sys1Validated.action_str, bet_size_in_BBs: sys1Validated.bet_size_in_BBs },
                                    isPending
                                );
                                const sessionHistory = buildSessionHistorySummary(ctx);

                                this.puppeteer_service.injectSuggestion(
                                    sys1Validated.action_str,
                                    sys1Validated.bet_size_in_BBs,
                                    statusMsg,
                                    this.game.getBigBlind(),
                                    metrics,
                                    instantCoach,
                                    isPending,
                                    instantTiers,
                                    sessionHistory
                                ).catch(() => {});
                            }

                            let chosenPolicy: PolicyDistribution;
                            let raw_bot_action: BotAction | null = null;

                            if (routing.tier === "system1_decision_model" || routing.tier === "fast_policy") {
                                // Ultra-fast reflex: Act directly from System 1 / Tier 0 (<40ms)
                                chosenPolicy = system1Result.policy;
                            } else {
                                // Escalated to System 2: Deliberate via Local GPU Qwen or Frontier Cloud
                                console.log(`[TriSystemRouter] Escalating to System 2 Deliberation (${routing.tier})...`);
                                try {
                                    raw_bot_action = await this.queryBotAction(query, this.query_retries, 0, legalOptions);

                                    if (raw_bot_action.policy && (raw_bot_action.policy.fold > 0 || raw_bot_action.policy.check > 0 || raw_bot_action.policy.call > 0 || (raw_bot_action.policy.raise && raw_bot_action.policy.raise.length > 0))) {
                                        chosenPolicy = raw_bot_action.policy;
                                        if (!chosenPolicy.rationale) chosenPolicy.rationale = raw_bot_action.reason;
                                    } else {
                                        chosenPolicy = {
                                            fold: raw_bot_action.action_str === "fold" ? 1.0 : 0.0,
                                            check: raw_bot_action.action_str === "check" ? 1.0 : 0.0,
                                            call: raw_bot_action.action_str === "call" ? 1.0 : 0.0,
                                            raise: (raw_bot_action.action_str === "bet" || raw_bot_action.action_str === "raise") ? [{
                                                size_bb: raw_bot_action.bet_size_in_BBs,
                                                probability: 1.0,
                                                label: `Raise (${raw_bot_action.bet_size_in_BBs} BB)`
                                            }] : [],
                                            entropy: 0,
                                            rationale: raw_bot_action.reason
                                        };
                                    }
                                } catch (err) {
                                    console.log("[TriSystemRouter] System 2 query error, falling back to System 1 policy:", err);
                                    chosenPolicy = system1Result.policy;
                                }
                            }

                            // 3. Stochastic Sampler (Preserves mixed strategies)
                            const sampled = sampleActionFromPolicy(chosenPolicy);

                            // 4. Strict Table Physics & Legality Guard (Enforces table limits & button states)
                            const validated = enforceLegality({
                                sampled_action: sampled,
                                to_call_bb: ctx.pot_math.amount_to_call_bb,
                                min_raise_bb: ctx.pot_math.min_raise_bb,
                                hero_stack_bb: ctx.game_state.hero_stack_bb,
                                current_pot_bb: ctx.pot_math.current_pot_bb,
                                legal_options: legalOptions
                            });

                            if (validated.was_modified) {
                                console.log(`[LegalityGuard] Invariant Applied: ${validated.modification_reason}`);
                            }

                            const final_action: BotAction = {
                                action_str: validated.action_str,
                                bet_size_in_BBs: validated.bet_size_in_BBs,
                                reason: validated.rationale || chosenPolicy.rationale || system1Result.reasoning
                            };

                            this.table.resetPlayerActions();
                            if (this.assistant_mode) {
                                const coach = generateCoachAdvice(ctx, final_action.action_str, final_action.bet_size_in_BBs);
                                const finalTiers = buildMultiTierSuggestion(
                                    ctx,
                                    {
                                        action: sys1Validated.action_str,
                                        size_bb: sys1Validated.bet_size_in_BBs,
                                        confidence: system1Result.confidence,
                                        reasoning: system1Result.reasoning
                                    },
                                    raw_bot_action ? {
                                        action_str: raw_bot_action.action_str,
                                        bet_size_in_BBs: raw_bot_action.bet_size_in_BBs,
                                        reason: raw_bot_action.reason
                                    } : null,
                                    final_action,
                                    routing.escalate_to_frontier
                                );
                                const sessionHistory = buildSessionHistorySummary(ctx);

                                await this.puppeteer_service.injectSuggestion(
                                    final_action.action_str,
                                    final_action.bet_size_in_BBs,
                                    final_action.reason ?? "",
                                    this.game.getBigBlind(),
                                    metrics,
                                    coach,
                                    false, // isPending = false
                                    finalTiers,
                                    sessionHistory
                                );
                                console.log(`[Coach] ${coach.verdict.icon} ${coach.verdict.label} - ${coach.coachTip}`);
                                console.log(`[Tiers] T1: ${finalTiers.tier1.action} | T2: ${finalTiers.tier2.action} | T3: ${finalTiers.tier3.action} -> Consensus: ${finalTiers.consensusAction}`);
                                if (coach.pokerNowSizingTip) console.log(`[Button Tip] ${coach.pokerNowSizingTip}`);
                                if (coach.boardAlert) console.log(`[Board Alert] ${coach.boardAlert}`);
                                if (coach.opponentTip) console.log(`[Opponent Tip] ${coach.opponentTip}`);
                            } else {
                                await this.performBotAction(final_action);
                            }
                        } catch (err) {
                            console.log("Failed to query and perform bot action:", err);
                        }
                    }

                    console.log("Waiting for bot's turn to end");
                    logResponse(await this.puppeteer_service.waitForBotTurnEnd(), this.debug_mode);
                    if (this.assistant_mode) {
                        await this.puppeteer_service.dimSuggestion();
                    }
                } else if (data.includes("winner")) {
                    console.log("Detected winner in hand.")
                    break;
                }
            }
        }

        res = await this.puppeteer_service.getStackSize();
        logResponse(res, this.debug_mode);
        if (res.code === "success") {
            console.log("Ending stack size:", res.data);
        }

        try {
            //TODO: when running multiple bots, ensure that only one bot is trying to process players at end of hand
            //only one bot should have the magic hat at any given time
            //pulling logs fails when multiple bots try to pull the logs at the same time
            processed_logs = await this.pullAndProcessLogs(this.first_created, processed_logs.first_fetch);
            await postProcessLogsAfterHand(processed_logs.valid_msgs, this.game, processed_logs.raw_logs);
            await this.table.processPlayers();
        } catch (err) {
            console.log("Failed to process players:", err);
        }
        
        logResponse(await this.puppeteer_service.waitForHandEnd(), this.debug_mode);
        console.log("Completed a hand.\n");
    }

    private async updateGameInfo() {
        logResponse(await this.puppeteer_service.waitForGameInfo(), this.debug_mode);
    
        console.log("Getting game info.");
        const res = await this.puppeteer_service.getGameInfo();
        logResponse(res, this.debug_mode);
        if (res.code == "success") {
            const game_info = this.puppeteer_service.convertGameInfo(res.data as string);
            this.game.updateGameTypeAndBlinds(game_info.small_blind, game_info.big_blind, game_info.game_type);
        } else {
            throw new Error ("Failed to get game info.");
        }
    }

    private async pullAndProcessLogs(last_created: string, first_fetch: boolean): Promise<ProcessedLogs> {
        const log = await this.log_service.fetchData("", last_created);
        if (log.code === "success") {
            let data = this.log_service.getData(log);
            let msg = this.log_service.getMsg(data);
            if (first_fetch) {
                data = this.log_service.pruneLogsBeforeCurrentHand(data);
                msg = this.log_service.getMsg(data);
                this.table.setPlayerInitialStacksFromMsg(msg, this.game.getBigBlind());

                first_fetch = false;
                this.first_created = this.log_service.getLast(this.log_service.getCreatedAt(data));

                let stack_msg = getPlayerStacksMsg(msg);

                let id_to_stack_map = getIdToInitialStackFromMsg(stack_msg, this.game.getBigBlind());
                this.table.setIdToStack(id_to_stack_map);

                let seat_to_id_map = getTableSeatToIdFromMsg(stack_msg);
                this.table.setTableSeatToId(seat_to_id_map);

                let id_to_seat_map = getIdToTableSeatFromMsg(stack_msg);
                this.table.setIdToTableSeat(id_to_seat_map);
                
                let id_to_name_map = getIdToNameFromMsg(stack_msg);
                this.table.setIdToName(id_to_name_map);

                let name_to_id_map = getNameToIdFromMsg(stack_msg);
                this.table.setNameToId(name_to_id_map);

                await this.table.updateCache();
            }

            let only_valid = validateAllMsg(msg);
    
            preProcessLogs(only_valid, this.game);
            let first_seat_number = this.table.getSeatNumberFromId(this.table.getFirstSeatOrderId());
            this.table.setIdToPosition(first_seat_number);
            this.table.convertAllOrdersToPosition();

            last_created = this.log_service.getFirst(this.log_service.getCreatedAt(data));
            return {
                valid_msgs: only_valid,
                last_created: last_created,
                first_fetch: first_fetch,
                raw_logs: (data as any)?.logs || (Array.isArray(data) ? data : undefined)
            };
        } else {
            throw new Error("Failed to pull logs.");
        }
    }

    private async getPotSize(): Promise<number> {
        let pot_size: number = 0;
        const res = await this.puppeteer_service.getPotSize();
        logResponse(res, this.debug_mode);
        if (res.code === "success") {
            pot_size = res.data as number;
        }
        return pot_size;
    }

    private async getHand(): Promise<string[]> {
        let hand: string[] = [];
        const res = await this.puppeteer_service.getHand();
        logResponse(res, this.debug_mode);
        if (res.code === "success") {
            hand = res.data as string[];
        }
        return hand;
    }

    private async getStackSize(): Promise<number> {
        let stack_size: number = 0;
        const res = await this.puppeteer_service.getStackSize();
        logResponse(res, this.debug_mode);
        if (res.code === "success") {
            stack_size = res.data as number;
        }
        return stack_size;
    }

    private async updateHero(hand: string[], stack_size: number): Promise<void> {
        const hero = this.game.getHero();
        if (!hero) {
            this.game.createAndSetHero(this.table.getIdFromName(this.bot_name), hand, stack_size);
        } else {
            hero.setHand(hand);
            hero.setStackSize(stack_size);
        }
    }

    private async queryBotAction(query: string, retries: number, retry_counter: number = 0, legalOptions?: TableActionOptions): Promise<BotAction> {
        if (retry_counter > retries) {
            if (legalOptions?.canCheck !== false && await this.isValidBotAction(defaultCheckAction)) {
                console.log(`Failed to query bot action, exceeded retry limit. Defaulting to checking.`);
                return defaultCheckAction;
            } else {
                console.log(`Failed to query bot action, exceeded retry limit. Defaulting to folding.`);
                return defaultFoldAction;
            }
        }
        try {
            const ai_response = await this.ai_service.query(query, this.hand_history);
            this.hand_history = ai_response.prev_messages;

            // Auto-sanitize against physical table buttons if available
            if (legalOptions) {
                if (legalOptions.canCheck === false && ai_response.bot_action.action_str === "check") {
                    const callAmt = legalOptions.callAmount ? convertToBBs(legalOptions.callAmount, this.game.getBigBlind()) : 1;
                    console.log(`[Auto-Sanitize] Check button is not available. Auto-adjusting to call ${callAmt} BB.`);
                    ai_response.bot_action.action_str = "call";
                    ai_response.bot_action.bet_size_in_BBs = callAmt;
                    ai_response.bot_action.reason = `[Check unavailable facing bet → auto-adjusted to Call] ` + (ai_response.bot_action.reason || "");
                } else if (legalOptions.canCheck === true && ai_response.bot_action.action_str === "fold") {
                    console.log(`[Auto-Sanitize] Check is free (0 chips). Auto-adjusting to check instead of folding.`);
                    ai_response.bot_action.action_str = "check";
                    ai_response.bot_action.bet_size_in_BBs = 0;
                    ai_response.bot_action.reason = `[Check is free (0 BB) → auto-adjusted to Check instead of folding] ` + (ai_response.bot_action.reason || "");
                }
            }

            if (await this.isValidBotAction(ai_response.bot_action)) {
                // only push to hand history if the choice made is valid
                if (ai_response.curr_message) {
                    this.hand_history.push(ai_response.curr_message);
                }
                return ai_response.bot_action;
            }
            console.log("Invalid bot action, retrying query.");
            return await this.queryBotAction(query, retries, retry_counter + 1, legalOptions);
        } catch (err) {
            console.log("Error while querying AI service:", err, "retrying query.");
            return await this.queryBotAction(query, retries, retry_counter + 1, legalOptions);
        }
    }

    private async isValidBotAction(bot_action: BotAction): Promise<boolean> {
        console.log("Attempted Bot Action:", bot_action);
        const valid_actions: string[] = ["bet", "raise", "call", "check", "fold", "all-in"];
        const curr_stack_size_in_BBs = this.game.getHero()!.getStackSize();
        console.log("Bot Stack in BBs:", curr_stack_size_in_BBs);

        if (!bot_action.action_str || !valid_actions.includes(bot_action.action_str)) {
            return false;
        }

        // In Assistant Mode: the bot only displays advice on screen for the human player.
        // Never block or fail suggestions based on internal DOM button timing.
        if (this.assistant_mode) {
            // Auto-clamp sizing to stack
            if (bot_action.bet_size_in_BBs > curr_stack_size_in_BBs) {
                bot_action.bet_size_in_BBs = curr_stack_size_in_BBs;
                bot_action.action_str = "all-in";
            }
            return true;
        }

        let is_valid = false;
        let res;
        switch (bot_action.action_str) {
            case "bet":
                res = await this.puppeteer_service.waitForBetOption();
                if (res.code === "success" && bot_action.bet_size_in_BBs > 0 && bot_action.bet_size_in_BBs <= curr_stack_size_in_BBs) {
                    is_valid = true;
                }
                break;
            case "raise":
                res = await this.puppeteer_service.waitForBetOption();
                if (res.code === "success" && bot_action.bet_size_in_BBs > 0 && bot_action.bet_size_in_BBs <= curr_stack_size_in_BBs) {
                    is_valid = true;
                }
                break;
            case "all-in":
                res = await this.puppeteer_service.waitForBetOption();
                if (res.code === "success") {
                    is_valid = true;
                }
                break;
            case "call":
                res = await this.puppeteer_service.waitForCallOption();
                if (res.code === "success" && bot_action.bet_size_in_BBs >= 0 && bot_action.bet_size_in_BBs <= curr_stack_size_in_BBs) {
                    is_valid = true;
                }
                break;
            case "check":
                res = await this.puppeteer_service.waitForCheckOption();
                if (res.code === "success" && bot_action.bet_size_in_BBs == 0) {
                    is_valid = true;
                }
                break;
            case "fold":
                res = await this.puppeteer_service.waitForFoldOption();
                if (res.code === "success" && bot_action.bet_size_in_BBs == 0) {
                    is_valid = true;
                }
                break;
        }
        return is_valid;
    }

    private async performBotAction(bot_action: BotAction): Promise<void> {
        console.log("Bot Action:", bot_action.action_str);
        let bet_size = convertToValue(bot_action.bet_size_in_BBs, this.game.getBigBlind());
        switch (bot_action.action_str) {
            case "bet":
                console.log("Bet Size:", convertToBBs(bet_size, this.game.getBigBlind()));
                logResponse(await this.puppeteer_service.betOrRaise(bet_size), this.debug_mode);
                break;
            case "raise":
                console.log("Bet Size:", convertToBBs(bet_size, this.game.getBigBlind()));
                logResponse(await this.puppeteer_service.betOrRaise(bet_size), this.debug_mode);
                break;
            case "all-in":
                bet_size = convertToValue(this.game.getHero()!.getStackSize(), this.game.getBigBlind());
                console.log("Bet Size:", convertToBBs(bet_size, this.game.getBigBlind()));
                logResponse(await this.puppeteer_service.betOrRaise(bet_size), this.debug_mode);
                break;
            case "call":
                logResponse(await this.puppeteer_service.call(), this.debug_mode);
                break;
            case "check":
                logResponse(await this.puppeteer_service.check(), this.debug_mode);
                break;
            case "fold":
                logResponse(await this.puppeteer_service.fold(), this.debug_mode);
                const res = await this.puppeteer_service.cancelUnnecessaryFold();
                if (res.code === "success") {
                    logResponse(await this.puppeteer_service.check(), this.debug_mode);
                }
                break;
        }
    }
}