export interface RaiseOption {
    size_bb: number;
    probability: number;
    label: string;
}

export interface PolicyDistribution {
    fold: number;
    check: number;
    call: number;
    raise: RaiseOption[];
    entropy: number; // Shannon entropy: H(π) = -Σ p * ln(p)
    rationale?: string;
    key_factors?: string[];
}

export interface SampledAction {
    action_str: "fold" | "check" | "call" | "bet" | "raise" | "all-in";
    bet_size_in_BBs: number;
    sampled_probability: number;
    is_mixed: boolean;
    rationale?: string;
}

/**
 * Calculates the Shannon entropy of a probability distribution.
 * High entropy (> 0.8) indicates a complex, mixed-strategy decision node.
 * Low entropy (< 0.4) indicates a decisive, straightforward node.
 */
export function calculateEntropy(probabilities: number[]): number {
    let entropy = 0;
    for (const p of probabilities) {
        if (p > 0.001) {
            entropy -= p * Math.log(p);
        }
    }
    return Math.round(entropy * 1000) / 1000;
}

/**
 * Normalizes an array of probabilities so that their sum equals 1.0.
 */
export function normalizeProbabilities(probs: number[]): number[] {
    const sum = probs.reduce((acc, val) => acc + val, 0);
    if (sum <= 0) return probs.map(() => 1 / probs.length);
    return probs.map(p => Math.round((p / sum) * 1000) / 1000);
}

/**
 * Stochastically samples an action from a PolicyDistribution.
 * This prevents the exploitability collapse documented in PokerEval research.
 */
export function sampleActionFromPolicy(policy: PolicyDistribution, randomSeed?: number): SampledAction {
    const rand = randomSeed !== undefined ? randomSeed : Math.random();

    const foldP = Math.max(0, policy.fold || 0);
    const checkP = Math.max(0, policy.check || 0);
    const callP = Math.max(0, policy.call || 0);
    const raiseOptions = policy.raise || [];
    const raiseTotalP = raiseOptions.reduce((acc, r) => acc + Math.max(0, r.probability || 0), 0);

    const totalSum = foldP + checkP + callP + raiseTotalP;
    if (totalSum <= 0) {
        // Fallback default
        return {
            action_str: checkP >= foldP ? "check" : "fold",
            bet_size_in_BBs: 0,
            sampled_probability: 1.0,
            is_mixed: false,
            rationale: policy.rationale
        };
    }

    // Cumulative distribution sampling
    let cumulative = 0;

    // 1. Fold
    cumulative += foldP / totalSum;
    if (rand <= cumulative && foldP > 0) {
        return {
            action_str: "fold",
            bet_size_in_BBs: 0,
            sampled_probability: foldP / totalSum,
            is_mixed: policy.entropy > 0.4,
            rationale: policy.rationale
        };
    }

    // 2. Check
    cumulative += checkP / totalSum;
    if (rand <= cumulative && checkP > 0) {
        return {
            action_str: "check",
            bet_size_in_BBs: 0,
            sampled_probability: checkP / totalSum,
            is_mixed: policy.entropy > 0.4,
            rationale: policy.rationale
        };
    }

    // 3. Call
    cumulative += callP / totalSum;
    if (rand <= cumulative && callP > 0) {
        return {
            action_str: "call",
            bet_size_in_BBs: 0,
            sampled_probability: callP / totalSum,
            is_mixed: policy.entropy > 0.4,
            rationale: policy.rationale
        };
    }

    // 4. Raise / Bet options
    for (const r of raiseOptions) {
        cumulative += (r.probability || 0) / totalSum;
        if (rand <= cumulative) {
            return {
                action_str: "raise",
                bet_size_in_BBs: r.size_bb,
                sampled_probability: (r.probability || 0) / totalSum,
                is_mixed: policy.entropy > 0.4,
                rationale: policy.rationale
            };
        }
    }

    // Fallback to highest probability action
    if (raiseOptions.length > 0) {
        const bestRaise = raiseOptions.reduce((prev, curr) => curr.probability > prev.probability ? curr : prev, raiseOptions[0]);
        return {
            action_str: "raise",
            bet_size_in_BBs: bestRaise.size_bb,
            sampled_probability: bestRaise.probability,
            is_mixed: policy.entropy > 0.4,
            rationale: policy.rationale
        };
    }

    return {
        action_str: checkP >= foldP ? "check" : "fold",
        bet_size_in_BBs: 0,
        sampled_probability: 1.0,
        is_mixed: false,
        rationale: policy.rationale
    };
}
