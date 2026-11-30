import { expect } from "chai";
import { calculateEntropy, normalizeProbabilities, sampleActionFromPolicy, PolicyDistribution } from "../../app/services/analysis/policy-types.ts";
import { compileSituation } from "../../app/services/analysis/situation-compiler.ts";
import { empirical_memory } from "../../app/services/analysis/empirical-memory.ts";
import { auditPolicy } from "../../app/services/analysis/policy-critic.ts";
import { enforceLegality } from "../../app/services/analysis/legality-guard.ts";
import { evaluateAdaptiveRouting } from "../../app/services/analysis/adaptive-router.ts";
import { DecisionContext } from "../../app/services/analysis/types.ts";
import { buildMultiTierSuggestion, buildSessionHistorySummary } from "../../app/services/analysis/coach-advisor.ts";

describe("2026 Stochastic Policy Engine & Adaptive Router - Tests", () => {
    const mockContext: DecisionContext = {
        game_state: {
            street: "flop",
            hero_id: "hero1",
            hero_name: "MyHero",
            hero_position: "BTN",
            hero_stack_bb: 95,
            hero_cards: ["Ah", "Kd"],
            board_cards: ["Kh", "8c", "2s"],
            runout_raw: "Kh, 8c, 2s",
            pot_bb: 6.5,
            players_in_pot: 2,
            total_players: 6,
            active_opponents: [
                { id: "v1", name: "Bob", position: "BB", stack_bb: 90, total_hands: 20 }
            ]
        },
        action_history: {
            preflop: [
                { player_id: "hero1", player_name: "MyHero", position: "BTN", action: "raises", amount_bb: 2.5, street: "preflop" },
                { player_id: "v1", player_name: "Bob", position: "BB", action: "calls", amount_bb: 2.5, street: "preflop" }
            ],
            flop: [],
            turn: [],
            river: [],
            current_street_actions: []
        },
        pot_math: {
            current_pot_bb: 6.5,
            current_bet_bb: 0,
            hero_invested_street_bb: 0,
            amount_to_call_bb: 0,
            pot_odds_pct: 0,
            required_equity_pct: 0,
            effective_stack_bb: 90,
            spr: 13.8,
            spr_category: "Deep",
            min_raise_bb: 1
        },
        board_texture: {
            paired: false,
            trips_or_quads: false,
            monotone: false,
            two_tone: false,
            rainbow: true,
            four_flush: false,
            connectedness: "disconnected",
            high_card: "K",
            texture_summary: "Dry Rainbow"
        },
        hand_analysis: {
            made_hand_type: "ONE_PAIR",
            category_rank: 7,
            phe_score: 3500,
            description: "Top Pair with Top Kicker (A)",
            nut_status: "non_nut",
            kicker_rank: "A",
            draws: {
                flush_draw: false,
                nut_flush_draw: false,
                second_nut_flush_draw: false,
                oesd: false,
                gutshot: false,
                double_gutshot: false,
                backdoor_flush: false,
                backdoor_straight: false,
                overcards: 0,
                outs_count: 5,
                clean_outs: ["Ah", "As", "Ac", "Ad", "Ks"],
                draw_summary: "Backdoors"
            }
        },
        equity: {
            hero_equity_pct: 82,
            villain_equity_pct: 18,
            tie_pct: 0,
            ev_call_bb: 0,
            is_call_plus_ev: true,
            simulations_count: 2000,
            execution_time_ms: 15
        }
    };

    describe("1. Policy Types & Entropy", () => {
        it("should calculate entropy correctly", () => {
            // Pure strategy: 100% check -> entropy 0
            expect(calculateEntropy([1.0, 0, 0])).to.equal(0);

            // 50/50 mixed strategy -> entropy ~0.693
            const h5050 = calculateEntropy([0.5, 0.5]);
            expect(h5050).to.be.closeTo(0.693, 0.01);

            // 3-way uniform split -> entropy ~1.098
            const h3way = calculateEntropy([0.333, 0.333, 0.333]);
            expect(h3way).to.be.closeTo(1.098, 0.01);
        });

        it("should sample pure strategy predictably", () => {
            const purePolicy: PolicyDistribution = {
                fold: 0,
                check: 1.0,
                call: 0,
                raise: [],
                entropy: 0
            };
            const sampled = sampleActionFromPolicy(purePolicy);
            expect(sampled.action_str).to.equal("check");
            expect(sampled.bet_size_in_BBs).to.equal(0);
        });

        it("should sample mixed strategy according to probability distribution", () => {
            const mixedPolicy: PolicyDistribution = {
                fold: 0,
                check: 0.70,
                call: 0,
                raise: [{ size_bb: 2.5, probability: 0.30, label: "Bet 33%" }],
                entropy: 0.61
            };

            // Seed < 0.70 -> should sample check
            const checkSample = sampleActionFromPolicy(mixedPolicy, 0.35);
            expect(checkSample.action_str).to.equal("check");

            // Seed > 0.70 -> should sample raise
            const raiseSample = sampleActionFromPolicy(mixedPolicy, 0.85);
            expect(raiseSample.action_str).to.equal("raise");
            expect(raiseSample.bet_size_in_BBs).to.equal(2.5);
        });
    });

    describe("2. 5-Layer Situation Compiler (P1-P5)", () => {
        it("should compile all 5 priority layers correctly", () => {
            const situation = compileSituation(mockContext);

            // P1: Rules
            expect(situation.p1_rules.street).to.equal("flop");
            expect(situation.p1_rules.can_check).to.be.true;
            expect(situation.p1_rules.current_pot_bb).to.equal(6.5);

            // P2: Preflop GTO
            expect(situation.p2_preflop?.pot_type).to.equal("single_raised");

            // P3: Principles
            expect(situation.p3_principles.range_advantage).to.equal("HERO");
            expect(situation.p3_principles.board_dynamic).to.equal("dry_rainbow");

            // P4: Budget
            expect(situation.p4_budget.spr).to.equal(13.8);
            expect(situation.p4_budget.spr_regime).to.equal("deep");
            expect(situation.p4_budget.cbet_sizing_strategy).to.include("25% - 33% Pot");
        });
    });

    describe("3. Empirical Opponent Memory (Evidence, Not Opinions)", () => {
        it("should record empirical opportunities and raw counts without subjective tags", async () => {
            const testVillain = `TestVillain_${Date.now()}`;
            await empirical_memory.recordOpportunity(testVillain, "vpip", true);
            await empirical_memory.recordOpportunity(testVillain, "vpip", false);
            await empirical_memory.recordOpportunity(testVillain, "pfr", true);
            await empirical_memory.recordOpportunity(testVillain, "pfr", false);

            await empirical_memory.recordShowdown(testVillain, {
                hole_cards: "Js 9s",
                board_cards: "Ks 8c 2s 7h Ad",
                action_line: "called flop, called turn, checked river",
                hand_category: "High Card, Jack high",
                won_amount: 0
            });

            const data = await empirical_memory.getEmpiricalData(testVillain);
            expect(data.vpip.entered).to.equal(1);
            expect(data.vpip.opportunities).to.equal(2);
            expect(data.vpip.percentage).to.equal(50);
            expect(data.showdowns.length).to.be.at.least(1);

            const promptText = empirical_memory.formatForPrompt(data);
            expect(promptText).to.include("VPIP: 1/2 (50%)");
            expect(promptText).to.include("Showed [Js 9s]");
            expect(promptText).to.not.include("calling station"); // Zero subjective labels
        });
    });

    describe("4. Policy Critic (ToolPoker Architecture)", () => {
        it("should catch invalid check when facing a bet", () => {
            const situation = compileSituation({
                ...mockContext,
                pot_math: { ...mockContext.pot_math, amount_to_call_bb: 5 }
            });

            const badPolicy: PolicyDistribution = {
                fold: 0.1,
                check: 0.8, // Invalid! Facing 5 BB bet
                call: 0.1,
                raise: [],
                entropy: 0.63
            };

            const audit = auditPolicy(badPolicy, situation);
            expect(audit.passed).to.be.false;
            expect(audit.escalation_required).to.be.true;
            expect(audit.violations[0]).to.include("Invalid Action");
        });

        it("should catch arithmetic contradiction (calling with 0 equity and 0 outs facing bet)", () => {
            const situation = compileSituation({
                ...mockContext,
                pot_math: { ...mockContext.pot_math, amount_to_call_bb: 8 },
                hand_analysis: {
                    ...mockContext.hand_analysis,
                    draws: { ...mockContext.hand_analysis.draws, outs_count: 0 }
                }
            });

            const badPolicy: PolicyDistribution = {
                fold: 0.1,
                check: 0,
                call: 0.9, // Calling with 5% equity and 0 outs
                raise: [],
                entropy: 0.32
            };

            const lowEquity = {
                ...mockContext.equity!,
                hero_equity_pct: 5
            };

            const audit = auditPolicy(badPolicy, situation, lowEquity);
            expect(audit.passed).to.be.false;
            expect(audit.violations.some(v => v.includes("Arithmetic Error"))).to.be.true;
        });
    });

    describe("5. Strict Table Physics / Legality Guard", () => {
        it("should convert fold to check when checking is free", () => {
            const validated = enforceLegality({
                sampled_action: { action_str: "fold", bet_size_in_BBs: 0, sampled_probability: 1, is_mixed: false },
                to_call_bb: 0,
                min_raise_bb: 1,
                hero_stack_bb: 95,
                current_pot_bb: 6.5
            });

            expect(validated.action_str).to.equal("check");
            expect(validated.was_modified).to.be.true;
        });

        it("should clamp raise sizes to table minimums and stack limits", () => {
            // Sizing too small -> clamp up to min-raise
            const tooSmall = enforceLegality({
                sampled_action: { action_str: "raise", bet_size_in_BBs: 0.5, sampled_probability: 1, is_mixed: false },
                to_call_bb: 2,
                min_raise_bb: 4,
                hero_stack_bb: 95,
                current_pot_bb: 6.5
            });
            expect(tooSmall.bet_size_in_BBs).to.be.at.least(4);

            // Sizing exceeding stack -> clamp to all-in
            const tooBig = enforceLegality({
                sampled_action: { action_str: "raise", bet_size_in_BBs: 150, sampled_probability: 1, is_mixed: false },
                to_call_bb: 2,
                min_raise_bb: 4,
                hero_stack_bb: 95,
                current_pot_bb: 6.5
            });
            expect(tooBig.action_str).to.equal("all-in");
            expect(tooBig.bet_size_in_BBs).to.equal(95);
        });
    });

    describe("6. Adaptive Uncertainty Router", () => {
        it("should route decisive, low-entropy policy directly (fast policy)", () => {
            const situation = compileSituation(mockContext);
            const decisivePolicy: PolicyDistribution = {
                fold: 0,
                check: 0.95,
                call: 0,
                raise: [{ size_bb: 2.5, probability: 0.05, label: "Bet" }],
                entropy: 0.19
            };

            const routing = evaluateAdaptiveRouting(decisivePolicy, situation, mockContext);
            expect(routing.escalate_to_frontier).to.be.false;
            expect(routing.tier).to.equal("fast_policy");
        });

        it("should escalate high-entropy / split decisions to frontier cloud", () => {
            const situation = compileSituation(mockContext);
            const splitPolicy: PolicyDistribution = {
                fold: 0.33,
                check: 0.34,
                call: 0,
                raise: [{ size_bb: 2.5, probability: 0.33, label: "Bet" }],
                entropy: 1.09
            };

            const routing = evaluateAdaptiveRouting(splitPolicy, situation, mockContext);
            expect(routing.escalate_to_frontier).to.be.true;
            expect(routing.tier).to.equal("frontier_cloud");
        });
    });

    describe("7. Decision Tiers Breakdown & Session History Integration", () => {
        it("should build structured 3-tier suggestion with T1, T2, T3 and consensus", () => {
            const tiers = buildMultiTierSuggestion(
                mockContext,
                { action: "check", size_bb: 0, confidence: 0.88, reasoning: "Top pair pot control" },
                null,
                { action_str: "check", bet_size_in_BBs: 0 },
                false
            );

            expect(tiers.tier1.title).to.include("Reflex");
            expect(tiers.tier1.action).to.equal("CHECK");
            expect(tiers.tier1.detail).to.include("88%");
            expect(tiers.tier1.isChosen).to.be.true;

            expect(tiers.tier2.title).to.include("Solver");
            expect(tiers.tier2.action).to.be.a("string");
            expect(tiers.tier2.detail).to.include("SPR: 13.8");

            expect(tiers.tier3.title).to.include("Frontier");
            expect(tiers.consensusAction).to.equal("CHECK");
        });

        it("should classify opponent archetypes and format session history correctly", async () => {
            const villainTAG = `TAG_Player_${Date.now()}`;
            // Simulate 20 hands with TAG stats (VPIP 20%, PFR 15%)
            for (let i = 0; i < 20; i++) {
                await empirical_memory.recordOpportunity(villainTAG, "vpip", i < 4);
                await empirical_memory.recordOpportunity(villainTAG, "pfr", i < 3);
            }

            const data = await empirical_memory.getEmpiricalData(villainTAG);
            const style = empirical_memory.classifyArchetype(data);
            expect(style.name).to.include("Tight-Aggressive");

            await empirical_memory.recordShowdown(villainTAG, {
                hole_cards: "Ah Kd",
                board_cards: "Ac 8s 2d 5h Kh",
                action_line: "Bet Flop -> Bet Turn -> Check River",
                hand_category: "Two Pair, Aces and Kings",
                won_amount: 32
            });

            const showdowns = empirical_memory.getRecentTableShowdownsSync(5);
            expect(showdowns.length).to.be.at.least(1);
            expect(showdowns[0].player_name).to.equal(villainTAG);

            const sessionMarkdown = empirical_memory.formatTableSessionHistory([data], showdowns);
            expect(sessionMarkdown).to.include("Table Session Context");
            expect(sessionMarkdown).to.include(villainTAG);
            expect(sessionMarkdown).to.include("Past Games & Showdown Logs");
            expect(sessionMarkdown).to.include("Two Pair");
        });
    });
});

