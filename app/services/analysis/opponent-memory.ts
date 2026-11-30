import db_service from "../db-service.ts";

export interface PlayerProfile {
    name: string;
    archetype: string;
    confidence: number;
    notes: string[];
    total_showdowns: number;
    last_seen: string;
}

export interface ShowdownRecord {
    player_name: string;
    hole_cards: string;
    board_cards: string;
    action_line: string;
    hand_category: string;
    won_amount: number;
}

export class OpponentMemoryService {
    private cache: Map<string, PlayerProfile> = new Map();
    private initialized: boolean = false;

    async init(): Promise<void> {
        if (this.initialized) return;
        try {
            await db_service.init();
            // Create Theory of Mind tables if they do not exist
            const db = (db_service as any).db;
            if (db) {
                await db.exec(`
                    CREATE TABLE IF NOT EXISTS PlayerTheoryOfMind (
                        name TEXT PRIMARY KEY NOT NULL,
                        archetype TEXT NOT NULL DEFAULT 'Unknown',
                        confidence REAL NOT NULL DEFAULT 0.2,
                        notes TEXT NOT NULL DEFAULT '[]',
                        total_showdowns INT NOT NULL DEFAULT 0,
                        last_seen TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS PlayerShowdowns (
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
            }
            this.initialized = true;
        } catch (err: any) {
            console.error("[OpponentMemory] Error initializing tables:", err.message);
        }
    }

    async getProfile(name: string): Promise<PlayerProfile> {
        if (this.cache.has(name)) {
            return this.cache.get(name)!;
        }

        try {
            await this.init();
            const db = (db_service as any).db;
            if (db) {
                const row = await db.get("SELECT * FROM PlayerTheoryOfMind WHERE name = ?", [name]);
                if (row) {
                    const profile: PlayerProfile = {
                        name: row.name,
                        archetype: row.archetype,
                        confidence: row.confidence,
                        notes: JSON.parse(row.notes || "[]"),
                        total_showdowns: row.total_showdowns,
                        last_seen: row.last_seen
                    };
                    this.cache.set(name, profile);
                    return profile;
                }
            }
        } catch (err: any) {
            console.warn(`[OpponentMemory] Could not load profile for ${name}:`, err.message);
        }

        // Default profile for unseen player
        const defaultProfile: PlayerProfile = {
            name,
            archetype: "Unknown / Neutral",
            confidence: 0.1,
            notes: ["No prior showdown history observed."],
            total_showdowns: 0,
            last_seen: new Date().toISOString()
        };
        this.cache.set(name, defaultProfile);
        return defaultProfile;
    }

    async addObservationNote(name: string, note: string): Promise<void> {
        const profile = await this.getProfile(name);
        if (!profile.notes.includes(note)) {
            profile.notes.push(note);
            // Keep top 6 most recent notes
            if (profile.notes.length > 6) {
                profile.notes = profile.notes.slice(-6);
            }
            profile.confidence = Math.min(1.0, profile.confidence + 0.15);
            await this.saveProfile(profile);
        }
    }

    async recordShowdown(record: ShowdownRecord): Promise<void> {
        await this.init();
        const { player_name, hole_cards, board_cards, action_line, hand_category, won_amount } = record;
        const profile = await this.getProfile(player_name);

        profile.total_showdowns += 1;
        profile.confidence = Math.min(1.0, profile.confidence + 0.25);

        // Synthesize qualitative notes from the showdown
        const handCatLower = hand_category.toLowerCase();
        const actionLower = action_line.toLowerCase();

        if (actionLower.includes("call") && actionLower.includes("river") && (handCatLower.includes("high card") || handCatLower.includes("pair"))) {
            profile.notes.push(`Showdown Tell: Called down river with ${hand_category}. Susceptible to value betting; do not bluff.`);
            profile.archetype = "Loose-Passive Calling Station";
        } else if (actionLower.includes("raise") && actionLower.includes("river")) {
            profile.notes.push(`Showdown Tell: River raise showed ${hand_category}. Respect river raises.`);
        } else if (actionLower.includes("check-raise") && (handCatLower.includes("two pair") || handCatLower.includes("set") || handCatLower.includes("straight") || handCatLower.includes("flush"))) {
            profile.notes.push(`Showdown Tell: Check-raised with monster (${hand_category}). Check-raises represent true strength.`);
        }

        // Keep top 6 notes
        profile.notes = [...new Set(profile.notes)].slice(-6);
        await this.saveProfile(profile);

        // Persist showdown record to DB
        try {
            const db = (db_service as any).db;
            if (db) {
                await db.run(
                    `INSERT INTO PlayerShowdowns (player_name, hole_cards, board_cards, action_line, hand_category, won_amount, timestamp)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [player_name, hole_cards, board_cards, action_line, hand_category, won_amount, new Date().toISOString()]
                );
            }
        } catch (err: any) {
            console.error("[OpponentMemory] Error saving showdown record:", err.message);
        }
    }

    private async saveProfile(profile: PlayerProfile): Promise<void> {
        this.cache.set(profile.name, profile);
        try {
            const db = (db_service as any).db;
            if (db) {
                await db.run(
                    `INSERT INTO PlayerTheoryOfMind (name, archetype, confidence, notes, total_showdowns, last_seen)
                     VALUES (?, ?, ?, ?, ?, ?)
                     ON CONFLICT(name) DO UPDATE SET
                        archetype = excluded.archetype,
                        confidence = excluded.confidence,
                        notes = excluded.notes,
                        total_showdowns = excluded.total_showdowns,
                        last_seen = excluded.last_seen`,
                    [
                        profile.name,
                        profile.archetype,
                        profile.confidence,
                        JSON.stringify(profile.notes),
                        profile.total_showdowns,
                        new Date().toISOString()
                    ]
                );
            }
        } catch (err: any) {
            console.error(`[OpponentMemory] Failed to save profile for ${profile.name}:`, err.message);
        }
    }

    formatProfileForPrompt(profile: PlayerProfile): string {
        const confPct = Math.round(profile.confidence * 100);
        const notesList = profile.notes.map(n => `    • ${n}`).join("\n");
        return `Opponent Profile: ${profile.name} [Archetype: ${profile.archetype} | Confidence: ${confPct}% | Showdowns: ${profile.total_showdowns}]\n` +
               `  Observed Qualitative Tells:\n${notesList}`;
    }
}

export const opponent_memory = new OpponentMemoryService();
