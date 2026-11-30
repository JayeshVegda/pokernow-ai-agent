import fetch from 'node-fetch';
import type { Response } from '../utils/error-handling-utils.ts';
import { Data, Log } from '../interfaces/log-processing-interfaces.ts';

export class LogService {
    private game_id: string;
    private page?: any;
    
    constructor(game_id: string) {
        this.game_id = game_id;
    }

    setPage(page: any): void {
        this.page = page;
    }

    setGameId(game_id: string): void {
        this.game_id = game_id;
    }

    getGameId(): string {
        return this.game_id;
    }

    async init(): Promise<void> {
        // Ready
    }

    async closeBrowser(): Promise<void> {
        // Nothing to close.
    }

    async fetchData<D, E=Error>(before: string = "", after: string = ""): Response<D, E> {
        // 1. If we have a live Puppeteer page, fetch inside the browser (same-origin, authenticated, no Cloudflare blocks)
        if (this.page && typeof this.page.evaluate === 'function') {
            try {
                const currentUrl = this.page.url();
                const match = currentUrl.match(/\/games\/([a-zA-Z0-9_-]+)/);
                if (match && match[1]) {
                    this.game_id = match[1];
                }

                if (this.game_id && this.game_id !== "null") {
                    const relativeUrl = `/games/${this.game_id}/log?before_at=${before}&after_at=${after}&mm=false&v=2`;
                    const result = await this.page.evaluate(async (u: string) => {
                        const r = await fetch(u, {
                            headers: { "Accept": "application/json" }
                        });
                        if (!r.ok) {
                            return { ok: false, status: r.status };
                        }
                        const body = await r.json();
                        return { ok: true, body };
                    }, relativeUrl);

                    if (result && result.ok && result.body) {
                        return {
                            code: "success",
                            data: result.body as D,
                            msg: "Successfully got logs."
                        };
                    }
                }
            } catch (pageErr) {
                // Fall back to node-fetch if in-page fetch failed
            }
        }

        if (!this.game_id || this.game_id === "null") {
            return {
                code: "error",
                error: new Error("Cannot fetch logs: game_id is empty or null.") as E
            };
        }

        // 2. Fallback to node-fetch using pokernow.com (or .club)
        const domains = ["https://www.pokernow.com", "https://www.pokernow.club"];
        for (const domain of domains) {
            const url = `${domain}/games/${this.game_id}/log?before_at=${before}&after_at=${after}&mm=false&v=2`;
            try {
                const res = await fetch(url, {
                    headers: {
                        "Accept": "application/json",
                        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
                    }
                });
                if (res.ok) {
                    const data = await res.json() as D;
                    return {
                        code: "success",
                        data,
                        msg: "Successfully got logs."
                    };
                }
            } catch (err) {
                // Try next domain
            }
        }

        return {
            code: "error",
            error: new Error(`Failed to fetch logs for game ${this.game_id}.`) as E
        };
    }
    
    getData(log: any): Data {
        const data = log.data as JSON;
        const str = JSON.stringify(data);
        const res = JSON.parse(str) as Data;
        return res;
    }
    
    getMsg(data: Data): Array<string> {
        const res = new Array<string>;
        if (!data || !Array.isArray(data.logs)) {
            return res;
        }
        data.logs.forEach((element) => {
            if (element && typeof element.msg === 'string') {
                res.push(element.msg);
            }
        });
        return res;
    }
    
    getCreatedAt(data: Data): Array<string> {
        const res = new Array<string>;
        if (!data || !Array.isArray(data.logs)) {
            return res;
        }
        data.logs.forEach((element) => {
            if (element && typeof element.created_at === 'string') {
                res.push(element.created_at);
            }
        });
        return res;
    }
    
    getLast(arr: Array<string>): string {
        return arr[arr.length - 1];
    }
    
    getFirst(arr: Array<string>): string {
        return arr[0];
    }
    
    pruneLogsBeforeCurrentHand(data: Data): Data {
        //starts from the top of logs
        const log_arr = new Array<Log>;
        let i = 0;
        while ((i < data.logs.length) && !(data.logs[i].msg.includes("starting hand #"))) {
            log_arr.push(data.logs[i]);
            i += 1;
        }
        log_arr.push(data.logs[i]);
        return {
            logs: log_arr
        }
    }
}
