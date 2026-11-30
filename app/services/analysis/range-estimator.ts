import { VillainRangeEstimate } from "./types.ts";
import { RANKS, expandRangeNotation, filterBlockedCombos } from "./card-utils.ts";
import { empirical_memory } from "./empirical-memory.ts";

export interface RangeEstimatorInput {
    player_id: string;
    player_name: string;
    position: string;
    action_type: string; // "raises", "calls", "limps", "bets", "posts", "checks"
    street: string;
    total_hands: number;
    vpip?: number;
    pfr?: number;
    blocked_cards: string[];
}

const BASE_RANGES: Record<string, string> = {
    "UTG_OPEN": "77+, AJs+, KQs, QJs, JTs, AQo+, ATs, KJs",
    "MP_OPEN": "55+, ATs+, KJs+, QJs, JTs, T9s, AJo+, KQo, 98s",
    "CO_OPEN": "22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 98s, 87s, ATo+, KTo+, QTo+, JTo",
    "BU_OPEN": "22+, A2s+, K2s+, Q6s+, J7s+, T7s+, 96s+, 85s+, 75s+, 64s+, 54s, A2o+, K8o+, Q8o+, J8o+, T8o+, 98o",
    "SB_OPEN": "22+, A2s+, K4s+, Q6s+, J7s+, T7s+, 97s+, 86s+, 76s, A5o+, K9o+, Q9o+, J9o+, T9o",
    "BB_DEFEND": "22-TT, A2s-AJs, K2s+, Q4s+, J6s+, T6s+, 95s+, 84s+, 74s+, 63s+, 53s+, 43s, A7o-AQo, K9o+, Q9o+, J9o+, T8o+, 97o+, 87o",
    "3BET": "TT+, AJs+, KQs, AKo, AQo, A5s, A4s",
    "CALL_OPEN": "22-JJ, ATs-AQs, KTs-KQs, QTs-QJs, JTs, T9s, 98s, 87s, 76s, AJo, KQo",
    "LIMP": "22-77, A2s-A9s, K9s, Q9s, J9s, T8s, 98s, 87s, 76s, 65s, A2o-ATo, KTo-KJo, QTo-QJo, JTo",
    "DEFAULT_WIDE": "22+, A2s+, K5s+, Q7s+, J8s+, T8s+, 97s+, 86s+, 75s+, 65s, 54s, A7o+, K9o+, Q9o+, J9o+, T9o"
};

/**
 * Estimates opponent range based on position, preflop action, and HUD stats (VPIP/PFR).
 */
export function estimateVillainRange(input: RangeEstimatorInput): VillainRangeEstimate {
    const {
        player_id,
        player_name,
        position,
        action_type,
        street,
        total_hands,
        vpip,
        pfr,
        blocked_cards
    } = input;

    // Check 2026 Empirical Memory for live sample counts if not provided directly
    const empData = player_name ? empirical_memory.getEmpiricalDataSync(player_name) : null;
    const effectiveTotalHands = (empData && empData.total_hands > total_hands) ? empData.total_hands : total_hands;
    const resolvedVpip = (vpip !== undefined) ? vpip : (empData && empData.vpip.opportunities > 0 ? empData.vpip.percentage : undefined);
    const resolvedPfr = (pfr !== undefined) ? pfr : (empData && empData.pfr.opportunities > 0 ? empData.pfr.percentage : undefined);

    // 1. Determine Archetype
    let archetype = "Standard / Balanced";
    const hasEnoughData = effectiveTotalHands >= 8;
    const rawVpip = resolvedVpip ?? 25;
    const vpipPct = rawVpip > 1.0 ? rawVpip : rawVpip * 100;
    const rawPfr = resolvedPfr ?? 18;
    const pfrPct = rawPfr > 1.0 ? rawPfr : rawPfr * 100;

    if (hasEnoughData) {
        if (vpipPct >= 38) {
            archetype = pfrPct >= 22 ? "Loose-Aggressive (LAG)" : "Loose-Passive (Calling Station)";
        } else if (vpipPct <= 18) {
            archetype = pfrPct >= 12 ? "Tight-Aggressive (TAG)" : "Tight-Passive (Nit)";
        } else {
            archetype = pfrPct >= 16 ? "Tight-Aggressive (TAG)" : "Standard";
        }
    }

    // 2. Select Baseline Range
    let rangeKey = "CALL_OPEN";
    const posUpper = (position || "").toUpperCase();

    if (action_type === "raises" || action_type === "bets") {
        if (street && street.toLowerCase() !== "preflop") {
            // Postflop bet: polarized/strong value + draws
            rangeKey = archetype.includes("Loose") ? "DEFAULT_WIDE" : "CALL_OPEN";
        } else {
            // Preflop raise
            if (posUpper.includes("UTG")) rangeKey = "UTG_OPEN";
            else if (posUpper.includes("MP") || posUpper.includes("HJ")) rangeKey = "MP_OPEN";
            else if (posUpper.includes("CO")) rangeKey = "CO_OPEN";
            else if (posUpper.includes("BU")) rangeKey = "BU_OPEN";
            else if (posUpper.includes("SB")) rangeKey = "SB_OPEN";
            else rangeKey = "3BET";
        }
    } else if (action_type === "calls") {
        rangeKey = posUpper.includes("BB") ? "BB_DEFEND" : "CALL_OPEN";
    } else if (action_type === "posts" || action_type === "limps") {
        rangeKey = "LIMP";
    }

    let rangeString = BASE_RANGES[rangeKey] || BASE_RANGES["CALL_OPEN"];

    // Adjust for loose player
    if (hasEnoughData && vpipPct > 40 && !rangeString.includes("DEFAULT_WIDE")) {
        rangeString += ", A2o-A6o, K2o-K6o, 54s, 43s";
    }

    // 3. Expand Range to Combos and remove blocked cards
    const rawCombos = expandRangeString(rangeString);
    const unblockedCombos = filterBlockedCombos(rawCombos, blocked_cards);

    // Confidence: 0.0 for 0 hands, up to 1.0 for >= 30 hands
    const confidence = Math.min(1.0, Math.round((total_hands / 30) * 100) / 100);

    return {
        player_id,
        player_name,
        position: position || "Unknown",
        action_type,
        range_string: rangeString,
        unblocked_combos_count: unblockedCombos.length,
        confidence,
        archetype,
        vpip: vpip !== undefined ? Math.round(vpip * 100) / 100 : undefined,
        pfr: pfr !== undefined ? Math.round(pfr * 100) / 100 : undefined,
        total_hands
    };
}

/**
 * Expands a full range string (e.g. "TT+, AJs+, KQs, AKo") into an array of 2-card combos.
 */
export function expandRangeString(rangeStr: string): string[][] {
    const tokens = rangeStr.split(",").map(t => t.trim()).filter(t => t.length > 0);
    const allCombos: string[][] = [];

    for (const token of tokens) {
        const expandedItems = parseRangeToken(token);
        for (const item of expandedItems) {
            allCombos.push(...expandRangeNotation(item));
        }
    }

    return allCombos;
}

/**
 * Parses individual range tokens like "TT+", "22-77", "AJs+", "A2s-A9s", "AKo", etc.
 */
function parseRangeToken(token: string): string[] {
    const t = token.trim();
    if (!t) return [];

    // Pocket pair plus: e.g. "TT+" -> TT, JJ, QQ, KK, AA
    if (t.length === 3 && t.endsWith("+") && t[0] === t[1]) {
        const startRank = t[0];
        const startIdx = RANKS.indexOf(startRank as any);
        if (startIdx !== -1) {
            const result: string[] = [];
            for (let i = startIdx; i < RANKS.length; i++) {
                result.push(`${RANKS[i]}${RANKS[i]}`);
            }
            return result;
        }
    }

    // Pocket pair range: e.g. "22-77"
    if (t.includes("-") && t.length === 5 && t[0] === t[1] && t[3] === t[4]) {
        const startRank = t[0];
        const endRank = t[3];
        const startIdx = RANKS.indexOf(startRank as any);
        const endIdx = RANKS.indexOf(endRank as any);
        if (startIdx !== -1 && endIdx !== -1) {
            const minIdx = Math.min(startIdx, endIdx);
            const maxIdx = Math.max(startIdx, endIdx);
            const result: string[] = [];
            for (let i = minIdx; i <= maxIdx; i++) {
                result.push(`${RANKS[i]}${RANKS[i]}`);
            }
            return result;
        }
    }

    // Suited/Offsuit plus: e.g. "AJs+" -> AJs, AQs, AKs
    if (t.length === 4 && t.endsWith("+")) {
        const highRank = t[0];
        const lowRank = t[1];
        const type = t[2]; // 's' or 'o'
        const highIdx = RANKS.indexOf(highRank as any);
        const lowIdx = RANKS.indexOf(lowRank as any);
        if (highIdx !== -1 && lowIdx !== -1 && highIdx > lowIdx) {
            const result: string[] = [];
            for (let i = lowIdx; i < highIdx; i++) {
                result.push(`${highRank}${RANKS[i]}${type}`);
            }
            return result;
        }
    }

    // Suited/Offsuit range: e.g. "A2s-A9s" or "K9o-KJo"
    if (t.includes("-") && t.length === 7) {
        const parts = t.split("-");
        const p1 = parts[0];
        const p2 = parts[1];
        if (p1[0] === p2[0] && p1[2] === p2[2]) {
            const highRank = p1[0];
            const type = p1[2];
            const low1Idx = RANKS.indexOf(p1[1] as any);
            const low2Idx = RANKS.indexOf(p2[1] as any);
            if (low1Idx !== -1 && low2Idx !== -1) {
                const minIdx = Math.min(low1Idx, low2Idx);
                const maxIdx = Math.max(low1Idx, low2Idx);
                const result: string[] = [];
                for (let i = minIdx; i <= maxIdx; i++) {
                    result.push(`${highRank}${RANKS[i]}${type}`);
                }
                return result;
            }
        }
    }

    // Exact single hand (e.g. "AA", "AKs", "AKo")
    return [t];
}
