import { TableActionOptions } from "../../helpers/construct-query-helper.ts";
import { SampledAction } from "./policy-types.ts";

export interface LegalityGuardInput {
    sampled_action: SampledAction;
    to_call_bb: number;
    min_raise_bb: number;
    hero_stack_bb: number;
    current_pot_bb: number;
    legal_options?: TableActionOptions;
}

export interface LegallyValidatedAction {
    action_str: "fold" | "check" | "call" | "bet" | "raise" | "all-in";
    bet_size_in_BBs: number;
    was_modified: boolean;
    modification_reason?: string;
    rationale?: string;
}

/**
 * Strict Table Physics & Legality Guard.
 * Separates game engine validity from strategic reasoning.
 * Enforces:
 *   1. Available table buttons.
 *   2. Free check conversion (never fold when check is free).
 *   3. Sizing bounds (min-raise and stack clamping).
 *   4. Discrete table button increments.
 */
export function enforceLegality(input: LegalityGuardInput): LegallyValidatedAction {
    const { sampled_action, to_call_bb, min_raise_bb, hero_stack_bb, current_pot_bb, legal_options } = input;

    let action = sampled_action.action_str;
    let size = sampled_action.bet_size_in_BBs || 0;
    let wasModified = false;
    let modificationReason = "";

    const canCheck = legal_options?.canCheck ?? (to_call_bb === 0);

    // 1. Table Physics: Free Check
    if (canCheck && to_call_bb === 0 && action === "fold") {
        action = "check";
        size = 0;
        wasModified = true;
        modificationReason = "Table Physics: Converted fold to check because 0 chips are required to call.";
    }

    // 2. Table Physics: Cannot Check When Facing Bet
    if (!canCheck && to_call_bb > 0 && action === "check") {
        action = to_call_bb <= hero_stack_bb ? "call" : "all-in";
        size = Math.min(hero_stack_bb, to_call_bb);
        wasModified = true;
        modificationReason = "Table Physics: Converted check to call because facing active bet.";
    }

    // 3. Sizing Bounds: Min-Raise and Stack Clamping
    if (action === "bet" || action === "raise") {
        if (size < min_raise_bb) {
            size = min_raise_bb;
            wasModified = true;
            modificationReason = `Table Physics: Raised size clamped up to table minimum raise (${min_raise_bb} BB).`;
        }

        if (size >= hero_stack_bb) {
            action = "all-in";
            size = hero_stack_bb;
            wasModified = true;
            modificationReason = `Table Physics: Sizing exceeds or matches stack; converted to all-in (${hero_stack_bb} BB).`;
        }
    }

    // 4. Discretize to PokerNow Sizing Increments (1/4 pot, 1/3 pot, 1/2 pot, 2/3 pot, pot, all-in)
    if (action === "bet" || action === "raise") {
        const pot = Math.max(1.0, current_pot_bb);
        const standardIncrements = [
            Math.round(pot * 0.25 * 10) / 10,
            Math.round(pot * 0.33 * 10) / 10,
            Math.round(pot * 0.50 * 10) / 10,
            Math.round(pot * 0.66 * 10) / 10,
            Math.round(pot * 1.00 * 10) / 10
        ].filter(s => s >= min_raise_bb && s < hero_stack_bb);

        if (standardIncrements.length > 0) {
            let closest = standardIncrements[0];
            let minDiff = Math.abs(closest - size);
            for (const inc of standardIncrements) {
                const diff = Math.abs(inc - size);
                if (diff < minDiff) {
                    minDiff = diff;
                    closest = inc;
                }
            }
            // Only snap if within 1.5 BB of standard button
            if (minDiff <= 1.5) {
                size = closest;
            }
        }
    }

    return {
        action_str: action,
        bet_size_in_BBs: size,
        was_modified: wasModified,
        modification_reason: wasModified ? modificationReason : undefined,
        rationale: sampled_action.rationale
    };
}
