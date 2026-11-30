import OpenAI from "openai";
import { ChatCompletionMessageParam } from "openai/resources/chat/completions.mjs";
import { AIMessage, AIResponse, AIService, BotAction } from "../../interfaces/ai-client-interfaces.ts";
import { getPromptFromPlaystyle, parseResponse } from "../../helpers/ai-query-helper.ts";

export class OpenRouterService extends AIService {
    private agent!: OpenAI;

    init(): void {
        const apiKey = this.getAPIKey();
        if (!apiKey) {
            throw new Error("Missing OpenRouter API key. Please check your .env file.");
        }
        this.agent = new OpenAI({
            apiKey: apiKey,
            baseURL: "https://openrouter.ai/api/v1",
            defaultHeaders: {
                "HTTP-Referer": "https://github.com/JaimeYeung/PokerNow-AI",
                "X-Title": "PokerNow AI Assistant"
            }
        });
        console.log(`[OpenRouterService] Initialized with model: ${this.getModelName()}`);
    }

    async query(input: string, prev_messages: AIMessage[]): Promise<AIResponse> {
        if (prev_messages.length > 0) {
            if (input !== prev_messages[prev_messages.length - 1].text_content) {
                prev_messages.push({ text_content: input, metadata: { role: "user" } });
            }
        } else {
            try {
                const playstyle_prompt = getPromptFromPlaystyle(this.getPlaystyle());
                prev_messages = [
                    { text_content: playstyle_prompt, metadata: { role: "system" } },
                    { text_content: input, metadata: { role: "user" } }
                ];
            } catch (err) {
                console.log("[OpenRouterService] Error getting playstyle prompt:", err);
                prev_messages = [
                    { text_content: input, metadata: { role: "user" } }
                ];
            }
        }

        const processed_messages = this.processMessages(prev_messages);
        
        let text_content = "";
        let role = "assistant";
        let reasoning_trace = "";

        const primaryModel = this.getModelName();
        const fallbackModel = "google/gemma-4-26b-a4b-it:free";

        try {
            const completion = await this.agent.chat.completions.create({
                messages: processed_messages,
                model: primaryModel,
                temperature: 0.3
            });

            const choice = completion?.choices?.[0];
            if (!choice || !choice.message) {
                throw new Error(`OpenRouter returned empty choices: ${JSON.stringify(completion)}`);
            }
            const response = choice.message;
            text_content = response.content || "";
            role = response.role || "assistant";
            reasoning_trace = (response as any).reasoning || (response as any).reasoning_content || "";
            console.log(`[OpenRouterService] Response from ${primaryModel}:`, text_content);
        } catch (err: any) {
            console.warn(`[OpenRouterService] Primary model (${primaryModel}) error (${err?.status || err?.message}). Attempting secondary cloud fallback (${fallbackModel})...`);
            try {
                const completion = await this.agent.chat.completions.create({
                    messages: processed_messages,
                    model: fallbackModel,
                    temperature: 0.3
                });
                const choice = completion?.choices?.[0];
                if (choice && choice.message) {
                    text_content = choice.message.content || "";
                    role = choice.message.role || "assistant";
                    reasoning_trace = (choice.message as any).reasoning || "";
                    console.log(`[OpenRouterService] Response from secondary cloud fallback (${fallbackModel}):`, text_content);
                } else {
                    throw new Error("Empty choice from secondary model");
                }
            } catch (err2: any) {
                console.warn(`[OpenRouterService] Secondary cloud fallback failed (${err2?.message}). Cascading to local Ollama (qwen3.5:4b)...`);
                try {
                    const ollamaRes = await fetch("http://localhost:11434/api/chat", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            model: "qwen3.5:4b",
                            messages: processed_messages,
                            stream: false,
                            think: false,
                            options: { temperature: 0.3 }
                        })
                    });
                    if (ollamaRes.ok) {
                        const data = await ollamaRes.json() as any;
                        text_content = data.message?.content || "";
                        role = data.message?.role || "assistant";
                        console.log(`[OpenRouterService Fallback -> Ollama qwen3.5:4b] Response:`, text_content);
                    } else {
                        throw err;
                    }
                } catch {
                    throw err;
                }
            }
        }

        // Clean out and capture any extra reasoning tags if present
        const thinkMatch = text_content.match(/<think>([\s\S]*?)<\/think>/i);
        if (thinkMatch && !reasoning_trace) {
            reasoning_trace = thinkMatch[1].trim();
        }
        text_content = text_content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

        let bot_action: BotAction = {
            action_str: "",
            bet_size_in_BBs: 0
        };

        if (text_content) {
            bot_action = parseResponse(text_content);
            if (reasoning_trace && (!bot_action.reason || bot_action.reason.length < 20)) {
                bot_action.reason = reasoning_trace;
            }
        }

        return {
            bot_action: bot_action,
            prev_messages: prev_messages,
            curr_message: {
                text_content: text_content,
                metadata: {
                    role: role,
                    reasoning: reasoning_trace
                }
            }
        };
    }

    processMessages(messages: AIMessage[]): ChatCompletionMessageParam[] {
        const output: ChatCompletionMessageParam[] = [];
        for (const message of messages) {
            const role = message.metadata?.role || "user";
            output.push({
                role: role === "model" ? "assistant" : role,
                content: message.text_content
            });
        }
        return output;
    }
}
