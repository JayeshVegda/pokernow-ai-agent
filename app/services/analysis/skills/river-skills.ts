import { SkillCard } from "./types.ts";
import { SituationNode } from "../classifier.ts";

export function getRiverSkills(node: SituationNode): SkillCard[] {
    const cards: SkillCard[] = [];

    // 1. River Value Betting & Sizing (When checked to)
    if (node.facing_action === "unbet") {
        cards.push({
            skill_id: "river_value_polarization",
            title: "River Value Betting & Showdown Control",
            description: "Polarized vs thin value betting on the final street.",
            heuristics: [
                "River is strictly polarized: you are betting hands that get called by worse (value) or fold out better (bluff).",
                "Medium strength hands (One pair, weak two pair) MUST check behind; betting accomplishes nothing because worse folds and better calls.",
                "With the absolute nuts or near-nuts, size up aggressively (75% pot to overbet) against calling stations.",
                "Thin value bets (1/3 pot) are only profitable against loose stations who cannot fold second pair."
            ],
            gto_sizing_advice: "66% to 75% pot for standard value; 25% to 33% pot for thin value; 120%+ pot for polarized nut overbets.",
            exploitative_advice: "Never bluff river against recreational players who called two streets. They almost always call the third street.",
            priority: 10
        });
    }

    // 2. River Bluff Catching (Facing Bet)
    if (node.facing_action === "facing_cbet" || node.facing_action === "facing_raise" || node.facing_action === "facing_overbet") {
        cards.push({
            skill_id: "river_bluff_catcher",
            title: "River Bluff Catching & MDF Thresholds",
            description: "Deciding whether to call down with marginal made hands.",
            heuristics: [
                "Calculate Minimum Defense Frequency: MDF = Pot / (Pot + Bet). If facing 50% pot, MDF is 67%; if facing pot bet, MDF is 50%.",
                "Use Blocker Logic: Call with hands that unblock villain's missed draws (e.g. holding no hearts when flush draw missed) and block their value hands.",
                "Do not raise unless holding a monster hand; raising against a river bet turns your hand into a bluff.",
                "Facing an overbet (>100% pot), villain's range is ultra-polarized (nuts or pure air). Call only with top tier bluff catchers."
            ],
            gto_sizing_advice: "Call if hero beats realistic bluffs and pot odds justify; fold bottom half of bluff catchers facing overbets.",
            exploitative_advice: "Low-stakes and recreational players dramatically UNDER-bluff the river. Over-fold against large river bets without strong reads.",
            priority: 10
        });
    }

    // 3. Facing All-in
    if (node.facing_action === "facing_all_in") {
        cards.push({
            skill_id: "river_facing_shove",
            title: "Facing River All-In / Maximum Commitment",
            description: "Evaluating stack-off scenarios on the river.",
            heuristics: [
                "Opponent is risking their entire tournament or cash stack. Bluffs represent a very small percentage of the population range.",
                "Hero requires overwhelming equity or a clear read that opponent is over-aggressive/tilting to call.",
                "Fold one-pair and medium two-pair hands unless pot odds are absurdly cheap (>10 to 1)."
            ],
            gto_sizing_advice: "Call only with upper 15% of range or nuts.",
            exploitative_advice: "Unless villain is a verified maniac, fold bluff catchers to river shoves.",
            priority: 10
        });
    }

    return cards;
}
