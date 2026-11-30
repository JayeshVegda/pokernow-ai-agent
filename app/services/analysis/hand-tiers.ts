import { Card } from "./types.ts";
import { parseCard } from "./card-utils.ts";

export interface HandTierInfo {
    tier: number; // 1 (Monster) to 5 (Trash)
    tierName: string;
    tierBadge: string;
    color: string;
    bg: string;
    preflopAdvice: string;
    playability: "Always Raise" | "Raise / Call" | "Positional" | "Fold Mostly" | "Instant Fold";
}

/**
 * Standard 169 starting hand classification based on GTO preflop tiers.
 * Tiers:
 * 1: Monsters (AA, KK, QQ, JJ, AKs, AKo)
 * 2: Strong Broadways & Pairs (TT-88, AQs-ATs, AQo, KQs, KJs)
 * 3: Playable / Speculative (77-55, A9s-A2s, QJs, JTs, T9s, 98s, KTs, QTs)
 * 4: Marginal / Steal Only (44-22, KJo, QJo, 87s, 76s, 65s, ATo, KTo)
 * 5: Junk / Trash (Everything else)
 */
export function evaluateStartingHandTier(holeCards: string[], position: string = ""): HandTierInfo {
    if (!holeCards || holeCards.length < 2) {
        return {
            tier: 5,
            tierName: "Unknown",
            tierBadge: "Tier ?",
            color: "#94a3b8",
            bg: "rgba(148, 163, 184, 0.15)",
            preflopAdvice: "Waiting for hole cards...",
            playability: "Instant Fold"
        };
    }

    const c1 = parseCard(holeCards[0]);
    const c2 = parseCard(holeCards[1]);

    const val1 = c1.rankValue;
    const val2 = c2.rankValue;
    const isPair = val1 === val2;
    const isSuited = c1.suit === c2.suit;

    const highVal = Math.max(val1, val2);
    const lowVal = Math.min(val1, val2);

    // Tier 1: Monster Hands
    if (
        (isPair && highVal >= 11) || // AA, KK, QQ, JJ
        (!isPair && highVal === 14 && lowVal === 13) // AKs, AKo
    ) {
        return {
            tier: 1,
            tierName: "Monster / Premium",
            tierBadge: "⭐ Tier 1: Premium",
            color: "#22c55e",
            bg: "rgba(34, 197, 94, 0.2)",
            preflopAdvice: "Premium holding! Raise 2.5-3x BB from any position. Re-raise (3-bet) if someone raised before you.",
            playability: "Always Raise"
        };
    }

    // Tier 2: Strong Broadways & Mid Pairs
    if (
        (isPair && highVal >= 8) || // TT, 99, 88
        (!isPair && isSuited && highVal === 14 && lowVal >= 10) || // AQs, AJs, ATs
        (!isPair && !isSuited && highVal === 14 && lowVal === 12) || // AQo
        (!isPair && isSuited && highVal === 13 && lowVal >= 11) // KQs, KJs
    ) {
        return {
            tier: 2,
            tierName: "Strong Hand",
            tierBadge: "✨ Tier 2: Strong",
            color: "#38bdf8",
            bg: "rgba(56, 189, 248, 0.2)",
            preflopAdvice: "Strong playable hand. Open raise in most positions. Can comfortably call 1 raise.",
            playability: "Raise / Call"
        };
    }

    // Tier 3: Speculative / Suited Connectors & Pocket Pairs
    if (
        (isPair && highVal >= 5) || // 77, 66, 55
        (!isPair && isSuited && highVal === 14) || // Any suited Ace (A2s-A9s)
        (!isPair && isSuited && highVal - lowVal === 1 && lowVal >= 7) || // QJs, JTs, T9s, 98s
        (!isPair && isSuited && highVal >= 12 && lowVal >= 10) || // KTs, QTs
        (!isPair && !isSuited && highVal === 14 && lowVal === 11) // AJo
    ) {
        const isLate = ["BTN", "CO", "HJ", "BU"].includes(position.toUpperCase());
        const posText = isLate ? "You have late position, so this is a great hand to raise and steal the blinds!" : "Best played in late position; be cautious in early position.";
        return {
            tier: 3,
            tierName: "Playable / Speculative",
            tierBadge: "🎯 Tier 3: Speculative",
            color: "#eab308",
            bg: "rgba(234, 179, 8, 0.2)",
            preflopAdvice: `High flop potential (sets/flushes/straights). ${posText}`,
            playability: "Positional"
        };
    }

    // Tier 4: Marginal / Steal Only
    if (
        isPair || // 44, 33, 22
        (!isPair && isSuited && highVal - lowVal <= 2 && lowVal >= 5) || // 86s, 75s, 65s, 54s
        (!isPair && !isSuited && highVal >= 12 && lowVal >= 10) || // KQo, KJo, QJo
        (!isPair && isSuited && highVal === 13 && lowVal >= 6) // K6s-K9s
    ) {
        const isButton = ["BTN", "BU"].includes(position.toUpperCase());
        const advice = isButton 
            ? "Playable on the Button if no one raised ahead of you. Fold if facing a raise." 
            : "Marginal hand. Easy fold from early position; only play as a cheap steal on the Button.";
        return {
            tier: 4,
            tierName: "Marginal / Steal Only",
            tierBadge: "⚠️ Tier 4: Marginal",
            color: "#fb923c",
            bg: "rgba(251, 146, 60, 0.2)",
            preflopAdvice: advice,
            playability: "Fold Mostly"
        };
    }

    // Tier 5: Junk / Trash
    return {
        tier: 5,
        tierName: "Junk / Fold",
        tierBadge: "⛔ Tier 5: Trash",
        color: "#ef4444",
        bg: "rgba(239, 68, 68, 0.18)",
        preflopAdvice: "Weak uncoordinated cards. Do not waste chips playing this hand—discipline to fold preflop is how you win at poker!",
        playability: "Instant Fold"
    };
}
