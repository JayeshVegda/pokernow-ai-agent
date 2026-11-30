import { Game } from "../../models/game.ts";
import { Table } from "../../models/table.ts";
import { DecisionContext, StreetAction } from "./types.ts";
import { parseCards } from "./card-utils.ts";
import { calculatePotMath } from "./pot-math.ts";
import { evaluateBoardTexture } from "./texture-evaluator.ts";
import { evaluateHand } from "./hand-evaluator.ts";
import { estimateVillainRange } from "./range-estimator.ts";
import { calculateEquity } from "./equity-calculator.ts";

export class PokerAnalysisEngine {
    /**
     * Executes deterministic poker analysis and Monte Carlo equity calculation
     * using existing Game/Table/Player models in <30ms.
     */
    public analyze(game: Game): DecisionContext {
        const table = game.getTable();
        const hero = game.getHero();
        if (!hero) {
            throw new Error("Hero player is not defined in Game.");
        }

        const hero_id = hero.getPlayerId();
        const hero_name = table.getNameFromId(hero_id) || "Hero";
        const hero_position = table.getPlayerPositionFromId(hero_id) || "Unknown";
        const hero_stack_bb = hero.getStackSize();
        const hero_cards_raw = hero.getHand() || [];
        const hero_cards = parseCards(hero_cards_raw).map(c => c.raw);

        const current_street = (table.getStreet() || "preflop").toLowerCase();
        const runout_raw = table.getRunout() || "";
        const board_cards = parseCards(runout_raw).map(c => c.raw);

        const pot_bb = table.getPot() || 0;
        const players_in_pot = table.getPlayersInPot();
        const total_players = table.getNumPlayers();

        // 1. Gather active opponents & stacks
        const player_positions = table.getPlayerPositions();
        const player_stacks = table.getPlayerInitialStacks();
        const active_opponents: Array<{
            id: string;
            name: string;
            position: string;
            stack_bb: number;
            vpip?: number;
            pfr?: number;
            total_hands: number;
        }> = [];

        const active_villain_stacks_bb: number[] = [];

        for (const [id, pos] of player_positions.entries()) {
            if (id === hero_id) continue;
            let pName = "Villain";
            try {
                pName = table.getNameFromId(id);
            } catch {
                pName = `Player_${id.slice(0, 4)}`;
            }

            const stack = player_stacks.get(id) ?? hero_stack_bb;
            active_villain_stacks_bb.push(stack);

            let vpip: number | undefined = undefined;
            let pfr: number | undefined = undefined;
            let total_hands = 0;

            try {
                const stats = table.getPlayerStatsFromName(pName);
                if (stats) {
                    total_hands = stats.getTotalHands();
                    vpip = stats.computeVPIPStat();
                    pfr = stats.computePFRStat();
                }
            } catch {
                // No stats in DB yet
            }

            active_opponents.push({
                id,
                name: pName,
                position: pos,
                stack_bb: stack,
                vpip,
                pfr,
                total_hands
            });
        }

        // 2. Action History
        const formatAction = (act: any, streetName: string): StreetAction => {
            const pId = act.getPlayerId();
            let pName = "Player";
            let pPos = "Unknown";
            try {
                pName = table.getNameFromId(pId);
                pPos = table.getPlayerPositionFromId(pId);
            } catch {}
            return {
                player_id: pId,
                player_name: pName,
                position: pPos,
                action: act.getAction(),
                amount_bb: act.getBetAmount(),
                street: streetName
            };
        };

        const actionsByStreet = table.getActionsByStreet ? table.getActionsByStreet() : { preflop: [], flop: [], turn: [], river: [] };
        const preflop_actions: StreetAction[] = (actionsByStreet.preflop || []).map(a => formatAction(a, "preflop"));
        const flop_actions: StreetAction[] = (actionsByStreet.flop || []).map(a => formatAction(a, "flop"));
        const turn_actions: StreetAction[] = (actionsByStreet.turn || []).map(a => formatAction(a, "turn"));
        const river_actions: StreetAction[] = (actionsByStreet.river || []).map(a => formatAction(a, "river"));

        // Gather current street actions
        const raw_player_actions = table.getPlayerActions();
        const current_street_actions: StreetAction[] = raw_player_actions.map(act => formatAction(act, current_street));

        // 3. Pot Math
        const pot_math = calculatePotMath({
            current_pot_bb: pot_bb,
            hero_id,
            hero_stack_bb,
            active_villain_stacks_bb,
            current_street,
            current_street_actions,
            big_blind_value: game.getBigBlind()
        });

        // 4. Board Texture Evaluation
        const board_texture = evaluateBoardTexture(board_cards);

        // 5. Hero Hand & Draws Evaluation
        const hand_analysis = evaluateHand(hero_cards, board_cards);

        // 6. Primary Villain & Range Estimation
        let primaryVillain = active_opponents[0];
        let villainAction = "calls";

        // Find the last aggressor on the current street or previous
        for (let i = current_street_actions.length - 1; i >= 0; i--) {
            const act = current_street_actions[i];
            if (act.player_id !== hero_id && (act.action === "bets" || act.action === "raises")) {
                const found = active_opponents.find(o => o.id === act.player_id);
                if (found) {
                    primaryVillain = found;
                    villainAction = act.action;
                    break;
                }
            }
        }

        let villain_analysis = undefined;
        let equity = undefined;

        if (primaryVillain && hero_cards.length >= 2) {
            const blockedCards = [...hero_cards, ...board_cards];
            villain_analysis = estimateVillainRange({
                player_id: primaryVillain.id,
                player_name: primaryVillain.name,
                position: primaryVillain.position,
                action_type: villainAction,
                street: current_street,
                total_hands: primaryVillain.total_hands,
                vpip: primaryVillain.vpip,
                pfr: primaryVillain.pfr,
                blocked_cards: blockedCards
            });

            // 7. Monte Carlo Range Equity Calculation
            equity = calculateEquity({
                hero_cards,
                board_cards,
                villain_range_str: villain_analysis.range_string,
                pot_bb: pot_math.current_pot_bb,
                amount_to_call_bb: pot_math.amount_to_call_bb,
                iterations: 2500
            });
        }

        return {
            game_state: {
                street: current_street,
                hero_id,
                hero_name,
                hero_position,
                hero_stack_bb,
                hero_cards,
                board_cards,
                runout_raw,
                pot_bb,
                players_in_pot,
                total_players,
                active_opponents
            },
            action_history: {
                preflop: preflop_actions.length > 0 ? preflop_actions : (current_street === "preflop" ? current_street_actions : []),
                flop: flop_actions.length > 0 ? flop_actions : (current_street === "flop" ? current_street_actions : []),
                turn: turn_actions.length > 0 ? turn_actions : (current_street === "turn" ? current_street_actions : []),
                river: river_actions.length > 0 ? river_actions : (current_street === "river" ? current_street_actions : []),
                current_street_actions
            },
            pot_math,
            board_texture,
            hand_analysis,
            villain_analysis,
            equity
        };
    }
}
