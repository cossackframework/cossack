import type { RomeDB } from '@cossackframework/romedb';

const WRITE = { kind: 'cms.attempts', retryConflicts: 5 } as const;
const COUNT = { kind: 'cms.attempts', retryConflicts: 20 } as const;

function attemptKey(kind: string, key: string): string {
    return `attempt:${kind}:${key.replace(/[^\x21-\x7e]/g, '-').slice(0, 120)}`;
}

export class CmsAttempts {
    readonly #db: RomeDB;
    readonly #now: () => number;

    constructor(db: RomeDB, options: { now?: () => number } = {}) {
        this.#db = db;
        this.#now = options.now ?? Date.now;
    }

    /** Returns false past `max`. One write does the count, so parallel attempts are each counted. */
    async attempt(kind: string, key: string, max: number, windowMs: number): Promise<boolean> {
        const id = attemptKey(kind, key);
        const now = this.#now();
        try {
            const result = await this.#db.write([
                { rql: 'DELETE FROM cms_attempts WHERE key = $key AND until <= $now', params: { $key: id, $now: now } },
                { rql: 'INSERT INTO cms_attempts (key, count, until) VALUES ($key, 0, $until) ON CONFLICT (key) DO NOTHING', params: { $key: id, $until: now + windowMs } },
                { rql: 'UPDATE cms_attempts SET count = count + 1 WHERE key = $key AND count < $max', params: { $key: id, $max: max } },
            ], COUNT);
            return result.results[2]!.affected === 1n;
        } catch (error) {
            // A burst can still conflict after the retries, so this attempt is refused.
            if ((error as { code?: string }).code === 'RDB_WRITE_CONFLICT') return false;
            throw error;
        }
    }

    async release(kind: string, key: string): Promise<void> {
        try { await this.#db.write([{ rql: 'UPDATE cms_attempts SET count = count - 1 WHERE key = $key AND count > 0', params: { $key: attemptKey(kind, key) } }], COUNT); }
        catch (error) {
            if ((error as { code?: string }).code !== 'RDB_WRITE_CONFLICT') throw error;
        }
    }

    async purge(): Promise<void> {
        const now = this.#now();
        const expired = await this.#db.read([{ rql: 'SELECT 1 FROM cms_attempts WHERE until <= $now LIMIT 1', params: { $now: now } }]);
        if (!expired.results[0]!.rows.length) return;
        await this.#db.write([{ rql: 'DELETE FROM cms_attempts WHERE key IN (SELECT key FROM cms_attempts WHERE until <= $now LIMIT 500)', params: { $now: now } }], WRITE);
    }
}
