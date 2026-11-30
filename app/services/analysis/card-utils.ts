import { Card } from "./types.ts";

export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"] as const;
export const SUITS = ["s", "h", "d", "c"] as const;

export const RANK_VALUES: Record<string, number> = {
    "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9,
    "T": 10, "10": 10, "J": 11, "Q": 12, "K": 13, "A": 14
};

export const VALUE_TO_RANK: Record<number, string> = {
    2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 7: "7", 8: "8", 9: "9",
    10: "T", 11: "J", 12: "Q", 13: "K", 14: "A"
};

export const SUIT_MAP: Record<string, string> = {
    "♠": "s", "s": "s", "S": "s",
    "♥": "h", "h": "h", "H": "h",
    "♦": "d", "d": "d", "D": "d",
    "♣": "c", "c": "c", "C": "c"
};

/**
 * Normalizes any card string (e.g. "10s", "T♠", "10♥", "Ah", "kd") into a standard Card object.
 */
export function parseCard(cardStr: string): Card {
    const trimmed = cardStr.trim();
    if (!trimmed) {
        throw new Error(`Invalid empty card string`);
    }

    let rankStr = "";
    let suitChar = "";

    if (trimmed.startsWith("10")) {
        rankStr = "T";
        suitChar = trimmed.substring(2);
    } else {
        rankStr = trimmed[0].toUpperCase();
        suitChar = trimmed.substring(1);
    }

    const suit = SUIT_MAP[suitChar] || SUIT_MAP[suitChar[0]] || "s";
    const rankValue = RANK_VALUES[rankStr] || 2;
    const standardRank = VALUE_TO_RANK[rankValue] || "2";

    return {
        rank: standardRank,
        suit: suit,
        raw: `${standardRank}${suit}`,
        rankValue: rankValue
    };
}

/**
 * Parses an array of card strings or comma-separated string into standard Cards.
 */
export function parseCards(cards: string[] | string): Card[] {
    if (!cards) return [];
    if (typeof cards === "string") {
        const re = /([JQKA]|10|[1-9T])([shdc♠♥♦♣])/gi;
        const matches = [...cards.matchAll(re)];
        return matches.map(m => parseCard(m[0]));
    }
    return cards.map(c => parseCard(c));
}

/**
 * Generates all 52 cards formatted as standard 2-character strings (e.g. "As", "Kh").
 */
export function getFullDeck(): string[] {
    const deck: string[] = [];
    for (const r of RANKS) {
        for (const s of SUITS) {
            deck.push(`${r}${s}`);
        }
    }
    return deck;
}

/**
 * Returns all undealt cards given a list of known cards (Hero cards + Board cards).
 */
export function getRemainingDeck(knownCards: (string | Card)[]): string[] {
    const knownSet = new Set(
        knownCards.map(c => (typeof c === "string" ? parseCard(c).raw : c.raw))
    );
    return getFullDeck().filter(c => !knownSet.has(c));
}

/**
 * Generates all specific 2-card combos for a notation like "AA", "AKs", or "AKo".
 */
export function expandRangeNotation(notation: string): string[][] {
    const item = notation.trim();
    if (item.length === 2) {
        // Pocket pair (e.g. "AA")
        const r = item[0] === "1" ? "T" : item[0].toUpperCase();
        const combos: string[][] = [];
        for (let i = 0; i < SUITS.length; i++) {
            for (let j = i + 1; j < SUITS.length; j++) {
                combos.push([`${r}${SUITS[i]}`, `${r}${SUITS[j]}`]);
            }
        }
        return combos;
    } else if (item.length === 3) {
        const r1 = item[0] === "1" ? "T" : item[0].toUpperCase();
        const r2 = item[1] === "1" ? "T" : item[1].toUpperCase();
        const type = item[2].toLowerCase();

        if (type === "s") {
            // Suited combo (4 combos)
            return SUITS.map(s => [`${r1}${s}`, `${r2}${s}`]);
        } else if (type === "o") {
            // Offsuit combo (12 combos)
            const combos: string[][] = [];
            for (const s1 of SUITS) {
                for (const s2 of SUITS) {
                    if (s1 !== s2) {
                        combos.push([`${r1}${s1}`, `${r2}${s2}`]);
                    }
                }
            }
            return combos;
        }
    }
    return [];
}

/**
 * Filters out combos that contain any blocked/known card.
 */
export function filterBlockedCombos(combos: string[][], blockedCards: string[]): string[][] {
    const blockedSet = new Set(blockedCards.map(c => parseCard(c).raw));
    return combos.filter(combo => !blockedSet.has(combo[0]) && !blockedSet.has(combo[1]));
}
