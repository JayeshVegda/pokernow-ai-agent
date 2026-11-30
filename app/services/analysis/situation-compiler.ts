import { DecisionContext } from "./types.ts";
import { TableActionOptions } from "../../helpers/construct-query-helper.ts";
import { evaluateStartingHandTier, HandTierInfo } from "./hand-tiers.ts";

export interface P1Rules {
    street: "preflop" | "flop" | "turn" | "river";
    effective_stack_bb: number;
    current_pot_bb: number;
    to_call_bb: number;
    min_raise_bb: number;
    can_check: boolean;
    hero_position: string;
    players_in_pot: number;
}

export interface P2PreflopGTO {
    hand_tier: HandTierInfo;
    pot_type: "unopened" | "limped" | "single_raised" | "three_bet" | "four_bet_plus";
    gto_action_mandate?: string;
    gto_sizing_recommendation_bb?: number;
}

export interface P3Principles {
    range_advantage: "HERO" | "VILLAIN" | "NEUTRAL";
    nut_advantage: "HERO" | "VILLAIN" | "NEUTRAL";
    board_dynamic: "preflop" | "dry_rainbow" | "wet_connected" | "monotone" | "paired" | "double_paired";
    made_hand_description: string;
    kicker_strength?: string;
}

export interface P4AttackDefenseBudget {
    spr: number;
    spr_regime: "ultra_low" | "low" | "medium" | "deep";
    pot_odds_pct: number;
    mdf_pct: number;
    clean_outs_count: number;
    clean_outs_list: string[];
    cbet_sizing_strategy: string;
}

export interface P5RiverDynamics {
    is_polarized_node: boolean;
    bluff_catch_threshold_equity: number;
    holds_blockers: boolean;
    strategic_advice: string;
}

export interface SituationContext {
    p1_rules: P1Rules;
    p2_preflop?: P2PreflopGTO;
    p3_principles: P3Principles;
    p4_budget: P4AttackDefenseBudget;
    p5_river?: P5RiverDynamics;
    summary_descriptor: string;
}

/**
 * 5-Layer Situation Compiler (PokerSkill Architecture).
 * Systematically compiles game state into structured, prioritized strategic layers.
 */
export function compileSituation(ctx: DecisionContext, legalOptions?: TableActionOptions): SituationContext {
    const { game_state, pot_math, board_texture, hand_analysis, action_history } = ctx;
    const street = (game_state.street || "preflop").toLowerCase() as "preflop" | "flop" | "turn" | "river";
    const toCall = pot_math.amount_to_call_bb;
    const canCheck = legalOptions?.canCheck ?? (toCall === 0);

    // --- P1: ENGINE RULES & EXECUTION BOUNDS ---
    const p1: P1Rules = {
        street,
        effective_stack_bb: pot_math.effective_stack_bb,
        current_pot_bb: pot_math.current_pot_bb,
        to_call_bb: toCall,
        min_raise_bb: pot_math.min_raise_bb,
        can_check: canCheck,
        hero_position: game_state.hero_position,
        players_in_pot: game_state.players_in_pot
    };

    // --- P2: PREFLOP GTO GUIDANCE ---
    let p2: P2PreflopGTO | undefined = undefined;
    const preflopActions = action_history.preflop || [];
    const raisesPreflop = preflopActions.filter(a => a.action === "raises" || a.action === "bets");
    const callsPreflop = preflopActions.filter(a => a.action === "calls");

    let potType: P2PreflopGTO["pot_type"] = "unopened";
    if (raisesPreflop.length === 0) {
        potType = callsPreflop.length > 0 ? "limped" : "unopened";
    } else if (raisesPreflop.length === 1) {
        potType = "single_raised";
    } else if (raisesPreflop.length === 2) {
        potType = "three_bet";
    } else {
        potType = "four_bet_plus";
    }

    const handTier = evaluateStartingHandTier(game_state.hero_cards, game_state.hero_position);
    p2 = {
        hand_tier: handTier,
        pot_type: potType,
        gto_action_mandate: potType === "unopened" && handTier.tier <= 2 ? "Mandatory Open-Raise (Do not limp or fold)" : undefined,
        gto_sizing_recommendation_bb: ["BTN", "CO", "BU"].includes(game_state.hero_position.toUpperCase()) ? 2.5 : 3.0
    };

    // --- P3: POSTFLOP PRINCIPLES (RANGE & NUT ADVANTAGE) ---
    let boardDynamic: P3Principles["board_dynamic"] = "preflop";
    if (street !== "preflop") {
        if (board_texture.trips_or_quads || (board_texture.paired && board_texture.monotone)) {
            boardDynamic = "double_paired";
        } else if (board_texture.paired) {
            boardDynamic = "paired";
        } else if (board_texture.monotone) {
            boardDynamic = "monotone";
        } else if (board_texture.connectedness === "highly_connected" || board_texture.two_tone) {
            boardDynamic = "wet_connected";
        } else {
            boardDynamic = "dry_rainbow";
        }
    }

    // Range advantage assessment
    let rangeAdvantage: P3Principles["range_advantage"] = "NEUTRAL";
    let nutAdvantage: P3Principles["nut_advantage"] = "NEUTRAL";

    const isPreflopAggressor = raisesPreflop.length > 0 && raisesPreflop[raisesPreflop.length - 1].player_id === game_state.hero_id;
    if (street !== "preflop") {
        if (isPreflopAggressor) {
            // Aggressor holds high cards, overpairs, and sets on high boards
            if (["A", "K", "Q"].includes(board_texture.high_card)) {
                rangeAdvantage = "HERO";
                nutAdvantage = "HERO";
            } else {
                rangeAdvantage = "HERO";
                nutAdvantage = "VILLAIN"; // Caller connects better with low connected cards
            }
        } else {
            rangeAdvantage = "VILLAIN";
            nutAdvantage = (board_texture.high_card === "A" || board_texture.high_card === "K") ? "VILLAIN" : "NEUTRAL";
        }
    }

    const p3: P3Principles = {
        range_advantage: rangeAdvantage,
        nut_advantage: nutAdvantage,
        board_dynamic: boardDynamic,
        made_hand_description: hand_analysis.description,
        kicker_strength: hand_analysis.kicker_rank
    };

    // --- P4: ATTACK & DEFENSE BUDGET ---
    const spr = pot_math.spr;
    let sprRegime: P4AttackDefenseBudget["spr_regime"] = "medium";
    if (spr <= 1.5) sprRegime = "ultra_low";
    else if (spr <= 3.5) sprRegime = "low";
    else if (spr <= 8.0) sprRegime = "medium";
    else sprRegime = "deep";

    let cbetStrategy = "Check / Pot Control";
    if (boardDynamic === "dry_rainbow" || boardDynamic === "paired") {
        cbetStrategy = "High-Frequency, Small Sizing (25% - 33% Pot) exploiting range advantage.";
    } else if (boardDynamic === "wet_connected" || boardDynamic === "monotone") {
        cbetStrategy = "Polarized, Medium-to-Large Sizing (66% - 75% Pot) to deny equity and extract value.";
    }

    const p4: P4AttackDefenseBudget = {
        spr,
        spr_regime: sprRegime,
        pot_odds_pct: pot_math.pot_odds_pct,
        mdf_pct: pot_math.mdf_pct || 0,
        clean_outs_count: hand_analysis.draws.outs_count,
        clean_outs_list: hand_analysis.draws.clean_outs,
        cbet_sizing_strategy: cbetStrategy
    };

    // --- P5: RIVER DYNAMICS ---
    let p5: P5RiverDynamics | undefined = undefined;
    if (street === "river") {
        const isFacingBet = toCall > 0;
        p5 = {
            is_polarized_node: true,
            bluff_catch_threshold_equity: pot_math.required_equity_pct,
            holds_blockers: hand_analysis.draws.clean_outs.length > 0 || hand_analysis.kicker_rank === "A",
            strategic_advice: isFacingBet 
                ? "River Bluff-Catch Node: Defend at MDF threshold. Call with hands that unblock missed draws and block value holdings."
                : "River Value Polarization: Bet strong value that gets called by worse (75%+ pot); check behind medium showdown value."
        };
    }

    const summaryDescriptor = `[${street.toUpperCase()}] ${potType.toUpperCase()} | SPR ${spr} (${sprRegime}) | ${boardDynamic} | RangeAdv: ${rangeAdvantage}`;

    return {
        p1_rules: p1,
        p2_preflop: p2,
        p3_principles: p3,
        p4_budget: p4,
        p5_river: p5,
        summary_descriptor: summaryDescriptor
    };
}
