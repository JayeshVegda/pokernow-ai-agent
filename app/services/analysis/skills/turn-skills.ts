import { SkillCard } from "./types.ts";
import { SituationNode } from "../classifier.ts";

export function getTurnSkills(node: SituationNode): SkillCard[] {
    const cards: SkillCard[] = [];

    // 1. Double Barreling (Turn aggression after flop c-bet)
    if (node.facing_action === "unbet") {
        cards.push({
            skill_id: "turn_barrel_decision",
            title: "Turn Double-Barreling & Card Shift",
            description: "Evaluating turn cards for continuous aggression vs checking back.",
            heuristics: [
                "Scare cards (Aces, Kings, overcards to the flop) heavily favor the preflop aggressor; continue barreling for 50% - 66% pot.",
                "Turn cards that complete obvious draws (3-flush, 4-straight) favor caller's range; check back marginal made hands.",
                "Double barrel semi-bluffs that picked up equity (e.g. gutshot that picked up a flush draw on turn).",
                "Check back second pair and weak top pair to induce river bluffs and pot-control."
            ],
            gto_sizing_advice: "Standard turn barrel size is 50% to 75% pot to build pot for river commitment.",
            exploitative_advice: "Against calling stations, stop barreling air; only barrel strong value (TPTK+, Two Pair+).",
            priority: 10
        });
    }

    // 2. Facing Turn Bet
    if (node.facing_action === "facing_cbet" || node.facing_action === "facing_raise") {
        cards.push({
            skill_id: "turn_facing_aggression",
            title: "Facing Turn Aggression - Defense Discipline",
            description: "Evaluating opponent turn barrels against pot odds and range strength.",
            heuristics: [
                "Turn bets are significantly more polarized than flop bets; opponents rarely bluff multiple streets with pure air.",
                "Calculate immediate pot odds: without implied odds, calling with drawing hands requires ~18% equity for flush draws (9 outs) and ~17% for open-enders (8 outs).",
                "Fold weak one-pair holdings with no redraws facing heavy turn sizing (>66% pot).",
                "Raise only with monster hands (Sets, Flushes) or high-equity combo draws."
            ],
            gto_sizing_advice: "Call if direct pot odds are met; fold dominated pairs without kicker or redraws.",
            exploitative_advice: "Recreational players under-bluff the turn dramatically. When an average player double-barrels, their range is value-heavy; fold marginal pairs safely.",
            priority: 10
        });
    }

    return cards;
}
