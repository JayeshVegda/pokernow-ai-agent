import { Card, BoardTexture } from "./types.ts";
import { parseCards } from "./card-utils.ts";

/**
 * Analyzes the board cards for texture, suitedness, pairing, and connectedness.
 */
export function evaluateBoardTexture(boardInput: string[] | string): BoardTexture {
    const cards: Card[] = parseCards(boardInput);

    if (cards.length === 0) {
        return {
            paired: false,
            trips_or_quads: false,
            monotone: false,
            two_tone: false,
            rainbow: false,
            four_flush: false,
            connectedness: "disconnected",
            high_card: "None",
            texture_summary: "Preflop (No board)"
        };
    }

    // 1. Suitedness counts
    const suitCounts: Record<string, number> = { s: 0, h: 0, d: 0, c: 0 };
    for (const card of cards) {
        suitCounts[card.suit] = (suitCounts[card.suit] || 0) + 1;
    }
    const maxSuitCount = Math.max(...Object.values(suitCounts));
    const uniqueSuitsCount = Object.values(suitCounts).filter(c => c > 0).length;

    const monotone = maxSuitCount >= 3;
    const four_flush = maxSuitCount >= 4;
    const two_tone = cards.length >= 3 && maxSuitCount === 2;
    const rainbow = (cards.length === 3 && uniqueSuitsCount === 3) || 
                    (cards.length >= 4 && uniqueSuitsCount >= 4);

    // 2. Rank frequencies (pairs / trips / quads)
    const rankCounts: Record<string, number> = {};
    for (const card of cards) {
        rankCounts[card.rank] = (rankCounts[card.rank] || 0) + 1;
    }
    const maxRankCount = Math.max(...Object.values(rankCounts));
    const pairsCount = Object.values(rankCounts).filter(c => c === 2).length;

    const paired = pairsCount >= 1 && maxRankCount === 2;
    const trips_or_quads = maxRankCount >= 3;

    // 3. High card
    const sortedByRank = [...cards].sort((a, b) => b.rankValue - a.rankValue);
    const highCardName = sortedByRank[0].rank;

    // 4. Connectedness (straight texture)
    // Get unique rank values sorted descending
    const uniqueRankValues = Array.from(new Set(cards.map(c => c.rankValue))).sort((a, b) => b - a);
    let connectedness: "highly_connected" | "connected" | "disconnected" = "disconnected";

    if (uniqueRankValues.length >= 3) {
        // Count consecutive cards or cards within a window of 4 or 5
        let maxCardsInSpan4 = 0;
        let maxCardsInSpan5 = 0;

        for (let base = 2; base <= 10; base++) {
            const countSpan4 = uniqueRankValues.filter(v => v >= base && v <= base + 3).length;
            const countSpan5 = uniqueRankValues.filter(v => v >= base && v <= base + 4).length;
            if (countSpan4 > maxCardsInSpan4) maxCardsInSpan4 = countSpan4;
            if (countSpan5 > maxCardsInSpan5) maxCardsInSpan5 = countSpan5;
        }

        // Also check wheel straight span (A-2-3-4-5 where A=1)
        const wheelRanks = uniqueRankValues.map(v => v === 14 ? 1 : v);
        for (let base = 1; base <= 2; base++) {
            const countWheel4 = wheelRanks.filter(v => v >= base && v <= base + 3).length;
            if (countWheel4 > maxCardsInSpan4) maxCardsInSpan4 = countWheel4;
        }

        if (maxCardsInSpan4 >= 3 || maxCardsInSpan5 >= 4) {
            connectedness = "highly_connected";
        } else if (maxCardsInSpan5 >= 3) {
            connectedness = "connected";
        } else {
            connectedness = "disconnected";
        }
    }

    // Build human-readable summary
    const textureParts: string[] = [];
    if (four_flush) textureParts.push("4-Flush");
    else if (monotone) textureParts.push("Monotone");
    else if (two_tone) textureParts.push("Two-Tone");
    else if (rainbow) textureParts.push("Rainbow");

    if (trips_or_quads) textureParts.push("Trips/Quads Board");
    else if (paired) textureParts.push("Paired");

    if (connectedness === "highly_connected") textureParts.push("Highly Connected");
    else if (connectedness === "connected") textureParts.push("Connected");
    else textureParts.push("Dry/Disconnected");

    const texture_summary = `${textureParts.join(", ")} (${highCardName}-high: ${cards.map(c => c.raw).join(" ")})`;

    return {
        paired,
        trips_or_quads,
        monotone,
        two_tone,
        rainbow,
        four_flush,
        connectedness,
        high_card: highCardName,
        texture_summary
    };
}
