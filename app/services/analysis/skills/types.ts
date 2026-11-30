export interface SkillCard {
    skill_id: string;
    title: string;
    description: string;
    heuristics: string[];
    gto_sizing_advice: string;
    exploitative_advice: string;
    priority: number;
}
