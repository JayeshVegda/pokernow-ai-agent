import { GameState, PotMath, BoardTexture, HandAnalysis, StreetAction } from "./types.ts";

export interface SituationNode {
    street: "preflop" | "flop" | "turn" | "river";
    pot_type: "unopened" | "limped" | "single_raised" | "three_bet" | "four_bet_plus";
    hero_position_context: "in_position" | "out_of_position" | "blind_vs_blind";
    spr_regime: "ultra_low" | "low" | "medium" | "deep";
    board_dynamic: "preflop" | "dry_rainbow" | "wet_connected" | "monotone" | "paired" | "double_paired";
    facing_action: "unbet" | "facing_cbet" | "facing_raise" | "facing_overbet" | "facing_all_in";
    hero_hand_class: "nuts" | "strong_value" | "marginal_showdown" | "combo_draw" | "weak_draw" | "trash";
    description: string;
}

export interface ClassifierInput {
    game_state: GameState;
    pot_math: PotMath;
    board_texture: BoardTexture;
    hand_analysis: HandAnalysis;
    action_history: {
        preflop: StreetAction[];
        flop: StreetAction[];
        turn: StreetAction[];
        river: StreetAction[];
    };
}

/**
 * Deterministically classifies the exact game-tree node.
 * This powers PokerSkill targeted skill retrieval.
 */
export function classifySituation(input: ClassifierInput): SituationNode {
    const { game_state, pot_math, board_texture, hand_analysis, action_history } = input;
    const street = (game_state.street || "preflop").toLowerCase() as "preflop" | "flop" | "turn" | "river";

    // 1. Pot Type classification
    let pot_type: SituationNode["pot_type"] = "unopened";
    const preflopActions = action_history.preflop || [];
    const raisesPreflop = preflopActions.filter(a => a.action === "raises" || a.action === "bets");
    const callsPreflop = preflopActions.filter(a => a.action === "calls");

    if (raisesPreflop.length === 0) {
        if (callsPreflop.length > 0) {
            pot_type = "limped";
        } else {
            pot_type = "unopened";
        }
    } else if (raisesPreflop.length === 1) {
        pot_type = "single_raised";
    } else if (raisesPreflop.length === 2) {
        pot_type = "three_bet";
    } else {
        pot_type = "four_bet_plus";
    }

    // 2. Hero Position Context
    let hero_position_context: SituationNode["hero_position_context"] = "in_position";
    const pos = (game_state.hero_position || "").toUpperCase();
    const isBlind = pos === "SB" || pos === "BB";

    // In heads-up or 6-max, blinds acting postflop are out of position
    if (street !== "preflop") {
        if (isBlind) {
            hero_position_context = "out_of_position";
        } else if (pos === "BTN" || pos === "BU") {
            hero_position_context = "in_position";
        } else {
            // Check if active opponents are in the blinds
            const opponentsInBlinds = game_state.active_opponents.every((o: any) => o.position === "SB" || o.position === "BB");
            hero_position_context = opponentsInBlinds ? "in_position" : "out_of_position";
        }
    } else {
        const blindsOnly = game_state.active_opponents.length === 1 && 
            (pos === "SB" || pos === "BB") && 
            (game_state.active_opponents[0].position === "SB" || game_state.active_opponents[0].position === "BB");
        hero_position_context = blindsOnly ? "blind_vs_blind" : (pos === "BTN" || pos === "CO" || pos === "HJ" ? "in_position" : "out_of_position");
    }

    // 3. SPR Regime
    let spr_regime: SituationNode["spr_regime"] = "medium";
    const spr = pot_math.spr;
    if (spr <= 1.5) {
        spr_regime = "ultra_low";
    } else if (spr <= 3.5) {
        spr_regime = "low";
    } else if (spr <= 8.0) {
        spr_regime = "medium";
    } else {
        spr_regime = "deep";
    }

    // 4. Board Dynamic
    let board_dynamic: SituationNode["board_dynamic"] = "preflop";
    if (street !== "preflop") {
        if (board_texture.paired) {
            board_dynamic = "paired";
        } else if (board_texture.monotone) {
            board_dynamic = "monotone";
        } else if (board_texture.connectedness === "highly_connected" || board_texture.two_tone) {
            board_dynamic = "wet_connected";
        } else {
            board_dynamic = "dry_rainbow";
        }
    }

    // 5. Facing Action
    let facing_action: SituationNode["facing_action"] = "unbet";
    const toCall = pot_math.amount_to_call_bb;
    const pot = pot_math.current_pot_bb;

    if (toCall <= 0) {
        facing_action = "unbet";
    } else if (toCall >= pot_math.effective_stack_bb * 0.85 || toCall >= game_state.hero_stack_bb * 0.85) {
        facing_action = "facing_all_in";
    } else if (toCall > pot * 0.9) {
        facing_action = "facing_overbet";
    } else {
        const currentStreetActions = action_history[street] || [];
        const raisesThisStreet = currentStreetActions.filter(a => a.action === "raises");
        if (raisesThisStreet.length > 0) {
            facing_action = "facing_raise";
        } else {
            facing_action = "facing_cbet";
        }
    }

    // 6. Hero Hand Class
    let hero_hand_class: SituationNode["hero_hand_class"] = "trash";
    const madeType = hand_analysis.made_hand_type;
    const nutStatus = hand_analysis.nut_status;
    const draws = hand_analysis.draws;

    if (nutStatus === "nuts") {
        hero_hand_class = "nuts";
    } else if (["FOUR_OF_A_KIND", "FULL_HOUSE", "FLUSH", "STRAIGHT", "THREE_OF_A_KIND"].includes(madeType)) {
        hero_hand_class = "strong_value";
    } else if (madeType === "TWO_PAIR" || (madeType === "ONE_PAIR" && hand_analysis.description.includes("Top Pair"))) {
        hero_hand_class = "strong_value";
    } else if (madeType === "ONE_PAIR") {
        hero_hand_class = "marginal_showdown";
    } else if (draws.flush_draw && (draws.oesd || draws.gutshot)) {
        hero_hand_class = "combo_draw";
    } else if (draws.flush_draw || draws.oesd) {
        hero_hand_class = "combo_draw";
    } else if (draws.gutshot || (draws.overcards && draws.overcards >= 2)) {
        hero_hand_class = "weak_draw";
    } else {
        hero_hand_class = "trash";
    }

    const description = `${street.toUpperCase()} | ${pot_type.toUpperCase()} | ${hero_position_context.toUpperCase()} | SPR: ${spr} (${spr_regime}) | ${board_dynamic} | ${facing_action}`;

    return {
        street,
        pot_type,
        hero_position_context,
        spr_regime,
        board_dynamic,
        facing_action,
        hero_hand_class,
        description
    };
}
