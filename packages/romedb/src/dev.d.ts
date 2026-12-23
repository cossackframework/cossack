import type { Plugin } from 'vite';

export function localService(url: string | undefined): { origin: string; port: number } | undefined;

/** Starts `romedb serve` for a local ROMEDB_URL. Data is in `storage/romedb` under `root`. */
export function startLocalRomeDB(options: {
    url: string | undefined;
    root?: string;
    binary?: string;
    timeoutMs?: number;
    log?: (message: string) => void;
}): Promise<{ token: string; started: boolean; stop(): Promise<void> } | undefined>;

export function startLocalSites(options: {
    port: number;
    root?: string;
    binary?: string;
    timeoutMs?: number;
    log?: (message: string) => void;
}): Promise<{ url: string; token: string; started: boolean; stop(): Promise<void> } | undefined>;

/** Vite plugin that starts the local RomeDB services and sets their tokens in process.env. */
export function romedbDev(options?: { url?: string; root?: string }): Plugin;

/** Use it as the Cloudflare plugin's `config`. It passes the tokens to the Worker. */
export function romedbDevVars(): { vars?: { ROMEDB_TOKEN?: string; ROMEDB_SITES_URL?: string; ROMEDB_SITES_TOKEN?: string } };
