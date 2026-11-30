import { DecisionContext } from "./types.ts";
import { SituationContext } from "./situation-compiler.ts";
import { PolicyDistribution, calculateEntropy } from "./policy-types.ts";
import { auditPolicy, CriticAuditResult } from "./policy-critic.ts";

export interface AdaptiveRoutingDecision {
    tier: "fast_policy" | "system1_decision_model" | "local_gpu_qwen" | "frontier_cloud";
    uncertainty_score: number;
    entropy: number;
    critic_audit: CriticAuditResult;
    escalate_to_frontier: boolean;
    escalation_reason?: string;
    decision_model_confidence?: number;
}

/**
 * Calculates the inherent strategic uncertainty of a poker decision node.
 */
export function calculateDecisionUncertainty(situation: SituationContext, ctx: DecisionContext): number {
    let score = 0;

    // 1. Street difficulty
    if (situation.p1_rules.street === "river") score += 3;
    else if (situation.p1_rules.street === "turn") score += 2;

    // 2. Multiway complexity
    if (situation.p1_rules.players_in_pot > 2) score += 3;

    // 3. Bet sizing anomalies
    if (situation.p1_rules.to_call_bb > situation.p1_rules.current_pot_bb * 0.9) score += 2; // Overbet

    // 4. Low SPR commitment
    if (situation.p4_budget.spr_regime === "ultra_low" || situation.p4_budget.spr_regime === "low") score += 1;

    // 5. Board dynamic complexity
    if (situation.p3_principles.board_dynamic === "wet_connected" || situation.p3_principles.board_dynamic === "monotone") score += 2;

    // 6. Range / Nut advantage split
    if (situation.p3_principles.range_advantage !== situation.p3_principles.nut_advantage) score += 2;

    return score;
}

/**
 * Evaluates a fast policy against uncertainty and critic constraints.
 * Implements Adaptive Uncertainty Routing.
 */
export function evaluateAdaptiveRouting(
    proposedPolicy: PolicyDistribution,
    situation: SituationContext,
    ctx: DecisionContext
): AdaptiveRoutingDecision {
    const uncertaintyScore = calculateDecisionUncertainty(situation, ctx);

    // Compute entropy across all discrete policy choices
    const allProbs = [
        proposedPolicy.fold,
        proposedPolicy.check,
        proposedPolicy.call,
        ...proposedPolicy.raise.map(r => r.probability)
    ].filter(p => p > 0);

    const entropy = calculateEntropy(allProbs);
    proposedPolicy.entropy = entropy;

    // Audit with Policy Critic
    const criticAudit = auditPolicy(proposedPolicy, situation, ctx.equity);

    let tier: AdaptiveRoutingDecision["tier"] = "fast_policy";
    let escalate = false;
    let escalationReason = "";

    if (criticAudit.escalation_required) {
        tier = "frontier_cloud";
        escalate = true;
        escalationReason = `Critic Rejected Policy: ${criticAudit.violations.join("; ")}`;
    } else if (entropy >= 1.05 || uncertaintyScore >= 11) {
        tier = "frontier_cloud";
        escalate = true;
        escalationReason = `High Uncertainty Node (Score: ${uncertaintyScore}, Entropy: ${entropy}). Requires frontier reasoning.`;
    } else if (uncertaintyScore >= 5 || entropy >= 0.55) {
        tier = "local_gpu_qwen";
        escalate = false;
        escalationReason = `Moderate Complexity (Score: ${uncertaintyScore}, Entropy: ${entropy}). Handled on RTX 3060 Ti.`;
    } else {
        tier = "fast_policy";
        escalate = false;
        escalationReason = `Low Uncertainty (Score: ${uncertaintyScore}, Entropy: ${entropy}). Executed directly.`;
    }

    return {
        tier,
        uncertainty_score: uncertaintyScore,
        entropy,
        critic_audit: criticAudit,
        escalate_to_frontier: escalate,
        escalation_reason: escalationReason
    };
}

/**
 * 2026 Tri-System Cognitive Router:
 * - System 0: Deterministic Math & Preflop GTO Charts (<1ms)
 * - System 1: Laya / Jev Non-Autoregressive Decision Model (~33ms)
 * - System 2: Deliberative CoT LLM (Local Qwen 3.5 on RTX 3060 Ti or Frontier Cloud) (1-3s)
 */
export function evaluateTriSystemRouting(
    situation: SituationContext,
    ctx: DecisionContext,
    system1Result?: {
        policy: PolicyDistribution;
        escalate: boolean;
        confidence: number;
    }
): AdaptiveRoutingDecision {
    const uncertaintyScore = calculateDecisionUncertainty(situation, ctx);

    // 1. Tier 0: Pure Preflop Chart Fast Policy
    if (situation.p1_rules.street === "preflop" && situation.p2_preflop?.pot_type === "unopened") {
        return {
            tier: "fast_policy",
            uncertainty_score: 0,
            entropy: 0,
            critic_audit: { passed: true, violations: [], escalation_required: false },
            escalate_to_frontier: false,
            escalation_reason: "Preflop GTO Chart Node (<1ms deterministic execution)."
        };
    }

    // 2. If System 1 (Laya / Jev) has produced a policy distribution:
    if (system1Result) {
        const { policy, escalate, confidence } = system1Result;
        const allProbs = [
            policy.fold,
            policy.check,
            policy.call,
            ...policy.raise.map(r => r.probability)
        ].filter(p => p > 0);

        const entropy = calculateEntropy(allProbs);
        policy.entropy = entropy;

        const criticAudit = auditPolicy(policy, situation, ctx.equity);

        // Tripwire Check: Escalate to System 2 if:
        // A) Laya's Act/Escalate head flagged escalate
        // B) Policy Critic caught a game-theoretic or arithmetic violation
        // C) Binary entropy >= 0.67 (split spot ~55/45 or 50/50) or multi-choice entropy >= 1.05
        const isBinary = allProbs.length <= 2;
        const isHighEntropy = isBinary ? entropy >= 0.67 : entropy >= 1.05;

        if (criticAudit.escalation_required || escalate || isHighEntropy || uncertaintyScore >= 11) {
            const reason = criticAudit.escalation_required
                ? `Critic Rejected System 1: ${criticAudit.violations.join("; ")}`
                : escalate
                ? `System 1 Act/Escalate Head flagged escalation (confidence: ${(confidence * 100).toFixed(0)}%)`
                : `High Entropy / Uncertainty Node (Score: ${uncertaintyScore}, H: ${entropy.toFixed(2)})`;

            return {
                tier: uncertaintyScore >= 10 ? "frontier_cloud" : "local_gpu_qwen",
                uncertainty_score: uncertaintyScore,
                entropy,
                critic_audit: criticAudit,
                escalate_to_frontier: true,
                escalation_reason: reason,
                decision_model_confidence: confidence
            };
        }

        // Passed System 1 Reflex: Act in ~33ms
        return {
            tier: "system1_decision_model",
            uncertainty_score: uncertaintyScore,
            entropy,
            critic_audit: criticAudit,
            escalate_to_frontier: false,
            escalation_reason: `System 1 Reflex Verified (~33ms). Confidence: ${(confidence * 100).toFixed(0)}%, Entropy: ${entropy.toFixed(2)}`,
            decision_model_confidence: confidence
        };
    }

    // 3. Fallback when System 1 is not invoked yet: Route based on uncertainty
    return {
        tier: uncertaintyScore >= 10 ? "frontier_cloud" : "system1_decision_model",
        uncertainty_score: uncertaintyScore,
        entropy: 0,
        critic_audit: { passed: true, violations: [], escalation_required: false },
        escalate_to_frontier: uncertaintyScore >= 10,
        escalation_reason: "Routing to System 1 Decision Model reflex."
    };
}

