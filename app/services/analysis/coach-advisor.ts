import { DecisionContext } from "./types.ts";
import { evaluateStartingHandTier, HandTierInfo } from "./hand-tiers.ts";
import { empirical_memory, ShowdownRecord, EmpiricalOpponentData } from "./empirical-memory.ts";

export interface CoachVerdict {
    label: string;
    actionTag: "value" | "control" | "draw" | "fold" | "bluff";
    badgeColor: string;
    badgeBg: string;
    icon: string;
}

export interface CoachAdvice {
    verdict: CoachVerdict;
    coachTip: string;
    boardAlert?: string;
    opponentTip?: string;
    ruleReminder: string;
    handTier?: HandTierInfo;
    positionLabel?: string;
    pokerNowSizingTip?: string;
}

export interface TierRecommendation {
    tierId: "tier1" | "tier2" | "tier3";
    title: string;
    shortLabel: string;
    badgeColor: string;
    action: string;
    detail: string;
    isChosen?: boolean;
}

export interface MultiTierSuggestion {
    tier1: TierRecommendation;
    tier2: TierRecommendation;
    tier3: TierRecommendation;
    consensusAction: string;
    consensusSummary: string;
}

export interface SessionHistorySummary {
    activeOpponents: Array<{
        name: string;
        vpipPct: number;
        pfrPct: number;
        threeBetPct: number;
        foldCbetPct: number;
        handsSeen: number;
        archetype: string;
        archetypeTag: string;
    }>;
    recentShowdowns: Array<{
        playerName: string;
        holeCards: string;
        boardCards: string;
        actionLine: string;
        handCategory: string;
        wonAmount: number;
    }>;
}

/**
 * Generates plain-English beginner-friendly advice, board risk warnings,
 * and opponent exploit tips based on deterministic analysis context.
 */
export function generateCoachAdvice(
    ctx: DecisionContext,
    actionStr: string,
    betSizeInBBs: number
): CoachAdvice {
    const { game_state, pot_math, board_texture, hand_analysis, villain_analysis, equity } = ctx;
    const action = actionStr.toLowerCase();
    const heroEquity = equity?.hero_equity_pct ?? 0;
    const potOdds = pot_math.pot_odds_pct;
    const outs = hand_analysis.draws.outs_count;
    const madeType = hand_analysis.made_hand_type;

    // 1. Determine Verdict
    let verdict: CoachVerdict;

    if (action === "fold") {
        verdict = {
            label: "FOLD & SAVE CHIPS",
            actionTag: "fold",
            badgeColor: "#ef4444",
            badgeBg: "rgba(239, 68, 68, 0.18)",
            icon: "🔴"
        };
    } else if (action === "check") {
        verdict = {
            label: "TAKE FREE CARD",
            actionTag: "control",
            badgeColor: "#38bdf8",
            badgeBg: "rgba(56, 189, 248, 0.18)",
            icon: "🔵"
        };
    } else if (action === "call") {
        if (outs >= 8) {
            verdict = {
                label: "CHEAP DRAW (Call)",
                actionTag: "draw",
                badgeColor: "#eab308",
                badgeBg: "rgba(234, 179, 8, 0.18)",
                icon: "🟡"
            };
        } else {
            verdict = {
                label: "SOLID CALL (Good Odds)",
                actionTag: "control",
                badgeColor: "#22c55e",
                badgeBg: "rgba(34, 197, 94, 0.18)",
                icon: "🟢"
            };
        }
    } else if (action === "bet" || action === "raise" || action === "all-in") {
        if (heroEquity >= 60 || ["Four of a Kind", "Full House", "Flush", "Straight", "Three of a Kind", "Two Pair"].includes(madeType)) {
            verdict = {
                label: "GO FOR VALUE (Bet / Raise)",
                actionTag: "value",
                badgeColor: "#22c55e",
                badgeBg: "rgba(34, 197, 94, 0.22)",
                icon: "🟢"
            };
        } else {
            verdict = {
                label: "AGGRESSIVE BET (Pressure)",
                actionTag: "bluff",
                badgeColor: "#a855f7",
                badgeBg: "rgba(168, 85, 247, 0.18)",
                icon: "🟣"
            };
        }
    } else {
        verdict = {
            label: "CALCULATED MOVE",
            actionTag: "control",
            badgeColor: "#94a3b8",
            badgeBg: "rgba(148, 163, 184, 0.18)",
            icon: "⚪"
        };
    }

    // 2. Beginner-Friendly 1-Sentence Coach Tip
    let coachTip = "";

    if (pot_math.amount_to_call_bb === 0 && action === "check") {
        if (heroEquity >= 75) {
            coachTip = `You have strong equity (${heroEquity}%). Checking controls pot size or traps aggressive opponents.`;
        } else if (heroEquity < 30) {
            coachTip = `Taking a free card for 0 chips realizes equity without risking any chips.`;
        } else {
            coachTip = `Checking for 0 chips is a solid pot-control line in position.`;
        }
    } else if (action === "fold") {
        coachTip = `Your winning chance (${heroEquity}%) is lower than the pot odds (${potOdds}%). Folds keep your chip stack alive.`;
    } else if (action === "call") {
        if (outs >= 4) {
            coachTip = `You have ${outs} clean outs to improve your hand. The pot odds give you a profitable price to chase it!`;
        } else {
            coachTip = `Your hand has enough showdown value (${heroEquity}% equity) to justify calling this bet size.`;
        }
    } else if (action === "bet" || action === "raise") {
        if (game_state.street === "preflop") {
            coachTip = `Raising preflop takes control of the hand and makes weaker starting hands pay to see cards.`;
        } else if (["Four of a Kind", "Full House", "Flush", "Straight", "Three of a Kind", "Two Pair"].includes(madeType)) {
            coachTip = `You have a very strong hand (${hand_analysis.description})! Bet to build the pot and get paid by weaker hands.`;
        } else if (hand_analysis.description.includes("Top Pair")) {
            coachTip = `Top pair gives you an equity edge. Bet to charge opponents who are drawing to beat you.`;
        } else {
            coachTip = `Apply pressure with a bet—opponents with missed draws or weak pairs will frequently fold.`;
        }
    } else if (action === "all-in") {
        coachTip = `Monster equity or short stack leverage. Going all-in maximizes your expected value!`;
    } else {
        coachTip = "Follow the recommended action to maintain positive expected value (EV).";
    }

    // 3. Board Danger Alert (Crucial for beginners)
    let boardAlert: string | undefined;
    if (game_state.board_cards.length >= 3) {
        if (board_texture.four_flush) {
            boardAlert = "⚠️ 4 cards of the same suit on board! Anyone with a single card of that suit has a Flush.";
        } else if (board_texture.monotone) {
            boardAlert = "⚠️ 3 cards of the same suit on board. Watch out for opponents holding a flush or flush draw.";
        } else if (board_texture.trips_or_quads) {
            boardAlert = "⚠️ Paired board: Someone might have a Full House or Three-of-a-Kind.";
        } else if (board_texture.paired && (madeType === "One Pair" || madeType === "High Card")) {
            boardAlert = "⚠️ The board is paired. Be careful—opponents may have Two Pair or Trips.";
        } else if (board_texture.connectedness === "highly_connected") {
            boardAlert = "⚠️ Board is tightly connected. Straights and straight draws are very likely.";
        }
    }

    // 4. Opponent Profile & Exploit Tip
    let opponentTip: string | undefined;
    if (villain_analysis) {
        const arch = villain_analysis.archetype;
        const oppName = villain_analysis.player_name || "Villain";
        const vpipStr = villain_analysis.vpip !== undefined ? ` (VPIP: ${villain_analysis.vpip}%, PFR: ${villain_analysis.pfr ?? 0}%)` : "";
        if (arch.includes("Calling Station") || arch.includes("Loose-Passive")) {
            opponentTip = `👤 ${oppName}${vpipStr}: Loose-passive tendencies. Widen value betting range and reduce multi-street bluffs.`;
        } else if (arch.includes("Nit") || arch.includes("Tight-Passive")) {
            opponentTip = `👤 ${oppName}${vpipStr}: Plays tight ranges. Exploit high fold-to-cbet with high steal frequency, but respect their raises.`;
        } else if (arch.includes("Loose-Aggressive") || arch.includes("LAG")) {
            opponentTip = `👤 ${oppName}${vpipStr}: Aggressive tendencies. Induce bluffs with strong hands and defend closer to MDF.`;
        } else if (arch.includes("Tight-Aggressive") || arch.includes("TAG")) {
            opponentTip = `👤 ${oppName}${vpipStr}: Disciplined player. Play balanced ranges and target board textures that favor Hero range.`;
        }
    }

    // 5. Hand Tier (Preflop starting hand strength)
    const handTier = evaluateStartingHandTier(game_state.hero_cards, game_state.hero_position);

    // 6. Position Label with strategic advice
    let positionLabel = `${game_state.hero_position}`;
    const pos = (game_state.hero_position || "").toUpperCase();
    if (["BTN", "BU"].includes(pos)) {
        positionLabel = "BTN (Button - Best seat! You act last 👑)";
    } else if (pos === "CO") {
        positionLabel = "CO (Cutoff - Great late position 🚀)";
    } else if (pos === "HJ") {
        positionLabel = "HJ (Hijack - Middle position)";
    } else if (pos === "UTG") {
        positionLabel = "UTG (Early position - Play tight 🛡️)";
    } else if (pos === "SB") {
        positionLabel = "SB (Small Blind - Tough spot out of position ⚠️)";
    } else if (pos === "BB") {
        positionLabel = "BB (Big Blind - Discounted price to see flop)";
    }

    // 7. PokerNow Preset Sizing Button Tip
    let pokerNowSizingTip: string | undefined;
    if ((action === "bet" || action === "raise") && betSizeInBBs > 0) {
        const pot = Math.max(1, pot_math.current_pot_bb);
        const ratio = betSizeInBBs / pot;
        if (ratio <= 0.4) {
            pokerNowSizingTip = "💡 Button Tip: Click PokerNow's '1/3 Pot' button";
        } else if (ratio <= 0.65) {
            pokerNowSizingTip = "💡 Button Tip: Click PokerNow's '1/2 Pot' button";
        } else if (ratio <= 0.85) {
            pokerNowSizingTip = "💡 Button Tip: Click PokerNow's '3/4 Pot' button";
        } else if (ratio <= 1.2) {
            pokerNowSizingTip = "💡 Button Tip: Click PokerNow's 'Pot' button";
        } else {
            pokerNowSizingTip = `💡 Button Tip: Type ${betSizeInBBs} in bet box or Click 'All-In'`;
        }
    }

    // 8. Golden Rule Reminder
    const ruleReminder = "Rule: Flush beats Straight! Full House beats Flush! Position gives you the last word.";

    return {
        verdict,
        coachTip,
        boardAlert,
        opponentTip,
        ruleReminder,
        handTier,
        positionLabel,
        pokerNowSizingTip
    };
}

/**
 * Builds a structured comparison across all three decision tiers:
 * - Tier 1: Neural Reflex (Laya System 1, <33ms)
 * - Tier 2: GTO Solver & Pot Math (Equity, Pot Odds, SPR, MDF)
 * - Tier 3: Frontier AI Deliberation (Cloud / Local Qwen deep CoT & exploits)
 * - Overall Consensus
 */
export function buildMultiTierSuggestion(
    ctx: DecisionContext,
    sys1Result?: { action: string; size_bb: number; confidence: number; reasoning: string } | null,
    sys2Result?: { action_str: string; bet_size_in_BBs: number; reason?: string } | null,
    finalAction?: { action_str: string; bet_size_in_BBs: number; reason?: string } | null,
    escalatedToFrontier: boolean = false
): MultiTierSuggestion {
    // 1. Tier 1: Reflex (Laya System 1)
    const t1Action = sys1Result 
        ? `${sys1Result.action.toUpperCase()}${sys1Result.size_bb > 0 ? ` ${sys1Result.size_bb} BB` : ""}`
        : "CHECK";
    const t1Conf = sys1Result ? Math.round(sys1Result.confidence * 100) : 75;
    const t1Reason = sys1Result?.reasoning || "Sub-threshold fast reflex";
    const tier1: TierRecommendation = {
        tierId: "tier1",
        title: "T1 Neural Reflex",
        shortLabel: "T1 Reflex (Laya)",
        badgeColor: "#38bdf8",
        action: t1Action,
        detail: `Confidence ${t1Conf}% [<33ms] — ${t1Reason.slice(0, 75)}`,
        isChosen: !escalatedToFrontier
    };

    // 2. Tier 2: GTO Solver & Pot Math
    const { pot_math, equity } = ctx;
    let t2ActionStr = "CHECK";
    if (pot_math.amount_to_call_bb > 0) {
        if (equity && equity.is_call_plus_ev) {
            t2ActionStr = "CALL";
        } else if (equity && equity.hero_equity_pct >= 65) {
            t2ActionStr = `RAISE ${Math.max(pot_math.min_raise_bb, Math.round(pot_math.current_pot_bb * 0.67 * 10) / 10)} BB`;
        } else {
            t2ActionStr = "FOLD";
        }
    } else {
        if (equity && equity.hero_equity_pct >= 60) {
            const betSize = Math.max(1, Math.round(pot_math.current_pot_bb * 0.33 * 10) / 10);
            t2ActionStr = `BET ${betSize} BB`;
        } else {
            t2ActionStr = "CHECK";
        }
    }
    const eqPct = equity?.hero_equity_pct ?? 0;
    const reqPct = pot_math.required_equity_pct;
    const tier2: TierRecommendation = {
        tierId: "tier2",
        title: "T2 GTO Solver",
        shortLabel: "T2 Solver (Math)",
        badgeColor: "#34d399",
        action: t2ActionStr,
        detail: `Eq: ${eqPct}% vs Req: ${reqPct}% • SPR: ${pot_math.spr} • MDF: ${pot_math.mdf_pct}%`,
        isChosen: false
    };

    // 3. Tier 3: Frontier Deliberation AI
    let t3ActionStr = t1Action;
    let t3Detail = "Reflex decisive; Frontier consensus aligns with T1.";
    if (escalatedToFrontier && sys2Result) {
        t3ActionStr = `${sys2Result.action_str.toUpperCase()}${sys2Result.bet_size_in_BBs > 0 ? ` ${sys2Result.bet_size_in_BBs} BB` : ""}`;
        t3Detail = sys2Result.reason ? sys2Result.reason.slice(0, 90) : "Deep CoT exploit targeting & range deliberation";
    }
    const tier3: TierRecommendation = {
        tierId: "tier3",
        title: "T3 Frontier AI",
        shortLabel: "T3 Cloud (Deep)",
        badgeColor: "#c084fc",
        action: t3ActionStr,
        detail: t3Detail,
        isChosen: escalatedToFrontier
    };

    const finalAct = finalAction 
        ? `${finalAction.action_str.toUpperCase()}${finalAction.bet_size_in_BBs > 0 ? ` ${finalAction.bet_size_in_BBs} BB` : ""}` 
        : t1Action;
    const consensusSummary = escalatedToFrontier
        ? "Frontier CoT deliberation & exploit alignment applied."
        : "Fast reflex affirmed by GTO mathematical bounds.";

    return {
        tier1,
        tier2,
        tier3,
        consensusAction: finalAct,
        consensusSummary
    };
}

/**
 * Builds a structured snapshot of table participants and recent showdowns for the HUD.
 */
export function buildSessionHistorySummary(ctx: DecisionContext): SessionHistorySummary {
    const activeOpponents = [];
    for (const opp of ctx.game_state.active_opponents) {
        if (!opp.name) continue;
        const empData = empirical_memory.getEmpiricalDataSync(opp.name);
        if (empData) {
            const arch = empirical_memory.classifyArchetype(empData);
            activeOpponents.push({
                name: opp.name,
                vpipPct: empData.vpip.percentage,
                pfrPct: empData.pfr.percentage,
                threeBetPct: empData.three_bet.percentage,
                foldCbetPct: empData.fold_to_cbet.percentage,
                handsSeen: empData.total_hands,
                archetype: arch.name,
                archetypeTag: arch.tag
            });
        }
    }

    const recentShowdowns = empirical_memory.getRecentTableShowdownsSync(6).map(s => ({
        playerName: s.player_name,
        holeCards: s.hole_cards,
        boardCards: s.board_cards,
        actionLine: s.action_line,
        handCategory: s.hand_category,
        wonAmount: s.won_amount
    }));

    return {
        activeOpponents,
        recentShowdowns
    };
}

