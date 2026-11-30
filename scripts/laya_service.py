import os
import sys
import time
from typing import Dict, Any, Optional
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import uvicorn

from contextlib import asynccontextmanager

router = None

@asynccontextmanager
async def lifespan(app: FastAPI):
    global router
    try:
        from laya import Router
        hf_token = os.environ.get("HF_TOKEN") or os.environ.get("hf_token")
        print("[LayaServer] Loading Laya Decision Router into memory...")
        start = time.time()
        router = Router(token=hf_token, preload=True)
        print(f"[LayaServer] Model initialized successfully in {time.time() - start:.2f}s")
    except Exception as e:
        print(f"[LayaServer] Warning: Failed to load Laya weights ({e}). Running in fallback mode.")
        router = None
    yield

app = FastAPI(title="Laya / Jev System 1 Decision Server", version="1.0.0", lifespan=lifespan)

class DecisionRequest(BaseModel):
    state: Dict[str, Any]
    questions: Dict[str, Any]

@app.get("/health")
def health():
    return {"status": "ok", "model_loaded": router is not None}

@app.post("/v1/systemone")
def predict_decision(req: DecisionRequest):
    global router
    start = time.time()
    
    if router is not None:
        try:
            # Single forward pass through Laya Decision Router
            res = router.predict(req.state, req.questions)
            elapsed_ms = (time.time() - start) * 1000
            
            # Format to Jev / Laya standard specification (support 0.3.20 answers dict)
            answers = res.get("answers", res) if isinstance(res, dict) else {}
            choices = {}
            for q_name, q_val in req.questions.items():
                if q_val.get("type") == "choice":
                    ans = answers.get(q_name, {})
                    probs = ans.get("probabilities", ans.get("distribution", {}))
                    conf = ans.get("answer_confidence", ans.get("confidence", 0.85))
                    choice_val = ans.get("choice", ans.get("selected"))
                    
                    # If choice not explicitly provided but probabilities exist, pick max
                    if not choice_val and probs:
                        choice_val = max(probs.items(), key=lambda kv: kv[1])[0]
                        
                    choices[q_name] = {
                        "choice": choice_val,
                        "confidence": conf,
                        "distribution": probs
                    }
            
            return {
                "choices": choices,
                "escalate": res.get("escalate", False),
                "latency_ms": elapsed_ms
            }
        except Exception as e:
            print(f"[LayaServer] Inference error: {e}, falling back to heuristic")
    
    # Fast fallback if model isn't preloaded
    state = req.state
    can_check = state.get("can_check", True)
    equity = state.get("hero_equity_pct", 50)
    pot_odds = state.get("pot_odds_pct", 30)
    
    q = req.questions.get("action_choice", {})
    criteria = q.get("criteria", {})
    available = list(criteria.keys()) if criteria else ["check"]
    
    dist = {}
    if can_check:
        if equity >= 75 and "bet_33" in available:
            top = "bet_33"
            dist["bet_33"] = 0.65
            dist["check"] = 0.35
        else:
            top = "check"
            dist["check"] = 0.85
            if "bet_33" in available:
                dist["bet_33"] = 0.15
    else:
        if equity >= pot_odds:
            top = "call" if "call" in available else "fold"
            dist["call"] = 0.75
            dist["fold"] = 0.25
        else:
            top = "fold"
            dist["fold"] = 0.95
            if "call" in available:
                dist["call"] = 0.05
                
    for a in available:
        if a not in dist:
            dist[a] = 0.0

    return {
        "choices": {
            "action_choice": {
                "choice": top,
                "confidence": 0.88,
                "distribution": dist
            }
        },
        "escalate": False,
        "latency_ms": (time.time() - start) * 1000
    }

if __name__ == "__main__":
    port = int(os.environ.get("LAYA_PORT", 8000))
    host = os.environ.get("LAYA_HOST", "127.0.0.1")
    print(f"Starting Laya System 1 Decision Server on http://{host}:{port}")
    uvicorn.run(app, host=host, port=port, log_level="info")
