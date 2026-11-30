import { Game } from "../models/game.ts";
import { PlayerAction } from "../models/player-action.ts";
import { Queue } from "./data-structures.ts";
import { convertToBBs } from "./value-conversion-utils.ts";

export enum Action {
    BET = "bets",
    CALL = "calls",
    FOLD = "folds",
    RAISE = "raises",
    POST = "posts",
    CHECK = "checks",
}

export enum Street {
    PREFLOP = "Preflop",
    FLOP = "Flop",
    TURN = "Turn",
    RIVER = "River",
}

export const suitToLetter: Map<string, string> = new Map<string, string>([
    ["♠", "s"],
    ["♥", "h"],
    ["♦", "d"],
    ["♣", "c"]
]);

export function preProcessLogs(logs: Array<Array<string>>, game: Game) {
    const table = game.getTable();
    logs = logs.reverse();
    logs.forEach((element) => {
        if (element[2] === 'posts' && element[4] === game.getSmallBlind().toString()) {
            table.setFirstSeatOrderId(element[0]);
        }
        table.updateLogsQueue(element);
    })
}

export async function postProcessLogs(logs_queue: Queue<Array<string>>, game: Game) {
    const table = game.getTable();
    while (!logs_queue.isEmpty()) {
        const log = logs_queue.dequeue();
        //process player action
        if (log != null) {
            if (!Object.values<string>(Street).includes(log[0])) {
                const player_id = log[0];
                const action = log[2];
                const bet_size = log[4];
                if (action === "folds") {
                    table.decrementPlayersInPot();
                }
                let player_action = new PlayerAction(player_id, action, convertToBBs(Number(bet_size), game.getBigBlind()));
                table.updatePlayerActions(player_action, table.getStreet() || "preflop");
            } else {
                const street = log[0];
                const runout = log[1];
                table.setStreet(street.toLowerCase());
                table.setRunout(Array.from(suitToLetter.entries()).reduce((prev, entry) => prev.replaceAll(...entry), runout));
            }
        }
    }
}

export async function postProcessLogsAfterHand(logs: Array<Array<string>>, game: Game, rawLogs?: Array<any>) {
    const table = game.getTable();
    // 0 means they didn't put in money, 1 means they put in money but didn't raise (CALL)
    // 2 means they put in money through a raise. 1 -> vpip, 2 -> vpip & pfr
    // higher numbers override lower numbers
    let action_count = 0;
    for (const log of logs) {
        if (log.length > 3) {
            const player_id = log[0];
            const action = log[2];
            let action_num = 0;
            if (action === Action.CALL) {
                action_num = 1;
                action_count += 1;
            } else if (action === Action.BET || action === Action.RAISE) {
                action_num = 2;
                action_count += 1;
            }
            if (!table.existsInIdToActionNum(player_id) || table.getActionNumFromId(player_id)! < action_num) {
                table.updateIdToActionNum(player_id, action_num);
            }
        }
    }
    if (action_count == 0) {
        const player_ids_arr = Array.from(table.getIdToActionNum().keys());
        player_ids_arr.forEach(player_id => {
            const player_stats = table.getPlayerStatsFromName(table.getNameFromId(player_id));
            player_stats.incrementWalks();
        });
    }

    // 2026 Empirical Opponent Memory & Showdowns
    if (rawLogs && Array.isArray(rawLogs)) {
        try {
            const { empirical_memory } = await import("../services/analysis/empirical-memory.ts");
            const { opponent_memory } = await import("../services/analysis/opponent-memory.ts");
            const board = table.getRunout() || "";
            for (const item of rawLogs) {
                const msg = item.msg || "";
                // e.g. "player \"Bob @ abc\" shows a [Kh, Qd]."
                // e.g. "Bob collected 45 from pot with a Flush, Ace high."
                const showMatch = msg.match(/player "([^"]+)" shows a \[([^\]]+)\]/i);
                if (showMatch) {
                    const fullName = showMatch[1].split("@")[0].trim();
                    const holeCards = showMatch[2].trim();
                    
                    // 1. Record in empirical memory (raw counts and observations)
                    await empirical_memory.recordShowdown(fullName, {
                        hole_cards: holeCards,
                        board_cards: board,
                        action_line: "showdown",
                        hand_category: "Revealed Cards",
                        won_amount: 0
                    });

                    // 2. Record in legacy qualitative opponent memory
                    await opponent_memory.recordShowdown({
                        player_name: fullName,
                        hole_cards: holeCards,
                        board_cards: board,
                        action_line: "showdown",
                        hand_category: "Revealed Cards",
                        won_amount: 0
                    });
                }
            }
        } catch (err: any) {
            // Non-critical background logging
        }
    }
}