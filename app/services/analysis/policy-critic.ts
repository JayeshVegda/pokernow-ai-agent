import { PolicyDistribution } from "./policy-types.ts";
import { SituationContext } from "./situation-compiler.ts";
import { EquityResult } from "./types.ts";

export interface CriticAuditResult {
    passed: boolean;
    violations: string[];
    escalation_required: boolean;
    adjusted_policy?: PolicyDistribution;
}

/**
 * Policy Critic (ToolPoker Architecture).
 * Audits a proposed policy distribution against mathematical invariants and game theory thresholds.
 */
export function auditPolicy(
    policy: PolicyDistribution,
    situation: SituationContext,
    equity?: EquityResult
): CriticAuditResult {
    const violations: string[] = [];
    let escalationRequired = false;

    const toCall = situation.p1_rules.to_call_bb;
    const canCheck = situation.p1_rules.can_check;
    const mdf = situation.p4_budget.mdf_pct;
    const cleanOuts = situation.p4_budget.clean_outs_count;
    const heroEquity = equity?.hero_equity_pct ?? 0;
    const potOdds = situation.p4_budget.pot_odds_pct;

    // 1. Invariant: Cannot check when facing a bet
    if (!canCheck && toCall > 0 && policy.check > 0.05) {
        violations.push(`Invalid Action: Policy assigns ${(policy.check * 100).toFixed(1)}% to 'check', but checking is disabled (facing ${toCall} BB bet).`);
        escalationRequired = true;
    }

    // 2. Invariant: Cannot fold when check is free
    if (canCheck && toCall === 0 && policy.fold > 0.05) {
        violations.push(`Dominated Action: Policy assigns ${(policy.fold * 100).toFixed(1)}% to 'fold' when checking is completely free.`);
        escalationRequired = true;
    }

    // 3. Arithmetic Invariant: Calling with 0 equity, 0 outs, and negative EV facing significant bet
    if (toCall >= 3.0 && cleanOuts === 0 && heroEquity < 10 && policy.call > 0.35) {
        violations.push(`Arithmetic Error: Policy calls ${(policy.call * 100).toFixed(1)}% with <10% equity and 0 clean outs facing ${toCall} BB bet.`);
        escalationRequired = true;
    }

    // 4. MDF Violation: Extreme over-folding facing small/medium bet with strong draws
    if (toCall > 0 && cleanOuts >= 8 && heroEquity >= potOdds && policy.fold > 0.70) {
        violations.push(`MDF Violation: Policy over-folds (${(policy.fold * 100).toFixed(1)}%) despite holding ${cleanOuts} clean outs and favorable pot odds (MDF: ${mdf}%).`);
        escalationRequired = true;
    }

    // 5. Preflop GTO Open Mandate: Premium hands (Tier 1) unopened must not fold
    if (situation.p2_preflop?.gto_action_mandate && policy.fold > 0.20) {
        violations.push(`GTO Mandate Violation: Policy folds ${(policy.fold * 100).toFixed(1)}% with Tier 1/2 hand in unopened preflop pot.`);
        escalationRequired = true;
    }

    // 6. River Nut Value Blunder: Checking behind with absolute nuts when checked to
    if (situation.p1_rules.street === "river" && canCheck && heroEquity >= 98 && policy.check > 0.30) {
        violations.push(`Value Extraction Blunder: Policy checks behind (${(policy.check * 100).toFixed(1)}%) with absolute nuts on the river.`);
        escalationRequired = true;
    }

    const passed = violations.length === 0;

    return {
        passed,
        violations,
        escalation_required: escalationRequired
    };
}
