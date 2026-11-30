import db_service from "../db-service.ts";

export interface ShowdownRecord {
    player_name: string;
    hole_cards: string;
    board_cards: string;
    action_line: string;
    hand_category: string;
    won_amount: number;
    timestamp: string;
}

export interface EmpiricalOpponentData {
    player_name: string;
    total_hands: number;
    vpip: { opportunities: number; entered: number; percentage: number };
    pfr: { opportunities: number; raised: number; percentage: number };
    three_bet: { opportunities: number; three_bet: number; percentage: number };
    fold_to_cbet: { opportunities: number; folded: number; percentage: number };
    showdowns: Array<{
        hole_cards: string;
        board_cards: string;
        action_line: string;
        hand_category: string;
        won_amount: number;
        timestamp: string;
    }>;
}

export class EmpiricalMemoryService {
    private cache: Map<string, EmpiricalOpponentData> = new Map();
    private recentTableShowdowns: ShowdownRecord[] = [];
    private initialized: boolean = false;

    async init(): Promise<void> {
        if (this.initialized) return;
        try {
            await db_service.init();
            const db = (db_service as any).db;
            if (db) {
                await db.exec(`
                    CREATE TABLE IF NOT EXISTS PlayerEmpiricalStats (
                        name TEXT PRIMARY KEY NOT NULL,
                        total_hands INT NOT NULL DEFAULT 0,
                        vpip_opps INT NOT NULL DEFAULT 0,
                        vpip_acts INT NOT NULL DEFAULT 0,
                        pfr_opps INT NOT NULL DEFAULT 0,
                        pfr_acts INT NOT NULL DEFAULT 0,
                        three_bet_opps INT NOT NULL DEFAULT 0,
                        three_bet_acts INT NOT NULL DEFAULT 0,
                        fold_to_cbet_opps INT NOT NULL DEFAULT 0,
                        fold_to_cbet_acts INT NOT NULL DEFAULT 0,
                        last_seen TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS PlayerShowdownLogs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        player_name TEXT NOT NULL,
                        hole_cards TEXT NOT NULL,
                        board_cards TEXT NOT NULL,
                        action_line TEXT NOT NULL,
                        hand_category TEXT NOT NULL,
                        won_amount REAL NOT NULL DEFAULT 0,
                        timestamp TEXT NOT NULL
                    );
                `);

                try {
                    const rows = await db.all("SELECT * FROM PlayerShowdownLogs ORDER BY id DESC LIMIT 20");
                    if (rows && rows.length > 0) {
                        this.recentTableShowdowns = rows.map((r: any) => ({
                            player_name: r.player_name,
                            hole_cards: r.hole_cards,
                            board_cards: r.board_cards,
                            action_line: r.action_line,
                            hand_category: r.hand_category,
                            won_amount: r.won_amount,
                            timestamp: r.timestamp
                        }));
                    }
                } catch {
                    // Ignore select errors if table newly initialized
                }
            }
            this.initialized = true;
        } catch (err: any) {
            console.error("[EmpiricalMemory] Error initializing tables:", err.message);
        }
    }

    getEmpiricalDataSync(name: string): EmpiricalOpponentData | null {
        return this.cache.get(name) || null;
    }

    async getEmpiricalData(name: string): Promise<EmpiricalOpponentData> {
        if (this.cache.has(name)) {
            return this.cache.get(name)!;
        }

        try {
            await this.init();
            const db = (db_service as any).db;
            if (db) {
                const statRow = await db.get("SELECT * FROM PlayerEmpiricalStats WHERE name = ?", [name]);
                const showdownRows = await db.all("SELECT * FROM PlayerShowdownLogs WHERE player_name = ? ORDER BY id DESC LIMIT 5", [name]);

                if (statRow) {
                    const calcPct = (acts: number, opps: number) => opps > 0 ? Math.round((acts / opps) * 1000) / 10 : 0;
                    const data: EmpiricalOpponentData = {
                        player_name: name,
                        total_hands: statRow.total_hands,
                        vpip: {
                            opportunities: statRow.vpip_opps,
                            entered: statRow.vpip_acts,
                            percentage: calcPct(statRow.vpip_acts, statRow.vpip_opps)
                        },
                        pfr: {
                            opportunities: statRow.pfr_opps,
                            raised: statRow.pfr_acts,
                            percentage: calcPct(statRow.pfr_acts, statRow.pfr_opps)
                        },
                        three_bet: {
                            opportunities: statRow.three_bet_opps,
                            three_bet: statRow.three_bet_acts,
                            percentage: calcPct(statRow.three_bet_acts, statRow.three_bet_opps)
                        },
                        fold_to_cbet: {
                            opportunities: statRow.fold_to_cbet_opps,
                            folded: statRow.fold_to_cbet_acts,
                            percentage: calcPct(statRow.fold_to_cbet_acts, statRow.fold_to_cbet_opps)
                        },
                        showdowns: (showdownRows || []).map((s: any) => ({
                            hole_cards: s.hole_cards,
                            board_cards: s.board_cards,
                            action_line: s.action_line,
                            hand_category: s.hand_category,
                            won_amount: s.won_amount,
                            timestamp: s.timestamp
                        }))
                    };
                    this.cache.set(name, data);
                    return data;
                }
            }
        } catch (err: any) {
            console.warn(`[EmpiricalMemory] Error loading data for ${name}:`, err.message);
        }

        // Default empty observation set
        const defaultData: EmpiricalOpponentData = {
            player_name: name,
            total_hands: 0,
            vpip: { opportunities: 0, entered: 0, percentage: 0 },
            pfr: { opportunities: 0, raised: 0, percentage: 0 },
            three_bet: { opportunities: 0, three_bet: 0, percentage: 0 },
            fold_to_cbet: { opportunities: 0, folded: 0, percentage: 0 },
            showdowns: []
        };
        this.cache.set(name, defaultData);
        return defaultData;
    }

    async recordOpportunity(name: string, stat: "vpip" | "pfr" | "three_bet" | "fold_to_cbet", acted: boolean): Promise<void> {
        await this.init();
        const data = await this.getEmpiricalData(name);
        data.total_hands += 1;

        if (stat === "vpip") {
            data.vpip.opportunities += 1;
            if (acted) data.vpip.entered += 1;
            data.vpip.percentage = Math.round((data.vpip.entered / data.vpip.opportunities) * 1000) / 10;
        } else if (stat === "pfr") {
            data.pfr.opportunities += 1;
            if (acted) data.pfr.raised += 1;
            data.pfr.percentage = Math.round((data.pfr.raised / data.pfr.opportunities) * 1000) / 10;
        } else if (stat === "three_bet") {
            data.three_bet.opportunities += 1;
            if (acted) data.three_bet.three_bet += 1;
            data.three_bet.percentage = Math.round((data.three_bet.three_bet / data.three_bet.opportunities) * 1000) / 10;
        } else if (stat === "fold_to_cbet") {
            data.fold_to_cbet.opportunities += 1;
            if (acted) data.fold_to_cbet.folded += 1;
            data.fold_to_cbet.percentage = Math.round((data.fold_to_cbet.folded / data.fold_to_cbet.opportunities) * 1000) / 10;
        }

        this.cache.set(name, data);

        try {
            const db = (db_service as any).db;
            if (db) {
                await db.run(
                    `INSERT INTO PlayerEmpiricalStats (
                        name, total_hands, vpip_opps, vpip_acts, pfr_opps, pfr_acts,
                        three_bet_opps, three_bet_acts, fold_to_cbet_opps, fold_to_cbet_acts, last_seen
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(name) DO UPDATE SET
                        total_hands = excluded.total_hands,
                        vpip_opps = excluded.vpip_opps,
                        vpip_acts = excluded.vpip_acts,
                        pfr_opps = excluded.pfr_opps,
                        pfr_acts = excluded.pfr_acts,
                        three_bet_opps = excluded.three_bet_opps,
                        three_bet_acts = excluded.three_bet_acts,
                        fold_to_cbet_opps = excluded.fold_to_cbet_opps,
                        fold_to_cbet_acts = excluded.fold_to_cbet_acts,
                        last_seen = excluded.last_seen`,
                    [
                        name,
                        data.total_hands,
                        data.vpip.opportunities,
                        data.vpip.entered,
                        data.pfr.opportunities,
                        data.pfr.raised,
                        data.three_bet.opportunities,
                        data.three_bet.three_bet,
                        data.fold_to_cbet.opportunities,
                        data.fold_to_cbet.folded,
                        new Date().toISOString()
                    ]
                );
            }
        } catch (err: any) {
            console.error(`[EmpiricalMemory] Error saving stats for ${name}:`, err.message);
        }
    }

    async recordShowdown(name: string, showdown: {
        hole_cards: string;
        board_cards: string;
        action_line: string;
        hand_category: string;
        won_amount: number;
    }): Promise<void> {
        await this.init();
        const data = await this.getEmpiricalData(name);
        const record: ShowdownRecord = {
            player_name: name,
            ...showdown,
            timestamp: new Date().toISOString()
        };
        data.showdowns.unshift(record);
        if (data.showdowns.length > 6) data.showdowns = data.showdowns.slice(0, 6);
        this.cache.set(name, data);

        // Keep table-wide recent showdowns in ring buffer
        this.recentTableShowdowns.unshift(record);
        if (this.recentTableShowdowns.length > 20) {
            this.recentTableShowdowns = this.recentTableShowdowns.slice(0, 20);
        }

        try {
            const db = (db_service as any).db;
            if (db) {
                await db.run(
                    `INSERT INTO PlayerShowdownLogs (player_name, hole_cards, board_cards, action_line, hand_category, won_amount, timestamp)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [name, showdown.hole_cards, showdown.board_cards, showdown.action_line, showdown.hand_category, showdown.won_amount, record.timestamp]
                );
            }
        } catch (err: any) {
            console.error(`[EmpiricalMemory] Error saving showdown for ${name}:`, err.message);
        }
    }

    getRecentTableShowdownsSync(limit: number = 10): ShowdownRecord[] {
        return this.recentTableShowdowns.slice(0, limit);
    }

    async getRecentTableShowdowns(limit: number = 10): Promise<ShowdownRecord[]> {
        await this.init();
        try {
            const db = (db_service as any).db;
            if (db) {
                const rows = await db.all("SELECT * FROM PlayerShowdownLogs ORDER BY id DESC LIMIT ?", [limit]);
                if (rows && rows.length > 0) {
                    return rows.map((r: any) => ({
                        player_name: r.player_name,
                        hole_cards: r.hole_cards,
                        board_cards: r.board_cards,
                        action_line: r.action_line,
                        hand_category: r.hand_category,
                        won_amount: r.won_amount,
                        timestamp: r.timestamp
                    }));
                }
            }
        } catch {
            // fallback to in-memory
        }
        return this.getRecentTableShowdownsSync(limit);
    }

    getAllCachedOpponentsSync(): EmpiricalOpponentData[] {
        return Array.from(this.cache.values());
    }

    classifyArchetype(data: EmpiricalOpponentData): { name: string; tag: string; description: string; exploit: string } {
        if (data.total_hands < 4) {
            return {
                name: "Unclassified",
                tag: "GTO Default",
                description: `Small sample (${data.total_hands} hands).`,
                exploit: "Play balanced GTO until reliable empirical frequencies emerge."
            };
        }
        const vpip = data.vpip.percentage;
        const pfr = data.pfr.percentage;
        const threeBet = data.three_bet.percentage;
        const foldCbet = data.fold_to_cbet.percentage;

        if (vpip > 45 && pfr < 16) {
            return {
                name: "Calling Station (Fish)",
                tag: "Passive Station",
                description: `VPIP ${vpip}% / PFR ${pfr}%: Loose-passive, sees many flops, rarely folds.`,
                exploit: "Zero bluffs. Relentless value betting with top pair+. Size up value bets to 75-100% pot."
            };
        } else if (vpip > 35 && pfr > 24) {
            return {
                name: "Loose-Aggressive (LAG / Maniac)",
                tag: "Aggressive LAG",
                description: `VPIP ${vpip}% / PFR ${pfr}% (3-Bet ${threeBet}%): Highly aggressive, over-barrels.`,
                exploit: "Trap with monsters. Call down wider with bluff catchers. Let them fire into you."
            };
        } else if (vpip < 18 && pfr < 14) {
            return {
                name: "Nit / Rock",
                tag: "Tight Nit",
                description: `VPIP ${vpip}% / PFR ${pfr}%: Plays only premium pairs and high Broadway.`,
                exploit: "Steal their blinds with high frequency. Fold instantly if they show aggression or raise."
            };
        } else if (vpip >= 18 && vpip <= 28 && pfr >= 14 && pfr <= 24) {
            return {
                name: "Tight-Aggressive (TAG / Reg)",
                tag: "Solid Reg",
                description: `VPIP ${vpip}% / PFR ${pfr}%: Disciplined starting hand selection and balanced aggression.`,
                exploit: "Play sound GTO theory. Target postflop turn/river sizing and check-raise timing."
            };
        } else {
            return {
                name: "Loose-Passive",
                tag: "Passive",
                description: `VPIP ${vpip}% / PFR ${pfr}% (Fold to C-Bet ${foldCbet}%): Limps/calls often without aggression.`,
                exploit: "Isolate in position. Fire standard c-bets on dry boards."
            };
        }
    }

    formatTableSessionHistory(
        activeOpponents: EmpiricalOpponentData[],
        recentShowdowns: ShowdownRecord[]
    ): string {
        let text = "### Table Session Context & Active Opponent Tendencies:\n";
        if (activeOpponents.length === 0) {
            text += "- Opponent tendencies: Accumulating session observations (early orbit).\n";
        } else {
            for (const opp of activeOpponents) {
                const style = this.classifyArchetype(opp);
                const vpipStr = `${opp.vpip.entered}/${opp.vpip.opportunities} (${opp.vpip.percentage}%)`;
                const pfrStr = `${opp.pfr.raised}/${opp.pfr.opportunities} (${opp.pfr.percentage}%)`;
                const threeBetStr = `${opp.three_bet.three_bet}/${opp.three_bet.opportunities} (${opp.three_bet.percentage}%)`;
                const foldCbetStr = `${opp.fold_to_cbet.folded}/${opp.fold_to_cbet.opportunities} (${opp.fold_to_cbet.percentage}%)`;

                text += `  • **${opp.player_name}** (${opp.total_hands} hands seen):\n` +
                        `    Stats: VPIP: ${vpipStr} | PFR: ${pfrStr} | 3-Bet: ${threeBetStr} | Fold to C-Bet: ${foldCbetStr}\n` +
                        `    Classification: ${style.name} [${style.tag}] — ${style.description}\n` +
                        `    Recommended Exploit: ${style.exploit}\n`;
            }
        }

        text += "\n### Past Games & Showdown Logs (Revealed Hands this Session):\n";
        if (recentShowdowns.length === 0) {
            text += "  • No revealed showdown hands yet this session.\n";
        } else {
            for (const s of recentShowdowns) {
                const wonStr = s.won_amount > 0 ? ` [Won +${s.won_amount} BB]` : "";
                text += `  • [${s.player_name}] showed [${s.hole_cards}] on board [${s.board_cards}] -> Hand: ${s.hand_category}${wonStr}\n` +
                        `    Action line: ${s.action_line}\n`;
            }
        }

        return text;
    }

    formatForPrompt(data: EmpiricalOpponentData): string {
        const vpipStr = `${data.vpip.entered}/${data.vpip.opportunities} (${data.vpip.percentage}%)`;
        const pfrStr = `${data.pfr.raised}/${data.pfr.opportunities} (${data.pfr.percentage}%)`;
        const threeBetStr = `${data.three_bet.three_bet}/${data.three_bet.opportunities} (${data.three_bet.percentage}%)`;
        const foldCbetStr = `${data.fold_to_cbet.folded}/${data.fold_to_cbet.opportunities} (${data.fold_to_cbet.percentage}%)`;

        let text = `Opponent Observations: ${data.player_name} (Sample: ${data.total_hands} hands)\n` +
                   `  • Empirical Counts: VPIP: ${vpipStr} | PFR: ${pfrStr} | 3-Bet: ${threeBetStr} | Fold to C-Bet: ${foldCbetStr}`;

        if (data.showdowns.length > 0) {
            const showdownList = data.showdowns.map(s => 
                `    - Showed [${s.hole_cards}] on [${s.board_cards}] (${s.hand_category}) after line: ${s.action_line}`
            ).join("\n");
            text += `\n  • Revealed Showdown History:\n${showdownList}`;
        } else {
            text += `\n  • Revealed Showdown History: None observed yet.`;
        }

        return text;
    }
}

export const empirical_memory = new EmpiricalMemoryService();
