import { expect } from "chai";
import { classifySituation } from "../../app/services/analysis/classifier.ts";
import { retrieveRelevantSkills } from "../../app/services/analysis/skills/index.ts";
import { generateCandidateActions, validateActionWithInvariants } from "../../app/services/analysis/action-guard.ts";
import { opponent_memory } from "../../app/services/analysis/opponent-memory.ts";
import { routeDecision } from "../../app/services/analysis/confidence-router.ts";
import { DecisionContext } from "../../app/services/analysis/types.ts";

describe("SOTA 2026 Poker Architecture - Component Tests", () => {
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
        }
    };

    describe("1. PokerSkill Situation Classifier", () => {
        it("should correctly classify single raised pot IP dry flop", () => {
            const situation = classifySituation({
                game_state: mockContext.game_state,
                pot_math: mockContext.pot_math,
                board_texture: mockContext.board_texture,
                hand_analysis: mockContext.hand_analysis,
                action_history: mockContext.action_history
            });

            expect(situation.street).to.equal("flop");
            expect(situation.pot_type).to.equal("single_raised");
            expect(situation.hero_position_context).to.equal("in_position");
            expect(situation.board_dynamic).to.equal("dry_rainbow");
            expect(situation.facing_action).to.equal("unbet");
            expect(situation.hero_hand_class).to.equal("strong_value");
        });

        it("should retrieve targeted PokerSkill heuristics matching the node", () => {
            const situation = classifySituation({
                game_state: mockContext.game_state,
                pot_math: mockContext.pot_math,
                board_texture: mockContext.board_texture,
                hand_analysis: mockContext.hand_analysis,
                action_history: mockContext.action_history
            });

            const skills = retrieveRelevantSkills(situation);
            expect(skills.length).to.be.at.least(1);
            expect(skills[0].skill_id).to.equal("flop_cbet_ip_dry");
            expect(skills[0].gto_sizing_advice).to.include("25% to 33% pot");
        });
    });

    describe("2. ToolPoker Candidate Generator & Action Guard", () => {
        it("should generate discrete candidate actions including check, 25%, 33%, 66%, 100%, and all-in", () => {
            const candidates = generateCandidateActions(mockContext.pot_math, mockContext.game_state.hero_stack_bb);
            expect(candidates.some(c => c.action === "check")).to.be.true;
            expect(candidates.some(c => c.id === "bet_33")).to.be.true;
            expect(candidates.some(c => c.id === "all_in")).to.be.true;
        });

        it("should enforce Free Check Invariant (never fold when check is free)", () => {
            const result = validateActionWithInvariants({
                pot_math: mockContext.pot_math,
                hand_analysis: mockContext.hand_analysis,
                game_state: mockContext.game_state,
                proposed_action: {
                    action_str: "fold",
                    bet_size_in_BBs: 0,
                    reason: "Misread situation as facing bet."
                }
            });

            expect(result.action_str).to.equal("check");
            expect(result.was_modified).to.be.true;
            expect(result.modification_reason).to.include("Free Check Invariant");
        });

        it("should enforce Cannot Check Facing Bet Invariant (cannot check when facing bet)", () => {
            const facingBetContext: DecisionContext = {
                ...mockContext,
                pot_math: { ...mockContext.pot_math, amount_to_call_bb: 5 }
            };

            const result = validateActionWithInvariants({
                pot_math: facingBetContext.pot_math,
                hand_analysis: facingBetContext.hand_analysis,
                game_state: facingBetContext.game_state,
                legal_options: { canCheck: false, canCall: true, canFold: true, canRaise: true, callAmount: 5 },
                proposed_action: {
                    action_str: "check",
                    bet_size_in_BBs: 0,
                    reason: "Checking facing bet."
                }
            });

            expect(result.action_str).to.equal("call");
            expect(result.bet_size_in_BBs).to.equal(5);
            expect(result.was_modified).to.be.true;
            expect(result.modification_reason).to.include("Table Physics Invariant");
        });

        it("should enforce Sizing Bounds Invariant (clamp raise sizes to table minimums)", () => {
            const facingBetContext: DecisionContext = {
                ...mockContext,
                pot_math: { ...mockContext.pot_math, amount_to_call_bb: 2, min_raise_bb: 4 }
            };
            const result = validateActionWithInvariants({
                pot_math: facingBetContext.pot_math,
                hand_analysis: facingBetContext.hand_analysis,
                game_state: facingBetContext.game_state,
                legal_options: { canCheck: false, canCall: true, canFold: true, canRaise: true, callAmount: 2 },
                proposed_action: {
                    action_str: "raise",
                    bet_size_in_BBs: 1.0,
                    reason: "Min bet attempt."
                }
            });

            expect(result.action_str).to.equal("raise");
            expect(result.bet_size_in_BBs).to.be.at.least(4);
            expect(result.was_modified).to.be.true;
            expect(result.modification_reason).to.include("Table Physics Invariant");
        });
    });

    describe("3. Theory-of-Mind Opponent Memory", () => {
        it("should synthesize qualitative tells from showdowns", async () => {
            await opponent_memory.recordShowdown({
                player_name: "LooseLarry",
                hole_cards: "8c 4h",
                board_cards: "Ad Kd 7s 2c Qs",
                action_line: "check-called river",
                hand_category: "High Card, Eight high",
                won_amount: 0
            });

            const profile = await opponent_memory.getProfile("LooseLarry");
            expect(profile.archetype).to.equal("Loose-Passive Calling Station");
            expect(profile.notes.some(n => n.includes("Called down river"))).to.be.true;
            expect(profile.confidence).to.be.greaterThan(0.3);

            const promptText = opponent_memory.formatProfileForPrompt(profile);
            expect(promptText).to.include("Loose-Passive Calling Station");
            expect(promptText).to.include("Showdown Tell");
        });
    });

    describe("4. Three-Tier Confidence Router", () => {
        it("should route Tier 5 preflop trash facing raise to Tier 0 (<1ms instant fold)", () => {
            const preflopTrashContext: DecisionContext = {
                ...mockContext,
                game_state: {
                    ...mockContext.game_state,
                    street: "preflop",
                    hero_cards: ["7s", "2h"]
                },
                pot_math: {
                    ...mockContext.pot_math,
                    amount_to_call_bb: 3
                }
            };

            const situation = classifySituation({
                game_state: preflopTrashContext.game_state,
                pot_math: preflopTrashContext.pot_math,
                board_texture: preflopTrashContext.board_texture,
                hand_analysis: preflopTrashContext.hand_analysis,
                action_history: preflopTrashContext.action_history
            });

            const decision = routeDecision(preflopTrashContext, situation);
            expect(decision.tier).to.equal(0);
            expect(decision.model_target).to.equal("local_rules");
            expect(decision.instant_action?.action_str).to.equal("fold");
        });

        it("should route Tier 1 preflop unopened hand (AA) to Tier 0 (<1ms instant raise)", () => {
            const preflopAAContext: DecisionContext = {
                ...mockContext,
                game_state: {
                    ...mockContext.game_state,
                    street: "preflop",
                    hero_cards: ["As", "Ah"],
                    hero_position: "BTN"
                },
                pot_math: {
                    ...mockContext.pot_math,
                    amount_to_call_bb: 0
                }
            };

            const situation = classifySituation({
                game_state: preflopAAContext.game_state,
                pot_math: preflopAAContext.pot_math,
                board_texture: preflopAAContext.board_texture,
                hand_analysis: preflopAAContext.hand_analysis,
                action_history: {
                    preflop: [],
                    flop: [],
                    turn: [],
                    river: []
                }
            });

            const decision = routeDecision(preflopAAContext, situation);
            expect(decision.tier).to.equal(0);
            expect(decision.instant_action?.action_str).to.equal("raise");
            expect(decision.instant_action?.bet_size_in_BBs).to.equal(2.5);
        });

        it("should route standard flop node to Tier 1 (RTX 3060 Ti / Qwen)", () => {
            const situation = classifySituation({
                game_state: mockContext.game_state,
                pot_math: mockContext.pot_math,
                board_texture: mockContext.board_texture,
                hand_analysis: mockContext.hand_analysis,
                action_history: mockContext.action_history
            });

            const decision = routeDecision(mockContext, situation);
            expect(decision.tier).to.equal(1);
            expect(decision.model_target).to.equal("ollama_qwen");
        });

        it("should route large pot (>25 BB) to Tier 2 (Frontier Model)", () => {
            const bigPotContext: DecisionContext = {
                ...mockContext,
                pot_math: {
                    ...mockContext.pot_math,
                    current_pot_bb: 35
                }
            };

            const situation = classifySituation({
                game_state: bigPotContext.game_state,
                pot_math: bigPotContext.pot_math,
                board_texture: bigPotContext.board_texture,
                hand_analysis: bigPotContext.hand_analysis,
                action_history: bigPotContext.action_history
            });

            const decision = routeDecision(bigPotContext, situation);
            expect(decision.tier).to.equal(2);
            expect(decision.model_target).to.equal("openrouter_frontier");
        });
    });
});
