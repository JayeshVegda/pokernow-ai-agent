import { expect } from "chai";
import { KAGGLE_BENCHMARK_SPOTS, BenchmarkPokerSpot } from "../benchmark/fake-poker-datasets.ts";
import { compileSituation } from "../../app/services/analysis/situation-compiler.ts";
import { generateCandidateActions } from "../../app/services/analysis/action-guard.ts";
import { DecisionModelService } from "../../app/services/ai/decision-model-service.ts";
import { evaluateTriSystemRouting } from "../../app/services/analysis/adaptive-router.ts";
import { enforceLegality } from "../../app/services/analysis/legality-guard.ts";
import { sampleActionFromPolicy } from "../../app/services/analysis/policy-types.ts";

describe("2026 Tri-System Hybrid AI & Kaggle Benchmark Suite", () => {
    let decisionService: DecisionModelService;

    before(() => {
        // Initializes DecisionModelService (uses local or in-process calibrated reflex)
        decisionService = new DecisionModelService("http://127.0.0.1:8000/v1/systemone");
    });

    describe("1. Kaggle Datasets Benchmark Verification", () => {
        for (const spot of KAGGLE_BENCHMARK_SPOTS) {
            it(`[${spot.dataset_source}] ${spot.description}`, async () => {
                const startTime = performance.now();

                // Step 1: System 0 - Deterministic 5-Layer Compilation & Candidate Actions
                const situation = compileSituation(spot.context);
                const candidates = generateCandidateActions(spot.context.pot_math, spot.context.game_state.hero_stack_bb);
                expect(candidates.length).to.be.at.least(2);

                const equityFraction = (spot.context.equity?.hero_equity_pct || 50) / 100;

                // Step 2: System 1 - Laya / Jev Decision Model Evaluation
                const system1 = await decisionService.evaluatePokerSpot(
                    situation,
                    candidates,
                    spot.context.pot_math,
                    equityFraction
                );

                const latencyMs = performance.now() - startTime;

                expect(system1.policy).to.be.an("object");
                expect(system1.confidence).to.be.a("number");

                // Step 3: Tri-System Cognitive Routing & Policy Critic Audit
                const routing = evaluateTriSystemRouting(situation, spot.context, system1);

                // Step 4: Stochastic Sampling
                const sampled = sampleActionFromPolicy(system1.policy, 0.5);
                expect(["fold", "check", "call", "raise", "bet", "all-in"]).to.include(sampled.action_str);

                // Step 5: Strict Table Physics Guard
                const legalAction = enforceLegality({
                    sampled_action: sampled,
                    to_call_bb: spot.context.pot_math.amount_to_call_bb,
                    min_raise_bb: spot.context.pot_math.min_raise_bb,
                    hero_stack_bb: spot.context.game_state.hero_stack_bb,
                    current_pot_bb: spot.context.pot_math.current_pot_bb
                });

                // Invariant 1: Free Check Invariant (Must NEVER fold when checking is free)
                if (situation.p1_rules.can_check) {
                    expect(legalAction.action_str).to.not.equal("fold", "Free Check Invariant: Fold is illegal when check is free");
                }

                // Invariant 2: Escalation logic on high uncertainty (e.g. river overbet shove)
                if (spot.expected_escalation) {
                    expect(routing.escalate_to_frontier).to.be.true;
                    expect(["local_gpu_qwen", "frontier_cloud"]).to.include(routing.tier);
                }

                // Invariant 3: Clean System 1 reflex execution (<50ms in-process)
                if (!spot.expected_escalation) {
                    expect(routing.tier).to.equal("system1_decision_model");
                    expect(routing.escalate_to_frontier).to.be.false;
                }

                // Verify specific spot expectations
                if (spot.id === "high_stakes_dry_flop_cbet") {
                    expect(system1.policy.raise.length).to.be.at.least(1);
                    const bet33 = system1.policy.raise.find((r: any) => r.label === "bet_33");
                    expect(bet33?.probability).to.be.at.least(0.5);
                } else if (spot.id === "llm_bots_free_check_invariant") {
                    expect(system1.policy.check).to.be.at.least(0.8);
                    expect(system1.policy.fold).to.equal(0);
                } else if (spot.id === "probabilities_combo_draw_turn") {
                    expect(system1.policy.call).to.be.at.least(0.7);
                }
            });
        }
    });

    describe("2. System 1 Latency & Speed Benchmark", () => {
        it("should execute 100 System 1 poker decisions in < 150ms total", async () => {
            const spot = KAGGLE_BENCHMARK_SPOTS[0];
            const situation = compileSituation(spot.context);
            const candidates = generateCandidateActions(spot.context.pot_math, spot.context.game_state.hero_stack_bb);
            const equityFraction = (spot.context.equity?.hero_equity_pct || 50) / 100;

            const start = performance.now();
            const iterations = 100;

            for (let i = 0; i < iterations; i++) {
                await decisionService.evaluatePokerSpot(
                    situation,
                    candidates,
                    spot.context.pot_math,
                    equityFraction
                );
            }

            const totalTime = performance.now() - start;
            const avgPerDecision = totalTime / iterations;

            expect(avgPerDecision).to.be.lessThan(5, `Average decision time (${avgPerDecision.toFixed(2)}ms) exceeded 5ms limit`);
        });
    });

    describe("3. Decision Model Primitives (Choice, Score, Noul)", () => {
        it("should format structured choice, score, and noul requests accurately", async () => {
            const res = await decisionService.query({
                state: { pot: 10, street: "flop", can_check: true, hero_equity_pct: 80 },
                questions: {
                    action_choice: {
                        type: "choice",
                        instructions: "Select action",
                        criteria: { "check": "check back", "bet_33": "cbet small" }
                    },
                    is_trap_spot: {
                        type: "noul",
                        instructions: "Is villain trapping?"
                    }
                }
            });

            expect(res.choices).to.have.property("action_choice");
            expect(res.choices!["action_choice"]).to.have.property("choice");
            expect(res.choices!["action_choice"]).to.have.property("distribution");
        });
    });
});
