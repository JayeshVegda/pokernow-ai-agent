import { Database, open } from 'sqlite'
import sqlite3 from 'sqlite3';

export class DBService {
    private file_name: string;
    private db!: Database<sqlite3.Database, sqlite3.Statement>;

    constructor(file_name: string) {
        this.file_name = file_name;
    }

    async init(): Promise<void> {
        this.db = await open<sqlite3.Database, sqlite3.Statement>({
            filename: this.file_name,
            driver: sqlite3.Database
        });
        await this.db.run("PRAGMA journal_mode = WAL;");
        await this.db.run("PRAGMA busy_timeout = 5000;");
        await this.createTables();
    }
    
    async createTables(): Promise<void> {
        await this.createPlayerTable();
        await this.createEmpiricalTables();
    }
    
    async createPlayerTable(): Promise<void> {
        try {
            await this.db.exec(`
                CREATE TABLE IF NOT EXISTS PlayerStats (
                    name TEXT PRIMARY KEY NOT NULL,
                    total_hands INT NOT NULL,
                    walks INT NOT NULL,
                    vpip_hands INT NOT NULL,
                    vpip_stat REAL AS (vpip_hands / CAST((total_hands - walks) AS REAL)),
                    pfr_hands INT NOT NULL,
                    pfr_stat REAL AS (pfr_hands / CAST((total_hands - walks) AS REAL))
                );
            `);
        } catch (err: any) {
            console.log("Failed to create player table", err.message);
        }
    }

    async createEmpiricalTables(): Promise<void> {
        try {
            await this.db.exec(`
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

                CREATE INDEX IF NOT EXISTS idx_showdown_player ON PlayerShowdownLogs(player_name);
            `);
        } catch (err: any) {
            console.log("Failed to create empirical tables", err.message);
        }
    }
    
    async close(): Promise<void> {
        await this.db.close();
    }
    

    async query(sql: string, params: Array<any>): Promise<Array<string>> {
        var rows : string[] = [];
        await this.db.each(sql, params, (err: any, row: string) => {
            if (err) {
                throw new Error(err.message);
            }
            rows.push(row);
        });
        return rows;
    }
}

const db_service = new DBService("./app/pokernow-gpt.db");

export default db_service;