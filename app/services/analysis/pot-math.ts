import { PotMath, StreetAction } from "./types.ts";

export interface PotMathInput {
    current_pot_bb: number;
    hero_id: string;
    hero_stack_bb: number;
    active_villain_stacks_bb: number[];
    current_street: string;
    current_street_actions: StreetAction[];
    big_blind_value?: number;
}

/**
 * Deterministically computes objective pot odds, amounts to call, min-raise sizes, SPR, and effective stacks.
 */
export function calculatePotMath(input: PotMathInput): PotMath {
    const {
        current_pot_bb,
        hero_id,
        hero_stack_bb,
        active_villain_stacks_bb,
        current_street,
        current_street_actions
    } = input;

    // Track highest bet and player investments on the current street
    let current_bet_bb = 0;
    let hero_invested_bb = 0;
    let previous_bet_level = 0;

    // Preflop base: if no bets yet, the big blind (1.0 BB) is the active bet
    const isPreflop = !current_street || current_street.toLowerCase() === "preflop";
    if (isPreflop) {
        current_bet_bb = 1.0;
        previous_bet_level = 0.5; // small blind
    }

    for (const act of current_street_actions) {
        const amount = act.amount_bb || 0;
        if (act.action === "bets" || act.action === "raises" || act.action === "posts") {
            if (amount > current_bet_bb) {
                previous_bet_level = current_bet_bb;
                current_bet_bb = amount;
            }
        }
        if (act.player_id === hero_id) {
            hero_invested_bb = Math.max(hero_invested_bb, amount);
        }
    }

    // Effective stack: minimum of Hero's stack and the deepest active opponent's stack
    const max_villain_stack = active_villain_stacks_bb.length > 0 
        ? Math.max(...active_villain_stacks_bb) 
        : hero_stack_bb;
    const effective_stack_bb = Math.min(hero_stack_bb, max_villain_stack);

    // Amount to call
    let raw_amount_to_call = Math.max(0, current_bet_bb - hero_invested_bb);
    // Cannot call more than remaining stack
    const amount_to_call_bb = Math.min(hero_stack_bb, Math.round(raw_amount_to_call * 100) / 100);

    // In No-Limit Hold'em, pot can never be 0 if there are active bets or blinds.
    // Ensure pot includes at least blinds or active bets on this street.
    let realistic_pot_bb = current_pot_bb;
    if (isPreflop) {
        realistic_pot_bb = Math.max(current_pot_bb, 1.5, current_bet_bb + 0.5);
    } else {
        realistic_pot_bb = Math.max(current_pot_bb, current_bet_bb, 1.0);
    }

    // Pot Odds & Required Equity
    // When amount to call is 0 (check available), required equity is 0%
    let pot_odds_pct = 0;
    let required_equity_pct = 0;
    if (amount_to_call_bb > 0) {
        const total_pot_after_call = realistic_pot_bb + amount_to_call_bb;
        pot_odds_pct = total_pot_after_call > 0 
            ? (amount_to_call_bb / total_pot_after_call) * 100 
            : 0;
        required_equity_pct = pot_odds_pct;
    }

    // Minimum Raise Sizing
    let min_raise_bb = 0;
    if (current_bet_bb === 0) {
        // Unbet postflop pot: min bet is 1 BB
        min_raise_bb = Math.min(hero_stack_bb, 1.0);
    } else {
        const raise_delta = Math.max(1.0, current_bet_bb - previous_bet_level);
        const min_raise_total = current_bet_bb + raise_delta;
        min_raise_bb = Math.min(hero_stack_bb + hero_invested_bb, min_raise_total);
    }

    // Stack-to-Pot Ratio (SPR) & Category
    const effective_pot = Math.max(0.5, realistic_pot_bb);
    const spr = Math.round((effective_stack_bb / effective_pot) * 100) / 100;
    let spr_category = "Medium (Standard)";
    if (spr <= 3.0) {
        spr_category = "Low (Pot Committed - Top Pair+ is all-in value)";
    } else if (spr > 7.0) {
        spr_category = "Deep (High Implied Odds - Speculative hands thrive)";
    }

    // Minimum Defense Frequency (MDF): Pot / (Pot + Bet)
    // The exact GTO frequency Hero must defend against bluffs
    let mdf_pct = 0;
    if (amount_to_call_bb > 0) {
        mdf_pct = Math.round((realistic_pot_bb / (realistic_pot_bb + amount_to_call_bb)) * 1000) / 10;
    }

    return {
        current_pot_bb: Math.round(realistic_pot_bb * 100) / 100,
        current_bet_bb: Math.round(current_bet_bb * 100) / 100,
        hero_invested_street_bb: Math.round(hero_invested_bb * 100) / 100,
        amount_to_call_bb: Math.round(amount_to_call_bb * 100) / 100,
        pot_odds_pct: Math.round(pot_odds_pct * 10) / 10,
        required_equity_pct: Math.round(required_equity_pct * 10) / 10,
        effective_stack_bb: Math.round(effective_stack_bb * 100) / 100,
        spr: spr,
        spr_category: spr_category,
        mdf_pct: mdf_pct,
        min_raise_bb: Math.round(min_raise_bb * 100) / 100
    };
}
