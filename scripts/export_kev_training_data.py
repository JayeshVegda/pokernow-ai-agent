#!/usr/bin/env python3
"""
export_kev_training_data.py
Exports PokerNow SQLite showdown history and synthetic poker decision scenarios
into the exact JSONL format required by Jared Palmer's Kev decision model (System 1).

Usage:
    python3 scripts/export_kev_training_data.py --out tools/kev/train.jsonl --n_synthetic 500 --validate
    uv run python -m kev.train --data train.jsonl --init_from jaredpalmer/kev-0.8b --lr 2e-5 --out runs/poker-kev
"""

import argparse
import json
import os
import random
import sqlite3
import sys
from pathlib import Path
from typing import Dict, Any, List

ACTION_CRITERIA = {
    "fold": "Surrender cards and concede the pot when equity does not justify call cost",
    "check": "Pass action at zero cost when allowed by betting rules",
    "call": "Match the current bet facing pot odds and implied odds",
    "bet_33": "Bet approximately 1/3 pot sizing for range advantage or cheap protection",
    "bet_66": "Bet approximately 2/3 pot sizing for polar value or equity denial",
    "all_in": "Wager entire remaining chip stack to maximize fold equity or get maximum value"
}

RISK_CRITERIA = ["minimal", "low", "medium", "high", "critical"]

ESCALATE_CRITERIA = {
    "false": "Standard spot well-suited for fast System 1 reflex decision",
    "true": "High complexity, deep stack, polar river bluff-catch, or multiway requiring System 2 tree search"
}

def create_kev_record(
    state_description: str,
    action_label: str,
    risk_level: int,
    escalate_label: bool,
    source: str = "poker_db"
) -> Dict[str, Any]:
    """Builds a single record strictly adhering to Kev / TypeSafe labelled request format."""
    return {
        "state": state_description,
        "questions": {
            "action_choice": {
                "type": "choice",
                "instructions": "Determine the optimal poker action given the board texture, pot size, position, hand strength, and opponent tendencies.",
                "criteria": ACTION_CRITERIA,
                "label": action_label,
                "src": f"{source}_choice"
            },
            "risk_level": {
                "type": "score",
                "instructions": "Rate the financial and strategic risk of this decision spot from 0 (minimal risk) to 4 (critical/stack-committing risk).",
                "criteria": RISK_CRITERIA,
                "label": min(max(int(risk_level), 0), 4),
                "src": f"{source}_score"
            },
            "escalate_decision": {
                "type": "noul",
                "instructions": "Should this decision spot escalate to deep System 2 Monte Carlo / tree search?",
                "criteria": ESCALATE_CRITERIA,
                "label": bool(escalate_label),
                "src": f"{source}_noul"
            }
        }
    }

def convert_db_showdowns(db_path: str) -> List[Dict[str, Any]]:
    """Converts PlayerShowdownLogs and PlayerShowdowns into Kev training records."""
    records = []
    if not os.path.exists(db_path):
        print(f"[Export] DB not found at {db_path}, skipping DB export.")
        return records

    con = sqlite3.connect(db_path)
    cur = con.cursor()

    # Query showdown logs
    rows = []
    try:
        cur.execute("SELECT player_name, hole_cards, board_cards, action_line, hand_category, won_amount FROM PlayerShowdownLogs;")
        rows = cur.fetchall()
    except Exception as e:
        print(f"[Export] Warning reading PlayerShowdownLogs: {e}")

    # Fallback to PlayerShowdowns if logs empty
    if not rows:
        try:
            cur.execute("SELECT player_name, hole_cards, board_cards, action_line, hand_category, won_amount FROM PlayerShowdowns;")
            rows = cur.fetchall()
        except Exception as e:
            print(f"[Export] Warning reading PlayerShowdowns: {e}")

    con.close()
    print(f"[Export] Found {len(rows)} showdown rows in {db_path}")

    for r in rows:
        player, hole, board, line, category, won = r
        line_lower = str(line).lower()
        
        # Infer optimal action in hindsight
        if won > 0:
            if "bet" in line_lower or "raise" in line_lower:
                action = "bet_66"
            elif "called" in line_lower:
                action = "call"
            else:
                action = "check"
            risk = 1 if "check" in action else 2
        else:
            if "called" in line_lower and ("high card" in str(category).lower() or "pair" in str(category).lower()):
                action = "fold"  # In hindsight, hero/villain lost a bad call
                risk = 3
            else:
                action = "check"
                risk = 1

        state_text = (
            f"Texas Hold'em No-Limit Game State.\n"
            f"Player: {player}\n"
            f"Hole Cards: {hole}\n"
            f"Community Board: {board}\n"
            f"Hand Category: {category}\n"
            f"Action sequence up to showdown: {line}\n"
            f"Showdown Outcome: {'Won pot' if won > 0 else 'Lost/Folded'}"
        )

        escalate = ("all_in" in line_lower or won > 100 or "critical" in line_lower)
        records.append(create_kev_record(state_text, action, risk, escalate, source="db_showdown"))

    return records

def generate_synthetic_poker_records(n: int = 500) -> List[Dict[str, Any]]:
    """
    Generates high-quality synthetic GTO and exploitative poker decision scenarios
    covering preflop, flop, turn, and river spots.
    """
    ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"]
    suits = ["s", "h", "d", "c"]
    deck = [r + s for r in ranks for s in suits]

    positions = ["UTG", "MP", "CO", "BTN", "SB", "BB"]
    records = []

    for i in range(n):
        rng = random.Random(1337 + i)
        shuffled = list(deck)
        rng.shuffle(shuffled)
        
        pos = rng.choice(positions)
        street = rng.choice(["preflop", "flop", "turn", "river"])
        pot = rng.randint(4, 250)
        stack = rng.randint(80, 500)
        spr = round(stack / pot, 2)
        
        hole = [shuffled[0], shuffled[1]]
        
        if street == "preflop":
            board = []
            call_cost = rng.choice([0, 2, 4, 12])
            is_premium = (hole[0][0] in "AKQ" and hole[1][0] in "AKQ") or (hole[0][0] == hole[1][0] and hole[0][0] in "9TJQKA")
            is_trash = (hole[0][0] in "234567" and hole[1][0] in "234567" and hole[0][0] != hole[1][0])
            
            if call_cost == 0:
                # Unopened
                if is_premium:
                    action = "bet_66" # open raise
                    risk = 1
                elif is_trash and pos in ["UTG", "MP"]:
                    action = "fold"
                    risk = 0
                else:
                    action = "check" if pos == "BB" else ("bet_33" if pos == "BTN" else "fold")
                    risk = 1
            else:
                # Facing raise
                if is_premium:
                    action = "bet_66" if rng.random() < 0.7 else "call" # 3-bet or call
                    risk = 2
                elif is_trash:
                    action = "fold"
                    risk = 1
                else:
                    action = "call" if pos in ["BTN", "BB"] and call_cost <= 4 else "fold"
                    risk = 2
            
            escalate = (call_cost >= 12 or spr < 3)
            
            state_text = (
                f"Street: PREFLOP\n"
                f"Position: {pos}\n"
                f"Hero Cards: {' '.join(hole)}\n"
                f"Pot: {pot} chips | Hero Stack: {stack} chips | SPR: {spr}\n"
                f"Current Cost to Call: {call_cost} chips\n"
                f"Opponents Active: {rng.randint(2, 6)}"
            )

        else:
            board_len = 3 if street == "flop" else (4 if street == "turn" else 5)
            board = shuffled[2:2 + board_len]
            to_call = rng.choice([0, 0, pot // 3, pot // 2, pot])
            equity_est = rng.randint(15, 95)
            
            if to_call == 0:
                if equity_est >= 75:
                    action = "bet_66" if rng.random() < 0.65 else "bet_33"
                    risk = 1
                elif equity_est >= 45:
                    action = "bet_33" if rng.random() < 0.4 else "check"
                    risk = 1
                else:
                    action = "check"
                    risk = 0
            else:
                pot_odds_pct = round((to_call / (pot + to_call)) * 100, 1)
                if equity_est >= pot_odds_pct + 15:
                    action = "call" if equity_est < 85 else ("all_in" if spr <= 2.0 else "bet_66")
                    risk = 3 if spr <= 2.0 else 2
                elif equity_est >= pot_odds_pct:
                    action = "call"
                    risk = 2
                else:
                    action = "fold"
                    risk = 1
            
            escalate = (to_call >= pot or spr <= 1.5 or (street == "river" and to_call > 0 and equity_est > 40 and equity_est < 60))

            state_text = (
                f"Street: {street.upper()}\n"
                f"Hero Position: {pos}\n"
                f"Hero Cards: {' '.join(hole)}\n"
                f"Board: {' '.join(board)}\n"
                f"Pot: {pot} chips | Hero Stack: {stack} chips | SPR: {spr}\n"
                f"Hero Calculated Equity: {equity_est}%\n"
                f"Bet Facing (To Call): {to_call} chips\n"
                f"Opponent Archetype: {rng.choice(['TAG (Tight-Aggressive)', 'LAG (Loose-Aggressive)', 'Fish / Calling Station', 'Maniac', 'Nit'])}"
            )

        records.append(create_kev_record(state_text, action, risk, escalate, source=f"synthetic_{street}"))

    return records

def main():
    parser = argparse.ArgumentParser(description="Export training records for Jared Palmer's Kev decision model.")
    parser.add_argument("--db", default="./app/pokernow-gpt.db", help="Path to SQLite database")
    parser.add_argument("--out", default="./tools/kev/train.jsonl", help="Output JSONL path")
    parser.add_argument("--n_synthetic", type=int, default=500, help="Number of synthetic spots to generate")
    parser.add_argument("--no_db", action="store_true", help="Skip SQLite DB records")
    parser.add_argument("--validate", action="store_true", help="Validate generated file with Kev's load_records")
    args = parser.parse_args()

    records = []
    if not args.no_db:
        db_records = convert_db_showdowns(args.db)
        records.extend(db_records)

    if args.n_synthetic > 0:
        syn_records = generate_synthetic_poker_records(args.n_synthetic)
        records.extend(syn_records)
        print(f"[Export] Generated {len(syn_records)} synthetic poker scenarios.")

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    with out_path.open("w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    print(f"✅ Successfully exported {len(records)} training records to: {out_path.resolve()}")

    if args.validate:
        print("[Export] Validating with Kev's load_records parser...")
        kev_tools_dir = Path(__file__).resolve().parent.parent / "tools" / "kev"
        if (kev_tools_dir / "kev" / "data.py").exists():
            sys.path.insert(0, str(kev_tools_dir))
            try:
                from kev.data import load_records
                loaded = load_records(str(out_path))
                print(f"🎉 Verification successful! Kev loaded {len(loaded)} records flawlessly.")
            except Exception as e:
                print(f"❌ Kev validation error: {e}")
                sys.exit(1)
        else:
            print("⚠️ Kev source not found at tools/kev/kev/data.py, skipping in-memory import validation.")

if __name__ == "__main__":
    main()
