export interface Card {
    rank: string; // '2'-'9', 'T', 'J', 'Q', 'K', 'A'
    suit: string; // 's', 'h', 'd', 'c'
    raw: string;  // e.g. "Ah", "Ts"
    rankValue: number; // 2..14
}

export interface BoardTexture {
    paired: boolean;
    trips_or_quads: boolean;
    monotone: boolean;
    two_tone: boolean;
    rainbow: boolean;
    four_flush: boolean;
    connectedness: "highly_connected" | "connected" | "disconnected";
    high_card: string;
    texture_summary: string;
}

export interface DrawInfo {
    flush_draw: boolean;
    nut_flush_draw: boolean;
    second_nut_flush_draw: boolean;
    oesd: boolean;
    gutshot: boolean;
    double_gutshot: boolean;
    backdoor_flush: boolean;
    backdoor_straight: boolean;
    overcards: number;
    outs_count: number;
    clean_outs: string[];
    draw_summary: string;
}

export interface HandAnalysis {
    made_hand_type: string;
    category_rank: number; // 0 (Straight Flush) .. 8 (High Card)
    phe_score: number; // 1 (Royal Flush) .. 7462 (7-high)
    description: string;
    nut_status: "nuts" | "second_nuts" | "non_nut";
    kicker_rank?: string;
    is_set_vs_trips?: "set" | "trips" | null;
    draws: DrawInfo;
}

export interface PotMath {
    current_pot_bb: number;
    current_bet_bb: number;
    hero_invested_street_bb: number;
    amount_to_call_bb: number;
    pot_odds_pct: number;
    required_equity_pct: number;
    effective_stack_bb: number;
    spr: number;
    spr_category?: string;
    mdf_pct?: number;
    min_raise_bb: number;
}

export interface VillainRangeEstimate {
    player_id: string;
    player_name: string;
    position: string;
    action_type: string;
    range_string: string;
    unblocked_combos_count: number;
    confidence: number; // 0.0 to 1.0
    archetype: string; // "Loose-Aggressive", "Tight-Aggressive", "Calling Station", "Nit", "Standard"
    vpip?: number;
    pfr?: number;
    total_hands: number;
}

export interface EquityResult {
    hero_equity_pct: number;
    villain_equity_pct: number;
    tie_pct: number;
    ev_call_bb: number;
    is_call_plus_ev: boolean;
    simulations_count: number;
    execution_time_ms: number;
}

export interface StreetAction {
    player_id: string;
    player_name: string;
    position: string;
    action: string;
    amount_bb: number;
    street: string;
}

export interface DecisionContext {
    game_state: {
        street: string;
        hero_id: string;
        hero_name: string;
        hero_position: string;
        hero_stack_bb: number;
        hero_cards: string[];
        board_cards: string[];
        runout_raw: string;
        pot_bb: number;
        players_in_pot: number;
        total_players: number;
        active_opponents: Array<{
            id: string;
            name: string;
            position: string;
            stack_bb: number;
            vpip?: number;
            pfr?: number;
            total_hands: number;
        }>;
    };
    action_history: {
        preflop: StreetAction[];
        flop: StreetAction[];
        turn: StreetAction[];
        river: StreetAction[];
        current_street_actions: StreetAction[];
    };
    pot_math: PotMath;
    board_texture: BoardTexture;
    hand_analysis: HandAnalysis;
    villain_analysis?: VillainRangeEstimate;
    equity?: EquityResult;
}

export type GameState = DecisionContext["game_state"];
