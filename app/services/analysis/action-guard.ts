import { PotMath, HandAnalysis, GameState } from "./types.ts";
import { TableActionOptions } from "../../helpers/construct-query-helper.ts";

export type LegalActionOptions = TableActionOptions;

export interface CandidateAction {
    id: string;
    action: "fold" | "check" | "call" | "bet" | "raise" | "all-in";
    size_bb: number;
    percentage_pot?: number;
    label: string;
}

export interface ActionGuardInput {
    pot_math: PotMath;
    hand_analysis: HandAnalysis;
    game_state: GameState;
    legal_options?: LegalActionOptions;
    proposed_action: {
        action_str: string;
        bet_size_in_BBs: number;
        reason?: string;
    };
}

export interface ValidatedAction {
    action_str: "fold" | "check" | "call" | "bet" | "raise" | "all-in";
    bet_size_in_BBs: number;
    candidate_id: string;
    was_modified: boolean;
    modification_reason?: string;
    reason: string;
}

/**
 * Generates a discrete set of mathematically legal, standardized candidate actions.
 * This prevents the LLM from hallucinating arbitrary or illegal bet sizes.
 */
export function generateCandidateActions(
    pot_math: PotMath,
    hero_stack_bb: number,
    legal_options?: LegalActionOptions
): CandidateAction[] {
    const candidates: CandidateAction[] = [];
    const pot = Math.max(1.0, pot_math.current_pot_bb);
    const toCall = pot_math.amount_to_call_bb;
    const canCheck = legal_options?.canCheck ?? (toCall === 0);
    const minRaise = pot_math.min_raise_bb;

    // Case 1: Unbet pot or Hero can Check
    if (canCheck || toCall === 0) {
        candidates.push({
            id: "check",
            action: "check",
            size_bb: 0,
            label: "Check (Free)"
        });

        // Bet sizes: 25%, 33%, 66%, 100%, and All-in
        const sizes = [
            { id: "bet_25", pct: 0.25, name: "Bet 25% Pot" },
            { id: "bet_33", pct: 0.33, name: "Bet 33% Pot" },
            { id: "bet_66", pct: 0.66, name: "Bet 66% Pot" },
            { id: "bet_pot", pct: 1.00, name: "Bet 100% Pot" }
        ];

        for (const s of sizes) {
            let bb = Math.round(pot * s.pct * 10) / 10;
            bb = Math.max(minRaise, bb);
            bb = Math.min(hero_stack_bb, bb);
            if (bb < hero_stack_bb) {
                candidates.push({
                    id: s.id,
                    action: "bet",
                    size_bb: bb,
                    percentage_pot: Math.round(s.pct * 100),
                    label: `${s.name} (${bb} BB)`
                });
            }
        }

        // All-in option
        if (hero_stack_bb > 0) {
            candidates.push({
                id: "all_in",
                action: "all-in",
                size_bb: hero_stack_bb,
                label: `All-in (${hero_stack_bb} BB)`
            });
        }
    } else {
        // Case 2: Facing a Bet or Raise
        candidates.push({
            id: "fold",
            action: "fold",
            size_bb: 0,
            label: "Fold"
        });

        // Call option
        const actualCall = Math.min(hero_stack_bb, toCall);
        candidates.push({
            id: "call",
            action: actualCall >= hero_stack_bb ? "all-in" : "call",
            size_bb: actualCall,
            label: `Call (${actualCall} BB)`
        });

        // Raise options (if hero has chips beyond calling)
        if (hero_stack_bb > toCall) {
            // Min-raise
            const minRaiseSize = Math.min(hero_stack_bb, Math.max(toCall * 2, minRaise));
            candidates.push({
                id: "raise_min",
                action: "raise",
                size_bb: minRaiseSize,
                label: `Min Raise (${minRaiseSize} BB)`
            });

            // 2.5x Raise
            const raise25x = Math.min(hero_stack_bb, Math.round(toCall * 2.5 * 10) / 10);
            if (raise25x > minRaiseSize && raise25x < hero_stack_bb) {
                candidates.push({
                    id: "raise_2.5x",
                    action: "raise",
                    size_bb: raise25x,
                    label: `Raise 2.5x (${raise25x} BB)`
                });
            }

            // Pot Raise: (Pot + 2*toCall)
            const potRaiseSize = Math.min(hero_stack_bb, Math.round((pot + 2 * toCall) * 10) / 10);
            if (potRaiseSize > raise25x && potRaiseSize < hero_stack_bb) {
                candidates.push({
                    id: "raise_pot",
                    action: "raise",
                    size_bb: potRaiseSize,
                    percentage_pot: 100,
                    label: `Pot Raise (${potRaiseSize} BB)`
                });
            }

            // All-in Raise
            candidates.push({
                id: "all_in",
                action: "all-in",
                size_bb: hero_stack_bb,
                label: `All-in (${hero_stack_bb} BB)`
            });
        }
    }

    return candidates;
}

/**
 * Validates model output against strict mathematical and game-theoretic invariants.
 * Solves the ToolPoker "Knowing-Doing Gap".
 */
export function validateActionWithInvariants(input: ActionGuardInput): ValidatedAction {
    const { pot_math, hand_analysis, game_state, legal_options, proposed_action } = input;
    const candidates = generateCandidateActions(pot_math, game_state.hero_stack_bb, legal_options);

    let cleanActionStr = (proposed_action.action_str || "fold").toLowerCase().trim();
    let cleanSizeBb = Number(proposed_action.bet_size_in_BBs) || 0;
    const reason = proposed_action.reason || "";

    let wasModified = false;
    let modificationReason = "";

    const toCall = pot_math.amount_to_call_bb;
    const canCheck = legal_options?.canCheck ?? (toCall === 0);
    const street = (game_state.street || "preflop").toLowerCase();

    // --- INVARIANT 1: FREE CHECK INVARIANT (Table Physics) ---
    // If hero can check for free (toCall === 0), folding is strictly mathematically dominated.
    if ((canCheck || toCall === 0) && cleanActionStr === "fold") {
        cleanActionStr = "check";
        cleanSizeBb = 0;
        wasModified = true;
        modificationReason = "Free Check Invariant: Converted 'fold' to 'check' because amount to call is 0 BB.";
    }

    // --- INVARIANT 2: CANNOT CHECK FACING ACTIVE BET (Table Physics) ---
    // If facing a bet (toCall > 0) and cannot check, 'check' is physically illegal.
    if (!canCheck && toCall > 0 && cleanActionStr === "check") {
        cleanActionStr = toCall <= game_state.hero_stack_bb ? "call" : "all-in";
        cleanSizeBb = Math.min(game_state.hero_stack_bb, toCall);
        wasModified = true;
        modificationReason = "Table Physics Invariant: Converted 'check' to 'call' because checking is not allowed facing active bet.";
    }

    // --- INVARIANT 3: SIZING BOUNDS & STACK CLAMP (Table Physics) ---
    if (cleanActionStr === "bet" || cleanActionStr === "raise") {
        if (cleanSizeBb < pot_math.min_raise_bb) {
            cleanSizeBb = pot_math.min_raise_bb;
            wasModified = true;
            modificationReason = `Table Physics Invariant: Clamped raise size up to table minimum raise (${pot_math.min_raise_bb} BB).`;
        }
        if (cleanSizeBb >= game_state.hero_stack_bb) {
            cleanActionStr = "all-in";
            cleanSizeBb = game_state.hero_stack_bb;
            wasModified = true;
            modificationReason = `Table Physics Invariant: Clamped bet size to all-in (${game_state.hero_stack_bb} BB).`;
        }
    }

    // Normalize bet/raise depending on whether pot has an active bet
    if ((canCheck || toCall === 0) && cleanActionStr === "raise") {
        cleanActionStr = "bet";
    } else if (!canCheck && toCall > 0 && cleanActionStr === "bet") {
        cleanActionStr = "raise";
    }

    // --- CANDIDATE MATCHING ---
    let matchedCandidate = candidates.find(c => c.action === cleanActionStr);

    if (cleanActionStr === "bet" || cleanActionStr === "raise") {
        const betCandidates = candidates.filter(c => c.action === cleanActionStr || (cleanActionStr === "raise" && c.action === "bet") || (cleanActionStr === "bet" && c.action === "raise") || c.action === "all-in");
        if (betCandidates.length > 0) {
            let closest = betCandidates[0];
            let minDiff = Math.abs(closest.size_bb - cleanSizeBb);
            for (const bc of betCandidates) {
                const diff = Math.abs(bc.size_bb - cleanSizeBb);
                if (diff < minDiff) {
                    minDiff = diff;
                    closest = bc;
                }
            }
            cleanSizeBb = closest.size_bb;
            cleanActionStr = closest.action;
            matchedCandidate = closest;
        } else {
            cleanSizeBb = Math.min(game_state.hero_stack_bb, Math.max(pot_math.min_raise_bb, cleanSizeBb));
        }
    }

    const candidateId = matchedCandidate?.id || `${cleanActionStr}_${cleanSizeBb}`;

    return {
        action_str: cleanActionStr as any,
        bet_size_in_BBs: cleanSizeBb,
        candidate_id: candidateId,
        was_modified: wasModified,
        modification_reason: wasModified ? modificationReason : undefined,
        reason: wasModified ? `${reason} [ActionGuard: ${modificationReason}]` : reason
    };
}
