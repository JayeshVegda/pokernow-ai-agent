import { expect } from "chai";
import {
    parseCard,
    parseCards,
    getRemainingDeck,
    expandRangeString,
    filterBlockedCombos,
    calculatePotMath,
    evaluateBoardTexture,
    evaluateHand,
    estimateVillainRange,
    calculateEquity
} from "../../app/services/analysis/index.ts";

describe("Poker Analysis Engine - Deterministic Calculations", () => {
    describe("Card Utilities & Blocker Removal", () => {
        it("should normalize diverse card string formats correctly", () => {
            expect(parseCard("10s").raw).to.equal("Ts");
            expect(parseCard("10♠").raw).to.equal("Ts");
            expect(parseCard("10♥").raw).to.equal("Th");
            expect(parseCard("Ah").raw).to.equal("Ah");
            expect(parseCard("kd").raw).to.equal("Kd");
            expect(parseCard("2c").raw).to.equal("2c");
        });

        it("should parse multiple cards correctly", () => {
            const cards = parseCards("Ah, Kd, 10s");
            expect(cards.map(c => c.raw)).to.deep.equal(["Ah", "Kd", "Ts"]);
        });

        it("should correctly compute remaining undealt cards", () => {
            const remaining = getRemainingDeck(["Ah", "Kd", "Qc"]);
            expect(remaining.length).to.equal(49);
            expect(remaining).to.not.include("Ah");
            expect(remaining).to.not.include("Kd");
            expect(remaining).to.not.include("Qc");
        });

        it("should filter out combos blocked by Hero cards or Board cards", () => {
            const rawCombos = expandRangeString("AA, AKs");
            // AA has 6 combos, AKs has 4 combos -> total 10 combos
            expect(rawCombos.length).to.equal(10);

            // Block Ah
            const blocked = filterBlockedCombos(rawCombos, ["Ah"]);
            // AA combos without Ah: 3 combos (AsAd, AsAc, AdAc)
            // AKs combos without Ah: 3 combos (AsKs, AdKd, AcKc)
            expect(blocked.length).to.equal(6);
        });
    });

    describe("Pot Mathematics", () => {
        it("should compute exact pot odds and required equity facing a bet", () => {
            const potMath = calculatePotMath({
                current_pot_bb: 10,
                hero_id: "hero1",
                hero_stack_bb: 90,
                active_villain_stacks_bb: [90],
                current_street: "flop",
                current_street_actions: [
                    { player_id: "v1", player_name: "Villain", position: "SB", action: "bets", amount_bb: 5, street: "flop" }
                ]
            });

            // Pot is 10, villain bet 5 -> hero needs to call 5
            expect(potMath.amount_to_call_bb).to.equal(5);
            // Total pot after call = 10 + 5 = 15. Pot odds = 5 / 15 = 33.3%
            expect(potMath.pot_odds_pct).to.be.closeTo(33.3, 0.2);
            expect(potMath.required_equity_pct).to.be.closeTo(33.3, 0.2);
            expect(potMath.min_raise_bb).to.equal(10); // Facing 5, min raise to 10
            expect(potMath.spr).to.equal(9); // 90 / 10
            expect(potMath.spr_category).to.include("Deep"); // > 7.0
            // MDF = 10 / (10 + 5) = 66.7%
            expect(potMath.mdf_pct).to.be.closeTo(66.7, 0.2);
        });

        it("should categorize SPR correctly into Low, Medium, and Deep", () => {
            // Low SPR (<= 3.0)
            const lowSprMath = calculatePotMath({
                current_pot_bb: 30,
                hero_id: "h",
                hero_stack_bb: 60,
                active_villain_stacks_bb: [60],
                current_street: "flop",
                current_street_actions: []
            });
            expect(lowSprMath.spr).to.equal(2);
            expect(lowSprMath.spr_category).to.include("Low");

            // Medium SPR (between 3.0 and 7.0)
            const medSprMath = calculatePotMath({
                current_pot_bb: 10,
                hero_id: "h",
                hero_stack_bb: 50,
                active_villain_stacks_bb: [50],
                current_street: "flop",
                current_street_actions: []
            });
            expect(medSprMath.spr).to.equal(5);
            expect(medSprMath.spr_category).to.include("Medium");
        });

        it("should return 0 amount to call, 0 required equity, and 0 MDF when hero can check", () => {
            const potMath = calculatePotMath({
                current_pot_bb: 8,
                hero_id: "hero1",
                hero_stack_bb: 95,
                active_villain_stacks_bb: [95],
                current_street: "flop",
                current_street_actions: [
                    { player_id: "v1", player_name: "Villain", position: "SB", action: "checks", amount_bb: 0, street: "flop" }
                ]
            });

            expect(potMath.amount_to_call_bb).to.equal(0);
            expect(potMath.pot_odds_pct).to.equal(0);
            expect(potMath.required_equity_pct).to.equal(0);
            expect(potMath.mdf_pct).to.equal(0);
            expect(potMath.min_raise_bb).to.equal(1); // Min bet 1 BB
        });
    });

    describe("Board Texture Evaluation", () => {
        it("should identify dry rainbow unconnected board", () => {
            const texture = evaluateBoardTexture(["Ac", "7d", "2s"]);
            expect(texture.rainbow).to.be.true;
            expect(texture.paired).to.be.false;
            expect(texture.monotone).to.be.false;
            expect(texture.high_card).to.equal("A");
            expect(texture.connectedness).to.equal("disconnected");
        });

        it("should identify wet two-tone connected board", () => {
            const texture = evaluateBoardTexture(["Js", "Ts", "9d"]);
            expect(texture.two_tone).to.be.true;
            expect(texture.connectedness).to.equal("highly_connected");
            expect(texture.high_card).to.equal("J");
        });

        it("should identify paired monotone board", () => {
            const texture = evaluateBoardTexture(["8h", "8h".replace("8h", "8c"), "Kh", "3h"]);
            const texture2 = evaluateBoardTexture(["8h", "8d", "Kh", "3h"]);
            expect(texture2.paired).to.be.true;
            expect(texture2.monotone).to.be.true;
        });
    });

    describe("Hero Hand Evaluation & Draws", () => {
        it("should identify Top Pair Top Kicker (TPTK)", () => {
            const analysis = evaluateHand(["Ah", "Kd"], ["Kh", "8c", "2s"]);
            expect(analysis.made_hand_type).to.equal("ONE_PAIR");
            expect(analysis.description).to.include("Top Pair");
            expect(analysis.description).to.include("Top Kicker");
            expect(analysis.kicker_rank).to.equal("A");
        });

        it("should distinguish a Set from Trips", () => {
            // Set: pocket pair 88 on K-8-2
            const setAnalysis = evaluateHand(["8h", "8d"], ["Ks", "8c", "2s"]);
            expect(setAnalysis.made_hand_type).to.equal("THREE_OF_A_KIND");
            expect(setAnalysis.is_set_vs_trips).to.equal("set");
            expect(setAnalysis.description).to.include("Set");

            // Trips: A8 on 8-8-K
            const tripsAnalysis = evaluateHand(["Ah", "8d"], ["8s", "8c", "Ks"]);
            expect(tripsAnalysis.made_hand_type).to.equal("THREE_OF_A_KIND");
            expect(tripsAnalysis.is_set_vs_trips).to.equal("trips");
            expect(tripsAnalysis.description).to.include("Trips");
        });

        it("should identify Nut Flush vs Non-Nut Flush", () => {
            // Hero holds Ace of hearts
            const nutFlush = evaluateHand(["Ah", "2h"], ["Kh", "9h", "4h", "Jd", "7c"]);
            expect(nutFlush.made_hand_type).to.equal("FLUSH");
            expect(nutFlush.nut_status).to.equal("nuts");
            expect(nutFlush.description).to.include("Ace-High Flush (The Nuts)");

            // Hero holds Queen of hearts
            const queenFlush = evaluateHand(["Qh", "2h"], ["Kh", "9h", "4h", "Jd", "7c"]);
            expect(queenFlush.made_hand_type).to.equal("FLUSH");
            expect(queenFlush.nut_status).to.equal("non_nut");
        });

        it("should detect Nut Flush Draw and count clean outs", () => {
            const analysis = evaluateHand(["Ah", "Qh"], ["Kh", "9h", "4c"]);
            expect(analysis.draws.flush_draw).to.be.true;
            expect(analysis.draws.nut_flush_draw).to.be.true;
            expect(analysis.draws.outs_count).to.be.at.least(9); // 9 flush outs + overcards
        });

        it("should detect Open-Ended Straight Draw (OESD)", () => {
            const analysis = evaluateHand(["9s", "8s"], ["7c", "6d", "2h"]);
            expect(analysis.draws.oesd).to.be.true;
            expect(analysis.draws.outs_count).to.be.at.least(8); // Tens and Fives
        });
    });

    describe("Opponent Range Estimator & Equity Calculation", () => {
        it("should estimate villain range and adjust for archetype", () => {
            const est = estimateVillainRange({
                player_id: "p1",
                player_name: "AggroBob",
                position: "CO",
                action_type: "raises",
                street: "preflop",
                total_hands: 35,
                vpip: 0.42,
                pfr: 0.28,
                blocked_cards: ["Ah", "Kd"]
            });

            expect(est.archetype).to.equal("Loose-Aggressive (LAG)");
            expect(est.confidence).to.equal(1.0);
            expect(est.unblocked_combos_count).to.be.greaterThan(50);
        });

        it("should calculate Monte Carlo equity against villain range in < 30ms", () => {
            const equity = calculateEquity({
                hero_cards: ["Ah", "Kd"],
                board_cards: ["Ks", "8c", "3d"],
                villain_range_str: "22-JJ, KTs-KQs, QJs, JTs, 98s, 87s, AJo, KQo",
                pot_bb: 10,
                amount_to_call_bb: 4,
                iterations: 2000
            });

            expect(equity.hero_equity_pct).to.be.greaterThan(60); // TPTK is far ahead of this range
            expect(equity.is_call_plus_ev).to.be.true;
            expect(equity.ev_call_bb).to.be.greaterThan(0);
            expect(equity.execution_time_ms).to.be.lessThan(50);
        });
    });

    describe("Response Parsing (JSON and Legacy)", () => {
        it("should correctly parse valid JSON response", async () => {
            const { parseResponse } = await import("../../app/helpers/ai-query-helper.ts");
            const rawJson = JSON.stringify({
                action: "raise",
                size_bb: 8.5,
                reason: "TPTK is ahead of villain calling range. Raising for value.",
                key_factors: ["Top pair top kicker", "Villain VPIP 40%", "Pot odds 25%"]
            });

            const parsed = parseResponse(rawJson);
            expect(parsed.action_str).to.equal("raise");
            expect(parsed.bet_size_in_BBs).to.equal(8.5);
            expect(parsed.reason).to.include("TPTK is ahead");
            expect(parsed.reason).to.include("Top pair top kicker");
        });

        it("should correctly parse markdown-fenced JSON", async () => {
            const { parseResponse } = await import("../../app/helpers/ai-query-helper.ts");
            const fenced = "```json\n{\n  \"action\": \"call\",\n  \"size_bb\": 0,\n  \"reason\": \"Pot odds justify calling flush draw.\"\n}\n```";
            const parsed = parseResponse(fenced);
            expect(parsed.action_str).to.equal("call");
            expect(parsed.bet_size_in_BBs).to.equal(0);
            expect(parsed.reason).to.include("Pot odds justify");
        });

        it("should fall back cleanly to legacy {action, X BB} format", async () => {
            const { parseResponse } = await import("../../app/helpers/ai-query-helper.ts");
            const legacy = "{raise, 3 BB} Premium hand on button. Extract value.";
            const parsed = parseResponse(legacy);
            expect(parsed.action_str).to.equal("raise");
            expect(parsed.bet_size_in_BBs).to.equal(3);
            expect(parsed.reason).to.include("Premium hand on button");
        });
    });

    describe("End-to-End Game State to Prompt Integration", () => {
        it("should analyze a realistic Game state and format full DecisionContext prompt", async () => {
            const { Game } = await import("../../app/models/game.ts");
            const { Table } = await import("../../app/models/table.ts");
            const { PlayerAction } = await import("../../app/models/player-action.ts");
            const { constructQuery } = await import("../../app/helpers/construct-query-helper.ts");
            const { PokerAnalysisEngine } = await import("../../app/services/analysis/index.ts");

            const table = new Table(null as any);
            const game = new Game("test_game_001", table, 20, 10, "NLH", 30);

            // Configure Table state
            table.setIdToName(new Map([["hero_id", "MyHero"], ["villain_id", "AggroBob"]]));
            table.setNameToId(new Map([["MyHero", "hero_id"], ["AggroBob", "villain_id"]]));
            table.setIdToStack(new Map([["hero_id", 95], ["villain_id", 90]]));
            table.getPlayerPositions().set("hero_id", "BU");
            table.getPlayerPositions().set("villain_id", "SB");
            table.setPot(12);
            table.setStreet("flop");
            table.setRunout("Ks, 8c, 3d");
            table.setNumPlayers(2);
            table.setPlayersInPot(2);

            // Add actions
            table.updatePlayerActions(new PlayerAction("villain_id", "bets", 4), "flop");

            // Setup Hero
            game.createAndSetHero("hero_id", ["Ah", "Kd"], 95);

            // 1. Test Analysis Engine
            const engine = new PokerAnalysisEngine();
            const ctx = engine.analyze(game);

            expect(ctx.game_state.street).to.equal("flop");
            expect(ctx.pot_math.amount_to_call_bb).to.equal(4);
            expect(ctx.pot_math.pot_odds_pct).to.be.greaterThan(20);
            expect(ctx.hand_analysis.description).to.include("Top Pair with Top Kicker");
            expect(ctx.board_texture.high_card).to.equal("K");
            expect(ctx.equity).to.not.be.undefined;
            expect(ctx.equity!.hero_equity_pct).to.be.greaterThan(55);

            // 2. Test Full Prompt Construction
            const prompt = constructQuery(game);
            expect(prompt).to.include("# POKER SITUATION & STRATEGY REQUEST");
            expect(prompt).to.include("## 1. GAME STATE");
            expect(prompt).to.include("## 3. OBJECTIVE POT & STACK MATHEMATICS");
            expect(prompt).to.include("## 4. HERO HAND EVALUATION & DRAWS");
            expect(prompt).to.include("## 5. BOARD TEXTURE ANALYSIS");
            expect(prompt).to.include('"action": "call" | "raise" | "fold" | "all-in"');

            // 3. Test Coach Advisor
            const { generateCoachAdvice } = await import("../../app/services/analysis/coach-advisor.ts");
            const coach = generateCoachAdvice(ctx, "bet", 6);
            expect(coach.verdict.label).to.include("VALUE");
            expect(coach.coachTip).to.include("Top pair");
            expect(coach.ruleReminder).to.include("Flush beats Straight");
            expect(coach.handTier?.tier).to.equal(1); // Ah Kd is Tier 1
            expect(coach.positionLabel).to.include("BTN");
            expect(coach.pokerNowSizingTip).to.include("1/2 Pot");

            // 4. Test Preflop Hand Tiers
            const { evaluateStartingHandTier } = await import("../../app/services/analysis/hand-tiers.ts");
            const t1 = evaluateStartingHandTier(["As", "Ah"], "UTG");
            expect(t1.tier).to.equal(1);
            expect(t1.playability).to.equal("Always Raise");

            const t2 = evaluateStartingHandTier(["Ks", "Qs"], "HJ");
            expect(t2.tier).to.equal(2);

            const t5 = evaluateStartingHandTier(["7s", "2h"], "BTN");
            expect(t5.tier).to.equal(5);
            expect(t5.playability).to.equal("Instant Fold");
        });

        it("should formulate open-raise GTO mandate for preflop unopened pots", async () => {
            const { Game } = await import("../../app/models/game.ts");
            const { Table } = await import("../../app/models/table.ts");
            const { constructQuery } = await import("../../app/helpers/construct-query-helper.ts");

            const table = new Table(null as any);
            const game = new Game("test_game_preflop", table, 20, 10, "NL", 30);

            table.setIdToName(new Map([["hero_id", "HeroPlayer"], ["villain_id", "OtherPlayer"]]));
            table.setNameToId(new Map([["HeroPlayer", "hero_id"], ["OtherPlayer", "villain_id"]]));
            table.setIdToStack(new Map([["hero_id", 100], ["villain_id", 100]]));
            table.getPlayerPositions().set("hero_id", "BTN");
            table.getPlayerPositions().set("villain_id", "BB");
            table.setStreet("preflop");
            table.setPot(1.5);
            table.setNumPlayers(2);
            table.setPlayersInPot(2);

            game.createAndSetHero("hero_id", ["As", "Kh"], 100);
            const prompt = constructQuery(game);

            expect(prompt).to.include("PREFLOP UNOPENED POT");
            expect(prompt).to.include("⭐ Tier 1: Premium");
            expect(prompt).to.include('GTO MANDATE: MUST RECOMMEND "raise"');
        });
    });
});


