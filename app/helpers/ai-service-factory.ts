import { AIService } from "../interfaces/ai-client-interfaces.ts";
import { GoogleAIService } from "../services/ai/googleai-service.ts";
import { OpenAIService } from "../services/ai/openai-service.ts";
import { OllamaService } from "../services/ai/ollama-service.ts";
import { OpenRouterService } from "../services/ai/openrouter-service.ts";

export class AIServiceFactory {
    private supportedModels: Map<string, string[]>;

    constructor(){
        this.supportedModels = new Map<string, string[]>([
            ["OpenAI", ["gpt-3.5-turbo", "gpt-4-turbo", "gpt-4o", "gpt-4o-mini"]],
            ["Google", ["gemini-1.5-flash", "gemini-1.0-pro", "gemini-1.5-pro"]],
            ["Ollama", ["qwen3.5:4b", "qwen2.5:latest", "qwen2.5:7b", "qwen2.5:3b", "qwen2.5:1.5b", "qwen2.5:0.5b"]],
            ["OpenRouter", [
                "nex-agi/nex-n2.5-mini:free",
                "nvidia/nemotron-3-super-120b-a12b:free",
                "cohere/north-mini-code:free",
                "qwen/qwen3.8-27b:free"
            ]]
        ]);
    }

    createAIService(provider: string, model_name: string, playstyle: string = "neutral"): AIService {
        if (provider === "Ollama") {
            return new OllamaService("", model_name, playstyle);
        }
        if (provider === "OpenRouter") {
            const key = process.env.OPENROUTER_API_KEY;
            if (!key) {
                throw new Error("Missing OPENROUTER_API_KEY in .env file.");
            }
            return new OpenRouterService(key, model_name, playstyle);
        }
        if (!(this.supportedModels.has(provider) && this.supportedModels.get(provider)!.includes(model_name))) {
            throw new Error("AI provider or model not supported, please check the list of supported models.")
        }
        switch(provider) {
            case ("OpenAI"):
                const openai_auth_key = process.env.OPENAI_API_KEY;
                if (!openai_auth_key) {
                    throw new Error(`Invalid ${provider} auth key.`);
                }
                return new OpenAIService(openai_auth_key, model_name, playstyle);
            case ("Google"):
                const googleai_auth_key = process.env.GOOGLEAI_API_KEY;
                if (!googleai_auth_key) {
                    throw new Error (`Invalid ${provider} auth key.`);
                }
                return new GoogleAIService(googleai_auth_key, model_name, playstyle);
        }
        throw new Error("Failed to create AI service.");
    }

    printSupportedModels(): void {
        console.log("Supported models:")
        for (const provider of Array.from(this.supportedModels.keys())) {
            let out = provider.concat(": ");
            out = out.concat(this.supportedModels.get(provider)!.join(", "));
            console.log(out);
        }
    }
}