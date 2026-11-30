// @ts-ignore
import phe from "phe";
import { Card, DrawInfo, HandAnalysis } from "./types.ts";
import { parseCard, parseCards, getRemainingDeck } from "./card-utils.ts";

const CATEGORY_NAMES = [
    "STRAIGHT_FLUSH",
    "FOUR_OF_A_KIND",
    "FULL_HOUSE",
    "FLUSH",
    "STRAIGHT",
    "THREE_OF_A_KIND",
    "TWO_PAIR",
    "ONE_PAIR",
    "HIGH_CARD"
];

/**
 * Evaluates Hero's hand strength, made-hand nuances (TPTK, sets vs trips, nut flush),
 * draws (flush draw, OESD, gutshots), and counts clean outs.
 */
export function evaluateHand(heroCardsInput: string[] | string, boardCardsInput: string[] | string): HandAnalysis {
    const heroCards: Card[] = parseCards(heroCardsInput);
    const boardCards: Card[] = parseCards(boardCardsInput);

    if (heroCards.length < 2) {
        return createDefaultHandAnalysis("UNKNOWN", "Insufficient hero hole cards");
    }

    // --- PREFLOP EVALUATION ---
    if (boardCards.length === 0) {
        return evaluatePreflopHand(heroCards);
    }

    // --- POSTFLOP EVALUATION ---
    const allCardStrings = [...heroCards, ...boardCards].map(c => c.raw);
    const pheScore = phe.evaluateCards(allCardStrings);
    const categoryRank: number = phe.handRank(pheScore);
    const categoryName = CATEGORY_NAMES[categoryRank] || "UNKNOWN";

    const boardRanksSorted = [...boardCards].sort((a, b) => b.rankValue - a.rankValue);
    const highestBoardRank = boardRanksSorted[0]?.rankValue || 0;
    const secondBoardRank = boardRanksSorted[1]?.rankValue || 0;
    const lowestBoardRank = boardRanksSorted[boardRanksSorted.length - 1]?.rankValue || 0;

    const heroRanksSorted = [...heroCards].sort((a, b) => b.rankValue - a.rankValue);
    const isPocketPair = heroCards[0].rankValue === heroCards[1].rankValue;

    let description = categoryName;
    let nut_status: "nuts" | "second_nuts" | "non_nut" = "non_nut";
    let kicker_rank: string | undefined = undefined;
    let is_set_vs_trips: "set" | "trips" | null = null;

    // Detailed classification based on category
    switch (categoryRank) {
        case 0: // STRAIGHT FLUSH
            description = pheScore === 1 ? "Royal Flush" : "Straight Flush";
            nut_status = "nuts";
            break;

        case 1: // FOUR OF A KIND
            description = "Four of a Kind (Quads)";
            nut_status = "nuts";
            break;

        case 2: // FULL HOUSE
            description = "Full House";
            nut_status = "nuts";
            break;

        case 3: { // FLUSH
            // Find flush suit
            const suitCounts: Record<string, number> = {};
            for (const c of [...heroCards, ...boardCards]) {
                suitCounts[c.suit] = (suitCounts[c.suit] || 0) + 1;
            }
            const flushSuit = Object.keys(suitCounts).find(s => suitCounts[s] >= 5) || "s";
            const heroFlushCards = heroCards.filter(c => c.suit === flushSuit).sort((a, b) => b.rankValue - a.rankValue);
            
            if (heroFlushCards.length > 0) {
                if (heroFlushCards[0].rankValue === 14) {
                    description = `Ace-High Flush (The Nuts)`;
                    nut_status = "nuts";
                } else if (heroFlushCards[0].rankValue === 13) {
                    description = `King-High Flush (2nd Nuts)`;
                    nut_status = "second_nuts";
                } else {
                    description = `${heroFlushCards[0].rank}-High Flush`;
                }
            } else {
                description = "Board Flush (Playing the board)";
            }
            break;
        }

        case 4: { // STRAIGHT
            description = "Straight";
            // Check if top card is Ace
            nut_status = "non_nut";
            break;
        }

        case 5: { // THREE OF A KIND
            if (isPocketPair) {
                is_set_vs_trips = "set";
                description = `Set of ${heroCards[0].rank}s (Hidden Set)`;
            } else {
                is_set_vs_trips = "trips";
                description = `Trips (${heroCards.find(c => boardCards.some(b => b.rank === c.rank))?.rank}s)`;
            }
            break;
        }

        case 6: { // TWO PAIR
            const matchedRanks = heroCards
                .filter(hc => boardCards.some(bc => bc.rank === hc.rank))
                .map(c => c.rankValue);

            if (isPocketPair) {
                if (heroCards[0].rankValue > highestBoardRank) {
                    description = `Overpair (${heroCards[0].rank}${heroCards[0].rank}) + Board Pair`;
                } else {
                    description = `Pocket Pair (${heroCards[0].rank}${heroCards[0].rank}) + Board Pair`;
                }
            } else if (matchedRanks.length === 2) {
                const highMatched = Math.max(...matchedRanks);
                const lowMatched = Math.min(...matchedRanks);
                if (highMatched === highestBoardRank && lowMatched === secondBoardRank) {
                    description = `Top Two Pair (${heroRanksSorted[0].rank} & ${heroRanksSorted[1].rank})`;
                } else if (highMatched === highestBoardRank) {
                    description = `Top and Bottom Pair (${heroRanksSorted[0].rank} & ${heroRanksSorted[1].rank})`;
                } else {
                    description = `Bottom Two Pair (${heroRanksSorted[0].rank} & ${heroRanksSorted[1].rank})`;
                }
            } else {
                description = "Two Pair";
            }
            break;
        }

        case 7: { // ONE PAIR
            if (isPocketPair) {
                if (heroCards[0].rankValue > highestBoardRank) {
                    description = `Overpair (${heroCards[0].rank}${heroCards[0].rank})`;
                } else if (heroCards[0].rankValue < lowestBoardRank) {
                    description = `Underpair (${heroCards[0].rank}${heroCards[0].rank})`;
                } else {
                    description = `Pocket Pair (${heroCards[0].rank}${heroCards[0].rank}) below top card`;
                }
            } else {
                const hitCard = heroCards.find(hc => boardCards.some(bc => bc.rank === hc.rank));
                const kickerCard = heroCards.find(hc => hc !== hitCard);

                if (hitCard && kickerCard) {
                    kicker_rank = kickerCard.rank;
                    let kickerQuality = "Weak Kicker";
                    if (kickerCard.rankValue === 14) kickerQuality = "Top Kicker (TPTK)";
                    else if (kickerCard.rankValue >= 11) kickerQuality = "Good Kicker";

                    if (hitCard.rankValue === highestBoardRank) {
                        description = `Top Pair with ${kickerQuality} (Pair of ${hitCard.rank}s, ${kickerCard.rank} kicker)`;
                    } else if (hitCard.rankValue === secondBoardRank) {
                        description = `Second/Middle Pair (Pair of ${hitCard.rank}s, ${kickerCard.rank} kicker)`;
                    } else {
                        description = `Bottom Pair (Pair of ${hitCard.rank}s, ${kickerCard.rank} kicker)`;
                    }
                }
            }
            break;
        }

        case 8: { // HIGH CARD
            const overcardsCount = heroCards.filter(c => c.rankValue > highestBoardRank).length;
            if (overcardsCount === 2) {
                description = `High Card (${heroRanksSorted[0].rank}${heroRanksSorted[1].rank}) with 2 Overcards`;
            } else if (overcardsCount === 1) {
                description = `High Card with 1 Overcard (${heroRanksSorted[0].rank})`;
            } else {
                description = `High Card (${heroRanksSorted[0].rank}-high)`;
            }
            break;
        }
    }

    // --- DRAWS & OUTS CALCULATION ---
    const draws = evaluateDraws(heroCards, boardCards, categoryRank);

    return {
        made_hand_type: categoryName,
        category_rank: categoryRank,
        phe_score: pheScore,
        description,
        nut_status,
        kicker_rank,
        is_set_vs_trips,
        draws
    };
}

/**
 * Preflop hand analysis (pocket pairs, broadways, suited connectors).
 */
function evaluatePreflopHand(heroCards: Card[]): HandAnalysis {
    const sorted = [...heroCards].sort((a, b) => b.rankValue - a.rankValue);
    const r1 = sorted[0];
    const r2 = sorted[1];
    const isPair = r1.rankValue === r2.rankValue;
    const isSuited = r1.suit === r2.suit;
    const gap = r1.rankValue - r2.rankValue;

    let desc = "";
    if (isPair) {
        if (r1.rankValue >= 12) desc = `Premium Pocket Pair (${r1.rank}${r2.rank})`;
        else if (r1.rankValue >= 9) desc = `Medium Pocket Pair (${r1.rank}${r2.rank})`;
        else desc = `Small Pocket Pair (${r1.rank}${r2.rank})`;
    } else if (r1.rankValue === 14 && r2.rankValue === 13) {
        desc = isSuited ? "Premium Suited Broadway (AKs)" : "Premium Offsuit Broadway (AKo)";
    } else if (r1.rankValue >= 11 && r2.rankValue >= 10) {
        desc = isSuited ? `Strong Suited Broadway (${r1.rank}${r2.rank}s)` : `Broadway (${r1.rank}${r2.rank}o)`;
    } else if (isSuited && gap === 1) {
        desc = `Suited Connector (${r1.rank}${r2.rank}s)`;
    } else if (isSuited && gap === 2) {
        desc = `Suited One-Gapper (${r1.rank}${r2.rank}s)`;
    } else if (isSuited && r1.rankValue === 14) {
        desc = `Suited Ace (${r1.rank}${r2.rank}s)`;
    } else {
        desc = `${r1.rank}${r2.rank}${isSuited ? "s" : "o"}`;
    }

    return {
        made_hand_type: isPair ? "ONE_PAIR" : "HIGH_CARD",
        category_rank: isPair ? 7 : 8,
        phe_score: 7462,
        description: desc,
        nut_status: (isPair && r1.rankValue === 14) ? "nuts" : "non_nut",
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
            draw_summary: "Preflop"
        }
    };
}

/**
 * Detailed draw evaluator checking flush draws, straight draws, and counting clean outs.
 */
function evaluateDraws(heroCards: Card[], boardCards: Card[], currentCategoryRank: number): DrawInfo {
    if (boardCards.length >= 5) {
        // River: no more cards to come
        return {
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
            draw_summary: "River (No cards to come)"
        };
    }

    const allCards = [...heroCards, ...boardCards];
    const remainingDeck = getRemainingDeck(allCards);

    // 1. Flush Draw check
    const suitCounts: Record<string, number> = {};
    for (const c of allCards) {
        suitCounts[c.suit] = (suitCounts[c.suit] || 0) + 1;
    }
    const flushSuit = Object.keys(suitCounts).find(s => suitCounts[s] === 4);
    const flush_draw = !!flushSuit && heroCards.some(c => c.suit === flushSuit);
    let nut_flush_draw = false;
    let second_nut_flush_draw = false;

    if (flush_draw && flushSuit) {
        const heroFlushCards = heroCards.filter(c => c.suit === flushSuit);
        nut_flush_draw = heroFlushCards.some(c => c.rankValue === 14);
        second_nut_flush_draw = heroFlushCards.some(c => c.rankValue === 13);
    }

    const backdoor_flush = boardCards.length === 3 && 
        Object.keys(suitCounts).some(s => suitCounts[s] === 3 && heroCards.some(c => c.suit === s));

    // 2. Straight Draw check
    // Test each card in remaining deck to see if it creates a straight
    const straightMakingRanks = new Set<string>();
    for (const nextCardStr of remainingDeck) {
        const testCards = [...allCards.map(c => c.raw), nextCardStr];
        const testScore = phe.evaluateCards(testCards);
        const testRank = phe.handRank(testScore);
        if (testRank === 4 || testRank === 0) { // Straight or Straight Flush
            straightMakingRanks.add(parseCard(nextCardStr).rank);
        }
    }

    const straightOutRanksCount = straightMakingRanks.size;
    const oesd = straightOutRanksCount >= 2;
    const gutshot = straightOutRanksCount === 1;
    const double_gutshot = straightOutRanksCount >= 2;

    // 3. Overcards
    const highestBoardVal = Math.max(...boardCards.map(c => c.rankValue));
    const overcards = heroCards.filter(c => c.rankValue > highestBoardVal).length;

    // 4. Clean outs calculation
    // A clean out is an unseen card that strictly improves Hero's hand rank category
    const cleanOutsSet = new Set<string>();
    for (const cardStr of remainingDeck) {
        const testCards = [...allCards.map(c => c.raw), cardStr];
        const testScore = phe.evaluateCards(testCards);
        const testRank = phe.handRank(testScore);
        // Better rank category (lower number)
        if (testRank < currentCategoryRank) {
            cleanOutsSet.add(cardStr);
        }
    }

    const clean_outs = Array.from(cleanOutsSet);
    const outs_count = clean_outs.length;

    // Build draw summary
    const drawDescriptions: string[] = [];
    if (nut_flush_draw) drawDescriptions.push("Nut Flush Draw (9 outs)");
    else if (flush_draw) drawDescriptions.push("Flush Draw (9 outs)");
    else if (backdoor_flush) drawDescriptions.push("Backdoor Flush Draw");

    if (oesd) drawDescriptions.push("Open-Ended Straight Draw (8 outs)");
    else if (gutshot) drawDescriptions.push("Gutshot Straight Draw (4 outs)");

    if (overcards > 0 && currentCategoryRank >= 7) {
        drawDescriptions.push(`${overcards} Overcard${overcards > 1 ? "s" : ""} (${overcards * 3} outs)`);
    }

    const draw_summary = drawDescriptions.length > 0 
        ? `${drawDescriptions.join(" + ")} [${outs_count} clean outs]`
        : "No significant draws";

    return {
        flush_draw,
        nut_flush_draw,
        second_nut_flush_draw,
        oesd,
        gutshot,
        double_gutshot,
        backdoor_flush,
        backdoor_straight: false,
        overcards,
        outs_count,
        clean_outs,
        draw_summary
    };
}

function createDefaultHandAnalysis(type: string, desc: string): HandAnalysis {
    return {
        made_hand_type: type,
        category_rank: 8,
        phe_score: 7462,
        description: desc,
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
    };
}
