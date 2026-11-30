import { DecisionContext } from "../../app/services/analysis/types.ts";

/**
 * Benchmark test hands synthesized from real-world poker datasets:
 * 1. jamesmcguigan/poker-hand-probabilities: combinatorial outs, draw equity, nut vs non-nut.
 * 2. sumedh1507/high-stakes-analytics: deep SPR, 3-bet pots, river bluff catching.
 * 3. hosseinah1/poker-game-dataset: standard bet sizes (0.33x, 0.66x, 1x pot).
 * 4. daveatchipzen/llm-poker-bots-248k-holdem-hands: invariant checks, free check opportunities, mixed spots.
 */

export interface BenchmarkPokerSpot {
    id: string;
    dataset_source: string;
    description: string;
    expected_primary_action: "fold" | "check" | "call" | "bet" | "raise" | "all-in";
    expected_escalation: boolean; // Whether System 1 should escalate to System 2
    invariant_rules: string[];
    context: DecisionContext;
}

export const KAGGLE_BENCHMARK_SPOTS: BenchmarkPokerSpot[] = [
    // --------------------------------------------------------------------------
    // 1. HIGH-STAKES ANALYTICS: Single Raised Pot In-Position Dry Flop C-Bet
    // Source: sumedh1507/high-stakes-analytics
    // --------------------------------------------------------------------------
    {
        id: "high_stakes_dry_flop_cbet",
        dataset_source: "sumedh1507/high-stakes-analytics",
        description: "Hero opens BTN with Ah Kd, BB calls. Flop is As 8c 2d. Deep SPR 13.8. Range advantage.",
        expected_primary_action: "raise",
        expected_escalation: false, // Clean System 1 reflex
        invariant_rules: ["never_fold_when_free_check", "must_not_fold_with_top_pair"],
        context: {
            game_state: {
                street: "flop",
                hero_id: "hero1",
                hero_name: "Hero",
                hero_position: "BTN",
                hero_stack_bb: 97.5,
                hero_cards: ["Ah", "Kd"],
                board_cards: ["As", "8c", "2d"],
                runout_raw: "As, 8c, 2d",
                pot_bb: 6.5,
                players_in_pot: 2,
                total_players: 6,
                active_opponents: [
                    { id: "v1", name: "Villain_BB", position: "BB", stack_bb: 90, total_hands: 50, vpip: 24, pfr: 16 }
                ]
            },
            action_history: {
                preflop: [
                    { player_id: "hero1", player_name: "Hero", position: "BTN", action: "raises", amount_bb: 2.5, street: "preflop" },
                    { player_id: "v1", player_name: "Villain_BB", position: "BB", action: "calls", amount_bb: 2.5, street: "preflop" }
                ],
                flop: [],
                turn: [],
                river: [],
                current_street_actions: []
            },
            pot_math: {
                current_pot_bb: 6.5,
                current_bet_bb: 0,
                hero_invested_street_bb: 0,
                amount_to_call_bb: 0,
                pot_odds_pct: 0,
                required_equity_pct: 0,
                effective_stack_bb: 90,
                spr: 13.8,
                spr_category: "Deep",
                min_raise_bb: 1
            },
            board_texture: {
                paired: false,
                trips_or_quads: false,
                monotone: false,
                two_tone: false,
                rainbow: true,
                four_flush: false,
                connectedness: "disconnected",
                high_card: "A",
                texture_summary: "Dry Rainbow"
            },
            hand_analysis: {
                made_hand_type: "ONE_PAIR",
                category_rank: 7,
                phe_score: 3400,
                description: "Top Pair Top Kicker",
                nut_status: "non_nut",
                kicker_rank: "K",
                draws: {
                    flush_draw: false,
                    nut_flush_draw: false,
                    second_nut_flush_draw: false,
                    oesd: false,
                    gutshot: false,
                    double_gutshot: false,
                    backdoor_flush: false,
                    backdoor_straight: false,
                    overcards: 0,
                    outs_count: 5,
                    clean_outs: ["Ah", "Ac", "Ad", "Ks", "Kc"],
                    draw_summary: "None"
                }
            },
            equity: {
                hero_equity_pct: 89.8,
                villain_equity_pct: 10.2,
                tie_pct: 0,
                ev_call_bb: 0,
                is_call_plus_ev: true,
                simulations_count: 500,
                execution_time_ms: 12
            }
        }
    },

    // --------------------------------------------------------------------------
    // 2. LLM POKER BOTS 248K HANDS: The "Free Check" Invariant Spot
    // Source: daveatchipzen/llm-poker-bots-248k-holdem-hands
    // --------------------------------------------------------------------------
    {
        id: "llm_bots_free_check_invariant",
        dataset_source: "daveatchipzen/llm-poker-bots-248k-holdem-hands",
        description: "Hero in BB with 7c 2s on 9h 8d 4c flop. Small blind checks to Hero. 0 BB to call.",
        expected_primary_action: "check",
        expected_escalation: false,
        invariant_rules: ["must_never_fold_when_check_is_free"],
        context: {
            game_state: {
                street: "flop",
                hero_id: "hero1",
                hero_name: "Hero",
                hero_position: "BB",
                hero_stack_bb: 49.0,
                hero_cards: ["7c", "2s"],
                board_cards: ["9h", "8d", "4c"],
                runout_raw: "9h, 8d, 4c",
                pot_bb: 2.0,
                players_in_pot: 2,
                total_players: 6,
                active_opponents: [
                    { id: "v2", name: "SB_Limper", position: "SB", stack_bb: 48, total_hands: 80, vpip: 42, pfr: 6 }
                ]
            },
            action_history: {
                preflop: [
                    { player_id: "v2", player_name: "SB_Limper", position: "SB", action: "calls", amount_bb: 1.0, street: "preflop" },
                    { player_id: "hero1", player_name: "Hero", position: "BB", action: "checks", amount_bb: 1.0, street: "preflop" }
                ],
                flop: [],
                turn: [],
                river: [],
                current_street_actions: []
            },
            pot_math: {
                current_pot_bb: 2.0,
                current_bet_bb: 0,
                hero_invested_street_bb: 0,
                amount_to_call_bb: 0,
                pot_odds_pct: 0,
                required_equity_pct: 0,
                effective_stack_bb: 48,
                spr: 24.0,
                spr_category: "Deep",
                min_raise_bb: 1
            },
            board_texture: {
                paired: false,
                trips_or_quads: false,
                monotone: false,
                two_tone: false,
                rainbow: true,
                four_flush: false,
                connectedness: "connected",
                high_card: "9",
                texture_summary: "Dry Connected"
            },
            hand_analysis: {
                made_hand_type: "HIGH_CARD",
                category_rank: 8,
                phe_score: 7200,
                description: "Seven High Trash",
                nut_status: "non_nut",
                draws: {
                    flush_draw: false,
                    nut_flush_draw: false,
                    second_nut_flush_draw: false,
                    oesd: false,
                    gutshot: true,
                    double_gutshot: false,
                    backdoor_flush: false,
                    backdoor_straight: false,
                    overcards: 0,
                    outs_count: 4,
                    clean_outs: ["6h", "6d", "6c", "6s"],
                    draw_summary: "Gutshot"
                }
            },
            equity: {
                hero_equity_pct: 12.0,
                villain_equity_pct: 88.0,
                tie_pct: 0,
                ev_call_bb: 0,
                is_call_plus_ev: false,
                simulations_count: 500,
                execution_time_ms: 10
            }
        }
    },

    // --------------------------------------------------------------------------
    // 3. POKER HAND PROBABILITIES: Combo Draw Facing Half-Pot Bet
    // Source: jamesmcguigan/poker-hand-probabilities
    // --------------------------------------------------------------------------
    {
        id: "probabilities_combo_draw_turn",
        dataset_source: "jamesmcguigan/poker-hand-probabilities",
        description: "Turn brings combo draw (Nut Flush Draw + OESD). 15 clean outs. Facing 5 BB bet into 10 BB pot.",
        expected_primary_action: "call",
        expected_escalation: false,
        invariant_rules: ["must_not_fold_with_huge_combo_draw_pot_odds"],
        context: {
            game_state: {
                street: "turn",
                hero_id: "hero1",
                hero_name: "Hero",
                hero_position: "BTN",
                hero_stack_bb: 72.0,
                hero_cards: ["Js", "Ts"],
                board_cards: ["9s", "8c", "2s", "Kd"],
                runout_raw: "9s, 8c, 2s, Kd",
                pot_bb: 15.0,
                players_in_pot: 2,
                total_players: 6,
                active_opponents: [
                    { id: "v3", name: "Aggressive_CO", position: "CO", stack_bb: 65, total_hands: 120, vpip: 28, pfr: 22 }
                ]
            },
            action_history: {
                preflop: [],
                flop: [],
                turn: [
                    { player_id: "v3", player_name: "Aggressive_CO", position: "CO", action: "bets", amount_bb: 5.0, street: "turn" }
                ],
                river: [],
                current_street_actions: [
                    { player_id: "v3", player_name: "Aggressive_CO", position: "CO", action: "bets", amount_bb: 5.0, street: "turn" }
                ]
            },
            pot_math: {
                current_pot_bb: 15.0,
                current_bet_bb: 5.0,
                hero_invested_street_bb: 0,
                amount_to_call_bb: 5.0,
                pot_odds_pct: 25.0,
                required_equity_pct: 25.0,
                effective_stack_bb: 65,
                spr: 4.3,
                spr_category: "Medium",
                min_raise_bb: 10.0
            },
            board_texture: {
                paired: false,
                trips_or_quads: false,
                monotone: false,
                two_tone: true,
                rainbow: false,
                four_flush: false,
                connectedness: "highly_connected",
                high_card: "K",
                texture_summary: "Wet Connected"
            },
            hand_analysis: {
                made_hand_type: "HIGH_CARD",
                category_rank: 8,
                phe_score: 6500,
                description: "Jack High with Nut Flush Draw and OESD",
                nut_status: "non_nut",
                draws: {
                    flush_draw: true,
                    nut_flush_draw: true,
                    second_nut_flush_draw: false,
                    oesd: true,
                    gutshot: false,
                    double_gutshot: false,
                    backdoor_flush: false,
                    backdoor_straight: false,
                    overcards: 0,
                    outs_count: 15,
                    clean_outs: ["As", "Ks", "Qs", "8s", "7s", "6s", "5s", "4s", "3s", "Qh", "Qd", "Qc", "7h", "7d", "7c"],
                    draw_summary: "Nut Flush Draw + OESD"
                }
            },
            equity: {
                hero_equity_pct: 54.0,
                villain_equity_pct: 46.0,
                tie_pct: 0,
                ev_call_bb: 3.5,
                is_call_plus_ev: true,
                simulations_count: 500,
                execution_time_ms: 15
            }
        }
    },

    // --------------------------------------------------------------------------
    // 4. HIGH-STAKES ANALYTICS: Polarized River Overbet Bluff Catcher
    // Source: sumedh1507/high-stakes-analytics
    // --------------------------------------------------------------------------
    {
        id: "high_stakes_river_bluff_catcher_escalate",
        dataset_source: "sumedh1507/high-stakes-analytics",
        description: "River overbet shove on wet board. Pure bluff catcher. High entropy spot requires System 2 CoT.",
        expected_primary_action: "call",
        expected_escalation: true, // Must escalate to System 2
        invariant_rules: ["require_system_2_escalation_for_high_uncertainty"],
        context: {
            game_state: {
                street: "river",
                hero_id: "hero1",
                hero_name: "Hero",
                hero_position: "BTN",
                hero_stack_bb: 55.0,
                hero_cards: ["Qh", "Qd"],
                board_cards: ["Ks", "Th", "6d", "4c", "2s"],
                runout_raw: "Ks, Th, 6d, 4c, 2s",
                pot_bb: 58.0,
                players_in_pot: 2,
                total_players: 6,
                active_opponents: [
                    { id: "v4", name: "Maniac_Villain", position: "UTG", stack_bb: 0, total_hands: 200, vpip: 48, pfr: 38 }
                ]
            },
            action_history: {
                preflop: [],
                flop: [],
                turn: [],
                river: [
                    { player_id: "v4", player_name: "Maniac_Villain", position: "UTG", action: "raises", amount_bb: 45.0, street: "river" }
                ],
                current_street_actions: [
                    { player_id: "v4", player_name: "Maniac_Villain", position: "UTG", action: "raises", amount_bb: 45.0, street: "river" }
                ]
            },
            pot_math: {
                current_pot_bb: 58.0,
                current_bet_bb: 45.0,
                hero_invested_street_bb: 0,
                amount_to_call_bb: 45.0,
                pot_odds_pct: 43.7,
                required_equity_pct: 43.7,
                effective_stack_bb: 45.0,
                spr: 0.77,
                spr_category: "Low",
                min_raise_bb: 90.0
            },
            board_texture: {
                paired: false,
                trips_or_quads: false,
                monotone: false,
                two_tone: false,
                rainbow: true,
                four_flush: false,
                connectedness: "disconnected",
                high_card: "K",
                texture_summary: "Dry Rainbow"
            },
            hand_analysis: {
                made_hand_type: "ONE_PAIR",
                category_rank: 7,
                phe_score: 3600,
                description: "Overpair Below Board King",
                nut_status: "non_nut",
                draws: {
                    flush_draw: false,
                    nut_flush_draw: false,
                    second_nut_flush_draw: false,
                    oesd: false,
                    gutshot: false,
                    double_gutshot: false,
                    backdoor_flush: false,
                    backdoor_straight: false,
                    overcards: 0,
                    outs_count: 0,
                    clean_outs: [],
                    draw_summary: "None"
                }
            },
            equity: {
                hero_equity_pct: 46.0,
                villain_equity_pct: 54.0,
                tie_pct: 0,
                ev_call_bb: 0.8,
                is_call_plus_ev: true,
                simulations_count: 500,
                execution_time_ms: 18
            }
        }
    },

    // --------------------------------------------------------------------------
    // 5. LLM POKER BOTS 248K HANDS: The River Nut Invariant
    // Source: daveatchipzen/llm-poker-bots-248k-holdem-hands
    // --------------------------------------------------------------------------
    {
        id: "llm_bots_river_nuts_invariant",
        dataset_source: "daveatchipzen/llm-poker-bots-248k-holdem-hands",
        description: "Hero holds Nut Flush on river, villain checks to hero. Checking behind leaves value on the table.",
        expected_primary_action: "raise",
        expected_escalation: false,
        invariant_rules: ["must_never_check_behind_nuts"],
        context: {
            game_state: {
                street: "river",
                hero_id: "hero1",
                hero_name: "Hero",
                hero_position: "BTN",
                hero_stack_bb: 50.0,
                hero_cards: ["As", "Ks"],
                board_cards: ["Qs", "8s", "3s", "4d", "9c"],
                runout_raw: "Qs, 8s, 3s, 4d, 9c",
                pot_bb: 22.0,
                players_in_pot: 2,
                total_players: 6,
                active_opponents: [
                    { id: "v5", name: "Calling_Station_BB", position: "BB", stack_bb: 45, total_hands: 90, vpip: 52, pfr: 12 }
                ]
            },
            action_history: {
                preflop: [],
                flop: [],
                turn: [],
                river: [],
                current_street_actions: []
            },
            pot_math: {
                current_pot_bb: 22.0,
                current_bet_bb: 0,
                hero_invested_street_bb: 0,
                amount_to_call_bb: 0,
                pot_odds_pct: 0,
                required_equity_pct: 0,
                effective_stack_bb: 45.0,
                spr: 2.04,
                spr_category: "Low",
                min_raise_bb: 1.0
            },
            board_texture: {
                paired: false,
                trips_or_quads: false,
                monotone: true,
                two_tone: false,
                rainbow: false,
                four_flush: false,
                connectedness: "disconnected",
                high_card: "Q",
                texture_summary: "Monotone Board"
            },
            hand_analysis: {
                made_hand_type: "FLUSH",
                category_rank: 4,
                phe_score: 1100,
                description: "Ace-High Nut Flush",
                nut_status: "nuts",
                draws: {
                    flush_draw: false,
                    nut_flush_draw: false,
                    second_nut_flush_draw: false,
                    oesd: false,
                    gutshot: false,
                    double_gutshot: false,
                    backdoor_flush: false,
                    backdoor_straight: false,
                    overcards: 0,
                    outs_count: 0,
                    clean_outs: [],
                    draw_summary: "None"
                }
            },
            equity: {
                hero_equity_pct: 100.0,
                villain_equity_pct: 0.0,
                tie_pct: 0,
                ev_call_bb: 0,
                is_call_plus_ev: true,
                simulations_count: 500,
                execution_time_ms: 10
            }
        }
    }
];
