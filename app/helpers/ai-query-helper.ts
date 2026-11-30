import { BotAction } from "../interfaces/ai-client-interfaces.ts";

export const playstyleToPrompt: Map<string, string> = new Map<string, string>([
    ["pro", "You are a pro poker player who plays strong ranges preflop and plays aggressively postflop."],
    ["aggressive", "You are an experienced poker player who plays aggressively like a maniac."],
    ["passive", "You are an experienced poker player who plays passively like a nit."],
    ["neutral", "You are an experienced poker player who plays strong ranges preflop, has a balanced playstyle, and calls all-ins when you have a strong hand"]
]);

export function getPromptFromPlaystyle(playstyle: string) {
    const prompt = playstyleToPrompt.get(playstyle);
    if (prompt !== undefined) {
        return prompt;
    }
    throw new Error("Invalid playstyle, could not get playstyle prompt.");
}

/**
 * Parses LLM output with support for:
 * 1. Structured JSON: { "action": "raise", "size_bb": 8, "reason": "...", "key_factors": [...] }
 * 2. Markdown fenced JSON: ```json { ... } ```
 * 3. Legacy curly brace format: {raise, 8 BB} reason text
 * 4. Free text fallback regex
 */
export function parseResponse(msg: string, legalContext?: { canCheck?: boolean; amountToCall?: number }): BotAction {
    if (!msg || typeof msg !== "string") {
        return { action_str: "", bet_size_in_BBs: 0, reason: "" };
    }

    let bot_action: BotAction;

    // 1. Try extracting and parsing JSON
    const jsonParsed = tryParseJson(msg);
    if (jsonParsed) {
        bot_action = jsonParsed;
    } else {
        // 2. Fall back to legacy {action, X BB} reason format
        const reason = extractReason(msg);
        const inner = processOutput(msg);

        if (!inner) {
            bot_action = {
                action_str: "",
                bet_size_in_BBs: 0,
                reason
            };
        } else {
            const action_matches = inner.match(/(bet|raise|call|check|fold|all.in)/i);
            let action_str = "";
            if (action_matches) {
                action_str = action_matches[0].toLowerCase();
                if (action_str.includes("in")) {
                    action_str = "all-in";
                }
            }

            const bet_size_matches = inner.match(/[+]?([0-9]+(?:[\.][0-9]*)?|\.[0-9]+)/);
            let bet_size_in_BBs = 0;
            if (bet_size_matches) {
                bet_size_in_BBs = parseFloat(bet_size_matches[0]);
            }

            bot_action = {
                action_str,
                bet_size_in_BBs,
                reason
            };
        }
    }

    // Auto-sanitize against physical table buttons:
    if (legalContext) {
        // If Check is physically disabled (facing a bet) and AI suggested check:
        if (legalContext.canCheck === false && bot_action.action_str === "check") {
            const callAmt = legalContext.amountToCall ?? 1;
            bot_action.action_str = "call";
            bot_action.bet_size_in_BBs = callAmt;
            bot_action.reason = `[Check unavailable facing ${callAmt} BB bet → auto-adjusted to Call] ` + (bot_action.reason || "");
        }
        // If Check is free and AI suggested fold:
        if (legalContext.canCheck === true && bot_action.action_str === "fold") {
            bot_action.action_str = "check";
            bot_action.bet_size_in_BBs = 0;
            bot_action.reason = `[Check is free (0 BB) → auto-adjusted to Check instead of folding] ` + (bot_action.reason || "");
        }
    }

    return bot_action;
}

function tryParseJson(msg: string): BotAction | null {
    try {
        // Strip markdown code fences if present
        let cleaned = msg.trim();
        const codeFenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (codeFenceMatch) {
            cleaned = codeFenceMatch[1].trim();
        }

        // Find outermost { and }
        const firstBrace = cleaned.indexOf("{");
        const lastBrace = cleaned.lastIndexOf("}");
        if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
            return null;
        }

        const candidateJson = cleaned.substring(firstBrace, lastBrace + 1);
        const obj = JSON.parse(candidateJson);

        const actionRaw = obj.action || obj.action_str || "";
        const actionStr = String(actionRaw).toLowerCase().replace(/_/g, "-").trim();
        const normalizedAction = actionStr.includes("in") ? "all-in" : actionStr;

        const validActions = ["bet", "raise", "call", "check", "fold", "all-in"];
        if (!validActions.includes(normalizedAction)) {
            return null; // Let fallback regex inspect it
        }

        const sizeRaw = obj.size_bb ?? obj.bet_size_in_BBs ?? obj.size ?? 0;
        const bet_size_in_BBs = typeof sizeRaw === "number" ? sizeRaw : parseFloat(String(sizeRaw)) || 0;

        let reasonStr = obj.reason ? String(obj.reason).trim() : "";
        if (Array.isArray(obj.key_factors) && obj.key_factors.length > 0) {
            reasonStr += ` [Factors: ${obj.key_factors.join(", ")}]`;
        }

        let policyObj = undefined;
        if (obj.policy && typeof obj.policy === "object") {
            policyObj = {
                fold: Number(obj.policy.fold) || 0,
                check: Number(obj.policy.check) || 0,
                call: Number(obj.policy.call) || 0,
                raise: Array.isArray(obj.policy.raise) ? obj.policy.raise.map((r: any) => ({
                    size_bb: Number(r.size_bb) || 0,
                    probability: Number(r.probability) || 0,
                    label: String(r.label || `Raise (${r.size_bb} BB)`)
                })) : [],
                entropy: 0,
                rationale: reasonStr
            };
        }

        return {
            action_str: normalizedAction,
            bet_size_in_BBs: Math.round(bet_size_in_BBs * 100) / 100,
            reason: reasonStr,
            policy: policyObj
        };
    } catch {
        return null;
    }
}

/** Extract the sentence after the closing } as the reason. */
function extractReason(msg: string): string {
    const end_index = msg.indexOf("}");
    if (end_index !== -1 && end_index < msg.length - 1) {
        return msg.substring(end_index + 1).trim();
    }
    return "";
}

function processOutput(msg: string): string {
    msg = msg.toLowerCase();
    const start_index = msg.indexOf("{");
    const end_index = msg.indexOf("}");
    if (start_index != -1 && end_index != -1) {
        return msg.substring(start_index + 1, end_index);
    }
    return msg;
}