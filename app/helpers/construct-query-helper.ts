import { Game } from "../models/game.ts";
import { PokerAnalysisEngine } from "../services/analysis/index.ts";
import { DecisionContext, StreetAction } from "../services/analysis/types.ts";
import { evaluateStartingHandTier } from "../services/analysis/hand-tiers.ts";
import { classifySituation } from "../services/analysis/classifier.ts";
import { retrieveRelevantSkills } from "../services/analysis/skills/index.ts";
import { generateCandidateActions } from "../services/analysis/action-guard.ts";
import { compileSituation } from "../services/analysis/situation-compiler.ts";
import { empirical_memory } from "../services/analysis/empirical-memory.ts";
// @ts-ignore
import { rankBoard } from "phe";

const analysisEngine = new PokerAnalysisEngine();

export interface TableActionOptions {
    canCheck?: boolean;
    canCall?: boolean;
    canFold?: boolean;
    canRaise?: boolean;
    callAmount?: number;
}

/**
 * Builds an enhanced, structured poker decision prompt with all objective calculations,
 * draws, board texture, villain ranges, and Monte Carlo equity pre-computed locally.
 */
export function analyzeGame(game: Game): DecisionContext {
    return analysisEngine.analyze(game);
}

export function constructQueryWithContext(game: Game, legalOptions?: TableActionOptions): { query: string; ctx: DecisionContext } {
    const ctx = analysisEngine.analyze(game);
    const query = formatDecisionPrompt(ctx, legalOptions);
    return { query, ctx };
}

export function constructQuery(game: Game, legalOptions?: TableActionOptions): string {
    const { query } = constructQueryWithContext(game, legalOptions);
    return query;
}

/**
 * Legacy compatibility export for existing tests.
 */
export function defineRank(street: string, runout: string, hero_cards: string[]): string {
    if (!street) return "";
    const re = RegExp(/([JQKA]|10|[1-9])([shdc])/, 'g');
    const cards: string[] = [];
    const matches = [...runout.matchAll(re)];
    matches.forEach((element) => {
        cards.push(element[1] + element[2]);
    });
    const all = hero_cards.concat(cards).map(c => c.length === 3 ? 'T' + c[2] : c);
    const rank_num = rankBoard(all.join(" "));
    const names = [
        "STRAIGHT_FLUSH", "FOUR_OF_A_KIND", "FULL_HOUSE", "FLUSH",
        "STRAIGHT", "THREE_OF_A_KIND", "TWO_PAIR", "ONE_PAIR", "HIGH_CARD"
    ];
    return `The combination of the community cards and hand is: ${names[rank_num] || "HIGH_CARD"}`;
}

export function formatDecisionPrompt(ctx: DecisionContext, legalOptions?: TableActionOptions): string {
    const { game_state, action_history, pot_math, board_texture, hand_analysis, villain_analysis, equity } = ctx;

    const sections: string[] = [];

    // Header & Situation
    sections.push("# POKER SITUATION & STRATEGY REQUEST");
    sections.push(
        `You are an elite No Limit Hold'em solver and high-stakes poker advisor.\n` +
        `Help Hero decide the mathematically optimal action based on the calculated metrics below.`
    );

    // 1. Game State
    const boardStr = game_state.board_cards.length > 0 
        ? game_state.board_cards.join(" ") 
        : "None (Preflop)";
    sections.push(
        `## 1. GAME STATE\n` +
        `- Street: ${game_state.street.toUpperCase()}\n` +
        `- Hero: ${game_state.hero_name} | Position: ${game_state.hero_position} | Stack: ${game_state.hero_stack_bb} BB\n` +
        `- Hero Hole Cards: [${game_state.hero_cards.join(", ")}]\n` +
        `- Board Cards: [${boardStr}]\n` +
        `- Current Pot: ${pot_math.current_pot_bb} BB\n` +
        `- Active Players: ${game_state.players_in_pot} in hand (Table size: ${game_state.total_players})`
    );

    // Active Opponents
    if (game_state.active_opponents.length > 0) {
        const formatPct = (val?: number) => {
            if (val === undefined || isNaN(val)) return "N/A";
            const normalized = val > 1.0 ? val : val * 100;
            return `${Math.min(100, Math.round(normalized))}%`;
        };
        const oppStrs = game_state.active_opponents.map(opp => {
            const vpipStr = `VPIP=${formatPct(opp.vpip)}`;
            const pfrStr = `PFR=${formatPct(opp.pfr)}`;
            return `  * ${opp.position} (${opp.name}): ${opp.stack_bb} BB | ${vpipStr}, ${pfrStr} (Hands: ${opp.total_hands})`;
        });
        sections.push(`Active Opponents:\n${oppStrs.join("\n")}`);
    }

    // 2. Action History Across Streets
    const historyParts: string[] = [];
    const formatStreetActions = (actions: StreetAction[]) => 
        actions.map(a => `${a.position} (${a.player_name}) ${a.action}${a.amount_bb > 0 ? ` ${a.amount_bb} BB` : ""}`).join(", ");

    if (action_history.preflop.length > 0) {
        historyParts.push(`- Preflop: ${formatStreetActions(action_history.preflop)}`);
    }
    if (action_history.flop.length > 0) {
        historyParts.push(`- Flop: ${formatStreetActions(action_history.flop)}`);
    }
    if (action_history.turn.length > 0) {
        historyParts.push(`- Turn: ${formatStreetActions(action_history.turn)}`);
    }
    if (action_history.river.length > 0) {
        historyParts.push(`- River: ${formatStreetActions(action_history.river)}`);
    }

    if (historyParts.length > 0) {
        sections.push(`## 2. ACTION HISTORY\n${historyParts.join("\n")}`);
    }

    // 3. Deterministic Pot Mathematics
    let callNote = `${pot_math.amount_to_call_bb} BB`;
    if (pot_math.amount_to_call_bb === 0) {
        callNote += " (Free check available. Checking costs 0 BB. NEVER fold when checking is free!)";
    }

    let mdfStr = "";
    if (pot_math.amount_to_call_bb > 0 && pot_math.mdf_pct) {
        mdfStr = `\n- Minimum Defense Frequency (MDF): ${pot_math.mdf_pct}% (GTO threshold Hero must defend against bluffs)`;
    }

    sections.push(
        `## 3. OBJECTIVE POT & STACK MATHEMATICS (Calculated Locally)\n` +
        `- Current Pot: ${pot_math.current_pot_bb} BB\n` +
        `- Amount to Call: ${callNote}\n` +
        `- Pot Odds: ${pot_math.pot_odds_pct}%\n` +
        `- Required Equity to Call: ${pot_math.required_equity_pct}%\n` +
        `- Minimum Legal Raise: ${pot_math.min_raise_bb} BB\n` +
        `- Effective Stack: ${pot_math.effective_stack_bb} BB\n` +
        `- Stack-to-Pot Ratio (SPR): ${pot_math.spr} [${pot_math.spr_category || "Standard"}]` +
        mdfStr
    );

    // 4. Hero Hand & Draws Evaluation
    const drawDetails = hand_analysis.draws;
    const outsStr = drawDetails.outs_count > 0 
        ? `${drawDetails.outs_count} clean outs (${drawDetails.clean_outs.slice(0, 10).join(", ")}${drawDetails.clean_outs.length > 10 ? "..." : ""})`
        : "None";

    const isPreflop = game_state.street === "preflop";
    const handTier = isPreflop ? evaluateStartingHandTier(game_state.hero_cards, game_state.hero_position) : null;
    const isPreflopUnopened = isPreflop && pot_math.current_bet_bb <= 1.0;

    let heroHandSection = 
        `## 4. HERO HAND EVALUATION & DRAWS\n` +
        `- Made Hand: ${hand_analysis.description}\n` +
        `- Hand Category: ${hand_analysis.made_hand_type}\n` +
        `- Nut Status: ${hand_analysis.nut_status.toUpperCase()}\n` +
        `- Draws: ${drawDetails.draw_summary}\n` +
        `- Clean Outs: ${outsStr}`;

    if (isPreflop && handTier) {
        heroHandSection += 
            `\n- Starting Hand Tier: ${handTier.tierBadge} (${handTier.tierName})\n` +
            `- GTO Playability: ${handTier.playability}\n` +
            `- Preflop Guidance: ${handTier.preflopAdvice}`;
    }

    sections.push(heroHandSection);

    // 5. Board Texture
    if (game_state.board_cards.length > 0) {
        sections.push(
            `## 5. BOARD TEXTURE ANALYSIS\n` +
            `- Summary: ${board_texture.texture_summary}\n` +
            `- Connectedness: ${board_texture.connectedness.toUpperCase()}\n` +
            `- Suitedness: ${board_texture.four_flush ? "4-Flush" : board_texture.monotone ? "Monotone" : board_texture.two_tone ? "Two-Tone" : "Rainbow"}\n` +
            `- Pairing: ${board_texture.trips_or_quads ? "Trips/Quads" : board_texture.paired ? "Paired" : "Unpaired"}`
        );
    }

    // 6. Villain Estimated Range & Monte Carlo Equity
    if (villain_analysis && equity) {
        const evNote = equity.is_call_plus_ev ? `+${equity.ev_call_bb} BB (+EV Call)` : `${equity.ev_call_bb} BB (-EV Call)`;
        let evPreflopClarification = "";
        if (isPreflopUnopened) {
            evPreflopClarification = `\n- PREFLOP EV CLARIFICATION: Pot is unopened (facing only 1 BB blind). Calling EV (-EV against a tight range) is normal and irrelevant because standard winning play is to OPEN-RAISE for value and steal blinds, NOT fold or flat call!`;
        }

        sections.push(
            `## 6. VILLAIN ESTIMATED RANGE & MONTE CARLO EQUITY\n` +
            `- Primary Opponent: ${villain_analysis.position} (${villain_analysis.player_name})\n` +
            `- Opponent Archetype: ${villain_analysis.archetype} (Confidence: ${(villain_analysis.confidence * 100).toFixed(0)}%)\n` +
            `- Estimated Range: ${villain_analysis.range_string} (${villain_analysis.unblocked_combos_count} unblocked combos)\n` +
            `- Hero Monte Carlo Equity vs Range: ${equity.hero_equity_pct}% (vs Required: ${pot_math.required_equity_pct}%)\n` +
            `- Villain Equity: ${equity.villain_equity_pct}% | Tie: ${equity.tie_pct}%\n` +
            `- Expected Value (EV) of Calling: ${evNote} [Calculated over ${equity.simulations_count} simulations in ${equity.execution_time_ms}ms]` +
            evPreflopClarification
        );
    }

    // 6. PokerSkill 5-Layer Situation Compiler & Strategic Principles
    const situation5L = compileSituation(ctx, legalOptions);

    sections.push(
        `## 6. POKERSKILL 5-LAYER STRATEGIC CONTEXT\n` +
        `- Situation Descriptor: ${situation5L.summary_descriptor}\n` +
        `- [P1 Rules]: Street: ${situation5L.p1_rules.street.toUpperCase()} | Pot: ${situation5L.p1_rules.current_pot_bb} BB | To Call: ${situation5L.p1_rules.to_call_bb} BB | Min-Raise: ${situation5L.p1_rules.min_raise_bb} BB | Check Free: ${situation5L.p1_rules.can_check}\n` +
        `- [P3 Principles]: Range Advantage: ${situation5L.p3_principles.range_advantage} | Nut Advantage: ${situation5L.p3_principles.nut_advantage} | Board: ${situation5L.p3_principles.board_dynamic}\n` +
        `- [P4 Budget]: SPR: ${situation5L.p4_budget.spr} (${situation5L.p4_budget.spr_regime}) | MDF: ${situation5L.p4_budget.mdf_pct}% | Pot Odds: ${situation5L.p4_budget.pot_odds_pct}% | Outs: ${situation5L.p4_budget.clean_outs_count}\n` +
        (situation5L.p5_river ? `- [P5 River]: ${situation5L.p5_river.strategic_advice}\n` : "") +
        `- Sizing Directive: ${situation5L.p4_budget.cbet_sizing_strategy}`
    );

    // 7. Targeted PokerSkill Heuristics Cards (PokerSkill Architecture)
    const situationNode = classifySituation({
        game_state,
        pot_math,
        board_texture,
        hand_analysis,
        action_history
    });
    const relevantSkills = retrieveRelevantSkills(situationNode);
    if (relevantSkills.length > 0) {
        const skillText = relevantSkills.map(s =>
            `* **${s.title}** (Priority ${s.priority}):\n` +
            `  - Core Heuristics: ${s.heuristics.join(" ")}\n` +
            `  - GTO Sizing Advice: ${s.gto_sizing_advice}` +
            (s.exploitative_advice ? `\n  - Exploitative Directive: ${s.exploitative_advice}` : "")
        ).join("\n\n");
        sections.push(`## 7. TARGETED POKERSKILL EXPERT HEURISTICS\n${skillText}`);
    }

    // 8. Table Session Context, Opponent Profiles & Past Showdown History
    try {
        const activeOppDataList = [];
        for (const opp of game_state.active_opponents) {
            if (!opp.name) continue;
            const empData = empirical_memory.getEmpiricalDataSync(opp.name);
            if (empData && (empData.total_hands > 0 || empData.showdowns.length > 0)) {
                activeOppDataList.push(empData);
            }
        }
        const recentShowdowns = empirical_memory.getRecentTableShowdownsSync(8);
        if (activeOppDataList.length > 0 || recentShowdowns.length > 0) {
            sections.push(`## 8. TABLE SESSION & PAST GAMES HISTORY\n${empirical_memory.formatTableSessionHistory(activeOppDataList, recentShowdowns)}`);
        }
    } catch {
        // Ignore empirical lookup failure
    }

    // 9. ToolPoker Discretized Candidate Action Space
    const candidates = generateCandidateActions(pot_math, game_state.hero_stack_bb, legalOptions);
    const candidateList = candidates.map(c => `  * [${c.id}] -> ${c.label}`).join("\n");
    sections.push(
        `## 9. TOOLPOKER CANDIDATE ACTION SPACE\n` +
        `Select your action distribution exclusively across these mathematically validated candidate options:\n` +
        `${candidateList}`
    );

    // 10. Structured Output Expectation & Tactical Directives
    const canCheck = legalOptions?.canCheck !== undefined 
        ? legalOptions.canCheck 
        : (pot_math.amount_to_call_bb === 0);

    let strategicGuidance = "";
    let actionSchemaAllowed = "";

    if (canCheck) {
        actionSchemaAllowed = '"check" | "bet" | "raise" | "all-in"';
        const isDry = board_texture.texture_summary?.toLowerCase().includes("dry") || (!board_texture.monotone && !board_texture.two_tone);
        const cbetSizing = isDry ? Math.max(1, Math.round(pot_math.current_pot_bb * 0.33)) : Math.max(2, Math.round(pot_math.current_pot_bb * 0.67));
        const cbetType = isDry ? "33% Pot (Dry board - small sizing, high frequency to deny equity)" : "66%-75% Pot (Wet board - protection & value)";

        strategicGuidance = 
            `⚠️ CRITICAL TABLE STATUS: FREE CHECK AVAILABLE (0 chips to call).\n` +
            `- LEGAL ACTIONS ON TABLE: [check, bet, raise, all-in].\n` +
            `- FORBIDDEN: DO NOT RECOMMEND "fold". Folding when checking is free is an illegal/wasteful blunder.\n` +
            `- GTO SIZING HEURISTIC: If betting/raising, standard optimal sizing is ${cbetSizing} BB (${cbetType}).\n` +
            `- RECOMMENDATION: Choose "check" to see the next card for free, or "bet"/"raise" for value/bluff.`;
    } else if (isPreflopUnopened) {
        actionSchemaAllowed = '"raise" | "call" | "fold" | "all-in"';
        const isLate = ["BTN", "CO", "HJ", "BU", "SB"].includes(game_state.hero_position.toUpperCase());
        
        if (handTier && handTier.tier <= 2) {
            strategicGuidance =
                `⚠️ TABLE STATUS: PREFLOP UNOPENED POT (Only blinds posted: 1 BB). Action folded to Hero at ${game_state.hero_position}.\n` +
                `- HAND TIER: ${handTier.tierBadge} (${handTier.tierName}) - Playability: ${handTier.playability}.\n` +
                `- GTO MANDATE: MUST RECOMMEND "raise" (2.5 to 3.0 BB). DO NOT RECOMMEND "fold" or "call"! Open-raising builds the pot with value and captures dead blind money.`;
        } else if (handTier && handTier.tier === 3) {
            if (isLate) {
                strategicGuidance =
                    `⚠️ TABLE STATUS: PREFLOP UNOPENED POT in Late Position (${game_state.hero_position}).\n` +
                    `- HAND TIER: ${handTier.tierBadge} (${handTier.tierName}). Great steal/speculative opportunity.\n` +
                    `- RECOMMENDATION: Recommend "raise" (2.2 to 2.5 BB) to steal blinds or take initiative in position. Do not fold unless facing extreme tightness.`;
            } else {
                strategicGuidance =
                    `⚠️ TABLE STATUS: PREFLOP UNOPENED POT in Early/Middle Position (${game_state.hero_position}).\n` +
                    `- HAND TIER: ${handTier.tierBadge} (${handTier.tierName}).\n` +
                    `- RECOMMENDATION: Open-raise 2.5 BB if table is passive, or fold if table is aggressive.`;
            }
        } else {
            strategicGuidance =
                `⚠️ TABLE STATUS: PREFLOP UNOPENED POT from ${game_state.hero_position}.\n` +
                `- HAND TIER: ${handTier?.tierBadge ?? "Tier 5"} (${handTier?.tierName ?? "Junk"}).\n` +
                `- RECOMMENDATION: Recommend "fold". Weak uncoordinated cards should be folded to save chips.`;
        }
    } else {
        actionSchemaAllowed = '"call" | "raise" | "fold" | "all-in"';
        strategicGuidance = 
            `⚠️ CRITICAL TABLE STATUS: FACING A BET OF ${pot_math.amount_to_call_bb} BB.\n` +
            `- LEGAL ACTIONS ON TABLE: [call, raise, fold, all-in].\n` +
            `- FORBIDDEN: CHECK IS PHYSICALLY IMPOSSIBLE AND DISABLED. DO NOT RECOMMEND "check"!\n` +
            `- RECOMMENDATION: Compare Hero equity (${equity?.hero_equity_pct ?? 0}%) against required equity (${pot_math.required_equity_pct}%).\n` +
            `  * If equity is favorable or you have strong draws: recommend "call" (${pot_math.amount_to_call_bb} BB) or "raise" (min ${pot_math.min_raise_bb} BB).\n` +
            `  * If equity is clearly insufficient: recommend "fold".`;
    }

    sections.push(
        `## 10. STRATEGIC INSTRUCTIONS & OUTPUT SCHEMA\n` +
        `${strategicGuidance}\n\n` +
        `Provide your decision in JSON format with a policy distribution and your sampled primary action:\n` +
        `{\n` +
        `  "policy": {\n` +
        `    "fold": number, // probability (0.0 to 1.0)\n` +
        `    "check": number,\n` +
        `    "call": number,\n` +
        `    "raise": [\n` +
        `      { "size_bb": number, "probability": number, "label": string }\n` +
        `    ]\n` +
        `  },\n` +
        `  "action": ${actionSchemaAllowed},\n` +
        `  "size_bb": number,\n` +
        `  "reason": "Clear 2-sentence rationale. Sentence 1: Hand strength, equity vs pot odds, and position. Sentence 2: Opponent profile and sizing/exploit logic.",\n` +
        `  "key_factors": ["factor 1", "factor 2", "factor 3"]\n` +
        `}`
    );

    return sections.join("\n\n");
}