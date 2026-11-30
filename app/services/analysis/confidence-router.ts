import { DecisionContext } from "./types.ts";
import { SituationNode } from "./classifier.ts";
import { evaluateStartingHandTier } from "./hand-tiers.ts";
import { TableActionOptions } from "../../helpers/construct-query-helper.ts";

export type LegalActionOptions = TableActionOptions;

export interface RoutingDecision {
    tier: 0 | 1 | 2;
    model_target: "local_rules" | "ollama_qwen" | "openrouter_frontier";
    instant_action?: {
        action_str: "fold" | "check" | "call" | "bet" | "raise" | "all-in";
        bet_size_in_BBs: number;
        reason: string;
    };
    reason: string;
}

/**
 * Three-Tier Confidence Router.
 * Gating logic:
 *   Tier 0: Local deterministic rule (<1ms, 0 cost) for trivial / obvious spots.
 *   Tier 1: Local Qwen 3.5:4b on GPU (<800ms, 0 cost) for standard spots.
 *   Tier 2: Frontier reasoning model (Claude/DeepSeek) for high-leverage nodes.
 */
export function routeDecision(
    ctx: DecisionContext,
    situation: SituationNode,
    legal_options?: LegalActionOptions
): RoutingDecision {
    const { game_state, pot_math, hand_analysis } = ctx;
    const street = (game_state.street || "preflop").toLowerCase();
    const toCall = pot_math.amount_to_call_bb;
    const canCheck = legal_options?.canCheck ?? (toCall === 0);
    const pot = pot_math.current_pot_bb;

    // --- TIER 0: DETERMINISTIC FAST PATH (<1ms) ---
    // Rule 0.1: Preflop Trash Folding
    if (street === "preflop" && toCall > 1.0) {
        const tierInfo = evaluateStartingHandTier(game_state.hero_cards, game_state.hero_position);
        if (tierInfo.tier === 5) {
            return {
                tier: 0,
                model_target: "local_rules",
                instant_action: {
                    action_str: "fold",
                    bet_size_in_BBs: 0,
                    reason: `Tier 0 Fast Path: Folded Tier 5 trash hand (${game_state.hero_cards.join(" ")}) facing raise.`
                },
                reason: "Preflop Tier 5 trash facing raise is an automatic fold."
            };
        }
    }

    // Rule 0.2: Preflop Premium Open Raise
    if (street === "preflop" && toCall <= 1.0 && situation.pot_type === "unopened") {
        const tierInfo = evaluateStartingHandTier(game_state.hero_cards, game_state.hero_position);
        if (tierInfo.tier === 1) {
            const openSize = ["BTN", "CO", "HJ", "BU"].includes(game_state.hero_position.toUpperCase()) ? 2.5 : 3.0;
            const finalSize = Math.min(game_state.hero_stack_bb, openSize);
            return {
                tier: 0,
                model_target: "local_rules",
                instant_action: {
                    action_str: "raise",
                    bet_size_in_BBs: finalSize,
                    reason: `Tier 0 Fast Path: GTO open-raise with Tier 1 premium (${game_state.hero_cards.join(" ")}).`
                },
                reason: "Tier 1 hand unopened preflop is a mandatory GTO open raise."
            };
        }
    }

    // Rule 0.3: Free Check with Medium Showdown Value on River
    if (street === "river" && canCheck && hand_analysis.made_hand_type === "ONE_PAIR" && situation.hero_hand_class === "marginal_showdown") {
        return {
            tier: 0,
            model_target: "local_rules",
            instant_action: {
                action_str: "check",
                bet_size_in_BBs: 0,
                reason: "Tier 0 Fast Path: Free check behind on river with marginal showdown value (One Pair)."
            },
            reason: "Marginal showdown value on river facing check should take showdown for free."
        };
    }

    // Rule 0.4: Clear Trash Facing Significant Bet
    if (toCall >= 3.0 && hand_analysis.made_hand_type === "HIGH_CARD" && hand_analysis.draws.outs_count === 0 && !canCheck) {
        return {
            tier: 0,
            model_target: "local_rules",
            instant_action: {
                action_str: "fold",
                bet_size_in_BBs: 0,
                reason: "Tier 0 Fast Path: Folded High Card with 0 outs facing significant bet."
            },
            reason: "High card with zero redraws facing bet > 3 BB is a standard fold."
        };
    }

    // --- TIER 2: HIGH LEVERAGE / FRONTIER MODEL ---
    // Condition 2.1: Large Pot (> 25 BB)
    if (pot >= 25.0) {
        return {
            tier: 2,
            model_target: "openrouter_frontier",
            reason: `High leverage spot: Pot size is ${pot} BB (>25 BB). Requires frontier reasoning.`
        };
    }

    // Condition 2.2: Facing River Overbet or All-in
    if (street === "river" && (situation.facing_action === "facing_overbet" || situation.facing_action === "facing_all_in")) {
        return {
            tier: 2,
            model_target: "openrouter_frontier",
            reason: `High leverage spot: Facing river ${situation.facing_action}. Bluff-catcher decision requires frontier model.`
        };
    }

    // Condition 2.3: 3-Bet / 4-Bet Multiway Pot
    if ((situation.pot_type === "three_bet" || situation.pot_type === "four_bet_plus") && game_state.players_in_pot > 2) {
        return {
            tier: 2,
            model_target: "openrouter_frontier",
            reason: "High leverage spot: Multiway 3-bet/4-bet pot with complex range interactions."
        };
    }

    // --- TIER 1: STANDARD LOCAL GPU INFERENCE (Qwen 3.5:4b) ---
    return {
        tier: 1,
        model_target: "ollama_qwen",
        reason: `Standard decision node (${situation.description}). Handled locally on RTX 3060 Ti in <800ms.`
    };
}
