import { SkillCard } from "./types.ts";
import { SituationNode } from "../classifier.ts";

export function getPreflopSkills(node: SituationNode): SkillCard[] {
    const cards: SkillCard[] = [];

    if (node.pot_type === "unopened") {
        cards.push({
            skill_id: "preflop_unopened_open",
            title: "Preflop Unopened Pot - Position Open Sizing",
            description: "Opening standards when no player has entered the pot.",
            heuristics: [
                "Never open-limp (calling 1 BB). Either open-raise or fold to preserve fold equity and initiative.",
                "In late position (BTN/CO), steal aggressively with Tier 1-3 hands plus suited connectors.",
                "In early position (UTG/HJ), tighten ranges strictly to Tier 1 and top Tier 2 hands."
            ],
            gto_sizing_advice: "Standard open size is 2.2 BB to 2.5 BB from late position; 2.5 BB to 3.0 BB from early position.",
            exploitative_advice: "If blinds are tight/nits, expand open-raising frequency to 50%+ on the BTN.",
            priority: 10
        });
    } else if (node.pot_type === "single_raised") {
        cards.push({
            skill_id: "preflop_facing_open",
            title: "Facing Single Open Raise - 3-Bet vs Flat",
            description: "Decision framework when facing an open raise preflop.",
            heuristics: [
                "3-bet polarized or linear depending on position: 3-bet premium value (AA-JJ, AK) and suited wheel bluffs (A5s-A2s).",
                "Do not flat call out of position with easily dominated broadways (e.g. KJo, QJo). 3-bet or fold.",
                "Defend BB wider due to favorable pot odds, especially against small late-position opens."
            ],
            gto_sizing_advice: "3-bet size: 3x the open when In Position (e.g. 2.5 BB -> 7.5 BB); 3.5x to 4x when Out of Position (e.g. 2.5 BB -> 9-10 BB).",
            exploitative_advice: "Against loose calling stations, eliminate 3-bet bluffs and 3-bet pure value larger (4x-4.5x).",
            priority: 10
        });
    } else if (node.pot_type === "three_bet" || node.pot_type === "four_bet_plus") {
        cards.push({
            skill_id: "preflop_3bet_pot",
            title: "Preflop 3-Bet+ Pot Commitment",
            description: "High SPR commitment in 3-bet and 4-bet pots.",
            heuristics: [
                "SPR drops dramatically in 3-bet pots (often SPR 3.5 - 5.0). Top pair top kicker is frequently all-in value postflop.",
                "Facing a 4-bet, continue only with Tier 1 hands (QQ+, AK) or fold; avoid set-mining without deep implied odds (SPR > 10).",
                "4-bet sizes should be small and geometric: 2.2x to 2.5x the 3-bet."
            ],
            gto_sizing_advice: "4-bet sizing: 2.2x to 2.4x the 3-bet. 5-bet is virtually always an all-in jam.",
            exploitative_advice: "Re-raise all-in directly if effective stacks are under 25 BB.",
            priority: 10
        });
    }

    return cards;
}
