import { SkillCard } from "./types.ts";
import { SituationNode } from "../classifier.ts";

export function getFlopSkills(node: SituationNode): SkillCard[] {
    const cards: SkillCard[] = [];

    // 1. C-betting In Position
    if (node.hero_position_context === "in_position" && node.facing_action === "unbet") {
        if (node.board_dynamic === "dry_rainbow" || node.board_dynamic === "paired") {
            cards.push({
                skill_id: "flop_cbet_ip_dry",
                title: "In-Position C-Bet on Dry/Paired Board",
                description: "High-frequency, small-sizing continuation betting with range advantage.",
                heuristics: [
                    "Hero has a massive range advantage on Ace/King-high dry or paired boards.",
                    "Bet high frequency (70% - 100% of range) with small sizing (25% - 33% pot).",
                    "Opponent misses dry boards ~67% of the time and cannot profitably defend enough hands against small sizing.",
                    "Checking back is reserved for medium showdown hands (2nd/3rd pair) that do not need protection."
                ],
                gto_sizing_advice: "Bet 25% to 33% pot (e.g. 1.5 to 2.5 BB in standard single-raised pots).",
                exploitative_advice: "Against opponents who fold > 55% to flop c-bets, c-bet 100% of two cards.",
                priority: 10
            });
        } else {
            cards.push({
                skill_id: "flop_cbet_ip_wet",
                title: "In-Position C-Bet on Wet/Dynamic Board",
                description: "Polarized, larger continuation betting on connected/two-tone boards.",
                heuristics: [
                    "Wet boards connect strongly with caller's preflop defense range (suited connectors, broadways, pocket pairs).",
                    "Polarize betting range: bet strong value (Two pair+, TPTK) and strong draws (Flush draws, OESD).",
                    "Check back weak pairs and hands without backdoor draws to control pot size.",
                    "Size up to charge draws and protect vulnerable made hands."
                ],
                gto_sizing_advice: "Bet 66% to 75% pot to deny equity and extract value from drawing hands.",
                exploitative_advice: "Against calling stations who never fold draws, size up to 80% - 100% pot with strong value.",
                priority: 10
            });
        }
    }

    // 2. Out of Position Defense / Action
    if (node.hero_position_context === "out_of_position") {
        if (node.facing_action === "unbet") {
            cards.push({
                skill_id: "flop_oop_unbet",
                title: "Out-of-Position Flop Play - Check Baseline",
                description: "Defending out of position as caller or preflop raiser.",
                heuristics: [
                    "As preflop caller out of position, check 100% of range to the preflop aggressor.",
                    "Do not donk-bet (leading into the raiser) unless the board heavily favors caller's range (e.g. low connected 6-5-4).",
                    "Prepare to check-raise strong made hands (Sets, Two Pair) and combo draws (Flush + Straight draws)."
                ],
                gto_sizing_advice: "Check to the aggressor. If check-raising, size to 3x - 4x villain's bet.",
                exploitative_advice: "If villain checks back often, prepare to lead turn on favorable cards.",
                priority: 9
            });
        } else if (node.facing_action === "facing_cbet") {
            cards.push({
                skill_id: "flop_facing_cbet_oop",
                title: "Facing Flop C-Bet Out of Position",
                description: "Defending against c-bets using Minimum Defense Frequency (MDF).",
                heuristics: [
                    "Calculate pot odds: call with hands meeting required equity or having strong implied odds (backdoor draws, pocket pairs).",
                    "Do not over-fold to 1/3 pot c-bets; defend at least 67% of range (any pair, any decent draw, overcards with backdoor flush).",
                    "Fold pure air with zero backdoors immediately."
                ],
                gto_sizing_advice: "Call if required equity <= actual equity + implied odds; Check-raise 3.5x with top value and semi-bluffs.",
                exploitative_advice: "Against passive players who only bet when they have top pair+, tighten defense and fold marginal second pairs.",
                priority: 10
            });
        }
    }

    // 3. Low SPR spots (< 3.5)
    if (node.spr_regime === "ultra_low" || node.spr_regime === "low") {
        cards.push({
            skill_id: "flop_low_spr_commitment",
            title: "Low SPR Commitment Framework",
            description: "Pot-committed strategy when effective stack is <= 3.5x pot.",
            heuristics: [
                "Top pair with good kicker (TPTK) or better is virtually always a committed stack-off.",
                "Draws with 8+ outs (Flush draws, OESD) have enough equity to shove or call an all-in.",
                "Avoid folding hands with 40%+ equity because the pot odds to stack ratio is too favorable."
            ],
            gto_sizing_advice: "Bet sizing should set up a natural turn all-in, or shove directly if pot is large.",
            exploitative_advice: "Never fold top pair against aggressive players at SPR <= 3.0.",
            priority: 8
        });
    }

    return cards;
}
