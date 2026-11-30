# PokerNow AI Agent — Hybrid Policy Engine & Multi-Model Poker Assistant

![TypeScript](https://img.shields.io/badge/TypeScript-5.4-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)
![Ollama](https://img.shields.io/badge/Local%20AI-Ollama%20%2F%20OpenRouter%20%2F%20System--1-black)
![SQLite](https://img.shields.io/badge/Stats-SQLite%20VPIP%2FPFR-003B57?logo=sqlite&logoColor=white)

An AI-powered poker assistant and autonomous bot for [PokerNow](https://www.pokernow.club), built on top of [JaimeYeung/PokerNow-AI](https://github.com/JaimeYeung/PokerNow-AI) and heavily extended with a **Hybrid Policy Engine**, **local Ollama & OpenRouter inference**, **System-1 fast reflex decision models**, a **Multi-Bot Controller**, and a **Tri-System Benchmark Suite**.

![PokerNow AI Agent Demo](assets/demo.png)

---

## What's New in This Edition

- **Multi-Provider AI Routing**: Run locally via **Ollama**, route through **OpenRouter**, or use **OpenAI / Gemini** and **System-1 fast reflex models** (`decision-model-service.ts`).
- **Policy Engine & Hand Analysis** (`app/services/analysis/`): Deterministic/hybrid guardrails and post-flop/preflop analysis layered alongside LLM reasoning.
- **Multi-Bot Controller** (`app/controller.ts`, `app/services/controller-service.ts`): Orchestrate and monitor bot sessions programmatically.
- **Live Opponent Profiling**: Tracks VPIP, PFR, position, stack depth, and action history per player in SQLite for exploitative play.
- **Comprehensive Unit & Benchmark Suite**: Includes `policy-engine.spec.ts`, `sota-architecture.spec.ts`, `tri-system-benchmark.spec.ts`, `ollama.spec.ts`, `openrouter.spec.ts`, and `analysis.spec.ts`.

---

## Architecture

```mermaid
flowchart TD
    PN["PokerNow Table (Puppeteer)"] --> LOG["Log & Table State Parser"]
    LOG --> DB["SQLite Opponent Stats (VPIP/PFR)"]
    LOG --> ANA["Analysis & Policy Engine"]
    ANA --> ROUTE{"AI Router"}
    ROUTE --> OLL["Ollama (Local)"]
    ROUTE --> OR["OpenRouter / OpenAI / Gemini"]
    ROUTE --> SYS1["System-1 Decision Model"]
    OLL & OR & SYS1 --> ACT["Action Executor / Assistant Overlay"]
```

---

## Modes: Auto-Play vs Assistant

| | **Auto-Play Mode** | **Assistant Mode** |
|---|---|---|
| **Who clicks** | The bot | **You** |
| **AI role** | Decides and executes actions | Displays floating suggestion + reasoning |
| **Browser** | Headless | Visible (connects to Chrome debug port) |
| **Config** | `"assistant_mode": false` | `"assistant_mode": true` |

---

## Quick-Start Tutorial

### 1. Prerequisites
- **Node.js** v18+
- **Google Chrome / Chromium** (for Assistant mode / Puppeteer)
- **Ollama** (for local inference) or an **OpenRouter / OpenAI / Gemini** API key

### 2. Clone & Install
```bash
git clone https://github.com/JayeshVegda/pokernow-ai-agent.git
cd pokernow-ai-agent
npm install
```

### 3. Configure Environment & AI Provider
```bash
cp .env.example .env
# Edit .env with your API keys or OLLAMA_BASE_URL
```
Adjust model and bot settings in `app/configs/ai-config.json` and `app/configs/bot-config.json`.

### 4. Run the Bot / Controller
```bash
# Start Chrome + Bot
npm start

# Or run the Controller
npm run controller
```

### 5. Run Tests & Benchmarks
```bash
npm test
```

---

## Credits & License
- Originally forked from [JaimeYeung/PokerNow-AI](https://github.com/JaimeYeung/PokerNow-AI) (inspired by `csong2022/pokernow-gpt`).
- Licensed under the terms in [LICENSE](LICENSE).
