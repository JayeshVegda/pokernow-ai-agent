import { AIMessage, AIResponse, AIService, BotAction } from "../../interfaces/ai-client-interfaces.ts";
import { getPromptFromPlaystyle, parseResponse } from "../../helpers/ai-query-helper.ts";

export interface OllamaMessage {
    role: "system" | "user" | "assistant";
    content: string;
}

export class OllamaService extends AIService {
    private host: string;

    constructor(api_key: string, model: string, playstyle: string, host: string = "http://localhost:11434") {
        super(api_key, model, playstyle);
        this.host = process.env.OLLAMA_HOST || host;
    }

    init(): void {
        console.log(`[OllamaService] Connected to Ollama at ${this.host} using model ${this.getModelName()}`);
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
                console.log("[OllamaService] Could not get playstyle prompt:", err);
                prev_messages = [
                    { text_content: input, metadata: { role: "user" } }
                ];
            }
        }

        const messages = this.processMessages(prev_messages);

        const response = await fetch(`${this.host}/api/chat`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: this.getModelName(),
                messages: messages,
                stream: false,
                think: false, // Disables thinking tokens for fast in-game response
                options: {
                    temperature: 0.3
                }
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Ollama API error (${response.status}): ${errText}`);
        }

        const data = await response.json() as {
            message?: {
                content?: string;
                role?: string;
            }
        };

        let raw_content = data.message?.content || "";

        // Strip any residual <think> tags if present
        raw_content = raw_content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

        console.log("[OllamaService] Model response:", raw_content);

        let bot_action: BotAction = {
            action_str: "",
            bet_size_in_BBs: 0
        };

        if (raw_content) {
            bot_action = parseResponse(raw_content);
        }

        return {
            bot_action: bot_action,
            prev_messages: prev_messages,
            curr_message: {
                text_content: raw_content,
                metadata: {
                    role: data.message?.role || "assistant"
                }
            }
        };
    }

    processMessages(messages: AIMessage[]): OllamaMessage[] {
        const output: OllamaMessage[] = [];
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
