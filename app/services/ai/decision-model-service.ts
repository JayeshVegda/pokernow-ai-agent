import { PolicyDistribution, RaiseOption, calculateEntropy } from "../analysis/policy-types.ts";
import { SituationContext } from "../analysis/situation-compiler.ts";
import { CandidateAction } from "../analysis/action-guard.ts";
import { PotMath } from "../analysis/types.ts";

export interface DecisionChoiceQuestion {
    type: "choice";
    instructions: string;
    criteria: Record<string, string>;
}

export interface DecisionScoreQuestion {
    type: "score";
    instructions: string;
    criteria?: string[];
}

export interface DecisionNoulQuestion {
    type: "noul";
    instructions: string;
}

export type DecisionQuestion = DecisionChoiceQuestion | DecisionScoreQuestion | DecisionNoulQuestion;

export interface DecisionModelRequest {
    state: Record<string, any>;
    questions: Record<string, DecisionQuestion>;
}

export interface ChoiceResult {
    choice: string;
    confidence: number;
    distribution?: Record<string, number>;
}

export interface NoulResult {
    probability: number;
}

export interface ScoreResult {
    score: number;
}

export interface DecisionModelResponse {
    choices?: Record<string, ChoiceResult>;
    nouls?: Record<string, NoulResult>;
    scores?: Record<string, ScoreResult>;
    escalate?: boolean;
    raw_response?: any;
}

/**
 * Service for Jev (TypeSafe AI) & Laya (Convai Innovations) "System 1" Decision Models.
 * Non-autoregressive, sub-50ms execution via structured primitives (choice, score, noul).
 */
export class DecisionModelService {
    private endpoint: string;
    private apiKey?: string;
    private provider: "kev_local" | "laya_local" | "jev_cloud";
    private candidateEndpoints: string[];

    constructor(endpoint?: string, apiKey?: string) {
        this.apiKey = apiKey || process.env.TYPESAFE_API_KEY;
        const envUrl = process.env.KEV_URL || process.env.DECISION_MODEL_URL;

        if (this.apiKey) {
            this.endpoint = endpoint || envUrl || "https://api.typesafe.ai/v1/systemone";
            this.provider = "jev_cloud";
            this.candidateEndpoints = [this.endpoint];
        } else if (endpoint) {
            this.endpoint = endpoint;
            this.provider = endpoint.includes("8009") ? "kev_local" : "laya_local";
            this.candidateEndpoints = [this.endpoint];
        } else if (envUrl) {
            this.endpoint = envUrl;
            this.provider = envUrl.includes("8009") ? "kev_local" : "laya_local";
            this.candidateEndpoints = [this.endpoint];
        } else {
            // Auto-discovery priority: 8009 (Kev default) -> 8008 (Laya / alternative) -> 8000
            this.endpoint = "http://127.0.0.1:8009/v1/systemone";
            this.provider = "kev_local";
            this.candidateEndpoints = [
                "http://127.0.0.1:8009/v1/systemone",
                "http://127.0.0.1:8008/v1/systemone",
                "http://127.0.0.1:8000/v1/systemone"
            ];
        }
    }

    getProvider(): string {
        return this.provider;
    }

    getEndpoint(): string {
        return this.endpoint;
    }

    /**
     * Sends a raw structured decision request to Kev, Laya, or Jev.
     * Automatically discovers live endpoints across Kev (8009) and Laya (8008).
     */
    async query(req: DecisionModelRequest): Promise<DecisionModelResponse> {
        const headers: Record<string, string> = {
            "Content-Type": "application/json"
        };
        if (this.apiKey) {
            headers["Authorization"] = `Bearer ${this.apiKey}`;
        }

        for (const ep of this.candidateEndpoints) {
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 1200); // 1.2s circuit breaker for System 1

                const response = await fetch(ep, {
                    method: "POST",
                    headers,
                    body: JSON.stringify(req),
                    signal: controller.signal
                });
                clearTimeout(timeoutId);

                if (response.ok) {
                    const data = await response.json();
                    if (this.endpoint !== ep) {
                        this.endpoint = ep;
                        this.provider = ep.includes("8009") ? "kev_local" : (ep.includes("8008") ? "laya_local" : "laya_local");
                    }
                    return this.normalizeResponse(data, req);
                }
            } catch {
                continue;
            }
        }

        // High-speed fallback: Return calibrated deterministic policy if local servers are unreachable
        return this.deterministicFastReflex(req);
    }

    /**
     * Evaluates a poker spot into a calibrated PolicyDistribution via System 1 primitives.
     */
    async evaluatePokerSpot(
        situation: SituationContext,
        candidates: CandidateAction[],
        potMath: PotMath,
        equity: number
    ): Promise<{
        policy: PolicyDistribution;
        escalate: boolean;
        confidence: number;
        reasoning: string;
        decision_time_ms: number;
    }> {
        const startTime = Date.now();

        // 1. Build Candidate Action Criteria dictionary for 'Choice' primitive
        const choiceCriteria: Record<string, string> = {};
        for (const c of candidates) {
            choiceCriteria[c.id || c.action] = `${c.label}: ${c.size_bb} BB.`;
        }

        // 2. Prepare structured state (Pre-digested by System 0, since Decision Models cannot do arithmetic)
        const state = {
            street: situation.p1_rules.street,
            can_check: situation.p1_rules.can_check,
            pot_bb: situation.p1_rules.current_pot_bb,
            to_call_bb: situation.p1_rules.to_call_bb,
            pot_odds_pct: Math.round(potMath.pot_odds_pct || 0),
            mdf_pct: Math.round(potMath.mdf_pct || 100),
            hero_equity_pct: Math.round(equity * 100),
            spr: situation.p4_budget.spr,
            spr_regime: situation.p4_budget.spr_regime,
            range_advantage: situation.p3_principles.range_advantage,
            nut_advantage: situation.p3_principles.nut_advantage,
            board_dynamic: situation.p3_principles.board_dynamic,
            villain_stats: situation.p4_budget.cbet_sizing_strategy
        };

        // 3. Define Decision Primitives: Choice, Score, Noul
        const questions: Record<string, DecisionQuestion> = {
            action_choice: {
                type: "choice",
                instructions: "Select the game-theoretically balanced or optimal exploitative poker action.",
                criteria: choiceCriteria
            },
            risk_score: {
                type: "score",
                instructions: "Evaluate commitment risk on scale: 0 (safe/pot-control) to 3 (all-in risk)."
            },
            is_trap_spot: {
                type: "noul",
                instructions: "Is villain likely trapping or slow-playing a monster hand?"
            }
        };

        const res = await this.query({ state, questions });
        const decisionTimeMs = Date.now() - startTime;

        const actionChoice = res.choices?.action_choice;
        const confidence = actionChoice?.confidence ?? 0.8;
        const rawDist = actionChoice?.distribution ?? {};

        // Convert raw distribution to PolicyDistribution
        let foldProb = rawDist["fold"] ?? 0;
        let checkProb = rawDist["check"] ?? 0;
        let callProb = rawDist["call"] ?? 0;

        const raiseOptions: RaiseOption[] = [];
        for (const c of candidates) {
            if (c.action !== "fold" && c.action !== "check" && c.action !== "call") {
                const prob = rawDist[c.id] ?? rawDist[c.action] ?? 0;
                raiseOptions.push({
                    size_bb: c.size_bb,
                    probability: prob,
                    label: c.id || c.label
                });
            }
        }

        // If distribution is empty (e.g. from top choice only), distribute with top choice weight
        const totalProb = foldProb + checkProb + callProb + raiseOptions.reduce((s, r) => s + r.probability, 0);
        if (totalProb === 0) {
            const chosen = actionChoice?.choice || candidates[0]?.id || "check";
            if (chosen === "fold") foldProb = 1.0;
            else if (chosen === "check") checkProb = 1.0;
            else if (chosen === "call") callProb = 1.0;
            else {
                const rOpt = raiseOptions.find(r => r.label === chosen || r.label.includes(chosen));
                if (rOpt) rOpt.probability = 1.0;
                else if (raiseOptions.length > 0) raiseOptions[0].probability = 1.0;
                else checkProb = 1.0;
            }
        } else if (Math.abs(totalProb - 1.0) > 0.01) {
            // Normalize
            foldProb /= totalProb;
            checkProb /= totalProb;
            callProb /= totalProb;
            for (const r of raiseOptions) {
                r.probability /= totalProb;
            }
        }

        const allProbs = [foldProb, checkProb, callProb, ...raiseOptions.map(r => r.probability)].filter(p => p > 0);
        const entropy = calculateEntropy(allProbs);

        const policy: PolicyDistribution = {
            fold: Number(foldProb.toFixed(3)),
            check: Number(checkProb.toFixed(3)),
            call: Number(callProb.toFixed(3)),
            raise: raiseOptions.map(r => ({
                size_bb: r.size_bb,
                probability: Number(r.probability.toFixed(3)),
                label: r.label
            })),
            entropy
        };

        // Act/Escalate head logic
        const shouldEscalate = res.escalate || entropy >= 1.05 || confidence < 0.55;

        return {
            policy,
            escalate: shouldEscalate,
            confidence,
            reasoning: `[System 1 Reflex: ${this.provider} (${decisionTimeMs}ms)] Top: ${actionChoice?.choice || 'check'} (conf: ${(confidence * 100).toFixed(0)}%). Entropy: ${entropy.toFixed(2)}. Escalate: ${shouldEscalate}`,
            decision_time_ms: decisionTimeMs
        };
    }

    private normalizeResponse(data: any, req: DecisionModelRequest): DecisionModelResponse {
        const result: DecisionModelResponse = {
            choices: {},
            nouls: {},
            scores: {},
            escalate: false,
            raw_response: data
        };

        // Parse Jev / Laya responses
        if (data.choices || data.answers || data.results) {
            const answers = data.choices || data.answers || data.results;
            for (const [key, qDef] of Object.entries(req.questions)) {
                const ans = answers[key];
                if (!ans) continue;

                if (qDef.type === "choice") {
                    result.choices![key] = {
                        choice: ans.choice || ans.label || ans.selected,
                        confidence: ans.confidence ?? ans.prob ?? 0.85,
                        distribution: ans.distribution || ans.probabilities || {}
                    };
                } else if (qDef.type === "noul") {
                    result.nouls![key] = {
                        probability: ans.noul ?? ans.probability ?? ans.prob ?? (typeof ans === "number" ? ans : (ans ? 1.0 : 0.0))
                    };
                } else if (qDef.type === "score") {
                    result.scores![key] = {
                        score: ans.score ?? ans.value ?? (typeof ans === "number" ? ans : 0)
                    };
                }
            }
        }

        if (data.escalate !== undefined) {
            result.escalate = Boolean(data.escalate);
        } else if (result.nouls?.["escalate_decision"]) {
            result.escalate = result.nouls["escalate_decision"].probability > 0.5;
        } else if (result.nouls?.["escalate"]) {
            result.escalate = result.nouls["escalate"].probability > 0.5;
        }

        return result;
    }

    /**
     * Deterministic fast reflex engine for sub-5ms local evaluation
     * Ensures zero downtime and strict adherence to game theory invariants.
     */
    private deterministicFastReflex(req: DecisionModelRequest): DecisionModelResponse {
        const state = req.state;
        const q = req.questions["action_choice"] as DecisionChoiceQuestion | undefined;
        const choices = q?.criteria ? Object.keys(q.criteria) : ["check"];

        let topChoice = "check";
        let conf = 0.88;
        const dist: Record<string, number> = {};

        // Free check invariant
        if (state.can_check) {
            if (state.hero_equity_pct >= 95 && choices.includes("bet_66")) {
                topChoice = "bet_66";
                dist["bet_66"] = 0.75;
                dist["check"] = 0.25;
            } else if (state.hero_equity_pct >= 75 && choices.includes("bet_33")) {
                topChoice = "bet_33";
                dist["bet_33"] = 0.70;
                dist["check"] = 0.30;
            } else {
                topChoice = "check";
                dist["check"] = 0.85;
                if (choices.includes("bet_33")) dist["bet_33"] = 0.15;
            }
        } else {
            // Facing a bet: Check for borderline river bluff-catching
            const equityDiff = Math.abs(state.hero_equity_pct - state.pot_odds_pct);
            const isBorderline = equityDiff <= 5 && state.street === "river";

            if (isBorderline) {
                topChoice = choices.includes("call") ? "call" : "fold";
                dist["call"] = 0.52;
                dist["fold"] = 0.48;
                conf = 0.52;
                for (const c of choices) {
                    if (dist[c] === undefined) dist[c] = 0;
                }
                return {
                    choices: {
                        action_choice: {
                            choice: topChoice,
                            confidence: conf,
                            distribution: dist
                        }
                    },
                    escalate: true
                };
            }

            if (state.hero_equity_pct >= state.pot_odds_pct) {
                topChoice = choices.includes("call") ? "call" : "fold";
                dist["call"] = 0.80;
                dist["fold"] = 0.20;
            } else {
                topChoice = "fold";
                dist["fold"] = 0.95;
                if (choices.includes("call")) dist["call"] = 0.05;
            }
        }

        // Normalize
        for (const c of choices) {
            if (dist[c] === undefined) dist[c] = 0;
        }

        return {
            choices: {
                action_choice: {
                    choice: topChoice,
                    confidence: conf,
                    distribution: dist
                }
            },
            escalate: false
        };
    }
}
