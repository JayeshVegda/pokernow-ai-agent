// @ts-ignore
import phe from "phe";
import { EquityResult } from "./types.ts";
import { parseCard, getRemainingDeck, filterBlockedCombos } from "./card-utils.ts";
import { expandRangeString } from "./range-estimator.ts";

export interface EquityInput {
    hero_cards: string[];
    board_cards: string[];
    villain_range_str: string;
    pot_bb: number;
    amount_to_call_bb: number;
    iterations?: number;
}

/**
 * Calculates Monte Carlo equity of Hero's hand against an estimated Villain range
 * with full blocker card removal and EV calculation.
 */
export function calculateEquity(input: EquityInput): EquityResult {
    const startTime = performance.now();
    const {
        hero_cards,
        board_cards,
        villain_range_str,
        pot_bb,
        amount_to_call_bb,
        iterations = 2500
    } = input;

    // 1. Normalize cards
    const normalizedHero = hero_cards.map(c => parseCard(c).raw);
    const normalizedBoard = board_cards.map(c => parseCard(c).raw);
    const knownCards = [...normalizedHero, ...normalizedBoard];

    // 2. Expand Villain Range and filter blocked combos
    let rawCombos = expandRangeString(villain_range_str);
    let unblockedCombos = filterBlockedCombos(rawCombos, knownCards);

    // Fallback if range is completely blocked
    if (unblockedCombos.length === 0) {
        rawCombos = expandRangeString("22+, A2s+, K2s+, Q2s+, J5s+, T6s+, 96s+, 85s+, 75s+, 64s+, 54s, A2o+, K8o+, Q8o+, J8o+, T8o+, 98o");
        unblockedCombos = filterBlockedCombos(rawCombos, knownCards);
    }

    // 3. Setup Monte Carlo Deck
    const availableDeck = getRemainingDeck(knownCards);
    const cardsNeeded = 5 - normalizedBoard.length; // 5 preflop, 2 flop, 1 turn, 0 river

    let heroWins = 0;
    let villainWins = 0;
    let ties = 0;

    const totalRuns = Math.max(100, Math.min(iterations, 10000));
    const comboCount = unblockedCombos.length;

    // Fast PRNG loop
    for (let i = 0; i < totalRuns; i++) {
        // Pick random Villain combo
        const comboIdx = Math.floor(Math.random() * comboCount);
        const villainHand = unblockedCombos[comboIdx];

        // Draw remaining board cards without Villain's cards
        let currentBoard = [...normalizedBoard];
        if (cardsNeeded > 0) {
            // Pick cardsNeeded unique cards from availableDeck excluding villainHand
            const candidateDeck = availableDeck.filter(c => c !== villainHand[0] && c !== villainHand[1]);
            const deckLen = candidateDeck.length;

            // Reservoir sampling / partial shuffle for cardsNeeded
            for (let d = 0; d < cardsNeeded; d++) {
                const pickIdx = d + Math.floor(Math.random() * (deckLen - d));
                const picked = candidateDeck[pickIdx];
                candidateDeck[pickIdx] = candidateDeck[d];
                candidateDeck[d] = picked;
                currentBoard.push(picked);
            }
        }

        // Evaluate Hero 7-card vs Villain 7-card
        // (If preflop or early street, phe evaluates best 5 of 7)
        const hero7 = [...normalizedHero, ...currentBoard];
        const villain7 = [...villainHand, ...currentBoard];

        const heroScore = phe.evaluateCards(hero7);
        const villainScore = phe.evaluateCards(villain7);

        // Lower score is better in phe
        if (heroScore < villainScore) {
            heroWins++;
        } else if (heroScore > villainScore) {
            villainWins++;
        } else {
            ties++;
        }
    }

    const hero_equity_pct = Math.round(((heroWins + ties * 0.5) / totalRuns) * 1000) / 10;
    const villain_equity_pct = Math.round(((villainWins + ties * 0.5) / totalRuns) * 1000) / 10;
    const tie_pct = Math.round((ties / totalRuns) * 1000) / 10;

    // EV of calling = (Hero Equity * (Current Pot + Call Amount)) - Call Amount
    const totalPotAfterCall = pot_bb + amount_to_call_bb;
    const ev_call_bb = Math.round(((hero_equity_pct / 100) * totalPotAfterCall - amount_to_call_bb) * 100) / 100;
    const is_call_plus_ev = ev_call_bb >= 0;

    const execution_time_ms = Math.round((performance.now() - startTime) * 10) / 10;

    return {
        hero_equity_pct,
        villain_equity_pct,
        tie_pct,
        ev_call_bb,
        is_call_plus_ev,
        simulations_count: totalRuns,
        execution_time_ms
    };
}
