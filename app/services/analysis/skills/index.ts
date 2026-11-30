import { SituationNode } from "../classifier.ts";
import { SkillCard } from "./types.ts";
import { getPreflopSkills } from "./preflop-skills.ts";
import { getFlopSkills } from "./flop-skills.ts";
import { getTurnSkills } from "./turn-skills.ts";
import { getRiverSkills } from "./river-skills.ts";

export * from "./types.ts";

/**
 * Retrieves the top 2-3 most relevant skill cards based on the classified situation node.
 * This directly implements the PokerSkill targeted retrieval architecture.
 */
export function retrieveRelevantSkills(node: SituationNode): SkillCard[] {
    let pool: SkillCard[] = [];

    switch (node.street) {
        case "preflop":
            pool = getPreflopSkills(node);
            break;
        case "flop":
            pool = getFlopSkills(node);
            break;
        case "turn":
            pool = getTurnSkills(node);
            break;
        case "river":
            pool = getRiverSkills(node);
            break;
        default:
            pool = getFlopSkills(node);
            break;
    }

    // Sort by priority descending, limit to top 3 skill cards to avoid prompt bloat
    return pool.sort((a, b) => b.priority - a.priority).slice(0, 3);
}
